import type { Plan, Point, Product, Reading } from "./demo";

export type Calibration = { a: Point; b: Point; mm: number; method: string };

export type FixedObject = {
  id: string;
  kind: "column" | "fixed" | "wall" | "door";
  label: string;
  x: number;
  y: number;
  w: number;
  d: number;
  confirmed: boolean;
  locked: boolean;
  entrance: boolean;
  swing: string;
};

export type Geometry = {
  boundary: Point[];
  axes: Partial<Record<"x" | "y", Calibration>>;
  elements: FixedObject[];
  confirmed: boolean;
  dimension_confirmed: boolean;
  scale_conflict?: boolean;
  error_mm: number | null;
  notes?: string;
};

export type Project = {
  id: string;
  name: string;
  version: number;
  permission: "owner" | "editor" | "viewer";
};
export type Session = { name: string; role: string };
export type Job = {
  id: string;
  kind: "extract" | "generate";
  status:
    | "queued"
    | "running"
    | "needs_input"
    | "succeeded"
    | "failed"
    | "cancelled"
    | "superseded";
  progress: number;
  message: string;
  result?: { run?: { reasons?: string[] } } | null;
};
export type Setup = {
  address: string;
  district: string;
  target_date?: string | null;
  operation: string;
  ceiling?: number | null;
  aisle?: number | null;
  budget?: number | null;
  hours?: number | null;
  products?: Product[];
  packaging?: boolean;
};
export type LivePlan = Omit<Plan, "scene" | "room_area"> & {
  scene: Plan["scene"] | null;
  room_area: number | null;
};
export type ProjectDetail = {
  project: Project;
  state: {
    drawing: { name: string; pages: number; page: number } | null;
    reading: (Reading & { preview: string; warnings: string[] }) | null;
    geometry: Partial<Geometry>;
    inputs: Setup;
  };
  layouts: { id: string; version: number; plan: LivePlan }[];
  jobs: Job[];
};

export const EMPTY_GEOMETRY: Geometry = {
  boundary: [],
  axes: {},
  elements: [],
  confirmed: false,
  dimension_confirmed: false,
  error_mm: null,
};

export function pending(job: Job) {
  return job.status === "queued" || job.status === "running";
}

export class PlannerApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export type RequestOptions = { method?: string; body?: object | File; signal?: AbortSignal };

export async function http<T>(
  path: string,
  {
    method = "GET",
    body,
    signal,
  }: RequestOptions = {},
) {
  const file = typeof File !== "undefined" && body instanceof File;
  const result = await fetch("/api" + path, {
    method,
    body: file ? body : body == null ? undefined : JSON.stringify(body),
    headers:
      body != null && !file
        ? { "Content-Type": "application/json" }
        : undefined,
    cache: "no-store",
    credentials: "same-origin",
    signal,
  });
  if (!result.ok) {
    const problem = await result.json().catch(() => null);
    throw new PlannerApiError(
      result.status,
      problem?.message ?? "サーバーから応答を取得できませんでした。",
    );
  }
  return (await result.json()) as T;
}

export function pixelBox(a: Point, b: Point) {
  return {
    x: Math.min(a[0], b[0]),
    y: Math.min(a[1], b[1]),
    w: Math.abs(a[0] - b[0]),
    d: Math.abs(a[1] - b[1]),
  };
}

export function scaleProblem(geometry: Geometry) {
  const { x, y } = geometry.axes;
  if (!x || !y)
    return "図面上で横方向と縦方向の基準線をそれぞれ指定してください。";
  if (!(x.mm >= 100 && x.mm <= 50000 && y.mm >= 100 && y.mm <= 50000)) {
    return "基準線の実寸は100〜50,000 mmを入力してください。";
  }
  const hx = Math.abs(x.b[0] - x.a[0]);
  const hy = Math.abs(y.b[1] - y.a[1]);
  if (
    hx < 10 ||
    hy < 10 ||
    Math.abs(x.b[1] - x.a[1]) > Math.max(3, hx * 0.035) ||
    Math.abs(y.b[0] - y.a[0]) > Math.max(3, hy * 0.035)
  ) {
    return "横・縦の基準線を図面の水平・垂直方向に10 px以上で指定してください。";
  }
  const scales = [x.mm / hx, y.mm / hy];
  if (Math.max(...scales) / Math.min(...scales) > 1.035) {
    return "横と縦の縮尺が一致しません。原図の寸法と基準線を見直してください。";
  }
  if (geometry.boundary.length < 3)
    return "厨房の内法を3点以上で囲ってください。";
  return null;
}
