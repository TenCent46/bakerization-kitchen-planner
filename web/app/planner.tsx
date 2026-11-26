"use client";

import { useMemo, useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { asset } from "../lib/assets";
import { browserPlanner, browserPlannerUrl } from "../lib/browser-engine";
import { footprint, hasMoved, inspectEdit, productionUse } from "../lib/demo";
import type {
  DemoData,
  Equipment,
  Plan,
  PlanKey,
  Position,
  Product,
} from "../lib/demo";

const ICONS = {
  logo: "M3 15c-.5-4 2.8-9.2 7-11 4.7-2.4 9.7-1.8 11 2.3 1.3 4.1-2 9.4-7.4 12C8.6 20.7 3.7 19.3 3 15Zm6-4 2 4m.9-5.5 2 4m.9-5.9 2 4",
  layout: "M4 4h16v16H4zM4 9h16M9 9v11",
  file: "M6 3h8l4 4v14H6zM14 3v5h4M9 13h6m-6 4h6",
  settings: "M4 7h16M4 12h16M4 17h16M8 5v4m8 1v4m-5 1v4",
  shield: "M12 3l8 3v5c0 5-3 8-8 10-5-2-8-5-8-10V6l8-3Zm-3 9 2 2 4-4",
  export: "M12 4v11m-4-4 4 4 4-4M4 16v4h16v-4",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  reset: "M4 10a8 8 0 1 1 1 8m-1-8V4m0 6h6",
  rotate: "M5 10a7 7 0 1 1 2 8M5 10V5m0 5h5",
  lock: "M7 10V7a5 5 0 0 1 10 0v3M5 10h14v10H5z",
  open: "M7 10V7a5 5 0 0 1 9-3M5 10h14v10H5z",
  eye: "M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6Zm9.5 2.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  warning: "M12 3 2.5 20h19L12 3Zm0 6v5m0 3v.1",
  check: "m5 12 4 4L19 6",
};
type IconName = keyof typeof ICONS;
function Icon({ name }: { name: IconName }) {
  return (
    <svg
      aria-hidden
      className="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={ICONS[name]} />
    </svg>
  );
}

const TABS: { key: string; icon: IconName; label: string }[] = [
  { key: "layout", icon: "layout", label: "配置・動線" },
  { key: "drawing", icon: "file", label: "原図・寸法" },
  { key: "production", icon: "settings", label: "条件・製造" },
  { key: "cost", icon: "shield", label: "基準・費用" },
  { key: "export", icon: "export", label: "相談用資料" },
];
const COLORS: Record<string, string> = {
  oven: "#e7ba91",
  mixer: "#d7cde3",
  proof: "#dfcb93",
  bench: "#c5dcc6",
  rack: "#e6ccd5",
  pack: "#cee1cc",
  sink: "#b9dce1",
  handwash: "#c5e0e4",
  cold: "#bcd2e7",
  storage: "#dfdec0",
};
const PLAN_LABELS: Record<
  PlanKey,
  { letter: string; title: string; subtitle: string }
> = {
  cost: { letter: "A", title: "初期費用", subtitle: "小型機器と導入費を優先" },
  flow: { letter: "B", title: "作業動線", subtitle: "工程間の移動距離を短縮" },
  capacity: {
    letter: "C",
    title: "生産余力",
    subtitle: "発酵・焼成の収容力を確保",
  },
};
const STAGE: Record<string, string> = {
  concept: "寸法未確定の概念図",
  reference: "実寸の参考配置",
  consultation: "事前相談用配置",
  editing_invalid: "要修正",
};
const PRICES: Record<string, string> = {
  example: "サンプル参考額",
  estimated: "工事費の推計",
  unpriced: "要見積り",
  reference: "メーカー標準価格",
  quote: "正式見積",
};
const CHECKS: Record<string, string> = {
  unknown: "未確認",
  consult: "個別相談",
  met: "資料上充足",
  unsupported: "未対応",
  fix: "要修正",
  na: "非該当",
};
const yen = (n: number) => "¥" + n.toLocaleString("ja-JP");
const num = (n: number) => n.toLocaleString("ja-JP");

function Tag({
  children,
  tone = "",
}: {
  children: React.ReactNode;
  tone?: string;
}) {
  return <span className={"tag " + tone}>{children}</span>;
}

function PlannerHeading({
  children,
  aside,
}: {
  children: React.ReactNode;
  aside?: React.ReactNode;
}) {
  return (
    <div className="panel-head">
      <h2>{children}</h2>
      {aside}
    </div>
  );
}

export function Planner({ data }: { data: DemoData }) {
  const [tab, setTab] = useState("layout");
  const [mode, setMode] = useState<PlanKey>("flow");
  const [draft, setDraft] = useState<Partial<Record<PlanKey, Position[]>>>({});
  const [selection, setSelection] = useState<string | null>(null);
  const [layers, setLayers] = useState({
    drawing: true,
    path: true,
    clearance: false,
  });
  const [products, setProducts] = useState(data.profile.products);
  const [hours, setHours] = useState(data.profile.hours);
  const [budget, setBudget] = useState(data.profile.budget);
  const [evidence, setEvidence] = useState<number | null>(null);
  const [notice, setNotice] = useState("");
  const plan = data.plans.find((p) => p.mode === mode)!;
  const placed = draft[mode] ?? plan.positions;
  const edited = hasMoved(plan.positions, placed);
  const changedProduction =
    hours !== data.profile.hours ||
    budget !== data.profile.budget ||
    products.some((p, i) => p.qty !== data.profile.products[i].qty);
  const issues = useMemo(
    () => (edited ? inspectEdit(plan, placed) : []),
    [edited, plan, placed],
  );
  const production = useMemo(
    () => productionUse(plan, products, hours, data.profile.products),
    [plan, products, hours, data.profile.products],
  );
  const selectedMachine = plan.equipment.find((e) => e.id === selection);
  const fixed = placed.find((e) => e.id === selection);
  const changed = edited || changedProduction;
  const selectablePlans = data.plans.map((p) => ({
    plan: p,
    info: PLAN_LABELS[p.mode],
  }));
  const pieceCount = products.reduce((acc, p) => acc + p.qty, 0);
  const previewStage = edited
    ? issues.length
      ? "境界・干渉あり"
      : "編集案・動線は要再検査"
    : STAGE[plan.stage];
  const currentDistance = edited ? null : plan.check.walking.distance_m;
  const announcedIssues = issues.length
    ? issues.length + "件の干渉を検出しました。"
    : edited
      ? "編集案の境界・干渉を確認しました。"
      : "";
  function choose(next: PlanKey) {
    setMode(next);
    setSelection(null);
    setNotice("");
  }
  function update(id: string, mutate: (p: Position) => Position) {
    setDraft((old) => {
      const list = old[mode] ?? plan.positions;
      return { ...old, [mode]: list.map((p) => (p.id === id ? mutate(p) : p)) };
    });
  }
  function move(id: string, x: number, y: number) {
    update(id, (p) => (p.locked_position ? p : { ...p, x, y }));
  }
  function reset() {
    setDraft((old) => ({ ...old, [mode]: undefined }));
    setNotice("この案を初期配置に戻しました。");
  }
  function newTab(next: string) {
    setTab(next);
    setNotice("");
  }
  function changeQuantity(product: Product, qty: number) {
    const value = Math.min(10000, Math.max(1, Math.trunc(qty) || 1));
    setProducts((old) =>
      old.map((p) => (p.name === product.name ? { ...p, qty: value } : p)),
    );
  }
  function downloadEditedCSV() {
    const headings = [
      "図面状態",
      "機器番号",
      "型式",
      "用途",
      "X (mm)",
      "Y (mm)",
      "回転",
      "価格（税抜）",
      "根拠",
    ];
    const rows = plan.equipment.map((machine) => {
      const p = placed.find((v) => v.id === machine.id)!;
      return [
        previewStage,
        machine.id,
        machine.model,
        machine.label,
        p.x,
        p.y,
        p.angle,
        machine.price ?? "要見積り",
        "架空仕様",
      ];
    });
    const line = (row: (string | number)[]) =>
      row.map((v) => '"' + String(v).replaceAll('"', '""') + '"').join(",");
    const url = URL.createObjectURL(
      new Blob(["\ufeff" + [headings, ...rows].map(line).join("\r\n")], {
        type: "text/csv;charset=utf-8",
      }),
    );
    const download = document.createElement("a");
    download.href = url;
    download.download = "kitchen-" + mode + "-編集案.csv";
    download.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice("現在の配置と機器明細を出力しました。");
  }

  return (
    <>
      <header className="brandbar">
        <div className="brand">
          <span className="brand-icon">
            <Icon name="logo" />
          </span>
          <div>
            <strong>BAKERIZATION</strong>
            <small>KITCHEN PLANNER</small>
          </div>
        </div>
        <div className="brand-actions">
          <span className="demo-mark"><i /> サンプル・架空店舗</span>
          {browserPlanner && <a className="demo-live-link" href={browserPlannerUrl}>自分の図面で試す</a>}
        </div>
      </header>
      <main>
        <div className="eyeline">
          <span>厨房設計プランナー</span>
          <span aria-hidden>/</span>
          <span>三鷹店サンプル</span>
        </div>
        <section className="hero">
          <div>
            <h1>
              三鷹ベーカリー<span className="period">。</span>
            </h1>
            <p>厨房の配置、動線、設備費用を比べる</p>
          </div>
          <dl className="quick">
            <div>
              <dt>厨房面積</dt>
              <dd>
                {plan.room_area}
                <small> m²</small>
              </dd>
            </div>
            <div>
              <dt>日産計画</dt>
              <dd>
                {num(pieceCount)}
                <small> 個</small>
              </dd>
            </div>
            <div>
              <dt>機器</dt>
              <dd>
                {plan.equipment.length}
                <small> 台</small>
              </dd>
            </div>
          </dl>
        </section>
        <nav className="tabs" aria-label="プランナーの画面">
          {TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => newTab(t.key)}
              aria-current={t.key === tab ? "page" : undefined}
            >
              <Icon name={t.icon} />
              {t.label}
            </button>
          ))}
        </nav>
        <div className="notice" role="status" aria-live="polite">
          {notice || announcedIssues}
        </div>
        {tab === "layout" && (
          <>
            <div className="plan-options" role="group" aria-label="配置案">
              {selectablePlans.map(({ plan: p, info }) => (
                <button
                  type="button"
                  key={p.mode}
                  aria-pressed={mode === p.mode}
                  onClick={() => choose(p.mode)}
                >
                  <span className="option-id">{info.letter}</span>
                  <span>
                    <b>{info.title}</b>
                    <small>{info.subtitle}</small>
                  </span>
                  <span className="option-value">
                    {p.mode === "flow" && p.check.walking.distance_m !== null
                      ? p.check.walking.distance_m + " m"
                      : yen(p.estimate.known)}
                  </span>
                </button>
              ))}
            </div>
            <div className="workspace">
              <section className="panel equipment">
                <PlannerHeading
                  aside={<span className="count">{plan.equipment.length}</span>}
                >
                  配置する機器
                </PlannerHeading>
                <div className="equipment-list">
                  {plan.equipment.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      className="equipment-button"
                      aria-pressed={selection === m.id}
                      onClick={() => setSelection(m.id)}
                    >
                      <span
                        className="equipment-id"
                        style={{ background: COLORS[m.kind] ?? "#deded3" }}
                      >
                        {m.id}
                      </span>
                      <span>
                        <b>{m.label}</b>
                        <small>{m.model}</small>
                      </span>
                    </button>
                  ))}
                </div>
              </section>
              <section className="panel diagram">
                <PlannerHeading
                  aside={
                    <Tag tone={issues.length ? "red" : edited ? "amber" : ""}>
                      {previewStage}
                    </Tag>
                  }
                >
                  {plan.title}
                </PlannerHeading>
                <div
                  className="diagram-tools"
                  role="group"
                  aria-label="図面の表示"
                >
                  {(
                    [
                      ["drawing", "原図"],
                      ["path", "動線"],
                      ["clearance", "操作域"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      aria-pressed={layers[key]}
                      disabled={key === "path" && edited}
                      onClick={() =>
                        setLayers((v) => ({ ...v, [key]: !v[key] }))
                      }
                    >
                      {label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="reset"
                    onClick={reset}
                    disabled={!draft[mode]}
                  >
                    <Icon name="reset" />
                    初期配置に戻す
                  </button>
                </div>
                <Diagram
                  plan={plan}
                  positions={placed}
                  selection={selection}
                  issueIds={new Set(issues.flatMap((i) => i.ids))}
                  showOriginal={layers.drawing}
                  showRoute={layers.path && !edited}
                  showClearance={layers.clearance}
                  data={data}
                  onSelect={setSelection}
                  onMove={move}
                />
                <div className="diagram-legend">
                  <span>
                    <i className="legend-equip" /> 機器
                  </span>
                  <span>
                    <i className="legend-clear" /> 操作・保守域
                  </span>
                  <span>
                    <i className="legend-path" /> 工程間の動線
                  </span>
                  <span className="legend-help">機器を選んでドラッグ</span>
                </div>
                {selectedMachine && fixed && (
                  <MachineDetails
                    machine={selectedMachine}
                    position={fixed}
                    onMove={(x, y) => move(fixed.id, x, y)}
                    onRotate={() =>
                      update(fixed.id, (p) =>
                        p.locked_position
                          ? p
                          : { ...p, angle: (p.angle + 90) % 360 },
                      )
                    }
                    onLock={() =>
                      update(fixed.id, (p) => ({
                        ...p,
                        locked_position: !p.locked_position,
                      }))
                    }
                  />
                )}
              </section>
              <aside className="metrics">
                <section className="panel">
                  <PlannerHeading>既知の費用</PlannerHeading>
                  <span className="large-number">
                    {yen(plan.estimate.known)}
                  </span>
                  <p className="muted">機器の既知小計・税抜</p>
                  <div className="separator" />
                  <dl className="mini-stats">
                    <div>
                      <dt>工事費の推計</dt>
                      <dd>
                        {yen(plan.estimate.estimate_range[0])}–
                        {yen(plan.estimate.estimate_range[1])}
                      </dd>
                    </div>
                    <div>
                      <dt>要見積り</dt>
                      <dd>{plan.estimate.unknown.length} 件</dd>
                    </div>
                    <div>
                      <dt>製造動線 / 1巡</dt>
                      <dd>
                        {currentDistance == null
                          ? "要再検査"
                          : currentDistance + " m"}
                      </dd>
                    </div>
                  </dl>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => newTab("cost")}
                  >
                    費用と根拠を見る <Icon name="arrow" />
                  </button>
                </section>
                <section className="panel">
                  <PlannerHeading>確認事項</PlannerHeading>
                  {issues.length ? (
                    <ul className="issue-list">
                      {issues.map((i) => (
                        <li key={i.text}>{i.text}</li>
                      ))}
                    </ul>
                  ) : (
                    <div className="confirmation">
                      <span>
                        <Icon name="warning" />
                      </span>
                      <p>
                        {edited
                          ? "境界と干渉を検査しました。動線・設備接続は再確認してください。"
                          : "保健所の施設基準、搬入経路、床荷重は確認が必要です。"}
                      </p>
                    </div>
                  )}
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => newTab("export")}
                  >
                    相談用資料へ <Icon name="arrow" />
                  </button>
                </section>
              </aside>
            </div>
          </>
        )}
        {tab === "drawing" && (
          <div className="content-grid">
            <section className="panel">
              <PlannerHeading
                aside={
                  <a
                    className="button compact"
                    href={asset("source.pdf")}
                    download
                  >
                    原図 PDF
                  </a>
                }
              >
                原図の読取り
              </PlannerHeading>
              <SourceDrawing reading={data.reading} evidence={evidence} />
            </section>
            <section className="panel">
              <PlannerHeading>原図の寸法候補</PlannerHeading>
              <dl className="mini-stats">
                <div>
                  <dt>人が確認した横寸法</dt>
                  <dd>{num(plan.scene.width)} mm</dd>
                </div>
                <div>
                  <dt>人が確認した縦寸法</dt>
                  <dd>{num(plan.scene.depth)} mm</dd>
                </div>
                <div>
                  <dt>サンプル上の誤差幅</dt>
                  <dd>±{plan.scene.error_mm} mm</dd>
                </div>
              </dl>
              <p className="muted helper">
                注記を押すと、原図の該当箇所を強調します。
              </p>
              <div className="evidence-list">
                {data.reading.evidence.map((v, i) => (
                  <button
                    type="button"
                    key={i}
                    aria-pressed={evidence === i}
                    onClick={() => setEvidence(i)}
                  >
                    <b>{v.text}</b>
                    <small>
                      {v.method === "pdf_text" ? "原図テキスト" : "画像OCR"}
                      {v.disagreement ? " · 要照合" : ""}
                    </small>
                  </button>
                ))}
              </div>
            </section>
          </div>
        )}
        {tab === "production" && (
          <div className="content-grid wide">
            <section className="panel">
              <PlannerHeading
                aside={
                  <button
                    type="button"
                    className="button compact"
                    onClick={() => {
                      setProducts(data.profile.products);
                      setHours(data.profile.hours);
                      setBudget(data.profile.budget);
                      setNotice("初期条件に戻しました。");
                    }}
                  >
                    初期条件に戻す
                  </button>
                }
              >
                製造・予算条件
              </PlannerHeading>
              <div className="input-grid">
                {products.map((p) => (
                  <label key={p.name}>
                    {p.name}（個 / 日）
                    <input
                      type="number"
                      min={1}
                      max={10000}
                      value={p.qty}
                      onChange={(e) =>
                        changeQuantity(p, Number(e.target.value))
                      }
                    />
                    <small>
                      {p.grams} g / 個 · 天板 {p.tray}
                    </small>
                  </label>
                ))}
                <label>
                  利用時間（時間 / 日）
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={hours}
                    onChange={(e) =>
                      setHours(
                        Math.max(1, Math.min(24, Number(e.target.value) || 1)),
                      )
                    }
                  />
                </label>
                <label>
                  導入予算（円・税抜）
                  <input
                    type="number"
                    min={0}
                    max={100000000}
                    step={10000}
                    value={budget}
                    onChange={(e) =>
                      setBudget(
                        Math.max(
                          0,
                          Math.min(100000000, Number(e.target.value) || 0),
                        ),
                      )
                    }
                  />
                </label>
              </div>
              <p className="muted helper">
                入力した値で、現在の配置案の製造時間を再計算します。
              </p>
            </section>
            <section className="panel">
              <PlannerHeading>工程別の稼働目安</PlannerHeading>
              <p className="muted helper">
                {plan.title} · 日産 {num(pieceCount)} 個
              </p>
              <dl className="mini-stats">
                {production.map((p) => (
                  <div key={p.kind}>
                    <dt>{p.label}</dt>
                    <dd>
                      {p.unknown ? (
                        <Tag tone="amber">仕様を確認</Tag>
                      ) : (
                        <span>
                          {num(p.minutes)} / {num(p.available)} 分{" "}
                          {p.short ? <Tag tone="red">時間不足</Tag> : null}
                        </span>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
              <p className="muted helper">
                共有機器の必要時間を合算しています。販売時刻に間に合う工程順序は別途確認が必要です。
              </p>
            </section>
          </div>
        )}
        {tab === "cost" && (
          <div className="stack">
            <section className="panel">
              <PlannerHeading aside={<Tag tone="amber">総額未確定</Tag>}>
                設備・工事費の明細
              </PlannerHeading>
              <div className="cost-summary">
                <div>
                  <small>既知の機器小計 / 税抜</small>
                  <b>{yen(plan.estimate.known)}</b>
                </div>
                <div>
                  <small>工事費の推計範囲</small>
                  <b>
                    {yen(plan.estimate.estimate_range[0])}–
                    {yen(plan.estimate.estimate_range[1])}
                  </b>
                </div>
                <div>
                  <small>入力した予算</small>
                  <b>{yen(budget)}</b>
                </div>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      {["項目", "価格区分", "税抜金額", "根拠・確認事項"].map(
                        (v) => (
                          <th key={v} scope="col">
                            {v}
                          </th>
                        ),
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {plan.estimate.lines.map((v, i) => (
                      <tr key={i}>
                        <th scope="row">
                          {v.equipment_id && (
                            <span className="inline-id">{v.equipment_id}</span>
                          )}
                          {v.label}
                        </th>
                        <td>{PRICES[v.type] ?? v.type}</td>
                        <td>
                          {v.min == null
                            ? "—"
                            : v.min === v.max
                              ? yen(v.min)
                              : yen(v.min) + "–" + yen(v.max ?? v.min)}
                        </td>
                        <td>{v.unknown ?? v.basis}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            <section className="panel">
              <PlannerHeading>施設基準の確認</PlannerHeading>
              <p className="muted helper">
                三鷹市のパン製造販売を想定。
                <a
                  href={plan.facility.office_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  所管窓口を確認 ↗
                </a>
              </p>
              <div className="rules">
                {plan.facility.findings.map((v) => (
                  <details key={v.id}>
                    <summary>
                      <b>{v.label}</b>
                      <Tag tone="amber">{CHECKS[v.status]}</Tag>
                    </summary>
                    <p>{v.reason}</p>
                    <p className="muted">
                      {v.clause} · {v.version ?? "確認済みの基準版は未登録"}
                    </p>
                    <a href={v.source} target="_blank" rel="noreferrer">
                      条例の原資料 ↗
                    </a>
                  </details>
                ))}
              </div>
            </section>
          </div>
        )}
        {tab === "export" && (
          <div className="content-grid wide">
            <section className="panel">
              <PlannerHeading>相談用サンプルを保存</PlannerHeading>
              <h3>{plan.title}</h3>
              <p className="muted helper">
                PDFには実寸配置図、機器表、費用、施設基準の確認事項が入っています。
              </p>
              <div className="download-list">
                <a
                  className="button primary"
                  href={asset(mode + ".pdf")}
                  download
                >
                  <Icon name="export" />
                  初期案 PDF
                </a>
                <a className="button" href={asset(mode + ".csv")} download>
                  <Icon name="export" />
                  初期案 CSV
                </a>
                {changed && (
                  <button
                    type="button"
                    className="button"
                    onClick={downloadEditedCSV}
                  >
                    <Icon name="export" />
                    現在の機器・配置 CSV
                  </button>
                )}
              </div>
              {changed && (
                <div className="confirmation">
                  <span>
                    <Icon name="warning" />
                  </span>
                  <p>
                    初期案のPDFには編集内容が反映されません。現在の位置は編集案CSVで確認できます。
                  </p>
                </div>
              )}
            </section>
            <section className="panel">
              <PlannerHeading>事前に確認すること</PlannerHeading>
              <ol className="checklist">
                {[
                  ...plan.facility.consult,
                  ...plan.check.installation_unknown,
                ].map((v) => (
                  <li key={v}>{v}</li>
                ))}
              </ol>
              <p className="muted helper">
                実店舗の許可や施工可否は個別に確認します。
              </p>
            </section>
          </div>
        )}
        <footer>
          架空の店舗・設備・価格を使用する操作デモです。実図面の送信機能はありません。
        </footer>
      </main>
    </>
  );
}

function Diagram({
  plan,
  positions,
  selection,
  issueIds,
  showOriginal,
  showRoute,
  showClearance,
  data,
  onSelect,
  onMove,
}: {
  plan: Plan;
  positions: Position[];
  selection: string | null;
  issueIds: Set<string>;
  showOriginal: boolean;
  showRoute: boolean;
  showClearance: boolean;
  data: DemoData;
  onSelect: (id: string) => void;
  onMove: (id: string, x: number, y: number) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const grip = useRef<{
    id: string;
    cursor: DOMPoint;
    x: number;
    y: number;
  } | null>(null);
  const s = plan.scene,
    w = s.width,
    h = s.depth,
    pad = 820;
  const [sx, sy, ox, oy] = s.transform;
  const poly = s.poly.map((p) => p.join(",")).join(" ");
  function location(evt: ReactPointerEvent) {
    return new DOMPoint(evt.clientX, evt.clientY).matrixTransform(
      svg.current!.getScreenCTM()!.inverse(),
    );
  }
  function grab(evt: ReactPointerEvent<SVGGElement>, p: Position) {
    onSelect(p.id);
    if (p.locked_position || evt.button !== 0) return;
    svg.current!.setPointerCapture(evt.pointerId);
    grip.current = { id: p.id, cursor: location(evt), x: p.x, y: p.y };
  }
  return (
    <svg
      ref={svg}
      className="plan-svg"
      viewBox={`${-pad} ${-pad} ${w + 2 * pad} ${h + 2 * pad}`}
      role="group"
      aria-label="厨房の平面図"
      onPointerMove={(evt) => {
        if (!grip.current) return;
        const { id, cursor, x, y } = grip.current,
          pos = location(evt);
        if (Math.hypot(pos.x - cursor.x, pos.y - cursor.y) < 12) return;
        onMove(
          id,
          Math.round((x + pos.x - cursor.x) / 20) * 20,
          Math.round((y + pos.y - cursor.y) / 20) * 20,
        );
      }}
      onPointerUp={() => {
        grip.current = null;
      }}
      onPointerCancel={() => {
        grip.current = null;
      }}
    >
      <defs>
        <pattern
          id="grid"
          width="250"
          height="250"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M250 0H0V250"
            fill="none"
            stroke="#dfe3d8"
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
          />
        </pattern>
        <clipPath id="room">
          <polygon points={poly} />
        </clipPath>
      </defs>
      <rect
        x={-pad}
        y={-pad}
        width={w + 2 * pad}
        height={h + 2 * pad}
        fill="#edf0e7"
      />
      <rect
        x={-pad}
        y={-pad}
        width={w + 2 * pad}
        height={h + 2 * pad}
        fill="url(#grid)"
      />
      <polygon
        points={poly}
        fill="#f8f9f0"
        stroke="#435a4d"
        strokeWidth={2.2}
        vectorEffect="non-scaling-stroke"
      />
      {showOriginal && (
        <image
          href={asset("source.png")}
          x={-ox}
          y={-oy}
          width={data.reading.width * sx}
          height={data.reading.height * sy}
          preserveAspectRatio="none"
          clipPath="url(#room)"
          opacity=".24"
        />
      )}
      {s.elements.map((e) =>
        ["water", "drain", "power", "exhaust", "gas"].includes(e.kind) ? (
          <g key={e.id}>
            <title>{e.label}</title>
            <circle
              cx={e.x + e.w / 2}
              cy={e.y + e.d / 2}
              r={75}
              fill={e.kind === "power" ? "#a58154" : "#6094a0"}
            />
          </g>
        ) : (
          <g key={e.id}>
            <title>{e.label}</title>
            <rect
              x={e.x}
              y={e.y}
              width={e.w}
              height={e.d}
              rx={22}
              fill={e.kind === "door" ? "#f0f0da" : "#a1aea0"}
              fillOpacity={0.75}
              stroke="#7b8a7e"
              strokeDasharray={e.kind === "door" ? "4 4" : undefined}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        ),
      )}
      {showRoute &&
        plan.check.walking.segments.map((s, i) => (
          <polyline
            key={i}
            points={s.map((p) => p.join(",")).join(" ")}
            fill="none"
            stroke="#678e60"
            strokeWidth={1.9}
            strokeDasharray="5 4"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      {positions.map((p) => {
        const machine = plan.equipment.find((e) => e.id === p.id)!;
        const {
          body: [x, y, ew, ed],
          reserve: [rx, ry, rw, rd],
        } = footprint(p, machine);
        const picked = selection === p.id,
          issue = issueIds.has(p.id);
        return (
          <g
            key={p.id}
            className="machine"
            tabIndex={0}
            role="button"
            aria-label={p.id + " " + machine.label}
            aria-pressed={picked}
            onPointerDown={(evt) => grab(evt, p)}
            onKeyDown={(evt) => {
              if (evt.key === "Enter" || evt.key === " ") {
                evt.preventDefault();
                onSelect(p.id);
                return;
              }
              if (
                p.locked_position ||
                !["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(
                  evt.key,
                )
              )
                return;
              evt.preventDefault();
              onSelect(p.id);
              const step = evt.shiftKey ? 100 : 20;
              onMove(
                p.id,
                x +
                  (evt.key === "ArrowLeft"
                    ? -step
                    : evt.key === "ArrowRight"
                      ? step
                      : 0),
                y +
                  (evt.key === "ArrowUp"
                    ? -step
                    : evt.key === "ArrowDown"
                      ? step
                      : 0),
              );
            }}
          >
            <title>{machine.label + " " + machine.model}</title>
            {(showClearance || picked || issue) && (
              <rect
                className="reserve"
                x={rx}
                y={ry}
                width={rw}
                height={rd}
                rx={20}
                fill="none"
                stroke={issue ? "#a44439" : "#7d9b84"}
                strokeDasharray="4 3"
                vectorEffect="non-scaling-stroke"
              />
            )}
            <rect
              className="body"
              x={x}
              y={y}
              width={ew}
              height={ed}
              rx={50}
              fill={COLORS[machine.kind] ?? "#deded3"}
              stroke={issue ? "#9b4039" : picked ? "#294f3d" : "#78897d"}
              strokeWidth={picked || issue ? 2 : 1.05}
              vectorEffect="non-scaling-stroke"
            />
            <text
              x={x + ew / 2}
              y={y + ed * 0.61}
              textAnchor="middle"
              fontSize={Math.min(176, ew * 0.28)}
              fontWeight={780}
              fill="#283f33"
            >
              {p.id}
            </text>
          </g>
        );
      })}
      <path
        d={`M0 ${h + 315}h1000m-1000 -55v110m1000 -110v110`}
        fill="none"
        stroke="#3d5d48"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
      <text x={0} y={h + 570} fontSize={165} fill="#53695a">
        1 m
      </text>
      <text x={w} y={h + 485} textAnchor="end" fontSize={165} fill="#53695a">
        {num(w)} × {num(h)} mm
      </text>
    </svg>
  );
}

function MachineDetails({
  machine,
  position,
  onMove,
  onRotate,
  onLock,
}: {
  machine: Equipment;
  position: Position;
  onMove: (x: number, y: number) => void;
  onRotate: () => void;
  onLock: () => void;
}) {
  const { x, y, locked_position: locked } = position;
  return (
    <div className="machine-details">
      <div>
        <b>
          {machine.label} · {machine.model}
        </b>
        <small>
          {machine.w} × {machine.d} mm ·{" "}
          {machine.price == null ? "要見積り" : yen(machine.price)}
        </small>
      </div>
      <label>
        X{" "}
        <input
          aria-label="機器のX座標"
          type="number"
          step={20}
          value={x}
          disabled={locked}
          onChange={(e) => onMove(Number(e.target.value), y)}
        />
      </label>
      <label>
        Y{" "}
        <input
          aria-label="機器のY座標"
          type="number"
          step={20}
          value={y}
          disabled={locked}
          onChange={(e) => onMove(x, Number(e.target.value))}
        />
      </label>
      <button
        type="button"
        className="button compact"
        onClick={onRotate}
        disabled={locked}
      >
        <Icon name="rotate" />
        回転
      </button>
      <button type="button" className="button compact" onClick={onLock}>
        <Icon name={locked ? "open" : "lock"} />
        {locked ? "解除" : "固定"}
      </button>
    </div>
  );
}

function SourceDrawing({
  reading,
  evidence,
}: {
  reading: DemoData["reading"];
  evidence: number | null;
}) {
  const box = evidence == null ? null : reading.evidence[evidence]?.box;
  return (
    <svg
      className="source-svg"
      viewBox={`0 0 ${reading.width} ${reading.height}`}
      role="img"
      aria-label="架空店舗の原図と抽出注記"
    >
      <image
        href={asset("source.png")}
        width={reading.width}
        height={reading.height}
      />
      {box && (
        <rect
          x={box[0] - 8}
          y={box[1] - 8}
          width={box[2] - box[0] + 16}
          height={box[3] - box[1] + 16}
          fill="#edc770"
          fillOpacity=".45"
          stroke="#a76d24"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}
