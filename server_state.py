import re
import threading
import time
from collections import deque
from datetime import datetime

import stats_manager

_lock = threading.RLock()

_users: dict[str, dict] = {}
_selected_user_id: str | None = None

_active_quest_id: str | None = None
_active_quest: dict | None = None
_active_status_type: str | None = None
_active_ends_at: int = 0

_running_quests: dict[tuple[str, str], dict] = {}
_multi_stub_mode: bool = False
_priority_quest_id: str | None = None
_priority_user_id: str | None = None
_priority_seq: int = 0

_auto_complete_enabled: bool = True
_skipped_quest_ids: set[str] = set()

_log: deque = deque(maxlen=500)
_log_cursor: int = 0

_loaded_plugin_version: str | None = None
_pending_plugin_restart: str | None = None

HEARTBEAT_MISS_LIMIT = 4
CLIENT_PRIORITY_TTL = 15.0
_client_last_seen: dict[str, dict[str, float]] = {}

_log_settings = {
    "heartbeats": False,
    "progress": False,
    "completion": True,
    "accounts": True,
    "stubs": True,
    "server": False,
    "updater": True
}

_stub_cleanup_mode: str = "days"
_stub_cleanup_days: int = 7


def set_log_settings(settings: dict):
    global _log_settings
    with _lock:
        _log_settings.update(settings)


def should_log(key: str) -> bool:
    with _lock:
        return _log_settings.get(key, False)


def set_stub_cleanup(mode: str, days: int):
    global _stub_cleanup_mode, _stub_cleanup_days
    with _lock:
        _stub_cleanup_mode = mode
        _stub_cleanup_days = days


def get_stub_cleanup() -> tuple[str, int]:
    with _lock:
        return _stub_cleanup_mode, _stub_cleanup_days


_server_port: int = 5000


def set_server_port(port: int):
    global _server_port
    with _lock:
        _server_port = int(port)


def get_server_port() -> int:
    with _lock:
        return _server_port


def log_event(message: str, user_id: str | None = None):
    global _log_cursor
    ts = datetime.now().strftime("%H:%M:%S")

    tag = ""
    if user_id:
        with _lock:
            user_info = _users.get(user_id)
            name = user_info["username"] if user_info else user_id
        tag = f"[{name}] "

    with _lock:
        _log.append({"ts": ts, "msg": f"{tag}{message}", "idx": _log_cursor})
        _log_cursor += 1


def get_log_since(cursor: int) -> tuple[list[dict], int]:
    with _lock:
        entries = [e for e in _log if e["idx"] >= cursor]
        new_cursor = _log_cursor
    return entries, new_cursor


def _resolve_avatar_url(user_id: str, avatar: str | None) -> str:
    if not avatar:
        try:
            idx = int(user_id) % 5
        except (ValueError, TypeError):
            idx = 0
        return f"https://cdn.discordapp.com/embed/avatars/{idx}.png"
    if avatar.startswith("http://") or avatar.startswith("https://"):
        url = avatar
    elif avatar.startswith("/"):
        url = f"https://discord.com{avatar}"
    else:
        url = f"https://discord.com/{avatar}"
    if "/a_" in url and "animated=" not in url:
        url = re.sub(r"(/a_[^/?]+)\.(?:png|webp)(?=$|\?)", r"\1.gif", url, flags=re.IGNORECASE)
    return url


def _get_or_create_user(user_id: str, username: str, avatar: str | None) -> tuple[dict, bool]:
    is_new = False
    effective_avatar = _resolve_avatar_url(user_id, avatar)
    if user_id not in _users:
        is_new = True
        _users[user_id] = {
            "username": username,
            "avatar": effective_avatar,
            "quests": [],
            "last_heartbeat_time": None,
            "missed_beats": 0,
            "seen_first": False,
            "known_ids": set(),
            "new_ids": set(),
            "quest_status": {},
            "plugin_version": None,
            "active_client": None,
        }
    else:
        _users[user_id]["username"] = username
        _users[user_id]["avatar"] = effective_avatar
    return _users[user_id], is_new



