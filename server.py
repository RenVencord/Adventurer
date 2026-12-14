import logging
import re
import socket
import subprocess
import sys
import threading
import os
import shutil
import time
from pathlib import Path
import psutil
import requests
from flask import Flask, request, jsonify
from flask_cors import CORS

import recipe_store
import server_state
import stats_manager
import stub_identity
import webview_cdp

# ---------------------------------------------------------------------------
# Path helpers: resolve bundled assets (PyInstaller) and user data directory
# ---------------------------------------------------------------------------

APPDATA_DIR = Path.home() / ".Adventurer"


def get_asset_path(relative: str) -> Path:
    """Resolve a path relative to the application assets (handles PyInstaller)."""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS) / relative
    return Path(os.path.dirname(os.path.abspath(__file__))) / relative


def ensure_appdata_dir():
    """Create the ~/.Adventurer directory if it doesn't exist."""
    APPDATA_DIR.mkdir(parents=True, exist_ok=True)

logging.basicConfig(level=logging.INFO, format="%(message)s", stream=sys.stdout)
log = logging.getLogger(__name__)

class NoRequestLogFilter(logging.Filter):
    def filter(self, record):
        try:
            msg = record.getMessage()
            return "HTTP/1.1" not in msg and "HTTP/1.0" not in msg
        except Exception:
            return True

logging.getLogger("werkzeug").addFilter(NoRequestLogFilter())

app = Flask(__name__)

@app.before_request
def log_request_info():
    if request.method == "OPTIONS":
        return
    if server_state.should_log("server"):
        server_state.log_event(f"{request.method} {request.path}")
    if request.path not in ["/heartbeat", "/log", "/status", "/users", "/experiences/events"]:
        log.info(f"Received \033[96m{request.method} {request.path}\033[0m")


CORS(app, origins=[
    "https://discord.com",
    "https://canary.discord.com",
    "https://ptb.discord.com"
])

PREFS_FILE = APPDATA_DIR / "adventurer_settings.json"


def get_fake_games_dir() -> Path:
    if PREFS_FILE.exists():
        try:
            import json
            with open(PREFS_FILE, "r") as f:
                data = json.load(f)
                val = data.get("fake_games_dir")
                if val:
                    return Path(os.path.expanduser(val)).resolve()
        except Exception:
            pass
    return APPDATA_DIR


_single_instance_mutex = None


def ensure_single_instance(mutex_name: str = "Adventurer_SingleInstance_Mutex") -> bool:
    global _single_instance_mutex
    if sys.platform == "win32":
        import ctypes
        kernel32 = ctypes.windll.kernel32
        ERROR_ALREADY_EXISTS = 183
        mutex = kernel32.CreateMutexW(None, False, mutex_name)
        if kernel32.GetLastError() == ERROR_ALREADY_EXISTS:
            return False
        _single_instance_mutex = mutex
        return True
    return True


STUB_EXE = APPDATA_DIR / ("stub.exe" if sys.platform == "win32" else "stub")


def _replace_file(source: Path, target: Path) -> None:
    """Put a copy of source at target in one step. Game folders may hold hard links to the file that
    is there, and writing into it would change those as well, so the old file is swapped out instead."""
    temp = target.with_name(f"{target.name}.{os.getpid()}.tmp")
    shutil.copy2(source, temp)
    os.replace(temp, target)


def _build_failure(error: BaseException) -> str:
    """What the build script printed, which names the cause; the exception alone is only its exit status."""
    output = getattr(error, "stderr", None) or getattr(error, "stdout", None)
    text = (output or "").strip()
    return text[-300:] if text else str(error)


def _build_stub(user_id: str | None = None) -> None:
    """Run build_stub.py, which compiles the stub when it is missing or older than stub.c and leaves
    it alone otherwise. A failure is reported to the user; starting a game then says that the stub
    is missing, and the next start of the server tries again."""
    build_script = get_asset_path("build_stub.py")
    if not build_script.exists():
        log.warning(f"No build_stub.py found at {build_script}")
        return
    log.info(f"Building the stub with {build_script}...")
    server_state.log_event("Building stub executable...", user_id)
    try:
        result = subprocess.run(
            [sys.executable, str(build_script)],
            check=True, timeout=120,
            capture_output=True, text=True,
        )
    except (subprocess.SubprocessError, OSError) as e:
        log.error(f"Stub build failed: {_build_failure(e)}")
        server_state.log_event(f"Error: Stub build failed: {_build_failure(e)}", user_id)
        return
    for stream in (result.stdout, result.stderr):
        if stream.strip():
            log.info(f"Build output: {stream.strip()}")


def _install_stub_if_needed():
    """Install the stub in ~/.Adventurer on startup.

    Frozen build: copies it from the bundled _MEIPASS data, and swaps out an installed stub that
    differs, which is how the stub of a new version reaches existing installs.
    Dev mode: builds it with build_stub.py, which also renews a stub that is older than stub.c.
    """
    stub_name = "stub.exe" if sys.platform == "win32" else "stub"

    if not getattr(sys, "frozen", False):
        _build_stub()
        return

    bundled = get_asset_path(stub_name)
    if STUB_EXE.exists():
        if not bundled.exists() or bundled.read_bytes() == STUB_EXE.read_bytes():
            log.info(f"Stub already installed at {STUB_EXE}")
            return
        log.info(f"Replacing the installed stub at {STUB_EXE} with the bundled one")
        _replace_file(bundled, STUB_EXE)
        server_state.log_event("Updated stub from bundle")
        return

    log.info(f"Frozen build - looking for bundled stub at {bundled}")
    if bundled.exists():
        _replace_file(bundled, STUB_EXE)
        log.info(f"Installed bundled stub to {STUB_EXE}")
        server_state.log_event(f"Installed stub from bundle")
    else:
        log.error(f"Bundled stub NOT found at {bundled} - add {stub_name} to your .spec datas!")
        server_state.log_event("Error: Bundled stub missing - add {stub_name} to .spec datas")


