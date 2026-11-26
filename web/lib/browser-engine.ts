import type { Point, Reading, Rect } from "./demo";
import type { Geometry, ProjectDetail } from "./live";

const base = process.env.NEXT_PUBLIC_KITCHEN_BASE_PATH || "";
export const browserPlanner = Boolean(base && base !== "/");
export const browserPlannerUrl = base + "/live/";
const runtime = base + "/planner-runtime/";
const revision = process.env.NEXT_PUBLIC_KITCHEN_REVISION || "local";
const imageLimit = 45_000_000;
type Progress = (value: number, message: string) => void;
type Word = { text: string; box: Rect; method: string };
type PdfPage = {
  getViewport(options: { scale: number }): {
    width: number;
    height: number;
    transform: number[];
  };
  render(options: object): { promise: Promise<unknown> };
  getTextContent(): Promise<{
    items: { str?: string; transform?: number[]; width?: number }[];
  }>;
};
type PdfDocument = {
  numPages: number;
  getPage(page: number): Promise<PdfPage>;
};
type PdfLibrary = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument(options: object): {
    promise: Promise<PdfDocument>;
    destroy(): Promise<void>;
  };
};
type OcrWorker = {
  setParameters(parameters: object): Promise<unknown>;
  recognize(canvas: HTMLCanvasElement, options: object, outputs: object):
    Promise<{ data: { tsv: string } }>;
  terminate(): Promise<unknown>;
};
type OcrLibrary = {
  createWorker(language: string, mode: number, options: object): Promise<OcrWorker>;
};

let worker: Worker | undefined;

export function engine<T>(
  action: string,
  payload: object,
  report?: Progress,
  pixels?: ArrayBuffer,
): Promise<T> {
  const current = worker ??= new Worker(runtime + "worker.js?rev=" + encodeURIComponent(revision));
  const id = crypto.randomUUID();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      current.removeEventListener("message", receive);
      current.removeEventListener("error", failed);
      clearTimeout(timer);
    };
    function failed() {
      cleanup();
      current.terminate();
      if (worker === current) worker = undefined;
      reject(new Error("配置エンジンに接続できませんでした。操作をもう一度お試しください。"));
    }
    function receive({ data }: MessageEvent) {
      if (data.id !== id) return;
      if (typeof data.progress === "number") {
        report?.(data.progress, data.message);
        return;
      }
      cleanup();
      if (data.error) reject(new Error(data.error));
      else resolve(data.result as T);
    }
    const timer = setTimeout(failed, 120_000);
    current.addEventListener("message", receive);
    current.addEventListener("error", failed);
    current.postMessage({ id, action, payload, pixels }, pixels ? [pixels] : []);
  });
}

let pdfLibrary: Promise<PdfLibrary> | undefined;
function pdf() {
  const moduleUrl = runtime + "pdf/pdf.mjs";
  return pdfLibrary ??= import(/* webpackIgnore: true */ moduleUrl)
    .then((library: PdfLibrary) => {
      library.GlobalWorkerOptions.workerSrc = runtime + "pdf/pdf.worker.mjs";
      return library;
    })
    .catch((error) => {
      pdfLibrary = undefined;
      throw error;
    });
}

let ocrLibrary: Promise<OcrLibrary> | undefined;
function ocr() {
  return ocrLibrary ??= new Promise<OcrLibrary>((resolve, reject) => {
    const script = document.createElement("script");
    const timer = setTimeout(() => reject(new Error("OCRの準備がタイムアウトしました。")), 30_000);
    script.src = runtime + "ocr/tesseract.min.js";
    script.onload = () => {
      clearTimeout(timer);
      const app = (window as Window & { Tesseract?: OcrLibrary }).Tesseract;
      if (app) resolve(app);
      else reject(new Error("OCRを読み込めませんでした。"));
    };
    script.onerror = () => {
      clearTimeout(timer);
      script.remove();
      reject(new Error("OCRを読み込めませんでした。"));
    };
    document.head.append(script);
  }).catch((error) => {
    ocrLibrary = undefined;
    throw error;
  });
}

