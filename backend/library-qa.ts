import { randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  writeFile,
  readdir,
  rename,
  stat,
  unlink,
} from "node:fs/promises";
import { join } from "node:path";
import { completeJSON } from "./postlive/model.ts";
import { DraftError, destination } from "./library-drafts.ts";
import {
  digest,
  redact,
  retrieve,
  qaInstruction,
  validateAnswer,
} from "./library-qa-sources.ts";
import type { KnowledgeSource, QuestionJob } from "../web/lib/library-qa.ts";

type Snapshot = { sources: KnowledgeSource[]; revision: string };
type Job = QuestionJob & {
  request: string;
  sources?: KnowledgeSource[];
  usage?: unknown;
  truncated?: boolean;
};
const pending = (j: Job) => j.state === "queued" || j.state === "running";
const ttl = 30 * 60 * 1000;
export function questionFolder() {
  const root = process.env.TIDE_POSTLIVE_DATA;
  if (!root?.startsWith("/")) throw new DraftError("知识库问答服务暂未配置。");
  return join(root, "library-qa-v1");
}
async function read(path: string): Promise<Job | undefined> {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return;
    throw e;
  }
}
async function write(path: string, job: Job) {
  const tmp = path + "." + randomUUID();
  await writeFile(tmp, JSON.stringify(job), { mode: 0o600, flag: "wx" });
  await rename(tmp, path);
}
async function exclusive<T>(path: string, run: () => Promise<T>): Promise<T> {
  const lock = path + ".lock";
  for (let i = 0; i < 12; i++) {
    try {
      await writeFile(lock, "", { mode: 0o600, flag: "wx" });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      if (
        await stat(lock)
          .then((s) => Date.now() - s.mtimeMs > 30000)
          .catch(() => false)
      )
        await unlink(lock).catch(() => {});
      await new Promise((r) => setTimeout(r, 25));
      continue;
    }
    try {
      return await run();
    } finally {
      await unlink(lock).catch(() => {});
    }
  }
  throw new DraftError("问答正在更新，请稍后再试。");
}
function publicJob(j: Job): QuestionJob {
  return {
    id: j.id,
    scope: j.scope,
    question: j.question,
    state: j.state,
    created: j.created,
    revision: j.revision,
    ...(j.state === "ready" ? { answer: j.answer } : {}),
  };
}
function finish(j: Job, state: Job["state"]) {
  j.state = state;
  delete j.sources;
  if (state !== "ready") delete j.answer;
}
export async function questionRequest(
  owner: string,
  b: Record<string, unknown>,
  snapshot: Snapshot,
  dir = questionFolder(),
) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, digest("qa:" + owner) + ".json");
  return exclusive(path, async () => {
    const old = await read(path),
      now = Date.now();
    if (b.action === "libraryAsk") {
      if (
        (!destination(b.scope) && b.scope !== "all") ||
        typeof b.question !== "string" ||
        !b.question.trim() ||
        b.question.length > 500 ||
        b.question.includes("\0") ||
        b.consent !== true ||
        typeof b.request !== "string" ||
        !/^[\da-f-]{36}$/i.test(b.request)
      )
        throw new DraftError("请填写500字以内的问题并选择知识库。");
      const question = redact(b.question.trim());
      const request = digest(
        JSON.stringify([b.request, question, b.scope, snapshot.revision]),
      );
      if (old && old.request === request && now - old.created < ttl) {
        if (pending(old) && now - old.created > 90000) {
          finish(old, "unknown");
          await write(path, old);
        }
        return publicJob(old);
      }
      if (old && pending(old) && now - old.created <= 90000)
        throw new DraftError(
          "当前工作区已有问题正在回答，请等待或停止后再提问。",
        );
      if (old && now - old.created < 3000)
        throw new DraftError("提问过快，请稍后再试。");
      const sources = retrieve(question, snapshot.sources);
      const job: Job = {
        truncated: sources.length < snapshot.sources.length,
        id: randomUUID(),
        request,
        question,
        scope: b.scope,
        created: now,
        revision: snapshot.revision,
        state: sources.length ? "queued" : "ready",
        ...(sources.length
          ? { sources }
          : { answer: { status: "missing", passages: [] } as const }),
      };
      await write(path, job);
      return publicJob(job);
    }
    if (!old || old.id !== b.job || now - old.created > ttl)
      throw new DraftError("问答已过期或不属于当前工作区，请重新提问。");
    if (b.action === "libraryAskCancel" && pending(old))
      finish(old, "cancelled");
    else if (old.revision !== snapshot.revision) finish(old, "stale");
    else if (pending(old) && now - old.created > 90000) finish(old, "unknown");
    await write(path, old);
    return publicJob(old);
  });
}
export async function questionStep(
  dir = questionFolder(),
  complete = completeJSON,
) {
  await mkdir(dir, { recursive: true, mode: 0o700 });
  for (const file of await readdir(dir)) {
    if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
    const path = join(dir, file);
    const job = await exclusive(path, async () => {
      const j = await read(path);
      if (!j) return;
      if (Date.now() - j.created > ttl) {
        await unlink(path);
        return;
      }
      if (pending(j) && Date.now() - j.created > 90000) {
        finish(j, "unknown");
        await write(path, j);
        return;
      }
      if (j.state !== "queued") return;
      j.state = "running";
      await write(path, j);
      return j;
    });
    if (!job) continue;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 55000);
    const monitor = setInterval(
      () =>
        void read(path)
          .then((j) => {
            if (j?.id !== job.id || j?.state !== "running") controller.abort();
          })
          .catch(() => controller.abort()),
      700,
    );
    let outcome: Partial<Job>;
    try {
      const result = await complete(
        qaInstruction,
        { question: job.question, sources: job.sources, truncated: job.truncated },
        fetch,
        controller.signal,
      );
      outcome = {
        state: "ready",
        answer: validateAnswer(result.value, job.sources ?? []),
        usage: { ...result.usage, promptVersion: "library-qa-v1" },
      };
    } catch {
      // Network timeouts may already have incurred a charge. Never retry implicitly.
      outcome = { state: controller.signal.aborted ? "unknown" : "failed" };
    } finally {
      clearTimeout(timer);
      clearInterval(monitor);
    }
    await exclusive(path, async () => {
      const current = await read(path);
      if (current?.id !== job.id || current.state !== "running") return;
      Object.assign(current, outcome);
      delete current.sources;
      await write(path, current);
    });
    return true;
  }
  return false;
}
export async function runQuestions() {
  for (;;) {
    try {
      if (await questionStep()) continue;
    } catch {
      console.error("library-qa: queue unavailable");
    }
    await new Promise((r) => setTimeout(r, 1200));
  }
}