# Ensure ~/.Adventurer exists on startup
ensure_appdata_dir()
_install_stub_if_needed()
log.info(f"App data directory: {APPDATA_DIR}")
log.info(f"Stub executable path: {STUB_EXE} (exists: {STUB_EXE.exists()})")
log.info(f"Fake games directory: {get_fake_games_dir()}")
server_state.log_event(f"Data dir: {APPDATA_DIR}")
server_state.log_event(f"Stub: {STUB_EXE} ({'found' if STUB_EXE.exists() else 'NOT found'})")
DETECTABLE_URL = "https://discord.com/api/v10/applications/detectable"
# The two lists the desktop client itself loads. non-games-v1 holds the browsers and helper apps,
# which exist in neither games-v1 nor the API list.
GAMES_V1_URL = "https://cdn.discordapp.com/detectables/games-v1.json"
NON_GAMES_V1_URL = "https://cdn.discordapp.com/detectables/non-games-v1.json"

_detectable_cache: list | None = None
_v1_cache: dict[str, list] = {}
_v1_cache_lock = threading.Lock()
_running = {}


def sanitize(name: str) -> str:
    return re.sub(r'[<>:"/\\|?*]', "_", name)


def get_detectable() -> list:
    global _detectable_cache
    if _detectable_cache is None:
        log.info("Fetching detectable applications from Discord...")
        resp = requests.get(DETECTABLE_URL, timeout=10)
        resp.raise_for_status()
        _detectable_cache = resp.json()
        log.info(f"Loaded {len(_detectable_cache)} detectable apps")
    return _detectable_cache


def get_v1_list(url: str) -> list:
    """Load one of the CDN detectables lists once per run. A failed download logs the cause and
    yields an empty list, so find_app still answers from the other sources."""
    if url in _v1_cache:
        return _v1_cache[url]

    file_name = url.rsplit("/", 1)[-1]
    # Held across the download so parallel /run requests from several accounts fetch it once.
    with _v1_cache_lock:
        if url in _v1_cache:
            return _v1_cache[url]
        try:
            log.info(f"Fetching {file_name} from Discord...")
            resp = requests.get(url, timeout=10)
            resp.raise_for_status()
            data = resp.json()
            if not isinstance(data, list) or not all(isinstance(app, dict) and "id" in app and "name" in app for app in data):
                raise ValueError(f"unexpected payload ({type(data).__name__})")
            log.info(f"Loaded {len(data)} apps from {file_name}")
        except (requests.RequestException, ValueError) as e:
            msg = f"Could not load {file_name} ({e}); falling back to the other detectable lists"
            log.warning(msg)
            server_state.log_event(f"Warning: {msg}")
            data = []
        _v1_cache[url] = data
        return data


def find_app(app_id: str) -> dict | None:
    # The client's own lists win; the API list is only asked for ids they do not have.
    for source in (NON_GAMES_V1_URL, GAMES_V1_URL):
        for app in get_v1_list(source):
            if app["id"] == app_id:
                return app
    for app in get_detectable():
        if app["id"] == app_id:
            return app
        for linked in app.get("linked_applications", []):
            if linked.get("id") == app_id:
                return app
    return None


def _is_running_from(path: Path) -> bool:
    try:
        return any(Path(proc.args[0]).resolve() == path.resolve() for proc in _running.values())
    except Exception:
        return False


def _needs_personalised_copy(exe_path: Path, copy_name: str) -> bool:
    """Windows stubs that are not this install's own personalised copy of the current stub are replaced
    the next time their game starts: hard links to stub.exe from before copies got their own identity,
    and copies of a stub that a newer version replaced. A file a stub is running from is left alone
    until it stops."""
    if sys.platform != "win32" or not exe_path.exists():
        return False
    if stub_identity.is_personalised_copy(STUB_EXE, exe_path, APPDATA_DIR / stub_identity.IDENTITY_KEY_NAME, copy_name):
        return False
    if _is_running_from(exe_path):
        log.info(f"ensure_executable: a stub is still running from {exe_path}, keeping it")
        return False
    return True


