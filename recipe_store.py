"""
recipe_store.py
Local filesystem persistence and Discord CDN attachment fetcher for .advrecipe files.
Mirrors adventurer/native.ts so both Vencord and Sunbird share ~/.adventurer/recipes/.
"""

import json
import os
import re
import threading
import time
from pathlib import Path
from urllib.parse import urlparse

import requests

ADVENTURER_RECIPES_DIR = Path.home() / ".adventurer" / "recipes"
WORKBENCH_PROFILE_DIR = Path.home() / ".vencord_workbench" / "profiles"

ALLOWED_ATTACHMENT_HOSTS = re.compile(r"^(cdn\.discordapp\.com|media\.discordapp\.net)$", re.IGNORECASE)
MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024

_write_lock = threading.Lock()


def slug(text: str) -> str:
    if not text or not isinstance(text, str):
        return "unknown"
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", text)
    cleaned = re.sub(r"\.{2,}", "_", cleaned)
    cleaned = cleaned.strip("._")
    return cleaned or "unknown"


def is_safe_path(base_dir: Path, target_path: Path) -> bool:
    try:
        resolved_base = base_dir.resolve()
        resolved_target = target_path.resolve()
        rel = resolved_target.relative_to(resolved_base)
        return str(rel) not in ("", ".")
    except (OSError, ValueError):
        return False


def _atomic_write_text(target_path: Path, content: str) -> None:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_name = f"{target_path.name}.{os.getpid()}.{threading.get_ident()}.{int(time.time() * 1000)}.tmp"
    tmp_path = target_path.with_name(tmp_name)
    try:
        tmp_path.write_text(content, encoding="utf-8")
        os.replace(tmp_path, target_path)
    except Exception:
        try:
            if tmp_path.exists():
                tmp_path.unlink()
        except OSError:
            pass
        raise


def list_recipes(application_id: str | None = None) -> list[dict]:
    dirs = [ADVENTURER_RECIPES_DIR, WORKBENCH_PROFILE_DIR]
    results: list[tuple[str, dict]] = []
    seen: set[str] = set()

    app_filter = application_id.strip() if isinstance(application_id, str) and application_id.strip() else None
    app_slug = slug(app_filter) if app_filter else None

    for directory in dirs:
        if not directory.exists() or not directory.is_dir():
            continue
        try:
            entries = sorted(os.listdir(directory))
        except OSError:
            continue
        for name in entries:
            if not name.endswith(".advrecipe") and not name.endswith(".json"):
                continue
            if app_filter:
                if not name.startswith(f"{app_filter}__") and not name.startswith(f"{app_slug}__"):
                    continue
            base_key = re.sub(r"\.(advrecipe|json)$", "", name)
            if base_key in seen:
                continue
            full_path = directory / name
            try:
                raw = full_path.read_text(encoding="utf-8")
                data = json.loads(raw)
                if isinstance(data, dict):
                    seen.add(base_key)
                    results.append((str(data.get("created") or ""), data))
            except Exception:
                continue

    results.sort(key=lambda item: item[0], reverse=True)
    return [item[1] for item in results]