function createCanvas(width: number, height: number) {
  const size = Math.min(1, 1800 / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * size);
  canvas.height = Math.ceil(height * size);
  if (Math.min(canvas.width, canvas.height) < 120)
    throw new Error("図面の解像度が不足しています。短辺が150 px以上の画像を用意してください。");
  const context = canvas.getContext("2d", { alpha: false, willReadFrequently: true });
  if (!context) throw new Error("このブラウザで図面を表示できませんでした。");
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

async function pageCanvas(file: File, pageNumber: number) {
  if (!file.size || file.size > 50 * 1024 * 1024)
    throw new Error("50 MB以下の図面を選択してください。");
  const bytes = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if (new TextDecoder().decode(bytes).startsWith("%PDF-")) {
    const library = await pdf().catch(() => {
      throw new Error("PDFリーダーを読み込めませんでした。ページを再読み込みしてください。");
    });
    const task = library.getDocument({
      data: new Uint8Array(await file.arrayBuffer()),
      cMapUrl: runtime + "pdf/cmaps/",
      cMapPacked: true,
      standardFontDataUrl: runtime + "pdf/standard_fonts/",
      wasmUrl: runtime + "pdf/wasm/",
      isEvalSupported: false,
      maxImageSize: imageLimit,
      canvasMaxAreaInBytes: 96 * 1024 * 1024,
    });
    try {
      const doc = await task.promise.catch((error: unknown) => {
        if (error instanceof Error && error.name === "PasswordException")
          throw new Error("パスワード付きPDFを解除してから選択してください。");
        throw new Error("PDFを開けませんでした。破損や暗号化を確認してください。");
      });
      if (doc.numPages > 10 || pageNumber < 1 || pageNumber > doc.numPages)
        throw new Error("1〜10ページのPDFから有効なページを選択してください。");
      const page = await doc.getPage(pageNumber);
      const unit = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 1800 / Math.max(unit.width, unit.height) });
      const { canvas, context } = createCanvas(viewport.width, viewport.height);
      await page.render({ canvas, canvasContext: context, viewport }).promise;
      const text = await page.getTextContent();
      const native: Word[] = [];
      const [a, b, c, d, e, f] = viewport.transform;
      for (const item of text.items.slice(0, 3000)) {
        if (!item.str?.trim() || !item.transform) continue;
        const [xx, xy, yx, yy, x, y] = item.transform;
        const origin = [a * x + c * y + e, b * x + d * y + f];
        const vertical = [a * yx + c * yy, b * yx + d * yy];
        const stretch = (item.width ?? 0) / (Math.hypot(xx, xy) || 1);
        const horizontal = [(a * xx + c * xy) * stretch, (b * xx + d * xy) * stretch];
        const corners = [origin, vertical.map((v, i) => origin[i] + v),
          horizontal.map((v, i) => origin[i] + v),
          horizontal.map((v, i) => origin[i] + v + vertical[i])];
        const us = corners.map(([u]) => u);
        const vs = corners.map(([, v]) => v);
        native.push({
          text: item.str.trim().slice(0, 160),
          box: [Math.max(0, Math.min(...us)), Math.max(0, Math.min(...vs)),
            Math.min(canvas.width, Math.max(...us)), Math.min(canvas.height, Math.max(...vs))],
          method: "pdf_text",
        });
      }
      return { canvas, context, pages: doc.numPages, native };
    } finally {
      await task.destroy();
    }
  }
  const isJpeg = bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  const isPng = [137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b);
  if (!isJpeg && !isPng) throw new Error("PDF・JPEG・PNGの図面を選択してください。");
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("画像を開けませんでした。ファイルの破損を確認してください。");
  });
  try {
    if (Math.min(bitmap.width, bitmap.height) < 150 ||
        Math.max(bitmap.width, bitmap.height) > 16000 ||
        bitmap.width * bitmap.height > imageLimit)
      throw new Error("画像は短辺150 px以上、長辺16,000 px以下、4,500万画素以下にしてください。");
    const { canvas, context } = createCanvas(bitmap.width, bitmap.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return { canvas, context, pages: 1, native: [] };
  } finally {
    bitmap.close();
  }
}