def ensure_executable(app_data: dict, user_id: str | None = None, force_exe: str | None = None) -> Path | None:
    name = sanitize(app_data["name"])
    log.info(f"ensure_executable: app={name!r}, force_exe={force_exe!r}")

    system = None
    if force_exe:
        exe_name = force_exe
    else:
        executables = app_data.get("executables", [])
        log.info(f"ensure_executable: available executables = {executables}")
        # Discord on Linux recognises Windows executable names as well, so a game that has none for
        # Linux still gets its Windows one.
        systems = ("linux", "win32") if sys.platform.startswith("linux") else ("win32",)
        exe_info, system = next(
            ((e, system) for system in systems for e in executables if e.get("os") == system),
            (None, None)
        )
        if not exe_info:
            missing = " or ".join(systems)
            log.warning(f"ensure_executable: no {missing} executable found for {name}")
            server_state.log_event(f"No {missing} executable found for {name}", user_id)
            return None
        exe_name = exe_info["name"]
        log.info(f"ensure_executable: using the {system} executable {exe_name!r}")

    exe_name = exe_name.replace(">", "")
    path_sep_split = exe_name.split('/')
    if len(path_sep_split) > 1:
        sanitized_split = list(map(lambda split: sanitize(split), path_sep_split))
        exe_name = os.sep.join(sanitized_split)
    else:
        exe_name = sanitize(exe_name)

    # A Linux executable keeps the name the detectables list gives it; every other one is a Windows name.
    if not exe_name.lower().endswith(".exe") and system != "linux":
        exe_name += ".exe"

    exe_path = get_fake_games_dir() / name / exe_name
    log.info(f"ensure_executable: target exe path = {exe_path}")
    exe_path.parent.mkdir(parents=True, exist_ok=True)

    # Tells this game's copy apart from every other one made from the same stub.
    copy_name = str(exe_path.relative_to(get_fake_games_dir()))
    replace = _needs_personalised_copy(exe_path, copy_name)
    if not exe_path.exists() or replace:
        log.info(f"ensure_executable: {'replacing' if replace else 'creating'} stub at {exe_path}, checking stub at {STUB_EXE}")
        if not STUB_EXE.exists():
            if getattr(sys, "frozen", False):
                # In a frozen build, the stub must be pre-bundled in _MEIPASS.
                # Look for it there and copy it to the user data directory.
                bundled_stub = get_asset_path("stub.exe" if sys.platform == "win32" else "stub")
                log.info(f"ensure_executable: frozen build - looking for bundled stub at {bundled_stub} (exists: {bundled_stub.exists()})")
                server_state.log_event(f"Looking for bundled stub at: {bundled_stub}", user_id)
                if bundled_stub.exists():
                    _replace_file(bundled_stub, STUB_EXE)
                    log.info(f"Copied bundled stub to {STUB_EXE}")
                    server_state.log_event("Installed stub executable", user_id)
                else:
                    msg = f"Bundled stub not found at {bundled_stub}. Add stub.exe to your .spec data files."
                    log.error(msg)
                    server_state.log_event(f"Error: {msg}", user_id)
                    raise FileNotFoundError(msg)
            else:
                # Dev mode: build the stub with build_stub.py
                _build_stub(user_id)
                if not STUB_EXE.exists():
                    msg = f"stub executable not found at {STUB_EXE}"
                    log.error(msg)
                    server_state.log_event(f"Error: {msg}", user_id)
                    raise FileNotFoundError(msg)

        log.info(f"Copying stub executable to {exe_path}")
        server_state.log_event(f"{'Replaced' if replace else 'Created new'} stub for {name}", user_id)
        if sys.platform == "win32":
            # Every copy gets its own executable identity; see stub_identity.py.
            stub_identity.write_personalised_copy(STUB_EXE, exe_path, APPDATA_DIR / stub_identity.IDENTITY_KEY_NAME, copy_name)
            log.info(f"ensure_executable: wrote personalised stub to {exe_path}")
        else:
            try:
                os.link(STUB_EXE, exe_path)
                log.info(f"ensure_executable: hard-linked stub to {exe_path}")
            except OSError:
                shutil.copy2(STUB_EXE, exe_path)
                log.info(f"ensure_executable: copied stub to {exe_path}")
    else:
        log.info(f"ensure_executable: exe already exists at {exe_path}")

    return exe_path


def launch_exe(path: Path) -> subprocess.Popen:
    log.info(f"Launching {path}")
    server_state.log_event(f"Launching: {path}")
    try:
        proc = subprocess.Popen([str(path)], cwd=path.parent)
        log.info(f"Launched process pid={proc.pid}")
        server_state.log_event(f"Process started (pid {proc.pid})")
        return proc
    except Exception as e:
        log.error(f"Failed to launch {path}: {e}")
        server_state.log_event(f"Error: Failed to launch {path}: {e}")
        raise


def _kill_process_tree(app_id: str, proc: subprocess.Popen):
    try:
        parent = psutil.Process(proc.pid)
        for child in parent.children(recursive=True):
            try:
                child.kill()
                log.info(f"Killed child {child.pid} ({child.name()})")
            except psutil.NoSuchProcess:
                pass
    except psutil.NoSuchProcess:
        pass

    if proc.poll() is None:
        proc.kill()
        try:
            proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            log.warning(f"Process {proc.pid} did not exit after kill - giving up")
        log.info(f"Killed process for app {app_id} (pid {proc.pid})")


def _kill_app(app_id: str):
    proc = _running.pop(str(app_id), None)
    if proc is not None:
        _kill_process_tree(str(app_id), proc)


def _kill_all_running():
    for app_id, proc in list(_running.items()):
        _kill_process_tree(app_id, proc)
    _running.clear()


def _prune_dead_running():
    dead_apps = {app_id for app_id, proc in list(_running.items()) if proc.poll() is not None}
    for app_id in dead_apps:
        _running.pop(app_id, None)
    if dead_apps:
        for info in server_state.get_all_running_entries():
            if info.get("app_id") in dead_apps:
                server_state.remove_running_quest(info["quest_id"], user_id=info.get("user_id"))


def _resolve_app_data(app_id: str, quest_obj: dict | None) -> dict | None:
    app_data = find_app(str(app_id))
    if app_data or not quest_obj:
        return app_data
    cfg = quest_obj.get("config") or {}
    app_name = (cfg.get("application") or {}).get("name")
    if not app_name:
        tasks = (cfg.get("taskConfigV2") or {}).get("tasks") or {}
        for task_key in ["PLAY_ON_DESKTOP", "STREAM_ON_DESKTOP", "WATCH_VIDEO"]:
            task_apps = (tasks.get(task_key) or {}).get("applications") or []
            if task_apps and isinstance(task_apps, list) and len(task_apps) > 0:
                app_name = task_apps[0].get("name")
                if app_name:
                    break
    if not app_name:
        app_name = (cfg.get("messages") or {}).get("gameTitle")
    if app_name:
        return {"id": str(app_id), "name": app_name, "executables": []}
    return None


def _run_server_thread(port: int = 5000):
    """Wrapper for the server thread that catches and logs fatal errors."""
    try:
        run_server(port)
    except Exception as e:
        msg = f"Server thread crashed: {e}"
        log.error(msg)
        try:
            server_state.log_event(f"Error: {msg}")
        except Exception:
            pass


