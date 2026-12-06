import WebSocket from "ws";
import { gzipSync, gunzipSync } from "node:zlib";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

export type Utterance = { start: number; end: number; text: string };
const url = "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async";
export function packet(
  kind: number,
  flags: number,
  json: boolean,
  payload: Buffer,
) {
  const compressed = gzipSync(payload),
    header = Buffer.alloc(8);
  header[0] = 0x11;
  header[1] = (kind << 4) | flags;
  header[2] = json ? 0x11 : 0x01;
  header.writeUInt32BE(compressed.length, 4);
  return Buffer.concat([header, compressed]);
}
export function decode(b: Buffer) {
  if (b.length < 8 || b[0] >> 4 !== 1) throw Error("asr_frame");
  const kind = b[1] >> 4,
    flags = b[1] & 15,
    header = (b[0] & 15) * 4;
  if (header < 4 || header + 4 > b.length) throw Error("asr_frame");
  if (kind === 15) throw Error("asr_provider_" + b.readUInt32BE(header));
  if (kind !== 9) throw Error("asr_type");
  const at = header + (flags & 1 ? 4 : 0);
  if (at + 4 > b.length || b.readUInt32BE(at) !== b.length - at - 4)
    throw Error("asr_length");
  const data = b.subarray(at + 4);
  const raw =
    (b[2] & 15) === 1
      ? gunzipSync(data, { maxOutputLength: 2 * 1024 * 1024 })
      : data;
  return {
    last: !!(flags & 2),
    result: JSON.parse(raw.toString("utf8")).result,
  };
}
export async function recognize(
  audio: AsyncIterable<Buffer>,
  save: (u: Utterance) => Promise<void>,
  signal?: AbortSignal,
) {
  const headers: Record<string, string> = {
    "X-Api-Resource-Id":
      process.env.TIDE_VOLC_ASR_RESOURCE || "volc.bigasr.sauc.duration",
    "X-Api-Connect-Id": randomUUID(),
  };
  if (process.env.TIDE_VOLC_ASR_KEY)
    headers["X-Api-Key"] = process.env.TIDE_VOLC_ASR_KEY;
  else if (
    process.env.TIDE_VOLC_ASR_APP_ID &&
    process.env.TIDE_VOLC_ASR_ACCESS_TOKEN
  ) {
    headers["X-Api-App-Key"] = process.env.TIDE_VOLC_ASR_APP_ID;
    headers["X-Api-Access-Key"] = process.env.TIDE_VOLC_ASR_ACCESS_TOKEN;
  } else throw Error("asr_credentials");
  const ws = new WebSocket(url, {
    headers,
    handshakeTimeout: 8000,
    maxPayload: 2 * 1024 * 1024,
    perMessageDeflate: false,
  });
  const ctrl = new AbortController();
  const abort = () => ctrl.abort();
  signal?.addEventListener("abort", abort, { once: true });
  if (signal?.aborted) abort();
  let ack!: () => void, done!: () => void, fail!: (e: Error) => void;
  const ready = new Promise<void>((r) => (ack = r)),
    last = new Promise<void>((r) => (done = r));
  const error = new Promise<never>((_, r) => (fail = r));
  void error.catch(() => {});
  const stop = () => {
    fail(Error("asr_interrupted"));
    ws.terminate();
  };
  ctrl.signal.addEventListener("abort", stop, { once: true });
  let writes = Promise.resolve(),
    sent = 0,
    isFinal = false;
  const seen = new Set<string>();
  ws.on("error", () => fail(Error("asr_network")));
  ws.on("unexpected-response", (_, res) => {
    res.resume();
    fail(Error("asr_http_" + res.statusCode));
    ws.terminate();
  });
  ws.on("close", () => {
    if (!isFinal) fail(Error("asr_closed"));
  });
  ws.on("open", () =>
    ws.send(
      packet(
        1,
        0,
        true,
        Buffer.from(
          JSON.stringify({
            user: { uid: "tide-copilot" },
            audio: {
              format: "pcm",
              codec: "raw",
              rate: 16000,
              bits: 16,
              channel: 1,
            },
            request: {
              model_name: "bigmodel",
              show_utterances: true,
              enable_nonstream: true,
              enable_itn: true,
              enable_punc: true,
              end_window_size: 800,
              result_type: "single",
            },
          }),
        ),
      ),
    ),
  );
  ws.on("message", (data) => {
    try {
      const msg = decode(Buffer.from(data as Buffer));
      ack();
      for (const u of msg.result?.utterances ?? []) {
        if (!u.definite && !(msg.last && u.definite === undefined)) continue;
        const start = Number(u.start_time ?? u.words?.[0]?.start_time ?? 0),
          end = Number(u.end_time),
          text = String(u.text ?? "").trim();
        if (
          !Number.isSafeInteger(start) ||
          !Number.isSafeInteger(end) ||
          start < 0 ||
          end <= start ||
          end > sent / 32 + 200 ||
          !text ||
          text.length > 3000
        )
          continue;
        const id = start + ":" + end;
        if (seen.has(id)) continue;
        seen.add(id);
        writes = writes.then(() =>
          save({ start, end: Math.min(end, Math.ceil(sent / 32)), text }),
        );
        void writes.catch(fail);
      }
      if (msg.last) {
        isFinal = true;
        done();
      }
    } catch (e) {
      fail(e as Error);
    }
  });
  async function timeout(p: Promise<void>, ms: number) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        p,
        error,
        new Promise<never>(
          (_, reject) =>
            (timer = setTimeout(() => reject(Error("asr_timeout")), ms)),
        ),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
  async function feed() {
    await timeout(ready, 10000);
    for await (const pcm of audio) {
      if (ctrl.signal.aborted) throw Error("asr_interrupted");
      for (let i = 0; i < pcm.length; i += 6400) {
        const frame = pcm.subarray(i, i + 6400);
        sent += frame.length;
        ws.send(packet(2, 0, false, frame));
        await sleep(frame.length / 32, undefined, { signal: ctrl.signal });
      }
    }
    ws.send(packet(2, 2, false, Buffer.alloc(0)));
    await timeout(last, 12000);
    await writes;
  }
  const feeding = feed();
  try {
    await Promise.race([feeding, error]);
  } finally {
    isFinal = true;
    ctrl.abort();
    ws.terminate();
    signal?.removeEventListener("abort", abort);
    await feeding.catch(() => {});
    await writes;
  }
}
