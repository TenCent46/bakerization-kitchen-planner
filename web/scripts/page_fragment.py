"""Create the embedded, self-contained edition using the same React components."""
import argparse
import base64
import gzip
import json
import mimetypes
import re
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument("javascript", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()
web = Path(__file__).resolve().parents[1]
assets = {}
for file in sorted((web / "public" / "demo").iterdir()):
    mime = mimetypes.guess_type(file)[0] or "application/octet-stream"
    assets[file.name] = "data:" + mime + ";base64," + base64.b64encode(file.read_bytes()).decode()
asset_code = "globalThis.kitchenDemoAssets=" + json.dumps(assets, separators=(",", ":")) + ";\n"
js = (asset_code + args.javascript.read_text()).encode()
payload = base64.b64encode(gzip.compress(js, compresslevel=9, mtime=0)).decode()
style = re.sub(r"\s+"," ",(web/"app"/"style.css").read_text())
js_loader = """<script>
(async function () {
  const root = document.getElementById("bakerization-kitchen-demo");
  try {
    const bytes = Uint8Array.from(atob("__PAYLOAD__"), c => c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
    const script = document.createElement("script");
    script.textContent = await new Response(stream).text();
    root.parentNode.appendChild(script);
  } catch (_) {
    root.textContent = "このブラウザでデモを開始できませんでした。";
  }
})();
</script>""".replace("__PAYLOAD__", payload)
fragment = "<style>" + style + "</style>\n<div id=\"bakerization-kitchen-demo\">デモを読み込んでいます。</div>\n" + js_loader + "\n"
size = len(fragment.encode())
if size > 256*1024:
    raise SystemExit(f"Embed size {size} exceeds 256 KiB")
args.output.write_text(fragment)
print(f"kitchen demo embed: {size} bytes")
