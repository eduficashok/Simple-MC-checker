"""MCT local server.

Serves the web app and the coding API on this computer only (127.0.0.1).
Run:  python server.py --open
"""
from __future__ import annotations

import argparse
import base64
import binascii
import io
import json
import mimetypes
import os
import threading
import time
import webbrowser
import xml.etree.ElementTree as ET
import zipfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
ENV_FILE = ROOT / ".env"

MAX_BODY = 32 * 1024 * 1024          # request body cap
MAX_UPLOAD = 20 * 1024 * 1024        # decoded size of all attached files
MAX_DOCX_XML = 20 * 1024 * 1024
KEY_NAME = "ANTHROPIC_API_KEY"


def load_env() -> None:
    """Read KEY=VALUE lines from .env without overriding the real environment."""
    if not ENV_FILE.exists():
        return
    for raw in ENV_FILE.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        name, value = line.split("=", 1)
        name, value = name.strip(), value.strip().strip('"').strip("'")
        if name and value and name not in os.environ:
            os.environ[name] = value


def save_key(key: str) -> None:
    """Store the API key in .env, keeping any other settings in the file."""
    lines = ENV_FILE.read_text(encoding="utf-8").splitlines() if ENV_FILE.exists() else []
    kept = [line for line in lines if not line.strip().startswith(KEY_NAME + "=")]
    kept.append(f"{KEY_NAME}={key}")
    ENV_FILE.write_text("\n".join(kept) + "\n", encoding="utf-8")
    os.environ[KEY_NAME] = key


load_env()
import coder  # noqa: E402  (after load_env so settings in .env apply)

_W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def docx_text(raw: bytes) -> str:
    """Plain text of a Word document, one line per paragraph."""
    with zipfile.ZipFile(io.BytesIO(raw)) as archive:
        info = archive.getinfo("word/document.xml")
        if info.file_size > MAX_DOCX_XML:
            raise ValueError("document too large")
        root = ET.fromstring(archive.read(info))
    lines: list[str] = []
    for paragraph in root.iter(_W + "p"):
        parts: list[str] = []
        for node in paragraph.iter():
            if node.tag == _W + "t":
                parts.append(node.text or "")
            elif node.tag == _W + "tab":
                parts.append("\t")
            elif node.tag in (_W + "br", _W + "cr"):
                parts.append("\n")
        lines.append("".join(parts))
    return "\n".join(lines).strip()


