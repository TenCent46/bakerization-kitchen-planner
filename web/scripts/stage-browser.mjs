import assert from "node:assert/strict";
import { copyFile, cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const base = process.env.NEXT_PUBLIC_KITCHEN_BASE_PATH;
if (!base || base === "/") process.exit(0);

const web = fileURLToPath(new URL("../", import.meta.url));
const destination = resolve(web, "public/planner-runtime");

async function packageFiles(name, directory, files) {
  for (const [source, target = source] of files) {
    const output = resolve(destination, directory, target);
    await mkdir(dirname(output), { recursive: true });
    await cp(resolve(web, "node_modules", name, source), output, {
      recursive: true,
    });
  }
}

const modules = [
  "__init__.py",
  "browser.py",
  "reading.py",
  "geometry.py",
  "planning.py",
  "solver.py",
  "data/catalog.json",
];
const sources = await Promise.all(
  modules.map(async (name) => [
    name,
    await readFile(resolve(web, "../engine/app", name), "utf8"),
  ]),
);

for (const [name, directory, files] of [
  [
    "pdfjs-dist",
    "pdf",
    [
      ["legacy/build/pdf.mjs", "pdf.mjs"],
      ["legacy/build/pdf.worker.mjs", "pdf.worker.mjs"],
      ["cmaps"],
      ["standard_fonts"],
      ["wasm"],
      ["LICENSE"],
    ],
  ],
  [
    "pyodide",
    "python",
    [
      ["pyodide.js"],
      ["pyodide.asm.js"],
      ["pyodide.asm.wasm"],
      ["python_stdlib.zip"],
      ["pyodide-lock.json"],
      ["README.md"],
    ],
  ],
  [
    "tesseract.js",
    "ocr",
    [
      ["dist/tesseract.min.js", "tesseract.min.js"],
      ["dist/worker.min.js", "worker.min.js"],
      ["LICENSE.md", "LICENSE"],
    ],
  ],
  [
    "tesseract.js-core",
    "ocr",
    [["tesseract-core-lstm.wasm.js"], ["LICENSE", "core-LICENSE"]],
  ],
  ...["eng", "jpn"].map((language) => [
    `@tesseract.js-data/${language}`,
    "ocr",
    [[`4.0.0_best_int/${language}.traineddata.gz`, `${language}.traineddata.gz`]],
  ]),
]) {
  await packageFiles(name, directory, files);
}
await copyFile(resolve(web, "scripts/browser-worker.js"), resolve(destination, "worker.js"));
await writeFile(resolve(destination, "engine.json"), JSON.stringify(Object.fromEntries(sources)));

try {
  const { loadPyodide } = await import("pyodide");
  const python = await loadPyodide({ indexURL: resolve(web, "node_modules/pyodide") + "/" });
  python.FS.mkdirTree("/planner/app/data");
  for (const [name, body] of sources) python.FS.writeFile("/planner/app/" + name, body);
  python.runPython("import sys\nsys.path.insert(0, '/planner')\nfrom app.browser import process");
  const verified = python.runPython(`
geometry = process("geometry", {
    "width": 596, "height": 842, "geometry": {
        "boundary": [[55, 126], [535, 126], [535, 426], [55, 426]],
        "axes": {
            "x": {"a": [55, 126], "b": [535, 126], "mm": 9600},
            "y": {"a": [55, 126], "b": [55, 426], "mm": 6000},
        },
        "confirmed": True, "dimension_confirmed": True, "error_mm": 8,
        "elements": [
            {"id": "column", "kind": "column", "x": 289, "y": 145,
             "w": 20, "d": 20, "confirmed": True},
            {"id": "door", "kind": "door", "x": 72, "y": 365,
             "w": 71, "d": 61, "entrance": True, "confirmed": True},
        ],
    }
})
result = process("generate", {
    "geometry": geometry, "inputs": {"address": "", "district": "", "operation": "scratch"},
    "drawing": {"page": 1}, "today": "2026-11-26",
})
len(result["plans"]) > 0 and result["plans"][0]["scene"]["width"] == 9600
`);
  assert.equal(verified, true, "WebAssembly layout smoke test");
  console.log("Verified browser runtime and a 9,600 mm test layout");
} catch (error) {
  console.error("Browser runtime check failed:", error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