def cleanup_stubs():
    mode, days = server_state.get_stub_cleanup()

    base_dir = get_fake_games_dir()

    if not base_dir.exists():
        return

    running_paths = []
    for proc in list(_running.values()):
        try:
            if isinstance(proc.args, (list, tuple)):
                running_paths.append(Path(proc.args[0]).resolve())
            else:
                running_paths.append(Path(proc.args).resolve())
        except Exception:
            pass

    now = time.time()
    for app_dir in base_dir.iterdir():
        if not app_dir.is_dir():
            continue

        is_running = False
        for p in running_paths:
            if app_dir.resolve() in p.parents:
                is_running = True
                break

        if is_running:
            continue

        should_delete = False
        if mode == "always":
            should_delete = True
        elif mode == "days":
            try:
                mtime = app_dir.stat().st_mtime
                age_days = (now - mtime) / 86400.0
                if age_days >= days:
                    should_delete = True
            except Exception:
                pass

        if should_delete:
            try:
                shutil.rmtree(app_dir)
                log.info(f"Cleaned up stub directory: {app_dir.name}")
                if server_state.should_log("stubs"):
                    server_state.log_event(f"Cleaned up stub: {app_dir.name}")
            except Exception as e:
                log.error(f"Failed to clean up {app_dir.name}: {e}")


@app.route("/run", methods=["POST"])
def run():
    log.info("[/run] DEBUG TEST")
    body = request.get_json(silent=True) or {}
    app_id = body.get("id")
    quest_obj = body.get("quest")
    user_id = body.get("userId")
    force_exe = body.get("forceExe")

    quest_name = ""
    if quest_obj and isinstance(quest_obj, dict):
        cfg = quest_obj.get("config") or {}
        msgs = cfg.get("messages") or {}
        quest_name = msgs.get("questName") or msgs.get("gameTitle") or ""

    log.info(f"[/run] app_id={app_id}, user_id={user_id}, force_exe={force_exe}, quest={quest_name!r}")
    server_state.log_event(f"Run request: app={app_id}, quest={quest_name or 'none'}", user_id)

    if not app_id:
        msg = "Missing id in /run request"
        log.error(msg)
        server_state.log_event(f"Error: {msg}", user_id)
        return jsonify({"error": "missing id"}), 400

    app_data = find_app(str(app_id))
    if not app_data:
        # Try multiple locations for the app name (Discord removed config.application)
        cfg = quest_obj.get("config", {}) if quest_obj else {}
        app_name = (cfg.get("application", {}) or {}).get("name")
        if not app_name:
            # New Discord format: app info lives inside taskConfigV2
            tasks = (cfg.get("taskConfigV2", {}) or {}).get("tasks", {})
            for task_key in ["PLAY_ON_DESKTOP", "WATCH_VIDEO"]:
                task_apps = (tasks.get(task_key, {}) or {}).get("applications", [])
                if task_apps and isinstance(task_apps, list) and len(task_apps) > 0:
                    app_name = task_apps[0].get("name")
                    if app_name:
                        break
        if not app_name:
            app_name = (cfg.get("messages", {}) or {}).get("gameTitle")
        if app_name:
            app_data = {"id": str(app_id), "name": app_name, "executables": []}
            msg = f"App ID {app_id} not in public detectable list, using quest payload name '{app_name}'"
            log.info(msg)
            server_state.log_event(f"Warning: {msg}", user_id)
        else:
            msg = f"App ID {app_id} not found in public detectable list"
            log.warning(msg)
            server_state.log_event(f"Error: {msg}", user_id)
            return jsonify({"error": "app not found"}), 404

    log.info(f"Discord executables: {app_data.get('executables', [])}" )

    try:
        exe_path = ensure_executable(app_data, user_id, force_exe)
    except (FileNotFoundError, ValueError) as e:
        return jsonify({"error": str(e)}), 400

    if not exe_path:
        name = sanitize(app_data["name"])
        executables = app_data.get("executables", [])
        if executables and isinstance(executables[0], dict) and "name" in executables[0]:
            fallback_exe = executables[0]["name"]
        else:
            fallback_exe = f"{name}.exe"

        fallback_exe = sanitize(fallback_exe.replace(">", ""))
        if not fallback_exe.lower().endswith(".exe"):
            fallback_exe += ".exe"

        msg = f"No suitable executable for {name} (requires_confirmation)"
        log.warning(msg)
        server_state.log_event(msg, user_id)
        return jsonify({
            "error": "no suitable executable",
            "requires_confirmation": True,
            "fallback_exe": fallback_exe
        }), 400

    if str(app_id) in _running and _running[str(app_id)].poll() is None:
        log.info(f"App {app_id} is already running")
        quest_id = quest_obj.get("id") if quest_obj else None
        if quest_id:
            server_state.add_running_quest(quest_id, quest_obj, str(app_id), "running", 0, user_id=user_id)
        server_state.set_active_quest(quest_id, quest_obj, "running", 0)
        return jsonify({"status": "launched", "name": app_data["name"], "exe": exe_path.name})

    if not server_state.is_multi_stub_mode():
        _kill_all_running()
        server_state.clear_running_quests()

    try:
        proc = launch_exe(exe_path.absolute())
    except Exception as e:
        msg = f"Failed to launch executable: {e}"
        log.error(msg)
        server_state.log_event(f"Error: {msg}", user_id)
        return jsonify({"error": msg}), 500

    _running[str(app_id)] = proc

    quest_id = quest_obj.get("id") if quest_obj else None
    if quest_id:
        server_state.add_running_quest(quest_id, quest_obj, str(app_id), "running", 0, user_id=user_id)
    server_state.set_active_quest(quest_id, quest_obj, "running", 0)
    if not server_state.is_multi_stub_mode():
        server_state.set_auto_complete_enabled(True)

    msg = f"Launched {app_data['name']} (quest {quest_id})"
    log.info(msg)
    server_state.log_event(msg, user_id)

    # The stub's file name is what the plugin checks Discord's detectables list for.
    return jsonify({"status": "launched", "name": app_data["name"], "exe": exe_path.name})