def save_recipe(recipe: dict | str) -> dict:
    try:
        data = json.loads(recipe) if isinstance(recipe, str) else recipe
        if not isinstance(data, dict):
            return {"ok": False, "error": "Recipe must be an object"}
        app_id = str(data.get("application_id") or "").strip()
        scene = str(data.get("scene") or "").strip()
        if not app_id:
            return {"ok": False, "error": "Recipe missing application_id"}

        file_name = f"{slug(app_id)}__{slug(scene)}.advrecipe"
        target_path = ADVENTURER_RECIPES_DIR / file_name
        if not is_safe_path(ADVENTURER_RECIPES_DIR, target_path):
            return {"ok": False, "error": "Access denied: invalid target path"}

        json_text = json.dumps(data, indent=2)
        with _write_lock:
            _atomic_write_text(target_path, json_text)
        return {"ok": True, "path": str(target_path), "fileName": file_name}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def load_recipe(identifier_or_path: str) -> dict:
    if not identifier_or_path or not isinstance(identifier_or_path, str):
        return {"ok": False, "error": "Missing recipe identifier"}

    raw_id = identifier_or_path.strip()
    candidate = Path(raw_id)
    if candidate.is_absolute():
        if not is_safe_path(ADVENTURER_RECIPES_DIR, candidate) and not is_safe_path(WORKBENCH_PROFILE_DIR, candidate):
            return {"ok": False, "error": "Access denied: path outside allowed recipe directories"}
        target = candidate
    else:
        adv_name = raw_id if raw_id.endswith(".advrecipe") else f"{raw_id}.advrecipe"
        wb_name = raw_id if raw_id.endswith(".json") else f"{raw_id}.json"
        adv_path = ADVENTURER_RECIPES_DIR / adv_name
        wb_path = WORKBENCH_PROFILE_DIR / wb_name
        if is_safe_path(ADVENTURER_RECIPES_DIR, adv_path) and adv_path.exists():
            target = adv_path
        elif is_safe_path(WORKBENCH_PROFILE_DIR, wb_path) and wb_path.exists():
            target = wb_path
        else:
            return {"ok": False, "error": f"Recipe not found: {identifier_or_path}"}

    if not target.exists() or not target.is_file():
        return {"ok": False, "error": f"File not found: {target}"}

    try:
        data = json.loads(target.read_text(encoding="utf-8"))
        return {"ok": True, "recipe": data}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def delete_recipe(identifier_or_path: str) -> dict:
    if not identifier_or_path or not isinstance(identifier_or_path, str):
        return {"ok": False, "error": "Missing recipe identifier"}

    raw_id = identifier_or_path.strip()
    candidate = Path(raw_id)
    if candidate.is_absolute():
        target = candidate
    else:
        adv_name = raw_id if raw_id.endswith(".advrecipe") else f"{raw_id}.advrecipe"
        target = ADVENTURER_RECIPES_DIR / adv_name

    if not is_safe_path(ADVENTURER_RECIPES_DIR, target):
        return {"ok": False, "error": "Access denied: deletion restricted to ~/.adventurer/recipes/"}

    if not target.exists() or not target.is_file():
        return {"ok": False, "error": "File not found"}

    try:
        target.unlink()
        return {"ok": True}
    except Exception as e:
        return {"ok": False, "error": str(e)}


def fetch_attachment_text(url: str, redirects_left: int = 2) -> dict:
    try:
        current_url = str(url or "").strip()
        for _ in range(redirects_left + 1):
            parsed = urlparse(current_url)
            if parsed.scheme.lower() != "https" or not ALLOWED_ATTACHMENT_HOSTS.match(parsed.hostname or ""):
                return {"ok": False, "status": 0, "error": "Disallowed attachment host"}

            resp = requests.get(current_url, timeout=10, allow_redirects=False, stream=True)
            status = resp.status_code
            if 300 <= status < 400 and resp.headers.get("location"):
                loc = resp.headers["location"]
                resp.close()
                if loc.startswith("/"):
                    current_url = f"{parsed.scheme}://{parsed.netloc}{loc}"
                else:
                    current_url = loc
                continue

            chunks = []
            total = 0
            for chunk in resp.iter_content(chunk_size=65536):
                if not chunk:
                    continue
                total += len(chunk)
                if total > MAX_ATTACHMENT_BYTES:
                    resp.close()
                    return {"ok": False, "status": status, "error": "Recipe file exceeds 10MB limit"}
                chunks.append(chunk)
            text = b"".join(chunks).decode("utf-8", errors="replace")
            ok = 200 <= status < 300
            out = {"ok": ok, "status": status, "text": text}
            if not ok:
                out["error"] = f"HTTP {status}"
            return out
        return {"ok": False, "status": 0, "error": "Too many redirects"}
    except requests.Timeout:
        return {"ok": False, "status": 0, "error": "Request timed out"}
    except Exception as e:
        return {"ok": False, "status": 0, "error": str(e)}