def tick_heartbeat_watchdog():
    global _selected_user_id, _active_quest_id, _active_quest, _active_status_type, _active_ends_at
    to_drop = []
    with _lock:
        for uid, u in list(_users.items()):
            u["missed_beats"] += 1
            if u["missed_beats"] >= HEARTBEAT_MISS_LIMIT:
                to_drop.append((uid, u["username"]))

        for uid, uname in to_drop:
            user_quests = _users[uid].get("quests", [])
            user_quest_ids = {q.get("id") for q in user_quests if q.get("id")}
            if _active_quest_id in user_quest_ids:
                _active_quest_id = None
                _active_quest = None
                _active_status_type = None
                _active_ends_at = 0

            del _users[uid]
            _client_last_seen.pop(uid, None)
            if _selected_user_id == uid:
                _selected_user_id = None

        if not _users:
            _selected_user_id = None
            _active_quest_id = None
            _active_quest = None
            _active_status_type = None
            _active_ends_at = 0

    for uid, uname in to_drop:
        if should_log("accounts"):
            log_event(f"User dropped after {HEARTBEAT_MISS_LIMIT} missed heartbeats", uid)


def _get_quest_name(q: dict) -> str:
    cfg = q.get("config") or {}
    msg = cfg.get("messages") or {}
    return msg.get("questName") or msg.get("gameTitle") or q.get("id", "Unknown Quest")


