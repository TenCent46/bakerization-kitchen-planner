let runtime;

async function load() {
  const base = new URL("./", self.location.href);
  const sourceUrl = new URL("engine.json", base);
  sourceUrl.search = new URL(self.location.href).search;
  importScripts(new URL("python/pyodide.js", base).href);
  const [python, source] = await Promise.all([
    self.loadPyodide({ indexURL: new URL("python/", base).href }),
    fetch(sourceUrl, { cache: "no-cache" }).then((response) => {
      if (!response.ok) throw new Error("配置エンジンを取得できませんでした。");
      return response.json();
    }),
  ]);
  python.FS.mkdirTree("/planner/app/data");
  for (const [name, body] of Object.entries(source)) {
    python.FS.writeFile("/planner/app/" + name, body);
  }
  python.runPython("import sys\nsys.path.insert(0, '/planner')\nfrom app.browser import call");
  return python;
}

self.onmessage = async ({ data }) => {
  const { id, action, payload, pixels } = data;
  const report = (progress, message) => self.postMessage({ id, progress, message });
  try {
    const python = await (runtime ??= load());
    if (pixels) python.FS.writeFile("/tmp/planner.pgm", new Uint8Array(pixels));
    python.globals.set("planner_action", action);
    python.globals.set("planner_payload", JSON.stringify(payload));
    python.globals.set("planner_progress", report);
    const result = JSON.parse(python.runPython("call(planner_action, planner_payload, planner_progress)"));
    self.postMessage({ id, ...result });
  } catch {
    runtime = undefined;
    self.postMessage({ id, error: "ブラウザの配置エンジンを起動・実行できませんでした。ページの再読み込み後にもう一度お試しください。" });
  }
};