def get_quest_app_id(quest: dict) -> str | None:
    if not quest or not isinstance(quest, dict):
        return None
    cfg = quest.get("config") or {}
    app_obj = cfg.get("application") or {}
    if app_obj.get("id"):
        return str(app_obj["id"])
    if quest.get("resolvedAppId"):
        return str(quest["resolvedAppId"])
    tasks = (cfg.get("taskConfigV2") or {}).get("tasks") or {}
    for task_key in ["PLAY_ON_DESKTOP", "STREAM_ON_DESKTOP"]:
        task_apps = (tasks.get(task_key) or {}).get("applications") or []
        if task_apps and isinstance(task_apps, list) and len(task_apps) > 0:
            app_id = task_apps[0].get("id")
            if app_id:
                return str(app_id)
    if quest.get("application_id"):
        return str(quest["application_id"])
    return None


def _is_quest_expired(quest: dict) -> bool:
    if not quest or not isinstance(quest, dict):
        return False
    cfg = quest.get("config") or {}
    expires_at = cfg.get("expiresAt")
    if not expires_at:
        return False
    try:
        from datetime import datetime, timezone
        expiry = datetime.fromisoformat(expires_at)
        if expiry.tzinfo is None:
            expiry = expiry.replace(tzinfo=timezone.utc)
        return datetime.now(timezone.utc) > expiry
    except Exception:
        return False


def get_queued_quests(user_id: str | None = None) -> list[dict]:
    state = server_state.get_state(user_id)
    quests = state.get("quests") or []
    skipped_ids = set(state.get("skipped_quest_ids") or [])

    eligible = []
    for q in quests:
        if not q or not isinstance(q, dict) or not q.get("id"):
            continue
        qid = str(q["id"])
        if qid in skipped_ids:
            continue
        user_status = q.get("userStatus")
        if user_status is None:
            continue
        if user_status.get("completedAt") or user_status.get("claimedAt"):
            continue
        if _is_quest_expired(q):
            continue

        cfg = q.get("config") or {}
        tasks = (cfg.get("taskConfigV2") or {}).get("tasks") or {}
        has_desktop_task = "PLAY_ON_DESKTOP" in tasks or "STREAM_ON_DESKTOP" in tasks
        app_id = get_quest_app_id(q)
        if not has_desktop_task or not app_id:
            continue

        task_key = "PLAY_ON_DESKTOP" if "PLAY_ON_DESKTOP" in tasks else "STREAM_ON_DESKTOP"
        task_obj = tasks.get(task_key) or {}
        target = task_obj.get("target") or 1
        prog_entry = (user_status.get("progress") or {}).get(task_key) or {}
        val = prog_entry.get("value", 0) if isinstance(prog_entry, dict) else 0
        pct = val / target if target > 0 else 0.0

        expires_at = cfg.get("expiresAt")
        exp_ts = float("inf")
        if expires_at:
            try:
                from datetime import datetime, timezone
                dt = datetime.fromisoformat(expires_at)
                if dt.tzinfo is None:
                    dt = dt.replace(tzinfo=timezone.utc)
                exp_ts = dt.timestamp()
            except Exception:
                pass

        eligible.append((pct, exp_ts, q))

    if not eligible:
        return []

    eligible.sort(key=lambda item: (-item[0], item[1]))
    return [item[2] for item in eligible]


@app.route("/active", methods=["POST"])
def active():
    body = request.get_json(silent=True) or {}
    quest_id = body.get("questId")
    quest_obj = body.get("quest")
    status_data = body.get("statusData") or {}

    status_type = status_data.get("type")
    ends_at = status_data.get("endsAt", 0)

    server_state.set_active_quest(quest_id, quest_obj, status_type, ends_at)
    return jsonify({"status": "ok"})


@app.route("/detectable", methods=["GET"])
def detectable():
    data = get_detectable()
    return jsonify({"count": len(data), "apps": [{"id": a["id"], "name": a["name"]} for a in data]})


@app.route("/app_exe/<app_id>", methods=["GET"])
def app_exe(app_id: str):
    app_data = find_app(str(app_id))
    if not app_data:
        return jsonify({"error": "app not found"}), 404
    executables = app_data.get("executables", [])
    systems = ("linux", "win32") if sys.platform.startswith("linux") else ("win32",)
    exe_info = next((e for s in systems for e in executables if e.get("os") == s), None)
    exe_name = exe_info.get("name") if exe_info else None
    if exe_name:
        exe_name = exe_name.replace(">", "")
    return jsonify({"id": str(app_id), "name": app_data.get("name"), "exe": exe_name})


@app.route("/stop", methods=["POST"])
def stop():
    body = request.get_json(silent=True) or {}
    user_id = body.get("userId") if body else None
    pause_auto_complete = body.get("pauseAutoComplete", False)

    other_running = [
        e for e in server_state.get_all_running_entries()
        if user_id and e.get("user_id") not in (str(user_id), None)
    ]
    if user_id and other_running:
        for qid in list(server_state.get_running_quests(user_id).keys()):
            _stop_single_running_quest(qid, user_id)
        msg = f"Stopped games for user {user_id}"
        log.info(msg)
        server_state.log_event(msg, user_id)
        return jsonify({"status": "stopped"})

    if pause_auto_complete:
        server_state.set_auto_complete_enabled(False)
    server_state.set_multi_stub_mode(False)
    _kill_all_running()
    server_state.clear_running_quests()
    server_state.set_active_quest(None, None, None, 0)
    cleanup_stubs()

    msg = "All games stopped"
    log.info(msg)
    server_state.log_event(msg, user_id)

    return jsonify({"status": "stopped"})


