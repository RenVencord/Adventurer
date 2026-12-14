"""
webview_cdp.py
WebView2 DevTools Protocol (CDP) bridge for Discord Phoenix Experiences.

When Discord Phoenix is started with:
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9226
WebView2 exposes a local CDP HTTP/WebSocket endpoint. This module discovers
*.discordsays.com activity targets, injects Adventurer's experience overlay
scripts (with __ADVENTURER_PROFILES__ substituted from recipe_store), forwards
host->frame messages, and collects frame->host events via Runtime.addBinding.
"""

import base64
import hashlib
import json
import os
import re
import socket
import struct
import threading
import time
from collections import deque
from urllib.parse import urlparse

import requests

import recipe_store

DEFAULT_CDP_PORT = 9226
QUEST_HOST_RE = re.compile(r"(^|\.)discordsays\.com$", re.IGNORECASE)
PROFILE_PLACEHOLDER = "__ADVENTURER_PROFILES__"
HOST_BINDING_NAME = "__adventurerCdpSend"


class SimpleCdpClient:
    """Minimal synchronous RFC 6455 WebSocket client for loopback CDP endpoints."""

    def __init__(self, ws_url: str, timeout: float = 5.0):
        parsed = urlparse(ws_url)
        if parsed.scheme != "ws":
            raise ValueError(f"Unsupported WebSocket scheme: {parsed.scheme}")
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port or 80
        path = parsed.path or "/"
        if parsed.query:
            path += f"?{parsed.query}"

        self._sock = socket.create_connection((host, port), timeout=timeout)
        self._sock.settimeout(timeout)
        self._next_id = 1
        self._rx_buf = bytearray()

        key = base64.b64encode(os.urandom(16)).decode("ascii")
        handshake = (
            f"GET {path} HTTP/1.1\r\n"
            f"Host: {host}:{port}\r\n"
            f"Upgrade: websocket\r\n"
            f"Connection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\n"
            f"Sec-WebSocket-Version: 13\r\n\r\n"
        ).encode("ascii")
        self._sock.sendall(handshake)

        header_bytes = b""
        while b"\r\n\r\n" not in header_bytes:
            chunk = self._sock.recv(4096)
            if not chunk:
                raise ConnectionError("CDP WebSocket closed during handshake")
            header_bytes += chunk

        head, rest = header_bytes.split(b"\r\n\r\n", 1)
        if rest:
            self._rx_buf.extend(rest)

        status_line = head.split(b"\r\n", 1)[0].decode("ascii", errors="replace")
        if "101" not in status_line:
            raise ConnectionError(f"CDP WebSocket handshake rejected: {status_line}")

    def close(self) -> None:
        try:
            self._sock.close()
        except OSError:
            pass

    def __enter__(self):
        return self

    def __exit__(self, *args):
        self.close()

    @staticmethod
    def encode_frame(opcode: int, payload: bytes, mask_key: bytes | None = None) -> bytes:
        header = bytearray()
        header.append(0x80 | (opcode & 0x0F))
        length = len(payload)
        mask = mask_key if mask_key is not None else os.urandom(4)
        if length < 126:
            header.append(0x80 | length)
        elif length < 65536:
            header.append(0x80 | 126)
            header.extend(struct.pack("!H", length))
        else:
            header.append(0x80 | 127)
            header.extend(struct.pack("!Q", length))
        header.extend(mask)
        masked = bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        return bytes(header) + masked

    def _recv_exact(self, n: int) -> bytes:
        while len(self._rx_buf) < n:
            chunk = self._sock.recv(max(4096, n - len(self._rx_buf)))
            if not chunk:
                raise ConnectionError("CDP WebSocket closed")
            self._rx_buf.extend(chunk)
        out = bytes(self._rx_buf[:n])
        del self._rx_buf[:n]
        return out

    def recv_frame(self) -> tuple[int, bytes]:
        while True:
            b1, b2 = self._recv_exact(2)
            fin = bool(b1 & 0x80)
            opcode = b1 & 0x0F
            masked = bool(b2 & 0x80)
            length = b2 & 0x7F
            if length == 126:
                length = struct.unpack("!H", self._recv_exact(2))[0]
            elif length == 127:
                length = struct.unpack("!Q", self._recv_exact(8))[0]
            mask_key = self._recv_exact(4) if masked else None
            payload = self._recv_exact(length)
            if mask_key:
                payload = bytes(b ^ mask_key[i % 4] for i, b in enumerate(payload))

            if opcode == 0x8:  # close
                raise ConnectionError("CDP WebSocket closed by peer")
            if opcode == 0x9:  # ping -> pong
                self._sock.sendall(self.encode_frame(0xA, payload))
                continue
            if opcode == 0xA:  # pong
                continue
            if not fin:
                chunks = [payload]
                while True:
                    nb1, nb2 = self._recv_exact(2)
                    nfin = bool(nb1 & 0x80)
                    nlen = nb2 & 0x7F
                    if nlen == 126:
                        nlen = struct.unpack("!H", self._recv_exact(2))[0]
                    elif nlen == 127:
                        nlen = struct.unpack("!Q", self._recv_exact(8))[0]
                    nmask = self._recv_exact(4) if (nb2 & 0x80) else None
                    npayload = self._recv_exact(nlen)
                    if nmask:
                        npayload = bytes(b ^ nmask[i % 4] for i, b in enumerate(npayload))
                    chunks.append(npayload)
                    if nfin:
                        break
                payload = b"".join(chunks)
            return opcode, payload

    def send_text(self, text: str) -> None:
        self._sock.sendall(self.encode_frame(0x1, text.encode("utf-8")))

    def call(self, method: str, params: dict | None = None, on_event=None) -> dict:
        call_id = self._next_id
        self._next_id += 1
        msg = json.dumps({"id": call_id, "method": method, "params": params or {}})
        self.send_text(msg)
        while True:
            opcode, raw = self.recv_frame()
            if opcode != 0x1:
                continue
            data = json.loads(raw.decode("utf-8", errors="replace"))
            if "id" in data and data["id"] == call_id:
                if "error" in data:
                    raise RuntimeError(f"CDP {method} error: {data['error']}")
                return data.get("result") or {}
            if on_event and "method" in data:
                on_event(data)


