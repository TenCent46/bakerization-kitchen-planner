const $ = (q, base = document) => base.querySelector(q);
const app = $("#app");
const tz = new Intl.DateTimeFormat("ja-JP", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Tokyo" });
const jp = new Intl.NumberFormat("ja-JP");
const yen = (v) => (v == null ? "要見積り" : "¥" + jp.format(v));
const formatDate = (v) => (v ? tz.format(new Date(v)) : "—");
const esc = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch],
  );
const attr = esc;
const stages = {
  consultation: "事前相談用配置",
  reference: "実寸の参考配置",
  concept: "寸法未確定の概念図",
  editing_invalid: "要修正・編集検討版",
};
const status = {
  unknown: "未確認",
  unsupported: "未対応",
  consult: "個別相談",
  fix: "要修正",
  met: "資料上充足",
  na: "非該当",
};
const prices = {
  reference: "メーカー標準価格",
  quote: "正式見積価格",
  dealer: "販売店提示価格",
  used: "中古価格",
  owned: "保有済み",
  estimated: "推計",
  example: "サンプル参考額",
  unpriced: "要見積り",
};
const modes = {
  running: "処理中",
  queued: "待機中",
  needs_input: "確認待ち",
  succeeded: "完了",
  failed: "失敗",
  cancelled: "取消",
  superseded: "旧版",
};
const kinds = {
  wall: "壁",
  column: "柱",
  door: "扉・開閉域",
  window: "窓",
  stairs: "階段",
  fixed: "既存設備",
  water: "給水",
  drain: "排水",
  power: "電源",
  gas: "ガス",
  exhaust: "排気",
};
const tones = {
  oven: "#f1ceb1",
  mixer: "#e1dbef",
  proof: "#efd9a9",
  bench: "#dbe7d1",
  rack: "#e9d9df",
  pack: "#e2e9d8",
  sink: "#cde3e9",
  handwash: "#d3e6ec",
  cold: "#cbdbed",
  storage: "#ebead4",
  softener: "#e4e6d8",
};
const icon = (name) => {
  const paths = {
    box: "M3 6h18v14H3z M3 10h18 M8 6V3h8v3",
    plus: "M12 5v14M5 12h14",
    upload: "M4 16v4h16v-4M12 16V4M7 9l5-5 5 5",
    arrow: "M4 12h15m-6-6 6 6-6 6",
    back: "M20 12H5m6-6-6 6 6 6",
    file: "M6 3h8l4 4v14H6z M14 3v5h4M9 13h6m-6 4h6",
    clock: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-15v6l4 2",
    grid: "M3 3h18v18H3zM3 9h18M9 9v12",
    play: "m8 4 12 8-12 8z",
    users:
      "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M16 3a4 4 0 0 1 0 8m6 10v-2a4 4 0 0 0-3-4M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Z",
    settings: "M20 4H4v16h16ZM8 8h8m-8 4h8m-8 4h4",
    check: "m5 12 4 4L19 6",
  };
  return `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name] || paths.grid}"/></svg>`;
};
let user = null,
  projects = [],
  metadata = null,
  selected = null,
  record = null,
  model = null,
  pane = "layout",
  layoutId = null,
  equipmentId = null,
  admin = null;
let inputs = null,
  geom = null,
  geomHistory = [],
  geomFuture = [],
  geomEdit = null,
  mode = null,
  points = [],
  showOriginal = true,
  showEvidence = true,
  showRoute = true,
  showClear = false;
let positions = null,
  dirty = false,
  dragging = null,
  busy = false,
  poll = null,
  previewChange = null,
  catalogQuery = "";
let toastTimer;
function announce(text, error = false) {
  const box = $("#toast");
  box.textContent = text;
  box.className = error ? "on error" : "on";
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    box.className = "";
  }, 5600);
}
async function api(url, method = "GET", value, headers = {}) {
  const body = value instanceof File ? value : value === undefined ? undefined : JSON.stringify(value);
  const response = await fetch("/api" + url, {
    method,
    body,
    headers: body && !(value instanceof File) ? { "Content-Type": "application/json", ...headers } : headers,
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({ message: "処理に失敗しました。" }));
    const issue = new Error(error.message);
    issue.code = error.error;
    issue.status = response.status;
    throw issue;
  }
  return response.json();
}
const path = (tail = "") => "/projects/" + selected + tail;
const download = (type, id, format) => "/api" + path("/" + type + "/" + id + (format ? "/" + format : ""));
const btn = (a, label, group = "secondary", svg = "", disabled = false, data = "") =>
  `<button type="button" class="${group}" data-action="${a}" ${disabled ? "disabled" : ""} ${data}>${svg ? icon(svg) : ""}${label}</button>`;
const badge = (label, tone = "") => `<span class="tag ${tone}">${esc(label)}</span>`;
const field = (key, label, value = "", type = "text", more = "") =>
  `<label class="field"><span>${esc(label)}</span><input name="${key}" type="${type}" value="${attr(value)}" ${more}></label>`;
const selectField = (key, label, value, opts) =>
  `<label class="field"><span>${esc(label)}</span><select name="${key}">${opts.map(([val, txt]) => `<option value="${attr(val)}" ${val === value ? "selected" : ""}>${esc(txt)}</option>`).join("")}</select></label>`;
const checkbox = (key, label, checked) =>
  `<label class="check"><input name="${key}" type="checkbox" ${checked ? "checked" : ""}>${esc(label)}</label>`;
const textArea = (key, label, value = "") =>
  `<label class="field"><span>${esc(label)}</span><textarea name="${key}">${esc(value)}</textarea></label>`;