class Handler(BaseHTTPRequestHandler):
    server_version = "MCT"
    port = 8765

    # ---- helpers -------------------------------------------------------
    def _is_local(self) -> bool:
        """Refuse requests that did not come from this app's own page."""
        allowed = {f"127.0.0.1:{self.port}", f"localhost:{self.port}"}
        if (self.headers.get("Host") or "").lower() not in allowed:
            return False
        origin = self.headers.get("Origin")
        return not origin or origin.lower() in {f"http://{host}" for host in allowed}

    def _json(self, status: int, body: dict) -> None:
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def _body(self) -> dict | None:
        """Parsed JSON body, or None after an error response has been sent."""
        if "application/json" not in (self.headers.get("Content-Type") or "").lower():
            self._json(415, {"error": "Send JSON."})
            return None
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            self._json(400, {"error": "The request was empty."})
            return None
        if length > MAX_BODY:
            self._json(413, {"error": "The files are too large. Keep the total under 20 MB.", "code": "too_large"})
            return None
        try:
            body = json.loads(self.rfile.read(length))
        except ValueError:
            self._json(400, {"error": "The request could not be read."})
            return None
        if not isinstance(body, dict):
            self._json(400, {"error": "The request could not be read."})
            return None
        return body

    # ---- routes --------------------------------------------------------
    def do_GET(self) -> None:  # noqa: N802
        if not self._is_local():
            self.send_error(403)
            return
        path = urlparse(self.path).path
        if path == "/api/status":
            self._json(200, {"has_key": coder.has_credentials(), "model": coder.model_id()})
            return
        self._static(path)

    def do_POST(self) -> None:  # noqa: N802
        if not self._is_local():
            self.send_error(403)
            return
        path = urlparse(self.path).path
        routes = {"/api/key": self._post_key, "/api/extract": self._post_extract, "/api/code": self._post_code}
        route = routes.get(path)
        if route is None:
            self.send_error(404)
            return
        body = self._body()
        if body is not None:
            route(body)

    def _static(self, path: str) -> None:
        rel = unquote(path).lstrip("/") or "index.html"
        target = (WEB / rel).resolve()
        if WEB not in target.parents or not target.is_file():
            self.send_error(404)
            return
        data = target.read_bytes()
        kind = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        if kind.startswith("text/") or kind in ("application/javascript", "application/json"):
            kind += "; charset=utf-8"
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def _post_key(self, body: dict) -> None:
        key = str(body.get("key") or "").strip()
        if not (20 <= len(key) <= 400) or any(ch.isspace() for ch in key):
            self._json(400, {"error": "That does not look like an API key. Paste the whole key, with no spaces."})
            return
        state, message = coder.check_key(key)
        if state == "rejected":
            self._json(400, {"error": message})
            return
        save_key(key)
        self._json(200, {"saved": True, "verified": state == "ok", "message": message})

    def _post_extract(self, body: dict) -> None:
        try:
            raw = base64.b64decode(str(body.get("data") or ""), validate=True)
            text = docx_text(raw)
        except (binascii.Error, ValueError, KeyError, zipfile.BadZipFile, ET.ParseError):
            self._json(400, {"error": "This Word file could not be read. Save it as .docx or PDF and add it again."})
            return
        if not text:
            self._json(400, {"error": "No text was found in this Word file. If it holds scanned pages, save it as PDF."})
            return
        self._json(200, {"text": text})

    def _post_code(self, body: dict) -> None:
        if not coder.has_credentials():
            self._json(401, {"error": "Add an Anthropic API key to scan reports.", "code": "no_key"})
            return
        size = sum(len(str(item.get("data") or "")) * 3 // 4 for item in body.get("files") or [] if isinstance(item, dict))
        if size > MAX_UPLOAD:
            self._json(413, {"error": "The files are too large. Keep the total under 20 MB.", "code": "too_large"})
            return

        events = coder.code_report(body)
        try:
            first = next(events)  # input problems surface here, before the stream opens
        except coder.CodingError as exc:
            self._json(400, {"error": exc.message, "code": exc.code})
            return

        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        last_write = 0.0

        def send(event: str, data: dict) -> None:
            nonlocal last_write
            self.wfile.write(f"event: {event}\ndata: {json.dumps(data)}\n\n".encode("utf-8"))
            self.wfile.flush()
            last_write = time.monotonic()

        try:
            send(*first)
            for event, data in events:
                if event == "tick":
                    # A small write now and then notices a closed tab, so the scan stops with it.
                    if time.monotonic() - last_write > 2:
                        send("tick", {})
                    continue
                send(event, data)
        except coder.CodingError as exc:
            try:
                send("error", {"error": exc.message, "code": exc.code})
            except OSError:
                pass
        except OSError:
            pass  # the browser went away
        except Exception as exc:  # keep the page informed instead of hanging
            print(f"Scan failed: {type(exc).__name__}: {exc}")
            try:
                send("error", {"error": "The scan stopped unexpectedly. Scan the report again.", "code": "failed"})
            except OSError:
                pass
        finally:
            events.close()


class Server(ThreadingHTTPServer):
    # Without this, Windows lets two programs listen on the same port and requests go astray.
    allow_reuse_address = False
    daemon_threads = True


def bind(port: int | None) -> Server:
    """Listen on the requested port, or on the first free one from 8765 when none was asked for."""
    candidates = [port] if port else range(8765, 8785)
    for candidate in candidates:
        try:
            return Server(("127.0.0.1", candidate), Handler)
        except OSError:
            continue
    raise SystemExit(f"Port {port} is already in use." if port else "No free port between 8765 and 8784.")


def main() -> None:
    parser = argparse.ArgumentParser(description="MCT medical coding tool")
    parser.add_argument("--port", type=int, default=int(os.environ.get("MCT_PORT") or os.environ.get("PORT") or 0))
    parser.add_argument("--open", action="store_true", help="open the app in the default browser")
    args = parser.parse_args()

    mimetypes.add_type("application/javascript", ".js")
    mimetypes.add_type("text/css", ".css")
    server = bind(args.port or None)
    Handler.port = server.server_address[1]
    url = f"http://127.0.0.1:{Handler.port}"
    print(f"MCT is running at {url}  (close this window to stop it)")
    if args.open:
        threading.Timer(0.6, webbrowser.open, args=(url,)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
