import { appPath } from "@/lib/app-path";
export const postBase = appPath("/api/postlive");
export async function postApi(path: string, method = "GET", body?: unknown) {
  const res = await fetch(postBase + path, {
    method,
    cache: "no-store",
    headers:
      method === "GET"
        ? {}
        : { "X-Tide": "1", "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  }).catch((error: unknown) => {
    if (error instanceof Error && error.name === "TimeoutError")
      throw new Error("请求超时，请检查网络连接。");
    throw new Error("与复盘服务的连接中断。");
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw Object.assign(new Error(data.error || "复盘服务暂时不可用。"), { status: res.status });
  }
  return res.json();
}
export const duration = (ms: number | string) => {
  const n = Math.max(0, Math.floor(Number(ms) / 1000));
  return [Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
    .map((x) => String(x).padStart(2, "0"))
    .join(":");
};
export type AudioChunk = {
  recording_id: string;
  seq: number;
  start_ms: number | string;
  samples: number;
  rate: number;
};
export type Transcript = {
  id: string;
  recording_id: string;
  start_ms: number;
  end_ms: number;
  text: string;
  revision: number;
  quality: { unclear?: boolean; edited?: boolean };
};
export type Answer = {
  interaction?: string;
  status: string;
  completeness: string;
  method: string;
  reason: string;
  latencyMs: number | null;
  windowComplete: boolean;
  evidence: {
    id: string;
    quote: string;
    startMs: number;
    endMs: number;
    recordingId: string;
  }[];
};
export type QuestionMatch = {
  event_seq?: string | number;
  question_index?: number;
  id: string;
  revision: number;
  question: {
    text: string;
    atMs: number;
    basis: string;
    manualAnswered: boolean;
  };
  answer: Answer;
};
export const statusLabels: Record<string, string> = {
  queued: "等待处理",
  running: "处理中",
  transcribing: "全程转写",
  aligning: "关联问答",
  summarizing: "整理总结",
  validating: "核对结果",
  completed: "已完成",
  partial: "部分数据可用",
  failed: "处理失败",
  unknown: "结果需核对",
  cancelled: "已取消",
  timed_out: "处理超时",
};
export const matchLabels: Record<string, string> = {
  direct: "直接回应",
  possible: "可能回应",
  related: "相关讲解",
  not_observed: "窗口内未见回应",
  unknown: "无法判断",
};
export const completenessLabels: Record<string, string> = {
  full: "完整回应",
  partial: "部分回应",
  deferred: "暂不能回答",
  unknown: "待核对",
};
export type LocalRecording = {
  id: string;
  workspace: string;
  session: string;
  started: string;
  lastSeq: number;
  stopped: boolean;
  finalized?: boolean;
};
export type PendingChunk = {
  key: string;
  recording: string;
  seq: number;
  startMs: number;
  samples: number;
  uncertainty: number;
  hash: string;
  pcm: ArrayBuffer;
};
function openCache(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("tide-postlive-audio-v1", 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("recordings", { keyPath: "id" });
      request.result.createObjectStore("chunks", { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(Error("浏览器录音缓存不可用"));
  });
}
async function cache<T>(
  store: string,
  mode: IDBTransactionMode,
  operation: (s: IDBObjectStore) => IDBRequest,
): Promise<T> {
  const db = await openCache();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode),
      req = operation(tx.objectStore(store));
    tx.oncomplete = () => {
      db.close();
      resolve(req.result as T);
    };
    tx.onerror = () => {
      db.close();
      reject(Error("录音缓存读写失败，请检查可用空间"));
    };
    tx.onabort = () => {
      db.close();
      reject(Error("录音缓存操作中断"));
    };
  });
}
export const localRecordings = () =>
  cache<LocalRecording[]>("recordings", "readonly", (s) => s.getAll());
export const pendingChunks = () =>
  cache<PendingChunk[]>("chunks", "readonly", (s) => s.getAll());
export const saveRecording = (r: LocalRecording) =>
  cache("recordings", "readwrite", (s) => s.put(r));
export const removeChunk = (key: string) =>
  cache("chunks", "readwrite", (s) => s.delete(key));
export async function saveChunk(
  chunk: PendingChunk,
  recording: LocalRecording,
) {
  const db = await openCache();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(["chunks", "recordings"], "readwrite");
    tx.objectStore("chunks").put(chunk);
    tx.objectStore("recordings").put(recording);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = tx.onabort = () => {
      db.close();
      reject(Error("音频未能缓存，已停止录音"));
    };
  });
}
export async function probeClock() {
  const samples = [];
  for (let i = 0; i < 3; i++) {
    const before = performance.now(),
      r = await postApi("/clock"),
      after = performance.now();
    samples.push({
      offset: (r.received + r.sent) / 2 - (before + after) / 2,
      uncertainty:
        Math.ceil(Math.max(0, after - before - (r.sent - r.received)) / 2) + 50,
    });
  }
  return samples.sort((a, b) => a.uncertainty - b.uncertainty)[0];
}
