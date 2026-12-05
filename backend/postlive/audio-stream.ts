import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { ensure, Fault } from "./domain.ts";

export const sampleRate = 16000;
export const bytesPerSample = 2;
const headerBytes = 44;

export type PcmPart = { path: string; samples: number; sha256: string };

function waveHeader(pcmBytes: number, rate: number) {
  ensure(pcmBytes <= 0xffffffff - 36, "AUDIO_TOO_LARGE", "音频超出 WAV 长度上限", 413);
  const header = Buffer.alloc(headerBytes);
  header.write("RIFF");
  header.writeUInt32LE(36 + pcmBytes, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * bytesPerSample, 28);
  header.writeUInt16LE(bytesPerSample, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcmBytes, 40);
  return header;
}

// Kept for existing callers that need an in-memory WAV.
export function wave(pcm: Buffer, rate = sampleRate) {
  return Buffer.concat([waveHeader(pcm.length, rate), pcm]);
}

export function byteRange(header: string | undefined, size: number) {
  if (header === undefined) return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header.trim());
  const invalid = () => new Fault(416, "RANGE", "音频范围无效");
  if (!match || !(match[1] || match[2])) throw invalid();
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (!Number.isSafeInteger(start) || start >= size || end < start) throw invalid();
  return { start, end };
}

async function* waveBytes(header: Buffer, files: PcmPart[], start: number, end: number) {
  // start/end are absolute, inclusive HTTP offsets, including the single RIFF header.
  if (start < header.length) yield header.subarray(start, end + 1);
  let offset = header.length;
  for (const file of files) {
    if (offset > end) break;
    const next = offset + file.samples * bytesPerSample;
    if (start < next) {
      // Uploads are at most 320 kB. Verify only chunks touched by this request.
      const pcm = await readFile(file.path);
      ensure(pcm.length === next - offset && createHash("sha256").update(pcm).digest("hex") === file.sha256,
        "AUDIO_INTEGRITY", "录音分片校验失败，请重新获取录音清单", 409);
      yield pcm.subarray(Math.max(0, start - offset), Math.min(pcm.length, end - offset + 1));
    }
    offset = next;
  }
}

export async function sendWave(req: IncomingMessage, res: ServerResponse, files: PcmPart[], pcmBytes: number, version: string) {
  const header = waveHeader(pcmBytes, sampleRate);
  const size = header.length + pcmBytes;
  const etag = '"' + version + '"';
  res.setHeader("ETag", etag);
  res.setHeader("Accept-Ranges", "bytes");
  const ifRange = req.headers["if-range"];
  let range;
  try {
    range = byteRange(req.method === "GET" && (!ifRange || ifRange === etag) ? req.headers.range : undefined, size);
  } catch (error) {
    res.setHeader("Content-Range", "bytes */" + size);
    throw error;
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? size - 1;
  res.setHeader("Content-Type", "audio/wav");
  res.setHeader("Content-Disposition", 'inline; filename="audio.wav"');
  res.setHeader("Content-Length", end - start + 1);
  if (range) res.setHeader("Content-Range", "bytes " + start + "-" + end + "/" + size);
  res.writeHead(range ? 206 : 200);
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  try {
    await pipeline(Readable.from(waveBytes(header, files, start, end), { objectMode: false }), res);
  } catch (error) {
    // Native seek cancels the previous range, often while a disk chunk is in flight.
    const code = (error as NodeJS.ErrnoException).code;
    if (res.destroyed && (code === "ERR_STREAM_PREMATURE_CLOSE" || code === "ECONNRESET" || code === "EPIPE")) return;
    throw error;
  }
}