@app.route("/start", methods=["POST"])
def start():
    body = request.get_json(silent=True) or {}
    user_id = (body.get("userId") if body else None) or server_state.get_selected_user_id()

    server_state.set_multi_stub_mode(False)
    server_state.set_auto_complete_enabled(True)
    msg = "Auto complete started"
    log.info(msg)
    server_state.log_event(msg, user_id)

    # Work down the queue until one quest actually launches. A quest whose app
    # has no usable executable (e.g. verified through Steam) is skipped so it
    # doesn't block the rest of the queue.
    launched = False
    for first_quest in get_queued_quests(user_id):
        app_id = get_quest_app_id(first_quest)
        if not app_id:
            continue
        app_data = _resolve_app_data(app_id, first_quest)
        if not app_data:
            continue

        try:
            exe_path = ensure_executable(app_data, user_id)
            if not exe_path:
                server_state.log_event(f"No launchable executable for {server_state._get_quest_name(first_quest)} - trying next quest", user_id)
                continue
            _kill_all_running()
            server_state.clear_running_quests()
            proc = launch_exe(exe_path.absolute())
            _running[str(app_id)] = proc
            qid = first_quest.get("id")
            server_state.add_running_quest(qid, first_quest, str(app_id), "running", 0, user_id=user_id)
            server_state.set_active_quest(qid, first_quest, "running", 0)
            server_state.log_event(f"Started quest: {server_state._get_quest_name(first_quest)}", user_id)
            launched = True
            break
        except Exception as e:
            log.error(f"Failed to launch quest {server_state._get_quest_name(first_quest)}: {e}")
            continue

    if not launched:
        server_state.log_event("No launchable game quest found", user_id)

    return jsonify({"status": "started"})


def _stop_single_running_quest(quest_id: str, user_id: str | None = None):
    running_map = server_state.get_running_quests(user_id)
    info = running_map.get(str(quest_id))
    server_state.remove_running_quest(str(quest_id), user_id=user_id)

    if info and info.get("app_id"):
        app_id = str(info["app_id"])
        still_used = any(
            q_info.get("app_id") == app_id
            for q_info in server_state.get_all_running_entries()
        )
        if not still_used:
            _kill_app(app_id)
            cleanup_stubs()

    remaining_all = server_state.get_all_running_entries()
    active_id, _ = server_state.get_active_quest()
    if not remaining_all:
        server_state.set_multi_stub_mode(False)
        server_state.set_active_quest(None, None, None, 0)
    elif active_id == quest_id:
        next_info = remaining_all[0]
        server_state.set_active_quest(next_info["quest_id"], next_info.get("quest"), "running", 0)


@app.route("/start_quest", methods=["POST"])
def start_quest():
    body = request.get_json(silent=True) or {}
    quest_id = body.get("questId")
    user_id = body.get("userId") or server_state.get_selected_user_id()
    parallel = bool(body.get("parallel", False))

    if not quest_id:
        return jsonify({"error": "missing questId"}), 400

    state = server_state.get_state(user_id)
    quests = state.get("quests") or []
    quest_obj = next((q for q in quests if q and isinstance(q, dict) and str(q.get("id")) == str(quest_id)), None)
    if not quest_obj:
        return jsonify({"error": "quest not found"}), 404

    app_id = get_quest_app_id(quest_obj)
    if not app_id:
        return jsonify({"error": "quest has no app id"}), 400

    app_data = _resolve_app_data(app_id, quest_obj)
    if not app_data:
        return jsonify({"error": "app not found"}), 404

    try:
        exe_path = ensure_executable(app_data, user_id)
    except (FileNotFoundError, ValueError) as e:
        return jsonify({"error": str(e)}), 400

    if not exe_path:
        return jsonify({"error": "no suitable executable"}), 400

    _prune_dead_running()

    if parallel:
        server_state.set_multi_stub_mode(True)
        server_state.set_auto_complete_enabled(False)
    else:
        server_state.set_multi_stub_mode(False)
        _kill_all_running()
        server_state.clear_running_quests()
        server_state.set_priority_quest(str(quest_id), user_id=user_id)
        server_state.set_auto_complete_enabled(True)

    if str(app_id) not in _running or _running[str(app_id)].poll() is not None:
        try:
            proc = launch_exe(exe_path.absolute())
            _running[str(app_id)] = proc
        except Exception as e:
            msg = f"Failed to launch executable: {e}"
            log.error(msg)
            server_state.log_event(f"Error: {msg}", user_id)
            return jsonify({"error": msg}), 500

    server_state.add_running_quest(str(quest_id), quest_obj, str(app_id), "running", 0, user_id=user_id)
    server_state.set_active_quest(str(quest_id), quest_obj, "running", 0)

    qname = server_state._get_quest_name(quest_obj)
    mode_label = "in parallel" if parallel else "now"
    server_state.log_event(f"Started quest {mode_label}: {qname}", user_id)

    return jsonify({"status": "launched", "questId": str(quest_id), "appId": str(app_id), "parallel": parallel})


@app.route("/stop_quest", methods=["POST"])
def stop_quest():
    body = request.get_json(silent=True) or {}
    quest_id = body.get("questId")
    user_id = body.get("userId") or server_state.get_selected_user_id()
    if not quest_id:
        return jsonify({"error": "missing questId"}), 400

    _stop_single_running_quest(str(quest_id), user_id)
    server_state.log_event(f"Stopped stub for quest {quest_id}", user_id)
    return jsonify({"status": "stopped", "questId": str(quest_id)})


