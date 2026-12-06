import { createHash, randomUUID } from "node:crypto";
import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { dirname } from "node:path";
import { ensure } from "./domain.ts";

// The caller holds the recording row lock and has checked the incoming body and metadata.
export async function persistChunk(path: string, pcm: Buffer, hash: string, alreadyCommitted: boolean) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  let existing: Buffer | undefined;
  try {
    existing = await readFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  if (existing) {
    if (createHash("sha256").update(existing).digest("hex") === hash) return;
    ensure(alreadyCommitted, "CHUNK_CONFLICT", "磁盘已有不同音频", 409);
  }
  // An exact retry of the committed upload can restore a lost or damaged file atomically.
  const temp = path + "." + randomUUID() + ".tmp";
  const file = await open(temp, "wx", 0o600);
  try {
    try {
      await file.writeFile(pcm);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, path);
  } finally {
    await rm(temp, { force: true });
  }
}