const table = (headers, rows) =>
  `<div class="tablebox"><table class="tbl"><thead><tr>${headers.map((v) => `<th scope="col">${esc(v)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((v) => `<td>${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
const content = (title, body, extra = "", id = "") =>
  `<section class="panel" ${id ? 'id="' + id + '"' : ""}><div class="panelhead"><h2>${title}</h2>${extra}</div>${body}</section>`;
const isEditor = () => record?.project.permission !== "viewer";
const current = () => record?.layouts.filter((r) => r.version === record.project.version) || [];
const activeLayout = () => record?.layouts.find((l) => l.id === layoutId);
function heading() {
  return `<header class="bar"><button type="button" class="brand" data-action="home"><img src="/mark.svg" alt=""><span><b>BAKERIZATION</b><span>KITCHEN PLANNER</span></span></button><div class="toolbar">${user ? `${user.role !== "member" ? btn("admin", "マスター管理", "textbtn", "settings") : ""}${btn("catalog", "機器カタログ", "textbtn", "box")}${btn("logout", "ログアウト", "textbtn")}` : ""}</div></header>`;
}
function login() {
  app.innerHTML =
    heading() +
    `<main class="login"><form class="panel" data-form="login"><p class="eyebrow">KITCHEN PLANNER</p><h1>厨房の設計をはじめる</h1><p class="sub">Bakerization の案件用ワークスペース</p>${field("name", "アカウント名", "", "text", 'required autocomplete="username"')}${field("password", "パスワード", "", "password", 'required autocomplete="current-password"')}<button class="btn" type="submit">ログイン ${icon("arrow")}</button></form></main>`;
}
const heroArt = `<svg viewBox="0 0 240 164" aria-hidden="true"><rect x="9" y="13" width="222" height="137" rx="14" fill="#f7f7ec" stroke="#bdcdbb"/><path d="M28 28H213V132H28V28Zm0 28H213M65 28v104m37-104v104m37-104v104m37-104v104M28 81h185M28 106h185" stroke="#d9e1d3" fill="none"/><path fill="none" stroke="#456752" stroke-width="2" d="M43 43h153v72h-28m-20 0H43z"/><rect x="55" y="51" width="34" height="20" rx="2" fill="#edcfa5" stroke="#7c765e"/><rect x="98" y="51" width="43" height="20" rx="2" fill="#d7e1ce" stroke="#6d886d"/><rect x="149" y="51" width="33" height="20" rx="2" fill="#e0d8e7" stroke="#82728f"/><rect x="54" y="86" width="27" height="21" rx="2" fill="#d0e3e3" stroke="#60848a"/><path d="M73 74v6h86v27" fill="none" stroke="#63856b" stroke-dasharray="3 3"/><path d="M151 114h17v-17m0 17a17 17 0 0 0-17-17" stroke="#7f8c73" fill="none"/></svg>`;
function home() {
  app.innerHTML =
    heading() +
    `<main class="wrap"><section class="hero"><div><p class="eyebrow">BAKERIZATION / KITCHEN PLANNER</p><h1>厨房を、図面から考える。</h1><p class="sub">物件の平面図から設備の配置・製造能力・導入費用を比較し、保健所や施工者との事前相談に使う資料を作成できます。</p><div class="buttons">${btn("new", "新規案件", "btn", "plus")}${btn("sample", "サンプルを開く", "secondary", "play")}</div></div>${heroArt}</section>
 <div class="panelhead"><h2>案件一覧</h2><small>${projects.length} 件</small></div>
 <div id="new-project"></div><div class="projectlist">${projects.map((p) => `<button class="tile" data-action="open" data-id="${p.id}"><span class="badges">${badge(p.sample ? "サンプル" : "非公開", p.sample ? "warn" : "neutral")}</span><strong>${esc(p.name)}</strong><small>${esc(p.district || "所在地未登録")} · 版 ${p.version}</small><small>${formatDate(p.updated)}</small></button>`).join("")}</div>
 ${projects.length ? "" : `<div class="panel empty"><div><img class="mark" src="/mark.svg" alt=""><h2>案件がまだありません</h2><p class="sub">新規案件を作成するか、サンプルで図面と出力を確認できます。</p></div></div>`}</main>`;
}
function jobDisplay() {
  const j = record.jobs[0];
  if (!j) return "";
  const active = ["queued", "running"].includes(j.status);
  if (!active && !["failed", "superseded", "needs_input"].includes(j.status)) return "";
  if (!active && j.kind === "extract" && record.state.reading && j.status !== "failed") return "";
  if (!active && j.version !== record.project.version) return "";
  const why = j.result?.run?.reasons || [];
  return `<div class="panel job"><div class="row"><strong>${esc(j.message)}</strong>${active && isEditor() ? btn("cancel-job", "取消", "textbtn", "", "", `data-id="${j.id}"`) : badge(modes[j.status], j.status === "failed" ? "danger" : "neutral")}</div>
 ${active ? `<progress value="${j.progress}" max="100" aria-label="処理進行状況"></progress>` : ""}
 ${why.length ? `<ul class="sub">${why.map((v) => `<li>${esc(v)}</li>`).join("")}</ul>` : ""}
 ${j.result?.run?.state === "time_limit" ? '<p class="sub">制限時間内に成立案を確認できませんでした。探索範囲内の結果です。</p>' : ""}</div>`;
}
function projectView() {
  const p = record.project,
    s = record.state,
    chosen = activeLayout(),
    active = record.jobs.some((j) => ["queued", "running"].includes(j.status) && j.version === p.version);
  app.innerHTML =
    heading() +
    `<main class="wrap"><div class="crumb">${btn("home", "案件一覧", "textbtn", "back")} <span aria-hidden="true">/</span> ${esc(p.name)}</div>
 <div class="head"><div><div class="badges">${badge(p.sample ? "サンプル · 架空店舗" : "非公開", p.sample ? "warn" : "neutral")}${badge("案件版 " + p.version, "neutral")}${chosen && chosen.version === p.version ? badge(stages[chosen.plan.stage], chosen.plan.stage === "editing_invalid" ? "danger" : "") : ""}</div><h1>${esc(p.name)}</h1><p class="sub">${esc(s.inputs.address || "所在地未登録")}${s.drawing ? " · " + esc(s.drawing.name) + " / " + s.drawing.page + " ページ" : ""}</p></div>
 <div class="buttons">${isEditor() ? btn("generate", active ? "処理中" : "配置案を生成", "btn", "play", active) : ""}</div></div>
 <nav class="tabs" aria-label="案件メニュー" role="tablist">${[
   ["inputs", "店舗・製造条件", "settings"],
   ["drawing", "図面確認", "grid"],
   ["layout", "配置と比較", "grid"],
   ["checks", "基準・費用", "check"],
   ["history", "出力・履歴", "clock"],
 ]
   .map(
     ([key, label, svg]) =>
       `<button class="tab" role="tab" aria-selected="${pane === key}" data-action="tab" data-pane="${key}">${icon(svg)}${label}</button>`,
   )
   .join("")}</nav>
 ${jobDisplay()}<div id="workspace" role="tabpanel">${pane === "inputs" ? inputsView() : pane === "drawing" ? drawingView() : pane === "checks" ? checksView() : pane === "history" ? historyView() : layoutView()}</div></main>`;
  if (pane === "layout") bindDrag();
}
function render() {
  if (!user) login();
  else if (admin) adminView();
  else if (record) projectView();
  else home();
}
function refreshView() {
  const work = $("#workspace");
  if (!work) return render();
  work.innerHTML =
    pane === "inputs"
      ? inputsView()
      : pane === "drawing"
        ? drawingView()
        : pane === "checks"
          ? checksView()
          : pane === "history"
            ? historyView()
            : layoutView();
  if (pane === "layout") bindDrag();
}
async function loadHome() {
  clearTimeout(poll);
  selected = null;
  record = null;
  admin = null;
  dirty = false;
  projects = await api("/projects");
  render();
}
async function openProject(id, to, initial = false) {
  if (selected !== id || initial) {
    selected = id;
    layoutId = null;
    equipmentId = null;
    positions = null;
    inputs = null;
    geom = null;
    geomHistory = [];
    geomFuture = [];
    mode = null;
    points = [];
    dirty = false;
    previewChange = null;
  }
  admin = null;
  if (to) pane = to;
  const oldVersion = record?.project.id === id ? record.project.version : null;
  const next = await api("/projects/" + id);
  if (selected !== id) return;
  record = next;
  if (oldVersion !== record.project.version) {
    inputs = structuredClone(record.state.inputs);
    geom = structuredClone(record.state.geometry);
    geomHistory = [];
    geomFuture = [];
    geomEdit = null;
    mode = null;
    points = [];
    if (!record.layouts.find((l) => l.id === layoutId && l.version === record.project.version)) {
      layoutId = current()[0]?.id || null;
      positions = null;
      equipmentId = null;
    }
  }
  if (!layoutId && current().length) layoutId = current()[0].id;
  if (!metadata) metadata = await api("/catalog");
  render();
  clearTimeout(poll);
  if (record.jobs.some((j) => ["queued", "running"].includes(j.status))) poll = setTimeout(() => tick(id), 1200);
}
async function tick(id) {
  if (selected !== id || admin) return;
  const next = await api("/projects/" + id).catch(() => null);
  if (!next || selected !== id) return;
  if (dirty) {
    if (next.project.version !== record.project.version)
      announce("別の操作で案件版が更新されました。保存時に競合を確認します。");
    return;
  }
  if (
    next.project.version !== record.project.version ||
    next.layouts.length !== record.layouts.length ||
    JSON.stringify(next.jobs) !== JSON.stringify(record.jobs)
  ) {
    await openProject(id);
  } else if (next.jobs.some((j) => ["queued", "running"].includes(j.status)))
    poll = setTimeout(() => tick(id), 1300);
}
function noPlan() {
  return `<div class="panel empty"><div><img class="mark" src="/mark.svg" alt=""><h2>配置案を生成</h2><p class="sub">店舗条件と原図の縦横を確認してください。未校正の状態でも工程の概念図と機器候補を表示できます。</p><div class="buttons" style="justify-content:center">${btn("tab", "店舗・製造条件", "secondary", "settings", false, 'data-pane="inputs"')}${btn("tab", "図面確認", "secondary", "grid", false, 'data-pane="drawing"')}</div></div></div>`;
}
function fp(p, e) {
  let w = e.w,
    d = e.d,
    [l, f, r, b] = e.clearance || [100, 650, 100, 100];
  switch (p.angle) {
    case 90:
      [w, d] = [d, w];
      [l, f, r, b] = [f, r, b, l];
      break;
    case 180:
      [l, f, r, b] = [r, b, l, f];
      break;
    case 270:
      [w, d] = [d, w];
      [l, f, r, b] = [b, l, f, r];
      break;
  }
  return { w, d, x: p.x, y: p.y, reserve: [p.x - l, p.y - b, w + l + r, d + f + b] };
}
function canvasPlan(plan) {
  if (!plan.scene || !plan.positions.length)
    return `<div class="conceptflow">${["保管", "仕込み", "成形", "発酵", "焼成", "放冷", "包装・販売"].map((t, i) => `${i ? "<i>→</i>" : ""}<span>${t}</span>`).join("")}</div>`;
  const s = plan.scene,
    w = s.width,
    h = s.depth;
  const pad = Math.max(w * 0.075, 600),
    scale = 1000;
  const polys = s.poly.map((p) => p.join(",")).join(" ");
  const positioning = positions || plan.positions;
  const eq = Object.fromEntries(plan.equipment.map((e) => [e.id, e]));
  const orig = record.state.reading;
  const t = s.transform;
  const canOrig = showOriginal && orig && activeLayout()?.version === record.project.version;
  return `<svg id="layout-svg" class="canvas" viewBox="${-pad} ${-pad} ${w + 2 * pad} ${h + 2 * pad}" aria-label="厨房の配置図">
 <defs><pattern id="paperGrid" width="250" height="250" patternUnits="userSpaceOnUse"><path d="M250 0H0V250" fill="none" stroke="#dee4d7" stroke-width="1" vector-effect="non-scaling-stroke"/></pattern><clipPath id="roomClip"><polygon points="${polys}"/></clipPath></defs>
 <rect x="${-pad}" y="${-pad}" width="${w + 2 * pad}" height="${h + 2 * pad}" fill="url(#paperGrid)"/>
 <polygon points="${polys}" fill="#f9faf3" stroke="#566e5e" stroke-width="2" vector-effect="non-scaling-stroke"/>
 ${canOrig ? `<image x="${-t[2]}" y="${-t[3]}" width="${t[0] * orig.width}" height="${t[1] * orig.height}" preserveAspectRatio="none" clip-path="url(#roomClip)" href="${"/api" + path("/preview?revision=" + record.project.version)}" opacity=".28"/>` : ""}
 ${s.elements
   .map((e) => {
     const point = ["water", "drain", "power", "gas", "exhaust", "window"].includes(e.kind);
     const c = e.kind === "power" ? "#b9823c" : e.kind === "exhaust" ? "#777471" : "#4d89a5";
     return point
       ? `<g><title>${esc(e.label || kinds[e.kind])}</title><circle cx="${e.x + e.w / 2}" cy="${e.y + e.d / 2}" r="72" fill="${c}" stroke="#f9faf3" stroke-width="1" vector-effect="non-scaling-stroke"/></g>`
       : `<g><title>${esc(e.label || kinds[e.kind])}</title><rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.d}" fill="${e.kind === "door" ? "#e5e8d2" : "#a7b1a5"}" fill-opacity=".76" stroke="#819182" ${e.kind === "door" ? 'stroke-dasharray="4 4"' : ""} vector-effect="non-scaling-stroke"/></g>`;
   })
   .join("")}
 ${showRoute && !positions ? plan.check.walking.segments.map((v) => `<polyline points="${v.map((p) => p.join(",")).join(" ")}" fill="none" stroke="#719467" stroke-width="1.6" stroke-dasharray="5 4" vector-effect="non-scaling-stroke"/>`).join("") : ""}
 ${positioning
   .map((p) => {
     const e = eq[p.id],
       f = fp(p, e),
       picked = p.id === equipmentId;
     return `<g class="machine" data-machine="${p.id}" style="cursor:${p.locked_position ? "default" : "grab"}" transform="translate(${p.x} ${p.y})"><title>${esc(e.label + " " + e.model)}</title>
   ${showClear || picked ? `<rect x="${f.reserve[0] - p.x}" y="${f.reserve[1] - p.y}" width="${f.reserve[2]}" height="${f.reserve[3]}" fill="none" stroke="#719181" stroke-dasharray="4 3" vector-effect="non-scaling-stroke"/>` : ""}
   <rect width="${f.w}" height="${f.d}" rx="45" fill="${tones[e.kind] || "#e4e6d9"}" stroke="${picked ? "#254b3b" : "#718574"}" stroke-width="${picked ? 2.2 : 1.1}" vector-effect="non-scaling-stroke"/>
   <text x="${f.w / 2}" y="${f.d * 0.48}" text-anchor="middle" font-size="${Math.min(148, f.w * 0.22)}" font-weight="750" fill="#233b31">${p.id}</text>
   <text x="${f.w / 2}" y="${f.d * 0.73}" text-anchor="middle" font-size="${Math.min(105, f.w / 5)}" fill="#375345">${esc(e.label.length > 5 ? e.label.slice(0, 4) : e.label)}</text></g>`;
   })
   .join("")}
 <path d="M0 ${h + pad * 0.4}h${scale}m-${scale} -65v130m${scale} -130v130" stroke="#456752" fill="none" stroke-width="1.2" vector-effect="non-scaling-stroke"/>
 <text x="0" y="${h + pad * 0.74}" font-size="${pad * 0.22}" fill="#536a5a">1 m</text>
 <text x="${w}" y="${h + pad * 0.52}" font-size="${pad * 0.21}" text-anchor="end" fill="#536a5a">${jp.format(w)} × ${jp.format(h)} mm</text></svg>`;
}
function infoBlock(plan) {
  const e = plan.estimate,
    found = plan.facility.findings.filter((r) => ["unknown", "consult", "fix", "unsupported"].includes(r.status));
  return `<aside class="insights"><section class="panel">
 <div class="panelhead"><h3>費用の概算</h3>${badge(e.total ? "見積り範囲あり" : "総額未確定", e.total ? "" : "warn")}</div>
 <small>金額が分かっている部分 · 税抜</small><strong class="stat">${yen(e.known)}</strong>
 <div class="detail-line"><span>工事等の推計</span><b class="num">${e.estimate_range[1] ? yen(e.estimate_range[0]) + " – " + yen(e.estimate_range[1]) : "未入力"}</b></div>
 <div class="detail-line"><span>要見積り</span><b>${e.unknown.length} 件</b></div>
 ${btn("tab", "費用と根拠を表示", "textbtn", "arrow", false, 'data-pane="checks"')}</section>
 <section class="panel space"><div class="panelhead"><h3>設計の確認事項</h3>${badge(found.length + " 項目", "warn")}</div>
 ${[...plan.check.violations, ...plan.check.unknown, ...plan.check.installation_unknown]
   .slice(0, 4)
   .map((t) => `<p class="snippet">${esc(t)}</p>`)
   .join("")}
 ${found
   .slice(0, 3)
   .map(
     (x) =>
       `<button class="textbtn" data-action="rule-link" data-id="${x.id}">${esc(x.label)} · ${status[x.status]}</button>`,
   )
   .join("")}</section></aside>`;
}
function layoutView() {
  const l = activeLayout();
  if (!l) return noPlan();
  const p = l.plan,
    old = l.version !== record.project.version,
    chosen = p.equipment.find((v) => v.id === equipmentId),
    spot = (positions || p.positions).find((v) => v.id === equipmentId);
  const options =
    current().length > 1
      ? `<div class="choices" aria-label="配置案の切り替え">${current()
          .slice()
          .reverse()
          .map((v) =>
            btn(
              "choose",
              esc(v.plan.title),
              "secondary" + (l.id === v.id ? " active" : ""),
              "",
              false,
              `data-id="${v.id}"`,
            ),
          )
          .join("")}</div>`
      : "";
  return `${old ? '<div class="boxnote">旧条件の配置結果です。最新の案件版で再計算してください。</div>' : ""}${options}
 <div class="layout"><aside class="panel tools-left"><div class="panelhead"><h3>機器とゾーン</h3><small>${p.equipment.length} 台</small></div>
 ${p.equipment.map((e) => `<button class="pick ${e.id === equipmentId ? "active" : ""}" data-action="machine" data-id="${e.id}"><span class="key" style="background:${tones[e.kind] || "#e2e7db"}">${e.id}</span><span><b>${esc(e.label)}</b><small>${esc(e.model)}</small></span></button>`).join("")}
 ${p.missing.length ? `<div class="boxnote">未選定 · ${esc(p.missing.join("、"))}</div>` : ""}
 </aside>
 <section class="panel diagram"><div class="panelhead"><div><h3>${esc(p.title)}</h3><small>${esc(stages[p.stage])}${p.scene ? " · " + (p.room_area ? jp.format(p.room_area) + " m²" : "多角形") : ""}</small></div><div class="buttons">
 ${p.scene ? btn("original", "原図", "secondary" + (showOriginal ? " active" : "")) + btn("route", "動線", "secondary" + (showRoute ? " active" : "")) + btn("clear", "離隔", "secondary" + (showClear ? " active" : "")) : ""}</div></div>
 ${canvasPlan(p)}
 <div class="diagramfoot"><div class="legend">${p.scene ? '<span><i class="swatch" style="background:#dbe7d1"></i>機器</span><span><i class="swatch dash"></i>操作・保守域</span><span><i class="swatch route"></i>製造動線</span>' : "<span>作業順序の概念図</span>"}</div><span>${p.check.walking.distance_m == null ? "動線距離：未確認" : "経路 " + p.check.walking.distance_m + " m / 1巡"} </span></div>
 ${
   chosen
     ? `<div class="draw-tools"><strong>${esc(chosen.model)}</strong><small>${jp.format(chosen.w)} × ${jp.format(chosen.d)} mm · ${yen(chosen.price)}</small>${chosen.source ? `<a href="${attr(chosen.source)}" target="_blank" rel="noopener" class="textbtn">メーカー資料</a>` : ""}
 ${spot && !old && isEditor() ? btn("rotate", "90°回転", "secondary", "", spot.locked_position) + btn("lock", spot.locked_position ? "固定解除" : "位置固定", "secondary") + btn("save-layout", "配置を再評価", "btn", "check", !positions) : ""}</div>
 ${spot && !old && isEditor() && !spot.locked_position ? `<form data-form="move" class="draw-tools mini-form"><label>X <input class="flat" type="number" step="1" name="x" value="${Math.round(spot.x)}" required></label><label>Y <input class="flat" type="number" step="1" name="y" value="${Math.round(spot.y)}" required></label><button class="secondary">位置を入力</button></form>` : ""}`
     : ""
 }
 ${positions ? '<div class="boxnote">編集内容は未検査です。「配置を再評価」で保存・検査します。</div>' : ""}</section>
 ${infoBlock(p)}</div>
 ${record.project.sample ? '<p class="sub space">この案件の設備寸法・価格・建物はサンプルデータです。</p>' : ""}
 <div class="grid two space">${content("製造能力", `<p class="sub">日産計画 <b>${jp.format(p.production.pieces)} 個</b></p>${p.production.stages.map((x) => `<div class="detail-line"><span>${esc(x.label)}</span><b>${x.status === "capacity" ? x.minutes + " / " + x.available + " 分" : x.status === "shortfall" ? "時間不足" : "未確認"}</b></div>`).join("")}`)}
 ${content("変更の下書き", `<form data-form="intent" class="stack">${field("intent", "変更したいこと", "", "text", 'placeholder="例：OV-06 を残したい、総予算 320万円" required')}<button class="secondary">変更をプレビュー</button></form>${previewChange ? `<div class="snippet">${esc(previewChange.text)}</div>${previewChange.apply ? btn("apply-intent", "この変更を適用", "textbtn", "check", !isEditor()) : ""}` : ""}`)}</div>`;
}
function bindDrag() {
  const canvas = $("#layout-svg");
  if (!canvas || !isEditor() || activeLayout()?.version !== record.project.version) return;
  canvas.onpointerdown = (e) => {
    const node = e.target.closest("[data-machine]");
    if (!node) return;
    equipmentId = node.dataset.machine;
    const p = (positions || activeLayout().plan.positions).find((v) => v.id === equipmentId);
    if (p.locked_position) {
      refreshView();
      return;
    }
    dragging = { id: p.id, node, start: getPoint(canvas, e), origin: [p.x, p.y], changed: false };
    canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove = (e) => {
    if (!dragging) return;
    const loc = getPoint(canvas, e);
    const x = Math.round((dragging.origin[0] + loc[0] - dragging.start[0]) / 10) * 10;
    const y = Math.round((dragging.origin[1] + loc[1] - dragging.start[1]) / 10) * 10;
    if (Math.abs(x - dragging.origin[0]) + Math.abs(y - dragging.origin[1]) < 22 && !dragging.changed) return;
    dragging.changed = true;
    dirty = true;
    positions ||= structuredClone(activeLayout().plan.positions);
    const p = positions.find((v) => v.id === dragging.id);
    [p.x, p.y] = [x, y];
    dragging.node.setAttribute("transform", `translate(${x} ${y})`);
  };
  canvas.onpointerup = canvas.onpointercancel = () => {
    if (dragging) {
      dragging = null;
      refreshView();
    }
  };
}
function getPoint(svg, event) {
  const mat = svg.getScreenCTM().inverse();
  const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(mat);
  return [Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10];
}

function inputsView() {
  const x = inputs,
    d = metadata;
  if (!x || !d) return "";
  const options = (o) => Object.entries(o);
  const address = `<div class="fields">${field("address", "店舗所在地", x.address)}${selectField(
    "district",
    "自治体",
    x.district,
    [
      ["", "未確認"],
      ["三鷹市", "東京都三鷹市"],
      ["その他", "その他"],
    ],
  )}${field("target_date", "開業予定日", x.target_date, "date")}
 ${selectField("business", "営業形態", x.business, [
   ["bread", "パン製造販売"],
   ["cafe", "飲食中心のカフェ"],
   ["shared", "共用厨房・その他"],
 ])}
 ${selectField("work_type", "工事区分", x.work_type, [
   ["new", "新規"],
   ["move", "移転"],
   ["renovation", "改修"],
 ])}
 ${selectField("operation", "製造方式", x.operation, [
   ["scratch", "原材料から製造"],
   ["frozen", "冷凍生地から製造"],
   ["bakeoff", "ベイクオフ"],
 ])}
 ${checkbox("eat_in", "イートインあり", x.eat_in)}${checkbox("prepared_food", "具材調理あり", x.prepared_food)}${checkbox("packaging", "個包装あり", x.packaging)}
 <div class="full">${textArea("menu_notes", "メニュー・提供方法・既存許可のメモ", x.menu_notes)}</div></div>`;
  const assumptions = `<div class="fields">${field("budget", "総予算・税抜（円）", x.budget, "number", 'min="0"')}${field("equipment_budget", "機器予算・税抜（円）", x.equipment_budget, "number", 'min="0"')}
 ${field("contingency", "予備費（%）", x.contingency, "number", 'min="0" max="100"')}${field("hours", "機器の利用時間（時間/日）", x.hours, "number", 'min="1" max="24"')}
 ${field("workers", "作業人数", x.workers, "number", 'min="1"')}${field("aisle", "設計上の運搬幅（mm）", x.aisle, "number", 'min="350" max="3000"')}
 ${field("ceiling", "有効天井高（mm）", x.ceiling, "number", 'min="1000" max="12000"')}${field("loading", "搬入経路・段差・梁", x.loading)}
 ${field("floor_load", "床荷重の確認資料", x.floor_load)}
 <div class="full">${checkbox("utilities_complete", "図面上の接続点は設備業者と確認済み", x.utilities_complete)}</div></div>`;
  const rows = x.products
    .map(
      (
        p,
        i,
      ) => `<details class="summary" open><summary>${esc(p.name || "新しい品目")} · ${p.qty || 0} 個 / 日</summary><div class="fields" data-product="${i}">
 ${field("p_name", "品目", p.name, "text", "required")}${field("p_qty", "個数 / 日", p.qty, "number", 'required min="1"')}
 ${field("p_grams", "生地重量（g/個）", p.grams, "number", 'required min="5"')}${field("p_per_tray", "個数 / 天板", p.per_tray, "number", 'required min="1"')}
 ${field("p_tray", "天板（幅×奥行）", p.tray, "text", 'placeholder="600×400"')}${field("p_deadline", "販売時刻", p.deadline, "time")}
 ${field("p_bake", "焼成（分/回）", p.bake, "number", 'min="1" required')}${field("p_handling", "出し入れ（分/回）", p.handling, "number", 'min="0" required')}
 ${field("p_proof", "発酵（分/回）", p.proof, "number", 'min="1" required')}${field("p_cool", "冷却（分/回）", p.cool, "number", 'min="1" required')}
 ${field("p_mix", "仕込（分/回）", p.mix, "number", 'min="1" required')}${field("p_pack", "包装（分/品目）", p.pack, "number", 'min="0" required')}${field("p_warmup", "予熱・切替（分）", p.warmup, "number", 'min="0" required')}
 <div>${btn("delete-product", "品目を削除", "textbtn", "", !isEditor(), `data-index="${i}"`)}</div></div></details>`,
    )
    .join("");
  const required = x.required
    .map((id) => {
      const m = [
        ...x.custom,
        ...d.catalog,
        ...(activeLayout()?.plan.equipment || []).map((e) => ({ ...e, id: e.variant_id })),
      ].find((e) => e.id === id);
      return `<div class="detail-line"><span>${esc(m?.model || id)}</span>${btn("unrequire", "解除", "textbtn", "", !isEditor(), `data-id="${attr(id)}"`)}</div>`;
    })
    .join("");
  const machines = x.custom
    .map(
      (
        m,
        i,
      ) => `<details class="summary"><summary>${esc(m.model || "機器を入力")} ${m.price_type === "owned" ? "· 保有済み" : ""}</summary>
 <div class="fields" data-custom="${i}">
 ${field("m_model", "メーカー・型式", m.model, "text", "required")}${selectField("m_kind", "区分", m.kind, options(d.categories))}
 ${field("m_w", "幅（mm）", m.w, "number", 'min="100" required')}${field("m_d", "奥行（mm）", m.d, "number", 'min="100" required')}${field("m_h", "高さ（mm）", m.h, "number", 'min="50"')}
 ${selectField("m_price_type", "価格種別", m.price_type, [
   ["reference", "メーカー標準価格"],
   ["owned", "保有済み"],
   ["quote", "正式見積価格"],
   ["dealer", "販売店提示価格"],
   ["used", "中古価格"],
   ["unpriced", "要見積り"],
 ])}
 ${field("m_price", "税抜（円）", m.price, "number", 'min="0"')}${field("m_expires", "価格の有効期限", m.expires, "date")}
 ${field("m_source", "仕様の参照URL", m.source, "url")}${field("m_quote_ref", "見積書番号・資料名", m.quote_ref)}
 ${field("m_clearance", "離隔（左,手前,右,背面 mm）", m.clearance?.join(",") || "")}${field("m_clearance_source", "離隔の根拠", m.clearance_source)}
 ${field("m_tray", "天板規格", m.tray)}${field("m_trays", "天板枚数", m.trays, "number", 'min="1"')}
 ${field("m_mix_min", "最小仕込（kg）", m.mix_min, "number", 'min=".1" step=".1"')}${field("m_mix_max", "最大仕込（kg）", m.mix_max, "number", 'min=".1" step=".1"')}
 ${field("m_fixed", "固定位置（X,Y,回転）", m.fixed_position ? Object.values(m.fixed_position).join(",") : "")}
 ${field("m_needs", "接続種別（power,water,drain等）", m.needs?.join(",") || "")}
 ${field(
   "m_reach",
   "接続距離（例 water=1500）",
   Object.entries(m.utility_reach || {})
     .map(([k, v]) => k + "=" + v)
     .join(","),
 )}
 ${field("m_power", "電源（電圧,相 single/three,A）", m.power ? [m.power.voltage, m.power.phase, m.power.amps].join(",") : "")}
 <div class="full buttons">${btn("require", "この機器を必須にする", "textbtn", "", !isEditor(), `data-id="${attr(m.id)}"`)}${btn("delete-custom", "機器を削除", "textbtn", "", !isEditor(), `data-index="${i}"`)}</div>
 </div></details>`,
    )
    .join("");
  const costs = Object.entries(d.costs)
    .map(
      ([
        k,
        label,
      ]) => `<details class="summary"><summary>${esc(label)} · ${x.costs[k] ? yen(x.costs[k].min) + " 〜" : "要見積り"}</summary><div class="fields" data-cost="${k}">
 ${field("c_min", "税抜下限（円）", x.costs[k]?.min, "number", 'min="0"')}${field("c_max", "税抜上限（円）", x.costs[k]?.max, "number", 'min="0"')}
 ${field("c_basis", "見積書・推計根拠", x.costs[k]?.basis)}</div></details>`,
    )
    .join("");
  return `<form data-form="inputs"><fieldset style="border:0;padding:0;margin:0;min-width:0" ${!isEditor() ? "disabled" : ""}>
 <div class="grid two">${content("店舗と営業形態", address)}${content("予算と建物条件", assumptions)}</div>
 <div class="grid two space">${content("製品群と工程", rows || '<p class="sub">品目ごとに生地量・天板・焼成時間を指定します。</p>', btn("add-product", "品目追加", "secondary", "plus", !isEditor()))}
 ${content("既存・指定機器", `${required}${machines}<div class="buttons space">${btn("catalog", "カタログから選ぶ", "secondary", "box", !isEditor())}</div>`, btn("add-custom", "機器を登録", "secondary", "plus", !isEditor()))}</div>
 <div class="grid two space">${content("工事・諸費用", costs)}${content(
   "案件資料の確認",
   d.rules
     .map(
       ([id, title]) => `<details class="summary" data-fact="${id}"><summary>${esc(title)}</summary>
 ${selectField(
   "f_status",
   "確認の記録",
   x.facts[id]?.status || "unknown",
   Object.entries(status).filter(([k]) => k !== "unsupported"),
 )}
 ${textArea("f_evidence", "資料名・図面箇所・確認内容", x.facts[id]?.evidence || "")}
 ${(d.checks?.[id] || []).map((item, i) => checkbox("f_check_" + i, item, x.facts[id]?.checks?.includes(i))).join("")}</details>`,
     )
     .join(""),
 )}</div></fieldset>
 ${isEditor() ? `<div class="buttons space"><button class="btn" type="submit">${icon("check")} 条件を保存</button>${btn("confirm-inputs", "保存済み条件を確認", "secondary", "check", dirty)}${record.state.confirmed_by ? badge("確認者 " + record.state.confirmed_by) : ""}</div>` : ""}</form>`;
}
function readInputs(form = $("[data-form=inputs]")) {
  if (!form || !inputs) return;
  const v = new FormData(form);
  const numeric = ["budget", "equipment_budget", "contingency", "hours", "workers", "aisle", "ceiling"];
  for (const key of [
    "address",
    "district",
    "target_date",
    "business",
    "operation",
    "work_type",
    "menu_notes",
    "loading",
    "floor_load",
    ...numeric,
  ]) {
    const val = v.get(key);
    inputs[key] = numeric.includes(key) ? (val === "" ? null : Number(val)) : val;
  }
  for (const key of ["eat_in", "prepared_food", "packaging", "utilities_complete"]) inputs[key] = v.has(key);
  for (const card of form.querySelectorAll("[data-product]")) {
    const p = inputs.products[Number(card.dataset.product)];
    const n = new Set(["qty", "grams", "per_tray", "bake", "handling", "proof", "cool", "mix", "pack", "warmup"]);
    for (const f of card.querySelectorAll("[name]")) {
      const key = f.name.slice(2);
      p[key] = n.has(key)
        ? f.value === ""
          ? null
          : Number(f.value)
        : key === "tray"
          ? f.value.trim().replace(/\s*[xX＊*]\s*/g, "×")
          : f.value;
    }
  }
  for (const card of form.querySelectorAll("[data-custom]")) {
    const m = inputs.custom[Number(card.dataset.custom)];
    for (const f of card.querySelectorAll("[name]")) {
      const k = f.name.slice(2),
        val = f.value.trim();
      if (["w", "d", "h", "price", "trays", "mix_min", "mix_max"].includes(k))
        m[k] = val === "" ? null : Number(val);
      else if (k === "clearance") m[k] = val ? val.split(",").map(Number) : null;
      else if (k === "fixed") {
        const [x, y, angle] = val.split(",").map(Number);
        m.fixed_position = val ? { x, y, angle } : null;
      } else if (k === "needs") m[k] = val ? val.split(",").map((v) => v.trim()) : [];
      else if (k === "reach")
        m.utility_reach = Object.fromEntries(
          val
            ? val.split(",").map((e) => {
                const [k, n] = e.split("=");
                return [k.trim(), Number(n)];
              })
            : [],
        );
      else if (k === "power") {
        const [voltage, phase, amps] = val.split(",");
        m.power = val ? { voltage: Number(voltage), phase, amps: Number(amps) } : null;
      } else m[k] = val;
    }
  }
  for (const card of form.querySelectorAll("[data-cost]")) {
    const k = card.dataset.cost,
      min = card.querySelector("[name=c_min]").value,
      max = card.querySelector("[name=c_max]").value;
    if (min === "") delete inputs.costs[k];
    else
      inputs.costs[k] = {
        min: Number(min),
        max: max === "" ? Number(min) : Number(max),
        basis: card.querySelector("[name=c_basis]").value,
      };
  }
  for (const f of form.querySelectorAll("[data-fact]")) {
    const s = $("[name=f_status]", f).value,
      evidence = $("[name=f_evidence]", f).value;
    if (s === "unknown" && !evidence) delete inputs.facts[f.dataset.fact];
    else
      inputs.facts[f.dataset.fact] = {
        status: s,
        evidence,
        checks: [...f.querySelectorAll("[name^=f_check_]")]
          .filter((el) => el.checked)
          .map((el) => Number(el.name.split("_").at(-1))),
      };
  }
}
function drawingView() {
  const s = record.state,
    r = s.reading,
    d = s.drawing;
  const upload = formUpload();
  if (!r)
    return `${upload}<div class="panel empty space"><div><img class="mark" src="/mark.svg" alt=""><h2>原図を確認</h2><p class="sub">PDF・JPEG・PNG をアップロードすると、壁線と文字の抽出を開始します。</p></div></div>`;
  const g = geom || {},
    axes = g.axes || {},
    existing = g.elements || [];
  const drawn = points.map((v) => v.join(",")).join(" ");
  const working = {
    boundary: "内法の頂点を順にクリックし、閉じるを選択",
    x: "横の基準寸法線の両端をクリック",
    y: "縦の基準寸法線の両端をクリック",
    element: "図上で要素の対角2点をクリック",
  };
  const n = (v) => Math.round(v * 10) / 10;
  const selectedElement = existing.find((x) => x.id === geomEdit);
  const activeLabel = mode ? `<p class="snippet">${working[mode]} · ${points.length} 点</p>` : "";
  const rotateTool =
    btn("undo", "元に戻す", "secondary", "", !geomHistory.length || !isEditor()) +
    btn("redo", "やり直す", "secondary", "", !geomFuture.length || !isEditor());
  const panel = `<section class="panel diagram"><div class="panelhead"><div><h3>原図と抽出結果</h3><small>${esc(d.name)} · p.${d.page}</small></div><div class="buttons">${btn("original", "原図", "secondary" + (showOriginal ? " active" : ""))}${btn("evidence", "抽出情報", "secondary" + (showEvidence ? " active" : ""))}</div></div>
 ${
   isEditor()
     ? `<div class="draw-tools">
 ${["boundary", "x", "y", "element"].map((k, i) => btn("draw-mode", ["内法を囲う", "横を校正", "縦を校正", "要素を追加"][i], "secondary" + (mode === k ? " active" : ""), "", false, `data-mode="${k}"`)).join("")}${rotateTool}
 ${mode === "boundary" ? btn("close-boundary", "閉じる", "btn", "check", points.length < 3) : ""}${mode ? btn("abort-mode", "中止", "textbtn") : ""}</div>`
     : ""
 }
 <svg id="drawing-svg" class="canvas" ${mode ? 'data-mode="draw"' : ""} viewBox="0 0 ${r.width} ${r.height}" aria-label="原図編集用の図面">
 <rect width="${r.width}" height="${r.height}" fill="#f9faf4"/>
 ${showOriginal ? `<image x="0" y="0" width="${r.width}" height="${r.height}" href="${"/api" + path("/preview?revision=" + record.project.version)}"/>` : ""}
 ${showEvidence ? r.lines.map((o) => `<path d="M${o.line[0]} ${o.line[1]}L${o.line[2]} ${o.line[3]}" stroke="#98814e" stroke-opacity=".47" fill="none" vector-effect="non-scaling-stroke"/>`).join("") : ""}
 ${g.boundary?.length ? `<polygon points="${g.boundary.map((v) => v.join(",")).join(" ")}" fill="#7bab91" fill-opacity=".13" stroke="#457662" stroke-dasharray="5 3" stroke-width="1.6" vector-effect="non-scaling-stroke"/>` : ""}
 ${Object.entries(axes)
   .map(
     ([k, a]) =>
       `<g><line x1="${a.a[0]}" y1="${a.a[1]}" x2="${a.b[0]}" y2="${a.b[1]}" stroke="#805890" stroke-width="2" vector-effect="non-scaling-stroke"/><title>${k === "x" ? "横" : "縦"} ${a.mm} mm</title></g>`,
   )
   .join("")}
 ${existing.map((e) => `<rect data-shape="${attr(e.id)}" x="${e.x}" y="${e.y}" width="${Math.max(e.w, 9)}" height="${Math.max(e.d, 9)}" rx="2" fill="${e.id === geomEdit ? "#e6b866" : "#6c9c88"}" fill-opacity=".56" stroke="#436e5c" vector-effect="non-scaling-stroke"><title>${esc(e.label || kinds[e.kind])}</title></rect>`).join("")}
 ${drawn ? `<polyline points="${drawn}" fill="none" stroke="#8e5ba1" stroke-width="1.8" vector-effect="non-scaling-stroke"/>${points.map((p) => `<circle cx="${p[0]}" cy="${p[1]}" r="4" fill="#8e5ba1"/>`).join("")}` : ""}</svg>
 <div class="diagramfoot"><span>${showEvidence ? "黄土色：抽出した線候補　緑：指定した内法・設備" : "緑：指定した内法・設備"}</span><span>原図上の座標 </span></div></section>`;
  const facts = `<div class="stack">${activeLabel}
 ${
   (mode === "x" || mode === "y") && points.length === 2
     ? `<form class="stack" data-form="calibration">${field("millimetres", "選択した線分の実寸（mm）", "", "number", 'min="100" max="50000" required')}${selectField(
         "evidence",
         "根拠",
         "原図記載寸法",
         [
           ["原図記載寸法", "原図記載寸法"],
           ["現地実測", "現地実測"],
         ],
       )}<button class="btn">この寸法を設定</button></form>`
     : ""
 }
 <div class="detail-line"><span>横の基準寸法</span><b>${axes.x ? jp.format(axes.x.mm) + " mm" : "未設定"}</b></div>
 <div class="detail-line"><span>縦の基準寸法</span><b>${axes.y ? jp.format(axes.y.mm) + " mm" : "未設定"}</b></div>
 <div class="detail-line"><span>内法の頂点</span><b>${g.boundary?.length || 0} 点</b></div>
 ${g.scale_conflict ? '<p class="boxnote">縦横の倍率に矛盾があります。原図寸法を再確認してください。</p>' : ""}
 ${
   isEditor()
     ? `<form data-form="geometry" class="stack">${field("error_mm", "現地寸法の誤差上限（mm）", g.error_mm, "number", 'min="0" max="1000" step="0.1"')}
 ${checkbox("dimension_confirmed", "原図または実測と縦横の寸法を照合した", g.dimension_confirmed)}
 ${checkbox("confirmed", "厨房の内法・固定設備・開口を確認した", g.confirmed)}
 ${textArea("notes", "壁内面・有効開口・現地採寸のメモ", g.notes)}
 <button class="btn">図面の確認内容を保存</button></form>`
     : ""
 }
 ${r.warnings.length ? `<details class="summary"><summary>抽出時の確認事項（${r.warnings.length}）</summary>${r.warnings.map((v) => `<p class="sub">${esc(v)}</p>`).join("")}</details>` : ""}</div>`;
  const shapes = existing
    .map(
      (e) =>
        `<button class="pick ${e.id === geomEdit ? "active" : ""}" data-action="shape" data-id="${attr(e.id)}"><span class="key">${e.locked ? "固定" : "形状"}</span><span><b>${esc(e.label || kinds[e.kind])}</b><small>${esc(kinds[e.kind])} · ${e.confirmed ? "確認済み" : "未確認"}</small></span></button>`,
    )
    .join("");
  const shapeForm =
    selectedElement && isEditor()
      ? `<form class="stack mini-form" data-form="shape">
 ${field("label", "名称", selectedElement.label)}${selectField("kind", "形状の種類", selectedElement.kind, Object.entries(kinds))}
 <div class="fields">${["x", "y", "w", "d"].map((k, i) => field(k, ["横位置", "縦位置", "幅", "奥行"][i] + "（原図 px）", n(selectedElement[k]), "number", 'required step="0.1" min="0"')).join("")}</div>
 ${field("swing", "開閉方向・有効開口", selectedElement.swing)}
 <div class="fields">${field("voltage", "電圧 V", selectedElement.voltage, "number", 'min="50"')}${selectField(
   "phase",
   "相",
   selectedElement.phase || "",
   [
     ["", "未確認"],
     ["single", "単相"],
     ["three", "三相"],
   ],
 )}${field("amps", "回路容量 A", selectedElement.amps, "number", 'min="1"')}</div>
 ${checkbox("entrance", "この扉を搬入口に指定", selectedElement.entrance)}${checkbox("confirmed", "現地・資料で確認済み", selectedElement.confirmed)}
 ${checkbox("locked", "図形を固定", selectedElement.locked)}
 <div class="buttons"><button class="secondary">要素に反映</button>${btn("delete-shape", "削除", "textbtn", "", selectedElement.locked)}</div></form>`
      : "";
  const recognized = r.evidence.length
    ? r.evidence
        .slice(0, 120)
        .map(
          (e, i) =>
            `<button class="pick" data-action="evidence-focus" data-index="${i}"><span class="key">${e.mm ? "寸法" : "注記"}</span><span><b>${esc(e.text)} ${e.disagreement ? "・不一致" : ""}</b><small>${e.method === "pdf_text" ? "原図テキスト" : "OCR"} · p.${d.page}</small></span></button>`,
        )
        .join("")
    : '<p class="sub">寸法・設備の注記は抽出できませんでした。</p>';
  return `${upload}<div class="layout split space">${panel}${content("寸法の校正", facts)}</div>
 <div class="grid two space">${content("形状・設備の編集", `<div class="scroller">${shapes || '<p class="sub">原図の設備・柱・扉などを選んで追加します。</p>'}</div>${shapeForm}`)}
 ${content("原図から抽出した注記", `<div class="scroller">${recognized}</div>`)}</div>`;
}
function formUpload() {
  const d = record.state.drawing;
  return content(
    "図面ファイル",
    `<div class="buttons">
 ${isEditor() ? `<form data-form="upload" class="buttons">${field("drawing", "PDF / JPEG / PNG・50MBまで", "", "file", 'accept="application/pdf,image/jpeg,image/png" required')}<button class="secondary">${icon("upload")} アップロード</button></form>` : ""}
 ${
   d
     ? `<a class="textbtn" href="${"/api" + path("/original")}">原図を保存</a>${
         isEditor()
           ? `<form data-form="extract" class="buttons">
 ${selectField(
   "page",
   "対象ページ",
   String(d.page),
   Array.from({ length: d.pages }, (_, i) => [String(i + 1), "p. " + (i + 1)]),
 )}<button class="secondary">選択ページを抽出</button></form>`
           : ""
       }`
     : ""
 }</div>`,
  );
}
function saveGeomHistory() {
  geomHistory.push(structuredClone(geom));
  if (geomHistory.length > 50) geomHistory.shift();
  geomFuture = [];
  dirty = true;
}
function drawClick(event) {
  if (!isEditor()) return;
  const svg = event.target.closest("#drawing-svg");
  if (!svg) return;
  const shape = event.target.closest("[data-shape]");
  if (!mode && shape) {
    geomEdit = shape.dataset.shape;
    refreshView();
    return;
  }
  if (!mode) return;
  const r = record.state.reading,
    loc = getPoint(svg, event);
  if (loc[0] < 0 || loc[1] < 0 || loc[0] > r.width || loc[1] > r.height) return;
  if (mode === "boundary") {
    points.push(loc);
    refreshView();
    return;
  }
  points = (points.length === 2 ? [] : points).concat([loc]);
  if (mode === "element" && points.length === 2) {
    const [a, b] = points,
      w = Math.abs(a[0] - b[0]),
      d = Math.abs(a[1] - b[1]);
    if (w < 1 || d < 1) {
      announce("幅と奥行がある長方形を指定してください。", true);
      return;
    }
    saveGeomHistory();
    geom.elements ||= [];
    geomEdit = crypto.randomUUID();
    geom.elements.push({
      id: geomEdit,
      kind: "fixed",
      label: "新しい要素",
      x: Math.min(a[0], b[0]),
      y: Math.min(a[1], b[1]),
      w,
      d,
      confirmed: false,
      locked: false,
    });
    mode = null;
    points = [];
  }
  refreshView();
}

function checksView() {
  const l = activeLayout();
  if (!l) return noPlan();
  const p = l.plan,
    e = p.estimate;
  const range = (lo, hi) => (lo == null ? "要見積り" : lo === hi ? yen(lo) : yen(lo) + " – " + yen(hi));
  const budgetName = {
    unknown: "未確定",
    over: "予算超過",
    within: "資料の金額では予算内",
    range: "予算をまたぐ範囲",
  };
  const ruleMarkup = p.facility.findings
    .map(
      (
        r,
      ) => `<article class="rule" id="rule-${r.id}" tabindex="-1"><div class="row"><strong>${esc(r.label)}</strong>${badge(status[r.status], r.status === "fix" ? "danger" : ["consult", "unknown", "unsupported"].includes(r.status) ? "warn" : "")}</div>
 <p>${esc(r.reason)}</p><p class="sub">${esc(r.clause)} · ${esc(r.version || "有効版未適用")}</p>
 ${r.evidence ? `<p class="snippet">${esc(r.evidence)}</p>` : ""}
 <a href="${attr(r.source)}" target="_blank" rel="noopener">条例の原資料 ↗</a></article>`,
    )
    .join("");
  return `${l.version !== record.project.version ? '<div class="boxnote">旧条件の配置結果です。</div>' : ""}
 <div class="grid two">${content(
   "導入費の内訳",
   `<div class="grid two"><div><small>金額が分かっている部分 · 税抜</small><strong class="stat">${yen(e.known)}</strong></div><div><small>税込総額</small><strong class="smallstat">${e.total ? range(e.total.gross_min, e.total.gross_max) : "未確定"}</strong></div></div>
 <div class="detail-line"><span>工事等の推計範囲</span><b>${e.estimate_range[1] ? range(...e.estimate_range) : "未入力"}</b></div>
 <div class="detail-line"><span>総予算との比較</span><b>${budgetName[e.budget]}</b></div>
 <div class="detail-line"><span>機器予算との比較</span><b>${budgetName[e.equipment_budget]}</b></div>
 <p class="sub">厨房機器、搬入と据付、設備工事を集計します。見積り有効期限と作業範囲は明細で確認できます。</p>`,
 )}
 ${content(
   "施工・保健所への確認",
   `<div class="stack">${p.facility.office ? `<strong>${esc(p.facility.office)}</strong><a class="linkish" href="${attr(p.facility.office_url)}" rel="noopener" target="_blank">担当窓口と所在地を確認 ↗</a>` : ""}
 ${[...p.check.violations, ...p.check.unknown, ...p.check.installation_unknown, ...p.facility.consult].map((s) => `<p class="snippet">${esc(s)}</p>`).join("") || '<p class="sub">登録した設計条件の確認項目はありません。</p>'}</div>`,
 )}</div>
 <div class="space">${content(
   "機器・工事の明細",
   table(
     ["番号・項目", "種別", "金額・税抜", "根拠と範囲", "出典"],
     e.lines.map((r) => [
       `<b>${esc((r.equipment_id || "") + " " + r.label)}</b>`,
       badge(prices[r.type] || r.type, r.type === "unpriced" ? "warn" : "neutral"),
       range(r.min, r.max),
       esc(
         [r.unknown || r.basis, r.provider, r.date && "確認 " + r.date, r.expires && "期限 " + r.expires]
           .filter(Boolean)
           .join(" · "),
       ),
       r.source ? `<a href="${attr(r.source)}" target="_blank" rel="noopener">資料 ↗</a>` : "—",
     ]),
   ),
 )}</div>
 <div class="space">${content("施設基準の確認結果", ruleMarkup)}</div>`;
}
function historyView() {
  const currentVersion = record.project.version,
    l = activeLayout(),
    perms = record.project.permission;
  const fileTable = record.exports.length
    ? table(
        ["出力日時", "案件版", "図面状態", "ファイル"],
        record.exports.map((r) => [
          formatDate(r.created),
          String(r.version) + (r.version === currentVersion ? "" : " · 旧版"),
          esc(stages[r.stage]),
          `<div class="file-actions"><a class="secondary" href="${download("export", r.id, "pdf")}">PDF</a><a class="secondary" href="${download("export", r.id, "csv")}">CSV</a></div>`,
        ]),
      )
    : '<p class="sub">保存された資料はありません。</p>';
  const forms = isEditor()
    ? `<form data-form="review" class="stack"><div class="fields">
 ${field("date", "相談日", new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date()), "date", "required")}
 ${field("authority", "回答した組織または担当者", "", "text", "required")}
 ${selectField("layout", "対象の配置案", l?.version === currentVersion ? l.id : "", [["", "案件版に記録"], ...current().map((e) => [e.id, e.plan.title])])}
 <div class="full">${textArea("note", "相談内容・回答")}</div><div class="full">${textArea("conditions", "回答が適用される条件")}</div>
 ${field("attachment", "回答資料（任意・4MB）", "", "file")}</div><button class="btn">相談記録を保存</button></form>`
    : "";
  const reviews = record.reviews
    .map(
      (r) =>
        `<article class="rule"><div class="row"><strong>${esc(r.authority)} · ${esc(r.date)}</strong>${badge(
          "案件版 " + r.version + (r.version !== currentVersion ? " · 再確認" : ""),
          r.version !== currentVersion ? "warn" : "neutral",
        )}</div><p>${esc(r.note)}</p>${r.conditions ? `<p class="sub">${esc(r.conditions)}</p>` : ""}${r.filename ? `<a class="textbtn" href="${download("review", r.id)}">回答資料を保存</a>` : ""}</article>`,
    )
    .join("");
  const oldLayouts = record.layouts.filter((v) => v.version !== currentVersion);
  const versions = table(
    ["版", "変更", "更新者", "作成日時"],
    record.versions.map((v) => [String(v.version), esc(v.event), esc(v.actor), formatDate(v.created)]),
  );
  const members = record.members
    .map(
      (m) =>
        `<div class="detail-line"><span>${esc(m.name)} · ${m.permission === "editor" ? "編集者" : "閲覧者"}</span>${perms === "owner" ? btn("revoke", "解除", "textbtn", "", false, `data-id="${attr(m.name)}"`) : ""}</div>`,
    )
    .join("");
  const sharing = `<p class="sub">案件所有者は ${esc(record.project.owner)} です。アクセスは登録アカウントに付与します。</p>${members}
 ${
   perms === "owner"
     ? `<form class="buttons space" data-form="grant">${field("name", "登録済みアカウント", "", "text", "required")}${selectField(
         "permission",
         "権限",
         "viewer",
         [
           ["viewer", "閲覧"],
           ["editor", "編集"],
         ],
       )}<button class="secondary">権限を付与</button></form>`
     : ""
 }`;
  return `${content("相談用 PDF・CSV", fileTable, isEditor() ? btn("export", "現在の案を出力", "btn", "file", !l || l.version !== currentVersion || l.plan.stage === "editing_invalid") : "")}
 <div class="grid two space">${content("保健所・施工者の回答", forms + reviews)}${content("案件のメンバー", sharing)}</div>
 <div class="space">${content("変更履歴", versions)}</div>
 ${oldLayouts.length ? `<div class="space">${content("過去の配置案", oldLayouts.map((a) => btn("show-old", esc(a.plan.title) + " · 版 " + a.version, "secondary", "clock", false, `data-id="${a.id}"`)).join(" "))}</div>` : ""}
 ${perms === "owner" ? `<div class="space">${btn("delete-project", "この案件を削除", "textbtn")}</div>` : ""}`;
}
function adminView() {
  const { kind, rows } = admin;
  const isCatalog = kind === "catalog",
    isRule = kind === "rules";
  const rules = isRule ? metadata.rules : [];
  const view = () => {
    const e = metadata.catalog.filter((m) =>
      [m.model, m.label, m.maker].some((v) => v.toLowerCase().includes(catalogQuery.toLowerCase())),
    );
    return table(
      ["型式・メーカー", "区分", "外寸（mm）", "価格・税抜", "根拠", ""],
      e.map((m) => [
        `<strong>${esc(m.model)}</strong><br><small>${esc(m.maker)}</small>`,
        esc(m.label),
        [m.w, m.d, m.h || "—"].join(" × "),
        yen(m.price),
        m.source ? `<a href="${attr(m.source)}" target="_blank" rel="noopener">メーカー資料 ↗</a>` : "—",
        record && isEditor()
          ? btn("choose-catalog", "必須にする", "textbtn", "plus", false, `data-id="${attr(m.id)}"`) +
            btn("copy-catalog", "案件用に複製", "textbtn", "", false, `data-id="${attr(m.id)}"`)
          : "",
      ]),
    );
  };
  const controls = isCatalog
    ? field("catalog_query", "型式・機器区分で検索", catalogQuery, "search", 'id="catalog-query"')
    : "";
  const report = isCatalog
    ? view()
    : table(
        ["仕様 ID / 版", "編集者", "審査", ""],
        rows.map((m) => [
          esc(m.key),
          esc(m.author),
          m.approver ? badge("承認 · " + m.approver) : badge("下書き", "warn"),
          user.role === "reviewer" && !m.approver
            ? btn("approve", "内容を確認して承認", "textbtn", "check", false, `data-id="${attr(m.key)}"`)
            : "",
        ]),
      );
  const form =
    !isCatalog && user.role === "admin"
      ? isRule
        ? `<form data-form="rule-draft" class="stack"><div class="fields">
 ${selectField(
   "id",
   "基準項目",
   "R01",
   rules.map(([id, name]) => [id, id + " " + name]),
 )}
 ${field("version", "版番号", "", "text", "required")}${field("source", "原資料 URL", "https://www.reiki.metro.tokyo.lg.jp/reiki/reiki_honbun/g101RG00000895.html", "url", "required")}
 ${field("effective_from", "施行日", "", "date", "required")}${field("effective_to", "適用終了日", "", "date")}
 ${selectField("predicate", "確認式", "manual", [
   ["manual", "専門家による資料照合"],
   ["documented_handwash", "R02 手洗いの記録と機器照合"],
   ["verified_documents", "案件の資料チェックと機器を照合"],
 ])}
 <div class="full">${textArea("notes", "確認した条件・経過措置・改定内容")}</div></div><div class="buttons"><button class="btn">下書きを登録</button>${btn("seed-rules", "条例の初期下書き10項目を取り込む", "secondary")}</div></form>`
        : `<form data-form="equipment-import" class="stack"><p class="sub">必須列 id,model,kind,maker,w,d,h,price,version,source。オプション as_of,provider,tray,trays。kind は機器区分を使用します。</p>${field("csv", "機器仕様 CSV", "", "file", 'accept=".csv,text/csv" required')}<button class="btn">CSV を下書きとして登録</button></form>`
      : "";
  app.innerHTML =
    heading() +
    `<main class="wrap"><div class="crumb">${btn("close-admin", record ? "案件に戻る" : "案件一覧", "textbtn", "back")}</div>
 <div class="head"><div><h1>${isCatalog ? "機器カタログ" : "マスター管理"}</h1><p class="sub">${isCatalog ? "メーカー資料と価格の出典を確認できます。施工・納入条件は機器ごとに確認してください。" : "基準と機器仕様は、登録者と別の確認者がレビューします。"}</p></div></div>
 ${!isCatalog ? `<div class="choices">${btn("master-page", "施設基準", "secondary" + (isRule ? " active" : ""), "", false, 'data-kind="rules"')}${btn("master-page", "機器・価格", "secondary" + (!isRule ? " active" : ""), "", false, 'data-kind="equipment"')}</div>` : ""}
 <div class="panel">${controls}<div id="master-rows" class="space">${report}</div></div>
 ${form ? `<div class="space">${content("下書きを登録", form)}</div>` : ""}</main>`;
  if (isCatalog)
    $("#catalog-query").oninput = (e) => {
      catalogQuery = e.target.value;
      $("#master-rows").innerHTML = view();
    };
}
async function showAdmin(kind) {
  if (!metadata) metadata = await api("/catalog");
  admin = { kind, rows: kind === "catalog" ? [] : await api("/admin/" + kind) };
  render();
}
function changed() {
  dirty = true;
  const confirm = $("[data-action=confirm-inputs]");
  if (confirm) confirm.disabled = true;
}
function guard() {
  return !dirty || window.confirm("未保存の変更があります。変更を破棄しますか？");
}
function abandon() {
  dirty = false;
  if (record) {
    inputs = structuredClone(record.state.inputs);
    geom = structuredClone(record.state.geometry);
  }
  geomHistory = [];
  geomFuture = [];
  mode = null;
  points = [];
  positions = null;
  previewChange = null;
}
function ensureClean() {
  if (dirty) {
    announce("編集内容を保存してから実行してください。", true);
    return false;
  }
  return true;
}
async function perform(button, fn) {
  if (busy) return;
  busy = true;
  if (button) button.disabled = true;
  try {
    await fn();
  } catch (e) {
    if (e.status === 401 && e.code !== "login_failed") {
      user = null;
      selected = null;
      record = null;
      admin = null;
      render();
    }
    announce(e.message || "処理に失敗しました。", true);
  } finally {
    busy = false;
    if (button?.isConnected) button.disabled = false;
  }
}
async function applyLayout() {
  if (!positions || !activeLayout()) return;
  const payload = { version: record.project.version, positions };
  const a = await api(path("/layout/" + layoutId), "PATCH", payload);
  dirty = false;
  positions = null;
  layoutId = a.id;
  await openProject(selected, "layout");
  announce(
    a.stage === "editing_invalid"
      ? "編集を保存しました。必須の制約を確認してください。"
      : "配置を保存し、再評価しました。",
  );
}
function mutateMachine(fn) {
  const l = activeLayout();
  if (!l || !equipmentId) return;
  positions ||= structuredClone(l.plan.positions);
  const p = positions.find((v) => v.id === equipmentId);
  if (p) {
    fn(p);
    dirty = true;
    refreshView();
  }
}
function makeIntent(raw) {
  const text = raw.trim();
  const bud = text.match(/(総予算|機器予算|予算)\D{0,7}([0-9,]+(?:\.[0-9]+)?)\s*(万円|万|円)/);
  if (bud) {
    const value = Number(bud[2].replaceAll(",", "")) * (bud[3] === "円" ? 1 : 10000);
    const field = bud[1] === "機器予算" ? "equipment_budget" : "budget";
    if (!Number.isSafeInteger(value) || value > 1e9) return { text: "金額を確認してください。" };
    return {
      apply: { field, value },
      text:
        bud[1] +
        "（税抜）を " +
        yen(value) +
        " に変更。現在 " +
        (inputs[field] == null ? "未入力" : yen(inputs[field])) +
        "。適用後は再計算が必要です。",
    };
  }
  const e = activeLayout()?.plan.equipment.find((v) => text.toLowerCase().includes(v.model.toLowerCase()));
  if (e && /(残|固定|維持|使|保有)/.test(text)) {
    return {
      apply: { field: "required", value: e.variant_id },
      text: e.model + " を次回の探索で採用必須にする。現在の配置位置は機器の「位置固定」で指定できます。",
    };
  }
  return { text: "総予算・機器予算の金額、または現在の機器型式を指定してください。" };
}
document.addEventListener("click", (evt) => {
  const b = evt.target.closest("[data-action]");
  if (!b) {
    drawClick(evt);
    return;
  }
  const a = b.dataset.action,
    d = b.dataset;
  if (a === "draw-mode") {
    mode = d.mode;
    points = [];
    refreshView();
    return;
  }
  if (a === "abort-mode") {
    mode = null;
    points = [];
    refreshView();
    return;
  }
  if (a === "original") {
    showOriginal = !showOriginal;
    refreshView();
    return;
  }
  if (a === "evidence") {
    showEvidence = !showEvidence;
    refreshView();
    return;
  }
  if (a === "route") {
    showRoute = !showRoute;
    refreshView();
    return;
  }
  if (a === "clear") {
    showClear = !showClear;
    refreshView();
    return;
  }
  if (a === "machine") {
    equipmentId = d.id;
    refreshView();
    return;
  }
  if (a === "shape") {
    geomEdit = d.id;
    refreshView();
    return;
  }
  if (a === "evidence-focus") {
    const ev = record.state.reading.evidence[Number(d.index)],
      svg = $("#drawing-svg");
    const n = document.createElementNS("http://www.w3.org/2000/svg", "rect");
    n.setAttribute("x", ev.box[0] - 5);
    n.setAttribute("y", ev.box[1] - 5);
    n.setAttribute("width", ev.box[2] - ev.box[0] + 10);
    n.setAttribute("height", ev.box[3] - ev.box[1] + 10);
    n.setAttribute("fill", "#dfb739");
    n.setAttribute("fill-opacity", ".34");
    n.id = "highlight-evidence";
    $("#highlight-evidence")?.remove();
    svg.append(n);
    svg.scrollIntoView({ block: "nearest", behavior: "smooth" });
    return;
  }
  if (a === "close-boundary" && points.length >= 3) {
    saveGeomHistory();
    geom.boundary = points;
    geom.confirmed = false;
    mode = null;
    points = [];
    refreshView();
    return;
  }
  if (a === "undo" || a === "redo") {
    const from = a === "undo" ? geomHistory : geomFuture,
      to = a === "undo" ? geomFuture : geomHistory;
    if (from.length) {
      to.push(structuredClone(geom));
      geom = from.pop();
      changed();
      refreshView();
    }
    return;
  }
  if (a === "delete-shape") {
    saveGeomHistory();
    geom.elements = geom.elements.filter((e) => e.id !== geomEdit);
    geomEdit = null;
    geom.confirmed = false;
    refreshView();
    return;
  }
  if (a === "rotate") {
    mutateMachine((p) => {
      if (!p.locked_position) p.angle = (p.angle + 90) % 360;
    });
    return;
  }
  if (a === "lock") {
    mutateMachine((p) => (p.locked_position = !p.locked_position));
    return;
  }
  if (a === "new") {
    $("#new-project").innerHTML =
      `<form data-form="new" class="panel buttons" style="margin-bottom:13px">${field("name", "案件名", "", "text", 'placeholder="例：三鷹店の厨房計画" required maxlength="80"')}<button class="btn">案件を作成</button></form>`;
    $("[name=name]", $("#new-project")).focus();
    return;
  }
  if (["add-product", "add-custom", "delete-product", "delete-custom", "require", "unrequire"].includes(a)) {
    readInputs();
    changed();
    if (a === "add-product")
      inputs.products.push({
        name: "",
        qty: 100,
        grams: 100,
        per_tray: 8,
        tray: "600×400",
        deadline: "",
        bake: 22,
        handling: 5,
        proof: 55,
        cool: 40,
        mix: 14,
        pack: 12,
        warmup: 20,
      });
    if (a === "delete-product") inputs.products.splice(Number(d.index), 1);
    if (a === "add-custom")
      inputs.custom.push({
        id: "local-" + crypto.randomUUID(),
        model: "",
        kind: "oven",
        w: 700,
        d: 700,
        h: null,
        price_type: "owned",
      });
    if (a === "delete-custom") {
      const [m] = inputs.custom.splice(Number(d.index), 1);
      inputs.required = inputs.required.filter((v) => v !== m.id);
    }
    if (a === "require" && !inputs.required.includes(d.id)) inputs.required.push(d.id);
    if (a === "unrequire") inputs.required = inputs.required.filter((v) => v !== d.id);
    refreshView();
    if (a === "add-custom") $("[data-custom]:last-of-type")?.closest("details")?.setAttribute("open", "");
    return;
  }
  perform(b, async () => {
    if (a === "home" && user && guard()) {
      abandon();
      await loadHome();
    }
    if (a === "logout" && guard()) {
      await api("/session", "DELETE");
      user = null;
      record = null;
      selected = null;
      admin = null;
      metadata = null;
      clearTimeout(poll);
      render();
    }
    if (a === "sample") {
      const found = projects.find((p) => p.sample && p.permission === "owner");
      if (found) {
        await openProject(found.id, "layout", true);
        return;
      }
      announce("サンプル図面を読み込んでいます。");
      const v = await api("/projects", "POST", { sample: true, name: "三鷹ベーカリー・設計サンプル" });
      await openProject(v.id, "layout", true);
    }
    if (a === "open" && guard()) await openProject(d.id, "layout", true);
    if (a === "tab" && pane !== d.pane && guard()) {
      abandon();
      pane = d.pane;
      await openProject(selected, pane);
    }
    if (a === "choose" && guard()) {
      abandon();
      layoutId = d.id;
      equipmentId = null;
      render();
    }
    if (a === "show-old" && guard()) {
      abandon();
      layoutId = d.id;
      pane = "layout";
      render();
    }
    if (a === "rule-link" && guard()) {
      abandon();
      pane = "checks";
      render();
      const el = $("#rule-" + d.id);
      el?.focus();
      el?.scrollIntoView({ block: "center" });
    }
    if (a === "generate" && ensureClean()) {
      const result = await api(
        path("/generate"),
        "POST",
        { version: record.project.version },
        { "Idempotency-Key": crypto.randomUUID() },
      );
      layoutId = null;
      positions = null;
      announce(result.job.message);
      await openProject(selected, "layout");
    }
    if (a === "cancel-job") {
      await api("/jobs/" + d.id + "/cancel", "POST", {});
      await openProject(selected);
    }
    if (a === "confirm-inputs" && ensureClean()) {
      await api(path("/confirm-inputs"), "POST", { version: record.project.version });
      await openProject(selected, "inputs");
      announce("保存された条件を確認しました。");
    }
    if (a === "catalog" || a === "admin") {
      if (pane === "inputs" && record && dirty) readInputs();
      await showAdmin(a === "catalog" ? "catalog" : "rules");
    }
    if (a === "close-admin") {
      admin = null;
      render();
      if (record?.jobs.some((j) => ["queued", "running"].includes(j.status)))
        poll = setTimeout(() => tick(selected), 1200);
    }
    if (a === "master-page") await showAdmin(d.kind);
    if (a === "seed-rules") {
      const r = await api("/admin/rules/seed", "POST", {});
      await showAdmin("rules");
      announce(r.records.length + " 件の下書きを登録しました。");
    }
    if ((a === "choose-catalog" || a === "copy-catalog") && record) {
      let id = d.id;
      if (a === "copy-catalog") {
        const original = metadata.catalog.find((item) => item.id === d.id);
        id = "local-" + crypto.randomUUID();
        inputs.custom.push({ ...structuredClone(original), id, version: original.version + "-project" });
        inputs.required = inputs.required.filter((x) => x !== d.id);
      }
      if (!inputs.required.includes(id)) inputs.required.push(id);
      dirty = true;
      admin = null;
      pane = "inputs";
      render();
      announce("必須機器に追加しました。「条件を保存」で反映します。");
    }
    if (a === "approve") {
      const item = admin.rows.find((v) => v.key === d.id);
      if (!item || !confirm(JSON.stringify(item.data, null, 2) + "\n\nこの版の公開を承認しますか？")) return;
      await api("/admin/" + admin.kind + "/" + encodeURIComponent(d.id) + "/approve", "POST", {});
      metadata = await api("/catalog");
      await showAdmin(admin.kind);
      announce("公開版を更新しました。");
    }
    if (a === "save-layout") await applyLayout();
    if (a === "apply-intent" && previewChange?.apply && ensureClean()) {
      const { field, value } = previewChange.apply;
      const proposed = structuredClone(inputs);
      if (field === "required") proposed.required = [...new Set([...proposed.required, value])];
      else proposed[field] = value;
      await api(path("/inputs"), "PATCH", { version: record.project.version, inputs: proposed });
      previewChange = null;
      await openProject(selected, "inputs");
      announce("変更を保存しました。");
    }
    if (a === "export" && ensureClean()) {
      const l = activeLayout();
      await api(path("/layout/" + l.id + "/export"), "POST", {});
      await openProject(selected, "history");
      announce("同じ案件版の PDF と CSV を作成しました。");
    }
    if (a === "revoke") {
      await api(path("/grant"), "DELETE", { name: d.id });
      await openProject(selected, "history");
    }
    if (
      a === "delete-project" &&
      confirm("案件、図面、出力、確認記録を削除します。この操作は取り消せません。削除しますか？")
    ) {
      await api(path(), "DELETE", { version: record.project.version });
      await loadHome();
      announce("案件を削除しました。");
    }
  });
});
function rawCSV(text) {
  const rows = [];
  let row = [],
    value = "",
    quoted = false;
  text = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      if (quoted && text[i + 1] === '"') {
        value += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (ch === "," || ch === "\n" || ch === "\r")) {
      row.push(value);
      value = "";
      if (ch !== ",") {
        if (row.some((v) => v !== "")) rows.push(row);
        row = [];
        if (ch === "\r" && text[i + 1] === "\n") i++;
      }
    } else value += ch;
  }
  if (quoted) throw Error("CSV の引用符が閉じていません。");
  if (value || row.length) {
    row.push(value);
    rows.push(row);
  }
  return rows;
}
async function file64(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bytes = "";
  for (let i = 0; i < buf.length; i += 16384) bytes += String.fromCharCode(...buf.slice(i, i + 16384));
  return btoa(bytes);
}
document.addEventListener("input", (e) => {
  const f = e.target.closest("form");
  if (f?.dataset.form === "inputs") changed();
  if (f?.dataset.form === "geometry") {
    const key = e.target.name;
    if (!key) return;
    geom[key] =
      e.target.type === "checkbox"
        ? e.target.checked
        : key === "error_mm"
          ? e.target.value === ""
            ? null
            : Number(e.target.value)
          : e.target.value;
    changed();
  }
});
document.addEventListener("submit", (e) => {
  const f = e.target,
    k = f.dataset.form;
  if (!k) return;
  e.preventDefault();
  const v = new FormData(f),
    obj = Object.fromEntries(v);
  const n = (x) => (x == null || x === "" ? null : Number(x));
  perform(f.querySelector("button[type=submit],button:not([type])"), async () => {
    if (k === "login") {
      await api("/session", "POST", obj);
      user = await api("/session");
      await loadHome();
    }
    if (k === "new") {
      const res = await api("/projects", "POST", obj);
      await openProject(res.id, "inputs", true);
    }
    if (k === "inputs") {
      readInputs(f);
      await api(path("/inputs"), "PATCH", { version: record.project.version, inputs });
      dirty = false;
      await openProject(selected, "inputs");
      announce("条件を保存しました。");
    }
    if (k === "upload") {
      if (!ensureClean()) return;
      const file = v.get("drawing");
      if (file.size > 50 * 1024 * 1024) throw Error("ファイルは50MBまでです。");
      await api(
        path("/drawings?version=" + record.project.version + "&name=" + encodeURIComponent(file.name)),
        "POST",
        file,
      );
      await openProject(selected, "drawing");
      announce("原図の解析を開始しました。");
    }
    if (k === "extract" && ensureClean()) {
      const page = Number(obj.page);
      if (
        record.state.reading &&
        page === record.state.drawing.page &&
        !confirm("このページを再抽出します。現在の抽出・図形は新しい版に更新されます。")
      )
        return;
      await api(
        path("/extract"),
        "POST",
        { page, version: record.project.version },
        { "Idempotency-Key": crypto.randomUUID() },
      );
      await openProject(selected, "drawing");
    }
    if (k === "calibration") {
      const idx = mode === "x" ? 0 : 1,
        span = Math.abs(points[0][idx] - points[1][idx]),
        skew = Math.abs(points[0][1 - idx] - points[1][1 - idx]);
      if (span < 10 || skew > Math.max(3, span * 0.035))
        throw Error("ほぼ水平または垂直の10 px以上の線分を選択してください。");
      saveGeomHistory();
      geom.axes ||= {};
      geom.axes[mode] = { a: points[0], b: points[1], mm: Number(obj.millimetres), method: obj.evidence };
      if (geom.axes.x && geom.axes.y) {
        const s = Object.entries(geom.axes).map(
          ([k, a]) => a.mm / Math.abs(a.a[k === "x" ? 0 : 1] - a.b[k === "x" ? 0 : 1]),
        );
        geom.scale_conflict = Math.max(...s) / Math.min(...s) > 1.035;
      }
      geom.dimension_confirmed = false;
      mode = null;
      points = [];
      refreshView();
    }
    if (k === "shape") {
      const old = geom.elements.find((x) => x.id === geomEdit);
      if (!old) return;
      saveGeomHistory();
      for (const key of ["label", "swing", "phase"]) old[key] = obj[key];
      if (!old.locked) {
        old.kind = obj.kind;
        for (const field of ["x", "y", "w", "d"]) old[field] = n(obj[field]);
      }
      for (const flag of ["confirmed", "locked", "entrance"]) old[flag] = v.has(flag);
      old.amps = n(obj.amps);
      old.voltage = n(obj.voltage);
      geom.confirmed = false;
      refreshView();
    }
    if (k === "geometry") {
      if (geomEdit && $("[data-form=shape] :focus")) return;
      await api(path("/geometry"), "PATCH", { version: record.project.version, geometry: geom });
      dirty = false;
      await openProject(selected, "drawing");
      announce("図面の確認内容を保存しました。");
    }
    if (k === "move")
      mutateMachine((p) => {
        p.x = Number(obj.x);
        p.y = Number(obj.y);
      });
    if (k === "intent") {
      previewChange = makeIntent(obj.intent);
      refreshView();
    }
    if (k === "review") {
      const file = v.get("attachment");
      const payload = { ...obj, version: record.project.version };
      delete payload.attachment;
      if (file.size) {
        if (file.size > 4 * 1024 * 1024) throw Error("添付は4MBまでです。");
        payload.attachment = await file64(file);
        payload.filename = file.name;
      }
      await api(path("/review"), "POST", payload);
      await openProject(selected, "history");
      announce("回答を案件版に記録しました。");
    }
    if (k === "grant") {
      await api(path("/grant"), "POST", obj);
      await openProject(selected, "history");
      announce("権限を更新しました。");
    }
    if (k === "rule-draft") {
      await api("/admin/rules", "POST", obj);
      await showAdmin("rules");
      announce("下書きを登録しました。");
    }
    if (k === "equipment-import") {
      const file = v.get("csv");
      if (file.size > 500000) throw Error("CSV は500 KBまでです。");
      const rows = rawCSV(await file.text()),
        keys = rows.shift() || [];
      if (
        !rows.length ||
        rows.length > 100 ||
        !["id", "model", "kind", "w", "d", "version", "source"].every((k) => keys.includes(k))
      )
        throw Error("必須の列と行数（1〜100）を確認してください。");
      const entries = rows.map((r) =>
        Object.fromEntries(
          keys.map((key, i) => [key, ["w", "d", "h", "trays", "price"].includes(key) ? n(r[i]) : r[i]]),
        ),
      );
      await api("/admin/equipment/batch", "POST", { entries });
      await showAdmin("equipment");
      announce("機器仕様を下書きとして登録しました。");
    }
  });
});
window.addEventListener("beforeunload", (e) => {
  if (dirty) e.preventDefault();
});
(async () => {
  try {
    user = await api("/session");
    await loadHome();
  } catch (e) {
    user = null;
    render();
    if (e.status !== 401) announce(e.message, true);
  }
})();
