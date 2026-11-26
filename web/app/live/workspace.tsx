"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import type { Product } from "../../lib/demo";
import { DrawingEditor } from "./drawing-editor";
import { LayoutResults } from "./layout-results";
import { browserHttp } from "../../lib/browser-projects";
import { browserPlanner, browserPlannerUrl } from "../../lib/browser-engine";
import {
  EMPTY_GEOMETRY,
  PlannerApiError,
  http,
  pending,
  scaleProblem,
} from "../../lib/live";
import type {
  Geometry,
  Job,
  Project,
  ProjectDetail,
  Session,
  Setup,
} from "../../lib/live";

const request = browserPlanner ? browserHttp : http;

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "処理に失敗しました。";
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="live-panel">
      <h2>{title}</h2>
      {children}
    </section>
  );
}

export function LivePlanner() {
  const [session, setSession] = useState<Session | null>(null);
  const [connecting, setConnecting] = useState(true);
  const [projects, setProjects] = useState<Project[]>([]);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const opened = useRef<string | null>(null);

  const reloadProjects = useCallback(async () => {
    setProjects(await request<Project[]>("/projects"));
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    request<Session>("/session", { signal: controller.signal })
      .then(async (user) => {
        setSession(user);
        setProjects(
          await request<Project[]>("/projects", { signal: controller.signal }),
        );
      })
      .catch((error) => {
        if (
          !controller.signal.aborted &&
          !(error instanceof PlannerApiError && error.status === 401)
        ) {
          setNotice(errorMessage(error));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setConnecting(false);
      });
    return () => controller.abort();
  }, []);

  async function perform(action: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setNotice(null);
    try {
      await action();
    } catch (error) {
      setNotice(errorMessage(error));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const open = useCallback(async (id: string) => {
    opened.current = id;
    const value = await request<ProjectDetail>("/projects/" + id);
    if (opened.current === id) setDetail(value);
  }, []);

  const job = detail?.jobs[0];
  const jobId = job && pending(job) ? job.id : null;
  const projectId = detail?.project.id;

  useEffect(() => {
    if (!jobId || !projectId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const latest = await request<Job>("/jobs/" + jobId, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!pending(latest)) {
          const result = await request<ProjectDetail>("/projects/" + projectId, {
            signal: controller.signal,
          });
          if (!controller.signal.aborted && opened.current === projectId)
            setDetail(result);
          return;
        }
        setDetail((current) =>
          current && current.project.id === projectId
            ? {
                ...current,
                jobs: current.jobs.map((item) =>
                  item.id === latest.id ? latest : item,
                ),
              }
            : current,
        );
        timer = setTimeout(poll, 1100);
      } catch (error) {
        if (!controller.signal.aborted) setNotice(errorMessage(error));
      }
    }
    timer = setTimeout(poll, 850);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [jobId, projectId]);

  function form(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    return new FormData(event.currentTarget);
  }

  function signIn(event: FormEvent<HTMLFormElement>) {
    const fields = form(event);
    return perform(async () => {
      const name = fields.get("name");
      const password = fields.get("password");
      await request("/session", { method: "POST", body: { name, password } });
      const user = await request<Session>("/session");
      await reloadProjects();
      setSession(user);
    });
  }

  function signOut() {
    return perform(async () => {
      await request("/session", { method: "DELETE" });
      opened.current = null;
      setSession(null);
      setProjects([]);
      setDetail(null);
    });
  }

  function create(event: FormEvent<HTMLFormElement>) {
    const fields = form(event);
    return perform(async () => {
      const { id } = await request<{ id: string }>("/projects", {
        method: "POST",
        body: { name: fields.get("projectName") },
      });
      await reloadProjects();
      await open(id);
    });
  }

  function trySample() {
    return perform(async () => {
      const existing = projects.find(({ name }) => name === "三鷹ベーカリー（サンプル）");
      if (existing) {
        await open(existing.id);
        return;
      }
      const project = await request<Project>("/projects", {
        method: "POST",
        body: { name: "三鷹ベーカリー（サンプル）" },
      });
      await request("/projects/" + project.id + "/sample", {
        method: "POST",
        body: { version: project.version },
      });
      await reloadProjects();
      await open(project.id);
    });
  }

  function remove() {
    if (!detail || !window.confirm(`「${detail.project.name}」の図面と配置結果をこのブラウザから削除しますか？`))
      return;
    return perform(async () => {
      await request("/projects/" + detail.project.id, {
        method: "DELETE",
        body: { version: detail.project.version },
      });
      opened.current = null;
      setDetail(null);
      await reloadProjects();
    });
  }

  function update(path: string, method: string, body: object | File) {
    if (!detail) return Promise.resolve();
    const id = detail.project.id;
    return perform(async () => {
      await request("/projects/" + id + path, { method, body });
      await open(id);
    });
  }

  return (
    <div className="live">
      <header className="live-bar">
        <div>
          <small>BAKERIZATION</small>
          <h1>実図面の厨房設計</h1>
        </div>
        {browserPlanner ? (
          <a className="live-nav" href={browserPlannerUrl.slice(0, -"live/".length)}>
            三鷹店デモを見る
          </a>
        ) : session && (
          <div className="live-account">
            <span>{session.name}</span>
            <button onClick={signOut} disabled={busy}>
              ログアウト
            </button>
          </div>
        )}
      </header>
      <main className="live-content">
        {notice && (
          <div className="live-alert" role="alert">
            {notice}
          </div>
        )}
        {connecting ? (
          <p>接続を確認しています。</p>
        ) : !session && browserPlanner ? (
          <button onClick={() => window.location.reload()}>再読み込み</button>
        ) : !session ? (
          <Panel title="設計ワークスペースにログイン">
            <form className="live-fields live-login" onSubmit={signIn}>
              <label>
                ユーザー名
                <input name="name" autoComplete="username" required />
              </label>
              <label>
                パスワード
                <input
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  required
                />
              </label>
              <button className="live-primary" disabled={busy}>
                ログイン
              </button>
            </form>
          </Panel>
        ) : (
          <>
            <Panel title="設計案件">
              {browserPlanner && (
                <p className="live-muted">
                  ログイン不要。図面の読み取りと配置計算はブラウザ内で行い、案件もこのブラウザに保存します。
                </p>
              )}
              <div className="live-row">
                <label>
                  開く案件
                  <select
                    value={detail?.project.id ?? ""}
                    disabled={busy}
                    onChange={(event) => {
                      const id = event.target.value;
                      if (id) void perform(() => open(id));
                      else {
                        opened.current = null;
                        setDetail(null);
                      }
                    }}
                  >
                    <option value="">案件を選択</option>
                    {projects.map((project) => (
                      <option key={project.id} value={project.id}>
                        {project.name}
                      </option>
                    ))}
                  </select>
                </label>
                <form className="live-row" onSubmit={create}>
                  <label>
                    新しい案件名
                    <input
                      name="projectName"
                      maxLength={80}
                      required
                      placeholder="例　新店舗の厨房"
                    />
                  </label>
                  <button className="live-primary" disabled={busy}>
                    作成
                  </button>
                </form>
                {browserPlanner && (
                  <button type="button" disabled={busy} onClick={trySample}>
                    サンプル図面で試す
                  </button>
                )}
              </div>
            </Panel>
            {detail && (
              <ProjectWorkspace
                key={detail.project.id + ":" + detail.project.version}
                detail={detail}
                busy={busy || Boolean(jobId)}
                editing={detail.project.permission !== "viewer"}
                refresh={() => perform(() => open(detail.project.id))}
                update={update}
                remove={browserPlanner ? remove : undefined}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}

type Update = (
  path: string,
  method: string,
  body: object | File,
) => Promise<void>;

function ProjectWorkspace({
  detail,
  editing,
  busy,
  update,
  refresh,
  remove,
}: {
  detail: ProjectDetail;
  editing: boolean;
  busy: boolean;
  update: Update;
  refresh: () => Promise<void>;
  remove?: () => Promise<void> | undefined;
}) {
  const { state, project } = detail;
  const previous = state.geometry;
  const savedGeometry: Geometry = { ...EMPTY_GEOMETRY, ...previous };
  const activeJob = detail.jobs[0];
  const haveGeometry =
    savedGeometry.confirmed &&
    savedGeometry.dimension_confirmed &&
    !savedGeometry.scale_conflict;
  const base = "/api/projects/" + project.id;
  const latest = detail.layouts.filter(
    (layout) => layout.version === project.version,
  );
  const [fileError, setFileError] = useState("");
  const [geometryDirty, setGeometryDirty] = useState(false);
  const canEdit = editing && !busy;
  const [page, setPage] = useState(state.drawing?.page ?? 1);

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const file = new FormData(event.currentTarget).get("drawing");
    if (!(file instanceof File) || !file.size || file.size > 50 * 1024 * 1024) {
      setFileError("50 MB以下のPDF・JPEG・PNGを選択してください。");
      return;
    }
    setFileError("");
    const query = new URLSearchParams({
      name: file.name,
      version: String(project.version),
    });
    void update("/drawings?" + query, "POST", file);
  }

  function storeGeometry(geometry: Geometry) {
    return update("/geometry", "PATCH", {
      version: project.version,
      geometry: { ...geometry, confirmed: true, dimension_confirmed: true },
    });
  }

  return (
    <>
      <div className="live-row live-project-heading">
        <h2>{project.name}</h2>
        <span>版 {project.version}</span>
        <button onClick={refresh} disabled={busy}>再読込み</button>
        {remove && <button type="button" disabled={busy} onClick={remove}>この案件を削除</button>}
      </div>
      <Panel title={browserPlanner ? "1. 図面を読み込む" : "1. 図面を送信"}>
        {editing && (
          <form className="live-row" onSubmit={upload}>
            <label>
              平面図（PDF・JPEG・PNG）
              <input
                type="file"
                name="drawing"
                accept=".pdf,.jpeg,.jpg,.png"
                required
                disabled={!canEdit}
              />
            </label>
            <button className="live-primary" disabled={!canEdit}>
              {browserPlanner ? "読み取りを開始" : "送信して読み取る"}
            </button>
          </form>
        )}
        {fileError && (
          <p className="live-alert" role="alert">
            {fileError}
          </p>
        )}
        {state.drawing && (
          <>
            <p className="live-muted">
              {state.drawing.name} · 現在は {state.drawing.page} ページ目
            </p>
            {editing && state.drawing.pages > 1 && (
              <div className="live-row">
                <label>
                  読み取るPDFページ
                  <select
                    value={page}
                    onChange={(e) => setPage(Number(e.target.value))}
                    disabled={!canEdit}
                  >
                    {Array.from({ length: state.drawing.pages }, (_, i) => (
                      <option key={i} value={i + 1}>
                        {i + 1} / {state.drawing!.pages}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() =>
                    update("/extract", "POST", {
                      version: project.version,
                      page,
                    })
                  }
                >
                  選択ページを読み取る
                </button>
              </div>
            )}
          </>
        )}
        {activeJob?.kind === "extract" && (
          <p role="status">
            {activeJob.message}
            {pending(activeJob) && " · " + activeJob.progress + "%"}
          </p>
        )}
        {browserPlanner && !state.drawing && project.name === "三鷹ベーカリー（サンプル）" && !busy && (
          <button type="button" onClick={() => update("/sample", "POST", { version: project.version })}>
            サンプル図面を読み込む
          </button>
        )}
      </Panel>
      {state.reading && (
        <Panel title="2. 読取り結果と実寸を確認">
          <DrawingEditor
            read={state.reading}
            image={browserPlanner ? state.reading.preview : base + "/preview?revision=" + project.version}
            scale={savedGeometry}
            disabled={!canEdit}
            onChange={() => setGeometryDirty(true)}
            onSave={storeGeometry}
          />
        </Panel>
      )}
      {state.reading && (
        <Panel title="3. 自動配置">
          {editing && (
            <OperationInputs
              saved={state.inputs}
              disabled={!canEdit}
              onSubmit={(next) =>
                update("/inputs", "PATCH", {
                  version: project.version,
                  inputs: { ...state.inputs, ...next },
                })
              }
            />
          )}
          {editing && (
            <div className="live-row">
              <button
                type="button"
                className="live-primary"
                disabled={!canEdit || !haveGeometry || geometryDirty}
                onClick={() =>
                  update("/generate", "POST", { version: project.version })
                }
              >
                自動配置を実行
              </button>
              {(!haveGeometry || geometryDirty) && (
                <p className="live-muted">
                  実寸と内法の確認を保存すると配置を計算できます。
                </p>
              )}
            </div>
          )}
          <LayoutResults
            layouts={latest}
            job={activeJob?.kind === "generate" ? activeJob : null}
          />
        </Panel>
      )}
    </>
  );
}

function OperationInputs({
  saved,
  disabled,
  onSubmit,
}: {
  saved: Setup;
  disabled: boolean;
  onSubmit: (data: Setup) => Promise<void>;
}) {
  const [products, setProducts] = useState(
    (saved.products ?? []).map((value, id) => ({ id, value })),
  );
  const nextProductId = useRef(products.length);
  const numericProductFields = [
    ["qty", "個数/日", 1, 200000],
    ["grams", "1個の生地量（g）", 5, 10000],
    ["per_tray", "天板1枚の個数", 1, 120],
    ["bake", "焼成（分）", 1, 600],
    ["proof", "発酵（分）", 1, 1440],
    ["cool", "放冷（分）", 1, 1440],
  ] as const;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const numeric = (key: string) =>
      fields.get(key) ? Number(fields.get(key)) : null;
    const text = (key: string) => String(fields.get(key) ?? "");
    void onSubmit({
      address: text("address"),
      district: text("district"),
      target_date: text("target_date"),
      operation: text("operation"),
      ceiling: numeric("ceiling"),
      aisle: numeric("aisle"),
      hours: numeric("hours"),
      budget: numeric("budget"),
      packaging: fields.has("packaging"),
      products: products.map(({ id, value }) => ({
        ...value,
        name: text(`product-${id}-name`),
        tray: text(`product-${id}-tray`),
        ...Object.fromEntries(numericProductFields.map(([key]) => [
          key, Number(fields.get(`product-${id}-${key}`)),
        ])),
      })),
    });
  }
  return (
    <details className="live-options">
      <summary>所在地・製造方式・設計条件を入力</summary>
      <form onSubmit={submit} className="live-fields">
        <label>
          住所
          <input name="address" defaultValue={saved.address} />
        </label>
        <label>
          自治体
          <input
            name="district"
            defaultValue={saved.district}
            placeholder="例　三鷹市"
          />
        </label>
        <label>
          開業予定日
          <input
            name="target_date"
            type="date"
            defaultValue={saved.target_date ?? ""}
          />
        </label>
        <label>
          製造方式
          <select name="operation" defaultValue={saved.operation}>
            <option value="scratch">粉から製造</option>
            <option value="bakeoff">ベイクオフ</option>
            <option value="frozen">冷凍生地</option>
          </select>
        </label>
        <label>
          通路の必要幅（mm）
          <input
            name="aisle"
            type="number"
            min="350"
            max="3000"
            defaultValue={saved.aisle ?? ""}
          />
        </label>
        <label>
          天井高（mm）
          <input
            name="ceiling"
            type="number"
            min="1000"
            max="12000"
            defaultValue={saved.ceiling ?? ""}
          />
        </label>
        <label>
          作業時間（時間/日）
          <input
            name="hours"
            type="number"
            min="1"
            max="24"
            defaultValue={saved.hours ?? ""}
          />
        </label>
        <label>
          設備・工事予算（円）
          <input
            name="budget"
            type="number"
            min="0"
            max="1000000000"
            defaultValue={saved.budget ?? ""}
          />
        </label>
        <label className="live-check">
          <input name="packaging" type="checkbox" defaultChecked={saved.packaging} />
          包装工程を含める
        </label>
        <fieldset className="live-production">
          <legend>製造するパン（任意）</legend>
          {products.map(({ id, value }, index) => (
            <fieldset className="live-fields" key={id}>
              <legend>製品 {index + 1}</legend>
              <label>
                パンの名前
                <input name={`product-${id}-name`} defaultValue={value.name} maxLength={80} required />
              </label>
              <label>
                天板の規格
                <select name={`product-${id}-tray`} defaultValue={value.tray}>
                  <option value="">指定なし</option>
                  {[...new Set(["600×400", "530×380", "460×330", value.tray].filter(Boolean))].map((tray) =>
                    <option value={tray} key={tray}>{tray} mm</option>,
                  )}
                </select>
              </label>
              {numericProductFields.map(([key, label, min, max]) => (
                <label key={key}>
                  {label}
                  <input type="number" name={`product-${id}-${key}`} min={min} max={max} defaultValue={value[key]} required />
                </label>
              ))}
              <button type="button" disabled={disabled} onClick={() => setProducts((previous) => previous.filter((row) => row.id !== id))}>
                この製品を外す
              </button>
            </fieldset>
          ))}
          <button type="button" disabled={disabled || products.length >= 20} onClick={() => {
            const id = nextProductId.current++;
            const value: Product = {
              name: "", qty: 60, grams: 80, per_tray: 10, tray: "", bake: 20,
              proof: 60, cool: 40, mix: 14, pack: 12, handling: 5, warmup: 20, deadline: null,
            };
            setProducts((previous) => [...previous, { id, value }]);
          }}>
            製品を追加
          </button>
        </fieldset>
        <button disabled={disabled}>製造・設計条件を保存</button>
      </form>
    </details>
  );
}
