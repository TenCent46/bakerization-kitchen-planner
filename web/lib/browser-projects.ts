import { asset } from "./assets";
import { engine, readDrawing, sampleGeometry } from "./browser-engine";
import { EMPTY_GEOMETRY, PlannerApiError, pending } from "./live";
import type { Geometry, Job, LivePlan, ProjectDetail, RequestOptions, Setup } from "./live";

type SavedProject = ProjectDetail & { file?: File; image?: Blob; sample?: boolean };
type BrowserInput = { version?: number; page?: number; geometry?: Geometry; inputs?: Setup; name?: string };
const jobs = new Map<string, Job>();
let database: Promise<IDBDatabase> | undefined;
let imageUrl: { id: string; url: string } | undefined;

function db() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open("bakerization-kitchen-planner-v1", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("projects", { keyPath: "project.id" });
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        database = undefined;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(new Error("このブラウザでは案件を保存できません。ブラウザのサイトデータ設定を確認してください。"));
  }).catch((error) => {
    database = undefined;
    throw error;
  });
}

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function get(id: string): Promise<SavedProject> {
  const record = await result<SavedProject | undefined>((await db()).transaction("projects").objectStore("projects").get(id));
  if (!record) throw new PlannerApiError(404, "案件が見つかりません。");
  return record;
}

async function write(record: SavedProject, previous?: number, remove = false) {
  const transaction = (await db()).transaction("projects", "readwrite");
  const store = transaction.objectStore("projects");
  await new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => {
      const full = transaction.error?.name === "QuotaExceededError";
      reject(new PlannerApiError(409, full
        ? "この端末の保存容量が不足しています。使わない案件を削除してから再試行してください。"
        : "案件を保存できませんでした。別のタブで更新されている場合は再読み込みしてください。"));
    };
    if (previous === undefined) {
      store.add(record);
      return;
    }
    const check = store.get(record.project.id);
    check.onsuccess = () => {
      if (check.result?.project.version !== previous) {
        transaction.abort();
        return;
      }
      if (remove) store.delete(record.project.id);
      else store.put(record);
    };
  });
}

async function detail(id: string): Promise<ProjectDetail> {
  const { project, state, layouts, image } = await get(id);
  if (state.reading && image) {
    if (imageUrl?.id !== state.reading.preview) {
      releasePreview();
      imageUrl = { id: state.reading.preview, url: URL.createObjectURL(image) };
    }
    state.reading.preview = imageUrl.url;
  } else releasePreview();
  const job = jobs.get(id);
  return { project, state, layouts, jobs: job ? [job] : [] };
}

function releasePreview() {
  if (imageUrl) URL.revokeObjectURL(imageUrl.url);
  imageUrl = undefined;
}

function start(record: SavedProject, kind: Job["kind"], run: (report: (value: number, message: string) => void) => Promise<Partial<Job>>) {
  const id = record.project.id;
  const existing = jobs.get(id);
  if (existing && pending(existing)) throw new PlannerApiError(409, "この案件の処理が終わるまでお待ちください。");
  const job: Job = { id: crypto.randomUUID(), kind, status: "running", progress: 4, message: "処理を開始しました。" };
  jobs.set(id, job);
  const report = (progress: number, message: string) => Object.assign(job, { progress, message });
  void run(report)
    .then((complete) => Object.assign(job, { progress: 100, ...complete }))
    .catch((error: unknown) => Object.assign(job, {
      status: "failed",
      progress: 100,
      message: error instanceof Error ? error.message : "処理に失敗しました。もう一度お試しください。",
    }));
  return job;
}

function extract(record: SavedProject, file: File, page: number, sample: boolean) {
  return start(record, "extract", async (report) => {
    const parsed = await readDrawing(file, page, report);
    const previous = record.project.version;
    record.file = file;
    record.image = parsed.preview;
    record.sample = sample;
    record.state.drawing = { name: file.name, pages: parsed.pages, page };
    record.state.reading = { ...parsed.reading, preview: crypto.randomUUID() };
    record.state.geometry = sample
      ? sampleGeometry(parsed.reading.width, parsed.reading.height)
      : { ...EMPTY_GEOMETRY, boundary: parsed.boundary };
    record.project.version++;
    record.layouts = [];
    await write(record, previous);
    return { status: "needs_input", message: "読み取り完了。原図で寸法と内法を確認してください。" };
  });
}