@app.route("/skip", methods=["POST"])
def skip():
    body = request.get_json(silent=True) or {}
    user_id = body.get("userId") if body else None
    quest_id = body.get("questId")

    if quest_id:
        server_state.add_skipped_quest(quest_id)
        active_id, _ = server_state.get_active_quest()
        if active_id == quest_id or str(quest_id) in server_state.get_running_quests():
            _stop_single_running_quest(str(quest_id), user_id)
        msg = f"Quest skipped: {quest_id}"
        log.info(msg)
        server_state.log_event(msg, user_id)
        return jsonify({"status": "skipped", "questId": quest_id})
    return jsonify({"error": "missing questId"}), 400


@app.route("/unskip", methods=["POST"])
def unskip():
    body = request.get_json(silent=True) or {}
    user_id = body.get("userId") if body else None
    quest_id = body.get("questId")

    if quest_id:
        server_state.remove_skipped_quest(quest_id)
        msg = f"Quest unskipped: {quest_id}"
        log.info(msg)
        server_state.log_event(msg, user_id)
        return jsonify({"status": "unskipped", "questId": quest_id})
    return jsonify({"error": "missing questId"}), 400


@app.route("/reset", methods=["POST"])
def reset():
    body = request.get_json(silent=True) or {}
    user_id = body.get("userId") if body else None

    _kill_all_running()
    server_state.clear_running_quests()
    server_state.set_multi_stub_mode(False)
    server_state.set_active_quest(None, None, None, 0)
    server_state.set_skipped_quests([])
    cleanup_stubs()

    msg = "Server state reset by plugin"
    log.info(msg)
    server_state.log_event(msg, user_id)

    return jsonify({"status": "reset"})


@app.route("/stats", methods=["GET"])
def get_stats():
    user_id = request.args.get("userId") or server_state.get_selected_user_id() or ""
    scope = request.args.get("scope", "account")
    if not user_id:
        return jsonify({"error": "No Discord userId provided"}), 400
    result = stats_manager.build_signed_stats_token(user_id=user_id, scope=scope)
    return jsonify(result)


@app.route("/assist", methods=["POST"])
def assist():
    body = request.get_json(silent=True) or {}
    quest_id = body.get("questId")
    user_id = body.get("userId")
    if quest_id:
        server_state.mark_quest_assisted(quest_id, user_id=user_id)
    return jsonify({"status": "ok", "questId": quest_id})


@app.route("/heartbeat", methods=["POST"])
def heartbeat():
    body = request.get_json(silent=True) or {}
    quests = body.get("quests", [])
    user_id = body.get("userId", "unknown")
    username = body.get("username", "Unknown User")
    avatar = body.get("avatar")
    client = str(body.get("client") or "vencord").strip().lower()

    if not isinstance(quests, list):
        return jsonify({"error": "quests must be an array"}), 400

    stand_down = server_state.record_client_heartbeat(user_id, client)
    if stand_down:
        return jsonify({
            "status": "ok",
            "count": len(quests),
            "stand_down": True,
            "auto_complete_enabled": False,
            "skipped_quest_ids": server_state.get_skipped_quests(),
            "multi_stub_mode": server_state.is_multi_stub_mode(),
            "running_quest_ids": list(server_state.get_running_quests(user_id).keys()),
            "priority_quest_id": None,
            "priority_seq": 0,
        })

    skipped_from_plugin = body.get("skippedQuests")
    if skipped_from_plugin is not None and isinstance(skipped_from_plugin, list):
        server_state.set_skipped_quests(skipped_from_plugin)

    assisted_from_plugin = body.get("assistedQuestIds")
    if assisted_from_plugin and isinstance(assisted_from_plugin, list):
        for aq_id in assisted_from_plugin:
            server_state.mark_quest_assisted(aq_id, user_id=user_id, username=username)

    plugin_version = body.get("pluginVersion") or body.get("plugin_version")
    server_state.set_quests(user_id, username, avatar, quests, plugin_version=plugin_version)
    server_state.record_client_heartbeat(user_id, client)

    _prune_dead_running()
    running_map = server_state.get_running_quests(user_id)
    if running_map:
        quests_by_id = {str(q.get("id")): q for q in quests if q and isinstance(q, dict) and q.get("id")}
        for r_qid in list(running_map.keys()):
            q_obj = quests_by_id.get(r_qid)
            if q_obj and (q_obj.get("userStatus") or {}).get("completedAt"):
                _stop_single_running_quest(r_qid, user_id)
                server_state.log_event(f"Completed & stopped stub: {server_state._get_quest_name(q_obj)}", user_id)

    log.info(f"Heartbeat from \033[96m{username} ({user_id}) [{client}]\033[0m: {len(quests)} quests")

    if server_state.should_log("heartbeats"):
        server_state.log_event(f"Heartbeat synchronized [{client}] ({len(quests)} quests active/queued)", user_id)

    selected_uid = server_state.get_selected_user_id()
    is_active_user = (not selected_uid) or (str(user_id) == str(selected_uid))
    effective_auto = server_state.is_auto_complete_enabled() if is_active_user else False
    priority_qid, priority_seq = server_state.get_priority_quest(user_id)
    return jsonify({
        "status": "ok",
        "count": len(quests),
        "stand_down": False,
        "auto_complete_enabled": effective_auto,
        "skipped_quest_ids": server_state.get_skipped_quests(),
        "multi_stub_mode": server_state.is_multi_stub_mode(),
        "running_quest_ids": list(server_state.get_running_quests(user_id).keys()),
        "priority_quest_id": priority_qid,
        "priority_seq": priority_seq,
    })


@app.route("/recipes", methods=["GET", "POST"])
def recipes_route():
    if request.method == "GET":
        app_id = request.args.get("applicationId")
        return jsonify({"ok": True, "recipes": recipe_store.list_recipes(app_id)})
    body = request.get_json(silent=True) or {}
    recipe_data = body.get("recipe", body)
    result = recipe_store.save_recipe(recipe_data)
    status = 200 if result.get("ok") else 400
    return jsonify(result), status