def is_quest_target(target: dict) -> bool:
    if not isinstance(target, dict):
        return False
    url = str(target.get("url") or "")
    if not url:
        return False
    try:
        host = urlparse(url).hostname or ""
    except Exception:
        return False
    return bool(QUEST_HOST_RE.search(host))


def application_id_of_url(url: str) -> str | None:
    try:
        host = urlparse(url).hostname or ""
        label = host.split(".")[0]
        return label if label.isdigit() else None
    except Exception:
        return None


def prepare_script_for_url(script: str, url: str) -> str:
    if PROFILE_PLACEHOLDER not in script:
        return script
    app_id = application_id_of_url(url)
    profiles = recipe_store.list_recipes(app_id) if app_id else []
    return script.replace(PROFILE_PLACEHOLDER, json.dumps(profiles))


def build_host_bridge_shim() -> str:
    return (
        "(function(){"
        "if(window.__adventurerCdpBridgeInstalled)return;"
        "window.__adventurerCdpBridgeInstalled=true;"
        "var send=function(payload){"
        "try{"
        f"if(typeof window.{HOST_BINDING_NAME}==='function'){{"
        f"window.{HOST_BINDING_NAME}(JSON.stringify(payload));"
        "}}"
        "}catch(e){}"
        "};"
        "try{"
        "var origParentPost=window.parent&&window.parent!==window?window.parent.postMessage.bind(window.parent):null;"
        "var wrapPost=function(target){"
        "return function(msg,origin){"
        "try{"
        "if(msg&&typeof msg==='object'&&(msg.__adventurerOverlay||msg.__adventurerExperienceVolume)){"
        "send(msg);"
        "}"
        "}catch(e){}"
        "if(target){try{return target(msg,origin);}catch(e){}}"
        "};"
        "};"
        "if(origParentPost&&window.parent){"
        "try{Object.defineProperty(window.parent,'postMessage',{configurable:true,value:wrapPost(origParentPost)});}catch(e){}"
        "}"
        "}catch(e){}"
        "window.addEventListener('message',function(ev){"
        "try{"
        "var d=ev&&ev.data;"
        "if(d&&typeof d==='object'&&d.__adventurerOverlay){"
        "var t=d.type;"
        "if(t==='recorder_recipe'||t==='recorder_state'||t==='completion_status'||t==='menu_toggle'||t==='menu_run_completion'||t==='menu_request_status'){"
        "send(d);"
        "}"
        "}"
        "}catch(e){}"
        "});"
        "})();"
    )


