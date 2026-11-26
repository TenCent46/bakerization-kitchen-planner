"use client";

import { useState } from "react";
import { footprint } from "../../lib/demo";
import { pending } from "../../lib/live";
import type { Job, LivePlan, ProjectDetail } from "../../lib/live";

const number = new Intl.NumberFormat("ja-JP");
const yen = (amount: number) => "¥" + number.format(amount);
const statuses: Record<string, string> = {
  concept: "寸法未確定の概念図",
  reference: "実寸の参考配置",
  consultation: "事前相談用配置",
  editing_invalid: "要修正",
};
const facilityStatuses: Record<string, string> = {
  unknown: "未確認",
  consult: "個別相談",
  met: "資料上充足",
  unsupported: "未対応",
  fix: "要修正",
  na: "非該当",
};

export function LayoutResults({
  layouts,
  job,
}: {
  layouts: ProjectDetail["layouts"];
  job: Job | null;
}) {
  const [selection, setSelection] = useState("");
  const plan = (layouts.find((item) => item.id === selection) ?? layouts[0])
    ?.plan;
  const reasons = job?.result?.run?.reasons ?? [];
  return (
    <>
      {job && (
        <p role="status">
          {job.message}
          {pending(job) && " · " + job.progress + "%"}
        </p>
      )}
      {!plan && reasons.length > 0 && (
        <ul className="live-list">
          {reasons.map((reason, i) => (
            <li key={i}>{reason}</li>
          ))}
        </ul>
      )}
      {plan && (
        <div className="live-result">
          <div className="live-row" role="group" aria-label="配置案">
            {layouts.map((item) => (
              <button
                type="button"
                key={item.id}
                aria-pressed={item.plan === plan}
                onClick={() => setSelection(item.id)}
              >
                {item.plan.title}
              </button>
            ))}
          </div>
          <div className="live-layout">
            <div>
              <h3>{plan.title}</h3>
              <p className="live-muted">{statuses[plan.stage] ?? plan.stage}</p>
              <LayoutDrawing plan={plan} />
            </div>
            <div>
              <h3>機器の既知小計 · 税抜</h3>
              <p className="live-amount">{yen(plan.estimate.known)}</p>
              {plan.estimate.unknown.length > 0 && (
                <p className="live-muted">
                  要見積り {plan.estimate.unknown.length} 件 ·
                  導入費総額は未確定
                </p>
              )}
              <ol className="live-list">
                {plan.equipment.map((machine) => (
                  <li key={machine.id}>
                    <b>
                      {machine.id}　{machine.label}
                    </b>
                    <div>
                      {machine.model} ·{" "}
                      {machine.price == null ? "要見積り" : yen(machine.price)}
                    </div>
                  </li>
                ))}
              </ol>
              {[
                ...plan.check.violations,
                ...plan.check.unknown,
                ...plan.check.installation_unknown,
              ].length > 0 && (
                <details className="live-options" open>
                  <summary>配置・施工の確認事項</summary>
                  <ul className="live-list">
                    {[
                      ...new Set([
                        ...plan.check.violations,
                        ...plan.check.unknown,
                        ...plan.check.installation_unknown,
                      ]),
                    ].map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          </div>
          <details className="live-options">
            <summary>施設基準の確認事項</summary>
            <ul className="live-list">
              {plan.facility.findings.map((finding) => (
                <li key={finding.id}>
                  <b>
                    {finding.label} ·{" "}
                    {facilityStatuses[finding.status] ?? finding.status}
                  </b>
                  <p>{finding.reason}</p>
                </li>
              ))}
            </ul>
          </details>
        </div>
      )}
    </>
  );
}

function LayoutDrawing({ plan }: { plan: LivePlan }) {
  const scene = plan.scene;
  if (!scene || !plan.positions.length)
    return <p>実寸の配置図はまだありません。</p>;
  const margin = Math.max(scene.width, scene.depth) * 0.045;
  return (
    <svg
      className="live-layout-sheet"
      role="img"
      aria-label="機器と製造動線の実寸配置図"
      viewBox={`${-margin} ${-margin} ${scene.width + margin * 2} ${scene.depth + margin * 2}`}
    >
      <polygon
        points={scene.poly.map((point) => point.join(",")).join(" ")}
        className="live-layout-outline"
      />
      {scene.elements.map((item) => (
        <rect
          key={item.id}
          x={item.x}
          y={item.y}
          width={item.w}
          height={item.d}
          className="live-layout-fixed"
        >
          <title>{item.label}</title>
        </rect>
      ))}
      {plan.check.walking.segments.map((segment, i) => (
        <polyline
          key={i}
          points={segment.map((point) => point.join(",")).join(" ")}
          className="live-layout-route"
        />
      ))}
      {plan.positions.map((position) => {
        const equipment = plan.equipment.find(
          (item) => item.id === position.id,
        );
        if (!equipment) return null;
        const {
          body: [x, y, w, d],
        } = footprint(position, equipment);
        return (
          <g key={position.id}>
            <rect
              x={x}
              y={y}
              width={w}
              height={d}
              className="live-layout-equipment"
            >
              <title>
                {equipment.label} {equipment.model}
              </title>
            </rect>
            <text
              x={x + w / 2}
              y={y + d * 0.58}
              textAnchor="middle"
              fontSize={Math.min(w * 0.28, scene.width * 0.02)}
            >
              {equipment.id}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