@app.route("/recipes/<path:identifier>", methods=["GET", "DELETE"])
def recipe_item_route(identifier: str):
    if request.method == "GET":
        result = recipe_store.load_recipe(identifier)
        return jsonify(result), (200 if result.get("ok") else 404)
    result = recipe_store.delete_recipe(identifier)
    return jsonify(result), (200 if result.get("ok") else 404)


@app.route("/fetch_attachment", methods=["POST"])
def fetch_attachment_route():
    body = request.get_json(silent=True) or {}
    url = body.get("url")
    if not url:
        return jsonify({"ok": False, "status": 0, "error": "Missing url"}), 400
    result = recipe_store.fetch_attachment_text(str(url))
    return jsonify(result), (200 if result.get("ok") else 400)


@app.route("/experiences/script", methods=["POST", "DELETE"])
def experiences_script_route():
    if request.method == "DELETE":
        webview_cdp.manager.clear_script()
        return jsonify({"ok": True})
    body = request.get_json(silent=True) or {}
    script = body.get("script")
    cdp_port = body.get("cdpPort")
    if not isinstance(script, str) or not script.strip():
        return jsonify({"ok": False, "error": "Missing script"}), 400
    status = webview_cdp.manager.set_script(script, cdp_port=cdp_port)
    return jsonify({"ok": True, **status})


@app.route("/experiences/message", methods=["POST"])
def experiences_message_route():
    body = request.get_json(silent=True) or {}
    payload = body.get("payload")
    if not isinstance(payload, dict):
        return jsonify({"ok": False, "error": "Missing payload object"}), 400
    result = webview_cdp.manager.post_message(payload)
    return jsonify(result)


@app.route("/experiences/events", methods=["GET"])
def experiences_events_route():
    try:
        cursor = int(request.args.get("cursor", 0))
    except ValueError:
        cursor = 0
    events, new_cursor = webview_cdp.manager.get_events(cursor)
    return jsonify({"ok": True, "events": events, "cursor": new_cursor})


@app.route("/experiences/status", methods=["GET"])
def experiences_status_route():
    return jsonify({"ok": True, **webview_cdp.manager.get_status()})


@app.route("/users", methods=["GET"])
def users():
    return jsonify(server_state.get_users())


@app.route("/select_user", methods=["POST"])
def select_user():
    body = request.get_json(silent=True) or {}
    user_id = body.get("userId")
    server_state.set_selected_user(user_id)
    return jsonify({"status": "ok", "selectedUserId": user_id})


@app.route("/status", methods=["GET"])
def status():
    user_id = request.args.get("userId")
    return jsonify(server_state.get_state(user_id))


@app.route("/log", methods=["GET"])
def get_log():
    try:
        cursor = int(request.args.get("cursor", 0))
    except ValueError:
        cursor = 0
    entries, new_cursor = server_state.get_log_since(cursor)
    return jsonify({"entries": entries, "cursor": new_cursor})


def _watchdog_loop():
    interval = 15.0
    while True:
        time.sleep(interval)
        try:
            for app_id, proc in list(_running.items()):
                if proc.poll() is not None:
                    log.info(f"Stub process for app {app_id} (pid {proc.pid}) exited")
                    del _running[app_id]
                    server_state.set_auto_complete_enabled(False)
                    server_state.set_active_quest(None, None, None, 0)
                    server_state.log_event("Stub manually closed - auto complete paused")

            server_state.tick_heartbeat_watchdog()
            cleanup_stubs()
        except Exception as e:
            log.error(f"Watchdog error: {e}")
            server_state.log_event(f"Error: Watchdog crashed: {e}")


def _is_port_free(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("", port))
            return True
        except OSError:
            return False


def _find_free_port(start: int = 5000, end: int | None = None) -> int | None:
    if end is None:
        end = start + 50
    for port in range(start, end + 1):
        if _is_port_free(port):
            return port
    return None


def run_server(port: int = 5000):
    watchdog = threading.Thread(target=_watchdog_loop, daemon=True)
    watchdog.start()

    actual_port = port
    if not _is_port_free(port):
        free = _find_free_port(port + 1)
        if free is not None:
            log.warning(f"Port {port} is in use, falling back to port {free}")
            server_state.log_event(f"Port {port} in use - using port {free} instead")
            actual_port = free
        else:
            msg = f"Port {port} is in use and no free port found in range {port}-{port + 50}"
            log.error(msg)
            server_state.log_event(f"Error: {msg}")
            return

    server_state.set_server_port(actual_port)
    log.info(f"Starting server on port {actual_port}...")
    server_state.log_event(f"Server started on port {actual_port}")
    try:
        app.run(port=actual_port, debug=False, use_reloader=False)
    except OSError as e:
        msg = f"Server failed to start on port {actual_port}: {e}"
        log.error(msg)
        server_state.log_event(f"Error: {msg}")
    except Exception as e:
        msg = f"Server error: {e}"
        log.error(msg)
        server_state.log_event(f"Error: {msg}")


def get_configured_port() -> int:
    if len(sys.argv) > 1:
        try:
            return int(sys.argv[1])
        except ValueError:
            pass
    if PREFS_FILE.exists():
        try:
            import json
            with open(PREFS_FILE, "r") as f:
                data = json.load(f)
                val = data.get("server_port")
                if val is not None:
                    return int(val)
        except Exception:
            pass
    return 5000


if __name__ == "__main__":
    if not ensure_single_instance():
        log.warning("Another instance of Adventurer is already running.")
        if sys.platform == "win32":
            try:
                import ctypes
                ctypes.windll.user32.MessageBoxW(
                    0,
                    "Adventurer is already running.",
                    "Adventurer",
                    0x30
                )
            except Exception:
                pass
        sys.exit(0)

    port = get_configured_port()

    t = threading.Thread(target=_run_server_thread, args=(port,), daemon=True)
    t.start()

    from gui import run_gui

    run_gui()