async function recognize(canvas: HTMLCanvasElement, progress: Progress): Promise<Word[]> {
  const library = await ocr();
  let instance: OcrWorker | undefined;
  let expired = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const words = await new Promise<string>((resolve, reject) => {
      timer = setTimeout(() => {
        expired = true;
        reject(new Error("画像OCRが時間内に終わりませんでした。"));
      }, 55_000);
      library.createWorker("jpn+eng", 1, {
        workerPath: runtime + "ocr/worker.min.js",
        workerBlobURL: false,
        corePath: runtime + "ocr/tesseract-core-lstm.wasm.js",
        langPath: runtime + "ocr",
        errorHandler: reject,
        logger: (event: { status: string; progress: number }) => {
          if (event.status === "recognizing text" && !expired)
            progress(30 + Math.floor(event.progress * 50), "画像から文字を読み取り中");
        },
      }).then(async (started) => {
        if (expired) {
          await started.terminate();
          return;
        }
        instance = started;
        await started.setParameters({ tessedit_pageseg_mode: "11" });
        resolve((await started.recognize(canvas, {}, { tsv: true })).data.tsv);
      }).catch(reject);
    });
    return words.split("\n").slice(1).flatMap((line) => {
      const field = line.split("\t");
      if (field[0] !== "5" || !field[11]?.trim()) return [];
      const [x, y, w, h, confidence] = field.slice(6, 11).map(Number);
      if (![x, y, w, h, confidence].every(Number.isFinite) || confidence < 20) return [];
      return [{ text: field[11].trim().slice(0, 160), box: [x, y, x + w, y + h] as Rect,
        method: "ocr" }];
    }).slice(0, 3000);
  } finally {
    expired = true;
    clearTimeout(timer);
    await instance?.terminate().catch(() => undefined);
  }
}

export async function readDrawing(file: File, page: number, progress: Progress) {
  progress(10, "図面を表示する準備中");
  const { canvas, context, pages, native } = await pageCanvas(file, page);
  const { width, height } = canvas;
  const warnings: string[] = [];
  const { data } = context.getImageData(0, 0, width, height);
  const header = new TextEncoder().encode(`P5\n${width} ${height}\n255\n`);
  const pixels = new Uint8Array(header.length + width * height);
  pixels.set(header);
  for (let i = 0, j = header.length; i < data.length; i += 4, j++)
    pixels[j] = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
  const preview = new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((image) => image ? resolve(image) : reject(new Error("プレビューを作れませんでした。")), "image/png"));
  progress(28, "日本語・英語のOCRを準備中");
  const words = await recognize(canvas, progress).catch(() => {
    warnings.push("画像OCRが完了しませんでした。表示した原図で寸法と設備を確認できます。");
    return [] as Word[];
  });
  progress(85, "文字と図面上の線を整理中");
  const detected = await engine<Pick<Reading, "lines" | "evidence"> & { boundary: Point[] }>(
    "read", { width, height, words: [...native, ...words] }, undefined, pixels.buffer,
  );
  if (!detected.boundary.length)
    warnings.push("閉じた内法を特定できませんでした。原図上で厨房の角を指定してください。");
  if (!detected.evidence.length)
    warnings.push("寸法・設備の注記を特定できませんでした。拡大して原図を確認してください。");
  const reading: NonNullable<ProjectDetail["state"]["reading"]> = {
    width, height, page, lines: detected.lines, evidence: detected.evidence, warnings, preview: "",
  };
  return { reading, boundary: detected.boundary, pages, preview: await preview };
}

export function sampleGeometry(width: number, height: number): Partial<Geometry> {
  const point = (x: number, y: number): Point => [x * width / 595.2756, (841.8898 - y) * height / 841.8898];
  const [a, b, c, d] = [point(55, 715), point(535, 715), point(535, 415), point(55, 415)];
  return {
    boundary: [a, b, c, d],
    axes: {
      x: { a, b, mm: 9600, method: "サンプル原図の寸法" },
      y: { a, b: d, mm: 6000, method: "サンプル原図の寸法" },
    },
    elements: [
      { id: "column-1", kind: "column", label: "既存柱", entrance: false, swing: "",
        x: point(289, 697)[0], y: point(289, 697)[1], w: 20 * width / 595.2756, d: 20 * height / 841.8898,
        locked: true, confirmed: true },
      { id: "door-1", kind: "door", label: "搬入口・開閉域", entrance: true, swing: "内開き",
        x: point(72, 476)[0], y: point(72, 476)[1], w: 71 * width / 595.2756, d: 61 * height / 841.8898,
        locked: true, confirmed: true },
    ],
    error_mm: 8,
  };
}
