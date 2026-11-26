"use client";

import { useState } from "react";
import type { PointerEvent } from "react";
import type { Point } from "../../lib/demo";
import type { FixedObject, Geometry, ProjectDetail } from "../../lib/live";
import { pixelBox, scaleProblem } from "../../lib/live";

type Mode = "boundary" | "x" | "y" | FixedObject["kind"];
type Read = NonNullable<ProjectDetail["state"]["reading"]>;

const tools: { id: Mode; label: string; instruction: string }[] = [
  {
    id: "boundary",
    label: "厨房の内法",
    instruction:
      "厨房の内側の角を順にクリックします。3点以上指定して内法を確定してください。",
  },
  {
    id: "x",
    label: "横の基準線",
    instruction:
      "水平な寸法線の両端をクリックし、横方向の実寸を下に入力してください。",
  },
  {
    id: "y",
    label: "縦の基準線",
    instruction:
      "垂直な寸法線の両端をクリックし、縦方向の実寸を下に入力してください。",
  },
  {
    id: "column",
    label: "柱",
    instruction: "柱を囲む長方形の対角を2点指定してください。",
  },
  {
    id: "fixed",
    label: "固定設備",
    instruction: "移設できない設備を囲む長方形の対角を2点指定してください。",
  },
  {
    id: "wall",
    label: "内壁・段差",
    instruction: "設備を置けない範囲の対角を2点指定してください。",
  },
  {
    id: "door",
    label: "搬入口",
    instruction:
      "搬入口の有効幅と、扉を開放したときの占有範囲を長方形で指定してください。",
  },
];

const lineKey = (a: Point, i: number) => a.join(":") + ":" + i;