class WebViewCdpManager:
    """Background manager that injects Adventurer scripts into Discord Phoenix WebView2 targets."""

    def __init__(self, cdp_port: int = DEFAULT_CDP_PORT):
        self._lock = threading.RLock()
        self._cdp_port = int(cdp_port)
        self._script: str | None = None
        self._script_hash: str | None = None
        self._injected: dict[str, tuple[str, str]] = {}
        self._events: deque[dict] = deque(maxlen=250)
        self._event_cursor = 0
        self._reachable = False
        self._last_targets: list[dict] = []
        self._last_error: str | None = None
        self._thread: threading.Thread | None = None
        self._stop_event = threading.Event()

    def _ensure_thread(self) -> None:
        with self._lock:
            if self._thread is not None and self._thread.is_alive():
                return
            self._stop_event.clear()
            self._thread = threading.Thread(target=self._poll_loop, daemon=True)
            self._thread.start()

    def set_script(self, script: str, cdp_port: int | None = None) -> dict:
        with self._lock:
            if cdp_port is not None:
                self._cdp_port = int(cdp_port)
            self._script = script
            self._script_hash = hashlib.sha256(script.encode("utf-8")).hexdigest()[:16]
        self._ensure_thread()
        self.sync_once()
        return self.get_status()

    def clear_script(self) -> None:
        with self._lock:
            self._script = None
            self._script_hash = None
            self._injected.clear()

    def _record_binding_event(self, payload_str: str, target_url: str) -> None:
        try:
            payload = json.loads(payload_str)
        except Exception:
            return
        if not isinstance(payload, dict):
            return
        with self._lock:
            self._events.append({
                "idx": self._event_cursor,
                "ts": time.time(),
                "url": target_url,
                "payload": payload,
            })
            self._event_cursor += 1

    def get_events(self, cursor: int = 0) -> tuple[list[dict], int]:
        with self._lock:
            items = [e for e in self._events if e["idx"] >= cursor]
            return items, self._event_cursor

    def _fetch_targets(self, port: int) -> list[dict]:
        resp = requests.get(f"http://127.0.0.1:{port}/json", timeout=1.5)
        resp.raise_for_status()
        data = resp.json()
        return data if isinstance(data, list) else []

    def _inject_target(self, target: dict, script: str, script_hash: str) -> None:
        ws_url = target.get("webSocketDebuggerUrl")
        target_id = str(target.get("id") or "")
        url = str(target.get("url") or "")
        if not ws_url or not target_id:
            return

        def on_event(evt: dict):
            if evt.get("method") == "Runtime.bindingCalled":
                params = evt.get("params") or {}
                if params.get("name") == HOST_BINDING_NAME:
                    self._record_binding_event(str(params.get("payload") or ""), url)

        full_script = build_host_bridge_shim() + "\n" + prepare_script_for_url(script, url)
        with SimpleCdpClient(ws_url, timeout=4.0) as client:
            client.call("Runtime.enable", {}, on_event=on_event)
            client.call("Runtime.addBinding", {"name": HOST_BINDING_NAME}, on_event=on_event)
            client.call(
                "Runtime.evaluate",
                {"expression": full_script, "includeCommandLineAPI": False, "returnByValue": False},
                on_event=on_event,
            )
            # Drain any immediate binding callbacks fired synchronously during injection
            try:
                client._sock.settimeout(0.15)
                while True:
                    opcode, raw = client.recv_frame()
                    if opcode == 0x1:
                        evt = json.loads(raw.decode("utf-8", errors="replace"))
                        if "method" in evt:
                            on_event(evt)
            except (OSError, ConnectionError, ValueError):
                pass

        with self._lock:
            self._injected[target_id] = (url, script_hash)

    def sync_once(self) -> None:
        with self._lock:
            port = self._cdp_port
            script = self._script
            script_hash = self._script_hash

        try:
            all_targets = self._fetch_targets(port)
            quest_targets = [t for t in all_targets if is_quest_target(t)]
            with self._lock:
                self._reachable = True
                self._last_error = None
                self._last_targets = [
                    {"id": t.get("id"), "type": t.get("type"), "url": t.get("url"), "title": t.get("title")}
                    for t in quest_targets
                ]
        except Exception as e:
            with self._lock:
                self._reachable = False
                self._last_targets = []
                self._last_error = str(e)
            return

        if not script or not script_hash:
            return

        active_ids = {str(t.get("id") or "") for t in quest_targets}
        with self._lock:
            for stale_id in [k for k in self._injected if k not in active_ids]:
                self._injected.pop(stale_id, None)

        for target in quest_targets:
            tid = str(target.get("id") or "")
            turl = str(target.get("url") or "")
            with self._lock:
                prev = self._injected.get(tid)
            if prev == (turl, script_hash):
                continue
            try:
                self._inject_target(target, script, script_hash)
            except Exception as e:
                with self._lock:
                    self._last_error = f"Inject failed ({tid}): {e}"

    def post_message(self, payload: dict) -> dict:
        with self._lock:
            port = self._cdp_port
        try:
            targets = [t for t in self._fetch_targets(port) if is_quest_target(t)]
        except Exception as e:
            return {"ok": False, "sent": 0, "error": str(e)}

        expr = f"window.postMessage({json.dumps(payload)}, '*');"
        sent = 0
        errors = []
        for t in targets:
            ws_url = t.get("webSocketDebuggerUrl")
            if not ws_url:
                continue
            try:
                with SimpleCdpClient(ws_url, timeout=3.0) as client:
                    client.call("Runtime.enable")
                    client.call("Runtime.evaluate", {"expression": expr})
                    sent += 1
            except Exception as e:
                errors.append(str(e))
        return {"ok": sent > 0 or len(targets) == 0, "sent": sent, "targets": len(targets), "errors": errors}

    def get_status(self) -> dict:
        with self._lock:
            return {
                "cdp_port": self._cdp_port,
                "reachable": self._reachable,
                "target_count": len(self._last_targets),
                "targets": list(self._last_targets),
                "has_script": self._script is not None,
                "last_error": self._last_error,
                "env_hint": f"WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port={self._cdp_port}",
            }

    def _poll_loop(self) -> None:
        while not self._stop_event.is_set():
            with self._lock:
                has_script = self._script is not None
            if has_script:
                self.sync_once()
            self._stop_event.wait(2.0)


manager = WebViewCdpManager()