function generate(record: SavedProject) {
  return start(record, "generate", async (report) => {
    report(10, "配置エンジンを準備中");
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Tokyo" }).format(new Date());
    const evaluated = await engine<{
      plans: LivePlan[];
      run: { state: string; reasons: string[] };
    }>("generate", {
      today,
      geometry: record.state.geometry,
      inputs: record.state.inputs,
      drawing: record.state.drawing,
    }, report);
    record.layouts = evaluated.plans.map((plan) => ({
      id: crypto.randomUUID(), plan, version: record.project.version,
    }));
    await write(record, record.project.version);
    const ready = record.layouts.length > 0;
    return {
      status: ready ? "succeeded" : "needs_input",
      result: { run: evaluated.run },
      message: ready ? "配置案を作成しました。"
        : evaluated.run.state === "time_limit"
          ? "制限時間内に条件を満たす案を確認できませんでした。条件を見直して再実行できます。"
          : "条件を満たす配置案を確認できませんでした。確認事項を見直してください。",
    };
  });
}

async function request(path: string, options: RequestOptions) {
  const { method = "GET", body } = options;
  const url = new URL(path, "https://planner.invalid");
  const [, group, id, action] = url.pathname.split("/");
  const value = (body ?? {}) as BrowserInput;
  if (group === "session") {
    await db();
    return { name: "この端末", role: "local" };
  }
  if (group === "jobs") {
    const job = [...jobs.values()].find((entry) => entry.id === id);
    if (!job) throw new PlannerApiError(404, "この処理は終了しています。案件を再読み込みしてください。");
    return job;
  }
  if (group !== "projects") throw new PlannerApiError(404, "この操作は実行できません。");
  if (!id && method === "GET") {
    const all: SavedProject[] = await result((await db()).transaction("projects").objectStore("projects").getAll());
    return all.map(({ project }) => project).sort((a, b) => a.name.localeCompare(b.name, "ja"));
  }
  if (!id && method === "POST") {
    const name = String(value.name ?? "").trim().slice(0, 80);
    if (!name) throw new PlannerApiError(400, "案件名を入力してください。");
    const project: ProjectDetail["project"] = { id: crypto.randomUUID(), name, version: 1, permission: "owner" };
    await write({ project, state: {
      drawing: null, reading: null, geometry: EMPTY_GEOMETRY,
      inputs: { address: "", district: "", operation: "scratch" },
    }, layouts: [], jobs: [] });
    return project;
  }
  if (method === "GET") return detail(id);
  const record = await get(id);
  const previous = Number(url.searchParams.get("version") ?? value.version);
  if (previous !== record.project.version)
    throw new PlannerApiError(409, "案件が更新されました。再読み込みしてからやり直してください。");
  const active = jobs.get(id);
  if (active && pending(active)) throw new PlannerApiError(409, "処理が終わるまでお待ちください。");
  if (method === "DELETE" && !action) {
    await write(record, previous, true);
    jobs.delete(id);
    releasePreview();
    return { removed: true };
  }
  if (action === "sample") {
    const response = await fetch(asset("source.pdf"), { cache: "force-cache" });
    if (!response.ok) throw new Error("サンプル図面を取得できませんでした。");
    const sample = new File([await response.blob()], "三鷹ベーカリー・架空図面.pdf", { type: "application/pdf" });
    return extract(record, sample, 1, true);
  }
  if (action === "drawings" && body instanceof File) return extract(record, body, 1, false);
  if (action === "extract" && record.file) {
    const page = Number(value.page);
    if (!Number.isInteger(page) || page < 1 || page > (record.state.drawing?.pages ?? 0))
      throw new PlannerApiError(400, "読み取るページを選択してください。");
    return extract(record, record.file, page, Boolean(record.sample));
  }
  if (action === "generate") return generate(record);
  if (action === "geometry" && record.state.reading) {
    const { width, height } = record.state.reading;
    record.state.geometry = await engine<Geometry>("geometry", { geometry: value.geometry, width, height });
  } else if (action === "inputs" && value.inputs) {
    record.state.inputs = await engine<Setup>("inputs", value.inputs);
  } else throw new PlannerApiError(400, "必要な入力を確認してください。");
  record.project.version++;
  record.layouts = [];
  jobs.delete(id);
  await write(record, previous);
  return record.project;
}

export async function browserHttp<T>(path: string, options: RequestOptions = {}) {
  options.signal?.throwIfAborted();
  const output = await request(path, options);
  options.signal?.throwIfAborted();
  return output as T;
}
