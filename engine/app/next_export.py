"""Serve the checked-in application's local Next.js build on the API origin."""
import base64
import hashlib
import mimetypes
import re
from pathlib import Path

DEFAULT_CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
    "img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; "
    "base-uri 'none'; frame-ancestors 'none'"
)
SCRIPTS = re.compile(rb"<script\b([^>]*)>(.*?)</script\s*>", re.I | re.S)
ASSETS = re.compile(r"/_next/static/[a-zA-Z0-9._/-]+\.(?:js|css|woff2?)")
ROUTE_DATA = re.compile(r"/live/[a-zA-Z0-9._/-]+\.txt")


def html_policy(content):
    hashes = []
    for attrs, script in SCRIPTS.findall(content):
        if script.strip() and not re.search(rb"\bsrc\s*=", attrs, re.I):
            digest = base64.b64encode(hashlib.sha256(script).digest()).decode()
            hashes.append(f"'sha256-{digest}'")
    return DEFAULT_CSP.replace("script-src 'self'", " ".join(["script-src 'self'", *dict.fromkeys(hashes)]))


class NextExport:
    def __init__(self, directory):
        self.root = Path(directory).resolve()
        if not (self.root / "live.html").is_file() or not (self.root / "_next" / "static").is_dir():
            raise ValueError("Next.js の書き出しがありません。web で npm run build を実行してください。")

    def read(self, path):
        if path in ("/live", "/live/", "/live.html"):
            relative = "live.html"
        elif path == "/live.txt" or ASSETS.fullmatch(path) or ROUTE_DATA.fullmatch(path):
            if any(part in ("", ".", "..") for part in path[1:].split("/")):
                return None
            relative = path[1:]
        else:
            return None
        file = (self.root / relative).resolve()
        if not file.is_relative_to(self.root) or not file.is_file():
            return None
        content = file.read_bytes()
        kind = mimetypes.guess_type(file)[0] or "application/octet-stream"
        if kind.startswith("text/"):
            kind += "; charset=utf-8"
        policy = html_policy(content) if file.suffix == ".html" else DEFAULT_CSP
        return content, kind, policy
