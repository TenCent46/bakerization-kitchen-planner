"""Flatten an existing Next.js static export for a sandboxed HTML viewer."""
import argparse
import base64
import json
import mimetypes
import re
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("output", type=Path)
args = parser.parse_args()
site = Path(__file__).resolve().parents[1] / "out"
html = (site / "index.html").read_text()
assets = {}
for file in sorted((site / "demo").iterdir()):
    mime = mimetypes.guess_type(file)[0] or "application/octet-stream"
    assets[file.name] = f"data:{mime};base64," + base64.b64encode(file.read_bytes()).decode()

def inline_link(tag):
    value = tag[0]
    path = re.search(r'href="(/_next/[^"]+)"', value)
    if not path:
        return value
    if 'rel="stylesheet"' in value:
        return "<style>" + (site / path[1][1:]).read_text() + "</style>"
    return ""

def inline_script(tag):
    src = tag[1][1:]
    text = (site / src).read_text()
    return "<script>" + re.sub(r"</script", lambda _: r"<\/script", text, flags=re.I) + "</script>"

html = re.sub(r"<link\b[^>]*>", inline_link, html)
html = re.sub(r'<script\b[^>]*\bsrc="(/_next/[^"]+)"[^>]*></script>', inline_script, html)
html = html.replace('<image href="/demo/source.png"', '<image href="' + assets["source.png"] + '"')
asset_script = "<script>globalThis.kitchenDemoAssets=" + json.dumps(assets,separators=(",",":")) + "</script>"
html = html.replace("<head>", "<head>" + asset_script, 1)
if re.search(r'<(?:script|link)\b[^>]*(?:src|href)="/_next/', html):
    raise SystemExit("The portable file still depends on external Next.js resources.")
args.output.write_text(html)
print(args.output.stat().st_size)