export function DrawingEditor({
  read,
  image,
  scale,
  disabled,
  onChange,
  onSave,
}: {
  read: Read;
  image: string;
  scale: Geometry;
  disabled: boolean;
  onChange: () => void;
  onSave: (geometry: Geometry) => Promise<void>;
}) {
  const [draft, setDraft] = useState(scale);
  const [mode, setMode] = useState<Mode | null>(null);
  const [points, setPoints] = useState<Point[]>([]);
  const [selectedEvidence, setEvidence] = useState<number | null>(null);
  const [showLines, setShowLines] = useState(true);
  const [checked, setChecked] = useState(
    scale.confirmed && scale.dimension_confirmed,
  );
  const [placementError, setPlacementError] = useState("");
  const issue = scaleProblem(draft);
  const focus =
    selectedEvidence == null ? null : read.evidence[selectedEvidence];

  function amend(next: Geometry) {
    setDraft(next);
    setChecked(false);
    onChange();
  }

  function changeMode(next: Mode | null) {
    setMode(next);
    setPoints([]);
    setPlacementError("");
  }

  function clickDrawing(event: PointerEvent<SVGSVGElement>) {
    if (!mode || disabled || event.button !== 0) return;
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const location = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      matrix.inverse(),
    );
    if (
      location.x < 0 ||
      location.x > read.width ||
      location.y < 0 ||
      location.y > read.height
    )
      return;
    const point: Point = [
      Math.round(location.x * 10) / 10,
      Math.round(location.y * 10) / 10,
    ];
    if (mode === "boundary") {
      if (points.length < 48) setPoints((prev) => [...prev, point]);
      else setPlacementError("内法は48点までです。");
      return;
    }
    const first = points[0];
    if (!first) {
      setPoints([point]);
      return;
    }
    if (mode === "x" || mode === "y") {
      const axis = mode === "x" ? 0 : 1;
      const span = Math.abs(point[axis] - first[axis]);
      const skew = Math.abs(point[1 - axis] - first[1 - axis]);
      if (span < 10 || skew > Math.max(3, span * 0.035)) {
        setPlacementError(
          "原図上で10 px以上の水平・垂直の寸法線を選んでください。",
        );
        return;
      }
      const reference = {
        a: first,
        b: point,
        mm: draft.axes[mode]?.mm ?? 0,
        method: "原図の寸法を利用者が確認",
      };
      amend({ ...draft, axes: { ...draft.axes, [mode]: reference } });
    } else {
      const bounds = pixelBox(first, point);
      if (bounds.w < 1 || bounds.d < 1) {
        setPlacementError("対角の2点で幅のある範囲を指定してください。");
        return;
      }
      if (draft.elements.length >= 100) {
        setPlacementError("図面上の固定物は100件までです。");
        return;
      }
      const item: FixedObject = {
        ...bounds,
        id: crypto.randomUUID(),
        kind: mode,
        label: tools.find((tool) => tool.id === mode)!.label,
        locked: false,
        confirmed: true,
        entrance: mode === "door",
        swing: mode === "door" ? "図面上の開放域を確認" : "",
      };
      amend({ ...draft, elements: [...draft.elements, item] });
    }
    changeMode(null);
  }

  function updateDimension(axis: "x" | "y", raw: string) {
    const reference = draft.axes[axis];
    if (!reference) return;
    amend({
      ...draft,
      axes: { ...draft.axes, [axis]: { ...reference, mm: Number(raw) } },
    });
  }

  function acceptBoundary() {
    if (points.length < 3) return;
    amend({ ...draft, boundary: points });
    changeMode(null);
  }

  return (
    <div className="live-drawing">
      <div className="live-drawing-main">
        <div
          className="live-row live-drawing-tools"
          role="group"
          aria-label="図面上の指定"
        >
          {tools.map((tool) => (
            <button
              type="button"
              key={tool.id}
              disabled={disabled}
              aria-pressed={mode === tool.id}
              onClick={() => changeMode(mode === tool.id ? null : tool.id)}
            >
              {tool.label}
            </button>
          ))}
          <button
            type="button"
            aria-pressed={showLines}
            onClick={() => setShowLines((prev) => !prev)}
          >
            読取線
          </button>
        </div>
        {mode && (
          <div className="live-row">
            <p className="live-muted">
              {tools.find((tool) => tool.id === mode)!.instruction}
            </p>
            {mode === "boundary" && (
              <button
                type="button"
                disabled={points.length < 3 || disabled}
                onClick={acceptBoundary}
              >
                内法を確定
              </button>
            )}
            <button type="button" onClick={() => changeMode(null)}>
              選択を中止
            </button>
          </div>
        )}
        {placementError && (
          <p className="live-alert" role="alert">
            {placementError}
          </p>
        )}
        <svg
          role="img"
          aria-label="平面図の原画像・読取線・確認済みの図形"
          className={"live-sheet" + (mode ? " live-sheet-active" : "")}
          viewBox={`0 0 ${read.width} ${read.height}`}
          onPointerDown={clickDrawing}
        >
          <image href={image} width={read.width} height={read.height} />
          {showLines &&
            read.lines.map(({ line: [x1, y1, x2, y2] }, i) => (
              <line
                key={i}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                className="live-read-line"
              />
            ))}
          {draft.boundary.length >= 3 && (
            <polygon
              points={draft.boundary.map((a) => a.join(",")).join(" ")}
              className="live-outline"
            />
          )}
          {Object.entries(draft.axes).map(([axis, c]) => (
            <line
              key={axis}
              x1={c.a[0]}
              y1={c.a[1]}
              x2={c.b[0]}
              y2={c.b[1]}
              className="live-scale-line"
            />
          ))}
          {draft.elements.map((e) => (
            <rect
              key={e.id}
              x={e.x}
              y={e.y}
              width={e.w}
              height={e.d}
              className={e.entrance ? "live-door" : "live-blocker"}
            >
              <title>{e.label}</title>
            </rect>
          ))}
          {focus && (
            <rect
              className="live-ocr-mark"
              x={focus.box[0]}
              y={focus.box[1]}
              width={focus.box[2] - focus.box[0]}
              height={focus.box[3] - focus.box[1]}
            />
          )}
          {points.length > 1 && (
            <polyline
              points={points.map((a) => a.join(",")).join(" ")}
              className="live-scale-line"
              fill="none"
            />
          )}
          {points.map((p, i) => (
            <circle
              key={lineKey(p, i)}
              cx={p[0]}
              cy={p[1]}
              r={4}
              fill="#8a4e9c"
            />
          ))}
        </svg>
      </div>
      <div className="live-drawing-side">
        <div className="live-fields">
          <label>
            横の実寸（mm）
            <input
              type="number"
              min="100"
              max="50000"
              step="any"
              disabled={disabled || !draft.axes.x}
              value={draft.axes.x?.mm || ""}
              onChange={(e) => updateDimension("x", e.target.value)}
            />
          </label>
          <label>
            縦の実寸（mm）
            <input
              type="number"
              min="100"
              max="50000"
              step="any"
              disabled={disabled || !draft.axes.y}
              value={draft.axes.y?.mm || ""}
              onChange={(e) => updateDimension("y", e.target.value)}
            />
          </label>
          <label>
            寸法の誤差上限（mm）
            <input
              type="number"
              min="0"
              max="1000"
              step="any"
              placeholder="不明"
              disabled={disabled}
              value={draft.error_mm ?? ""}
              onChange={(e) =>
                amend({
                  ...draft,
                  error_mm: e.target.value ? Number(e.target.value) : null,
                })
              }
            />
          </label>
        </div>
        {draft.elements.length > 0 && (
          <ul className="live-list">
            {draft.elements.map((e) => (
              <li key={e.id}>
                {e.label}{" "}
                <button
                  type="button"
                  disabled={disabled || e.locked}
                  onClick={() =>
                    amend({
                      ...draft,
                      elements: draft.elements.filter(
                        (item) => item.id !== e.id,
                      ),
                    })
                  }
                >
                  取り除く
                </button>
              </li>
            ))}
          </ul>
        )}
        <label className="live-check">
          <input
            type="checkbox"
            checked={checked}
            disabled={disabled || Boolean(issue)}
            onChange={(e) => {
              setChecked(e.target.checked);
              onChange();
            }}
          />
          原図の寸法・厨房の内法・固定物・搬入口を確認しました
        </label>
        {issue && <p className="live-muted">{issue}</p>}
        <button
          type="button"
          className="live-primary"
          disabled={disabled || !checked || Boolean(issue) || mode !== null}
          onClick={() => onSave(draft)}
        >
          実寸・図形を確認して保存
        </button>
        {read.warnings.length > 0 && (
          <ul className="live-list live-muted">
            {read.warnings.map((w) => (
              <li key={w}>{w}</li>
            ))}
          </ul>
        )}
        <details open={read.evidence.length > 0}>
          <summary>読み取った注記（{read.evidence.length}件）</summary>
          <ul className="live-evidence">
            {read.evidence.map((entry, i) => (
              <li key={i}>
                <button
                  type="button"
                  aria-pressed={selectedEvidence === i}
                  onClick={() => setEvidence(selectedEvidence === i ? null : i)}
                >
                  <b>{entry.text}</b>
                  <small>
                    {entry.method === "pdf_text" ? "PDF原文" : "画像OCR"}
                    {entry.disagreement && " · 要照合"}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        </details>
      </div>
    </div>
  );
}