def set_quests(user_id: str, username: str, avatar: str | None, quests: list[dict], plugin_version: str | None = None):
    global _log_cursor, _loaded_plugin_version, _pending_plugin_restart
    with _lock:
        if plugin_version:
            _loaded_plugin_version = str(plugin_version).strip()
            if _pending_plugin_restart and _pending_plugin_restart == _loaded_plugin_version:
                _pending_plugin_restart = None

        u, is_new = _get_or_create_user(user_id, username, avatar)
        if plugin_version:
            u["plugin_version"] = str(plugin_version).strip()

        if is_new and _log_settings.get("accounts", False) and not getattr(threading.current_thread(), "_initial_load",
                                                                           False):
            _log.append({"ts": datetime.now().strftime("%H:%M:%S"), "msg": f"[{username}] Account connected (avatar: {u['avatar']} | raw: {avatar})",
                         "idx": _log_cursor})
            _log_cursor += 1

        u["missed_beats"] = 0
        u["last_heartbeat_time"] = datetime.now().strftime("%H:%M:%S")

        incoming_ids = {q.get("id") for q in quests if q and isinstance(q, dict) and q.get("id")}

        uncompleted_incoming_ids = {
            q.get("id") for q in quests
            if
            q and isinstance(q, dict) and q.get("id") and not (q.get("userStatus") or {}).get("completedAt") and not (
                        q.get("userStatus") or {}).get("claimedAt")
        }

        is_first = not u["seen_first"]
        if is_first:
            u["known_ids"] = set(incoming_ids)
            u["new_ids"] = set()
        else:
            new_ids = uncompleted_incoming_ids - u["known_ids"]
            u["known_ids"] |= incoming_ids
            u["new_ids"] = new_ids

        for q in quests:
            if not q or not isinstance(q, dict):
                continue
            qid = q.get("id")
            if not qid:
                continue

            cfg = q.get("config") or {}
            tasks = (cfg.get("taskConfigV2") or {}).get("tasks") or {}

            key = "PLAY_ON_DESKTOP" if "PLAY_ON_DESKTOP" in tasks else (
                "WATCH_VIDEO" if "WATCH_VIDEO" in tasks else None)
            current_prog = 0
            if key and key in tasks:
                prog_entry = (q.get("userStatus") or {}).get("progress", {}).get(key)
                if isinstance(prog_entry, dict):
                    current_prog = prog_entry.get("value", 0)

            is_completed = bool((q.get("userStatus") or {}).get("completedAt"))

            old_status = u["quest_status"].get(qid, {})
            old_prog = old_status.get("progress", 0)
            old_comp = old_status.get("completed", False)

            name = _get_quest_name(q)

            if not is_first:
                if is_completed and not old_comp:
                    stats_manager.record_completed_quest(q, user_id=user_id, username=username)
                    if _log_settings.get("completion", False):
                        _log.append(
                            {"ts": datetime.now().strftime("%H:%M:%S"), "msg": f"[{username}] Quest completed: {name}",
                             "idx": _log_cursor})
                        _log_cursor += 1
                elif current_prog > old_prog:
                    if _log_settings.get("progress", False):
                        mins = int(current_prog // 60)
                        _log.append({"ts": datetime.now().strftime("%H:%M:%S"),
                                     "msg": f"[{username}] Quest progress: {name} ({mins}m)", "idx": _log_cursor})
                        _log_cursor += 1

            u["quest_status"][qid] = {"completed": is_completed, "progress": current_prog}

        if is_first:
            u["seen_first"] = True

        u["quests"] = quests
        stats_manager.set_account_username(user_id, username)


def consume_new_quest_ids(user_id: str) -> set[str]:
    with _lock:
        u = _users.get(user_id)
        if not u:
            return set()
        ids = set(u["new_ids"])
        u["new_ids"] = set()
        return ids


def get_users() -> dict[str, dict]:
    with _lock:
        result = {}
        for uid, u in _users.items():
            result[uid] = {
                "username": u["username"],
                "avatar": u["avatar"],
                "last_heartbeat": u["last_heartbeat_time"],
                "quest_count": len(u["quests"]),
                "quest_ids": [q.get("id") for q in u["quests"] if isinstance(q, dict) and "id" in q],
                "plugin_version": u.get("plugin_version"),
                "client": u.get("active_client"),
            }
        return result


def record_client_heartbeat(user_id: str, client: str = "vencord") -> bool:
    """Record a client heartbeat for user_id and return True if the caller should stand down.

    Vencord takes priority when both clients are running on the same account; Sunbird
    stands down until Vencord stops heartbeating for CLIENT_PRIORITY_TTL seconds.
    """
    uid = str(user_id or "unknown")
    norm_client = str(client or "vencord").strip().lower() or "vencord"
    now = time.monotonic()
    with _lock:
        seen = _client_last_seen.setdefault(uid, {})
        seen[norm_client] = now
        if norm_client == "sunbird":
            vencord_ts = seen.get("vencord")
            if vencord_ts is not None and (now - vencord_ts) < CLIENT_PRIORITY_TTL:
                if uid in _users:
                    _users[uid]["active_client"] = "vencord"
                return True
        if uid in _users:
            _users[uid]["active_client"] = norm_client
        return False


def get_all_users_quests() -> list[dict]:
    with _lock:
        all_quests = []
        for u in _users.values():
            all_quests.extend(u.get("quests", []))
        return all_quests


def get_selected_user_id() -> str | None:
    with _lock:
        if _selected_user_id and _selected_user_id in _users:
            return _selected_user_id
        if _users:
            return next(iter(_users))
        return None


def set_selected_user(user_id: str | None):
    global _selected_user_id
    with _lock:
        _selected_user_id = user_id


def get_state(user_id: str | None = None) -> dict:
    with _lock:
        uid = user_id or (_selected_user_id if _selected_user_id in _users else None)
        if not uid and _users:
            uid = next(iter(_users))

        u = _users.get(uid) if uid else None
        return {
            "quests": list(u["quests"]) if u else [],
            "active_quest_id": _active_quest_id,
            "active_quest": _active_quest,
            "active_status_type": _active_status_type,
            "active_ends_at": _active_ends_at,
            "running_quests": get_running_quests(uid),
            "multi_stub_mode": _multi_stub_mode,
            "auto_complete_enabled": _auto_complete_enabled,
            "skipped_quest_ids": list(_skipped_quest_ids),
            "last_heartbeat": u["last_heartbeat_time"] if u else None,
            "seen_first_heartbeat": u["seen_first"] if u else False,
            "new_quest_ids": set(u["new_ids"]) if u else set(),
            "loaded_plugin_version": _loaded_plugin_version or (u.get("plugin_version") if u else None),
        }


def get_loaded_plugin_version(user_id: str | None = None) -> str | None:
    with _lock:
        if user_id and user_id in _users:
            ver = _users[user_id].get("plugin_version")
            if ver:
                return ver
        if _loaded_plugin_version:
            return _loaded_plugin_version
        for u in _users.values():
            if u.get("plugin_version"):
                return u["plugin_version"]
        return None


def set_pending_plugin_restart(version: str | None):
    global _pending_plugin_restart
    with _lock:
        _pending_plugin_restart = str(version).strip() if version else None


def get_pending_plugin_restart() -> str | None:
    with _lock:
        return _pending_plugin_restart


def mark_quest_assisted(quest_id: str | None, user_id: str | None = None, username: str | None = None):
    if quest_id:
        stats_manager.mark_quest_assisted(str(quest_id), user_id=user_id, username=username)


def is_quest_assisted(quest_id: str | None, user_id: str | None = None) -> bool:
    if not quest_id:
        return False
    return stats_manager.is_quest_assisted(str(quest_id), user_id=user_id)


def set_active_quest(quest_id: str | None, quest_obj: dict | None, status_type: str | None = None, ends_at: int = 0):
    global _active_quest_id, _active_quest, _active_status_type, _active_ends_at
    with _lock:
        _active_quest_id = quest_id
        _active_quest = quest_obj
        _active_status_type = status_type
        _active_ends_at = ends_at
        if quest_id:
            stats_manager.mark_quest_assisted(str(quest_id))


def get_active_quest() -> tuple[str | None, dict | None]:
    with _lock:
        return _active_quest_id, _active_quest


def add_running_quest(
    quest_id: str,
    quest_obj: dict | None,
    app_id: str | None = None,
    status_type: str | None = "running",
    ends_at: int = 0,
    user_id: str | None = None,
):
    if not quest_id:
        return
    qid = str(quest_id)
    uid_str = str(user_id) if user_id else ""
    with _lock:
        _running_quests[(uid_str, qid)] = {
            "quest_id": qid,
            "user_id": str(user_id) if user_id else None,
            "quest": quest_obj,
            "app_id": str(app_id) if app_id else None,
            "status_type": status_type or "running",
            "ends_at": ends_at,
        }
        stats_manager.mark_quest_assisted(qid, user_id=user_id)


def remove_running_quest(quest_id: str, user_id: str | None = None):
    if not quest_id:
        return
    qid = str(quest_id)
    with _lock:
        if user_id is not None:
            _running_quests.pop((str(user_id), qid), None)
            _running_quests.pop(("", qid), None)
        else:
            for key in [k for k in _running_quests if k[1] == qid]:
                _running_quests.pop(key, None)


def clear_running_quests():
    with _lock:
        _running_quests.clear()


def get_running_quests(user_id: str | None = None) -> dict[str, dict]:
    uid_str = str(user_id) if user_id else None
    with _lock:
        result = {}
        for (k_uid, qid), info in _running_quests.items():
            if uid_str is not None and k_uid not in (uid_str, ""):
                continue
            result[qid] = dict(info)
        return result


def get_all_running_entries() -> list[dict]:
    with _lock:
        return [dict(info) for info in _running_quests.values()]


def set_multi_stub_mode(enabled: bool):
    global _multi_stub_mode
    with _lock:
        _multi_stub_mode = bool(enabled)


def is_multi_stub_mode() -> bool:
    with _lock:
        return _multi_stub_mode


def set_priority_quest(quest_id: str | None, user_id: str | None = None):
    global _priority_quest_id, _priority_user_id, _priority_seq
    with _lock:
        _priority_quest_id = str(quest_id) if quest_id else None
        _priority_user_id = str(user_id) if user_id else None
        if _priority_quest_id:
            _priority_seq += 1


def get_priority_quest(user_id: str | None = None) -> tuple[str | None, int]:
    with _lock:
        if user_id is not None and _priority_user_id is not None and str(user_id) != _priority_user_id:
            return None, 0
        return _priority_quest_id, _priority_seq


def set_auto_complete_enabled(enabled: bool):
    global _auto_complete_enabled
    with _lock:
        _auto_complete_enabled = enabled


def is_auto_complete_enabled() -> bool:
    with _lock:
        return _auto_complete_enabled


def add_skipped_quest(quest_id: str):
    with _lock:
        if quest_id:
            _skipped_quest_ids.add(quest_id)


def remove_skipped_quest(quest_id: str):
    with _lock:
        _skipped_quest_ids.discard(quest_id)


def get_skipped_quests() -> list[str]:
    with _lock:
        return list(_skipped_quest_ids)


def set_skipped_quests(quest_ids: list[str]):
    global _skipped_quest_ids
    with _lock:
        _skipped_quest_ids = set(quest_ids)


def mark_first_heartbeat_seen():
    pass