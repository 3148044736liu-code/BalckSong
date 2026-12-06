import { readFileSync, writeFileSync, renameSync } from "node:fs";
export function remembered(file, room) {
  if (!file) return;
  try {
    const entry = JSON.parse(readFileSync(file, "utf8"));
    if (entry.room === room && /^[a-f0-9]{64}$/.test(entry.digest))
      return { digest: Buffer.from(entry.digest, "hex") };
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
}
export function remember(file, room, digest) {
  if (!file) return;
  writeFileSync(
    file + ".new",
    JSON.stringify({ room, digest: digest.toString("hex") }),
    { mode: 0o600 },
  );
  renameSync(file + ".new", file);
}
const reasons = new Set([
  "ready",
  "window_closed",
  "wrong_room",
  "login_required",
  "editor_missing",
  "draft_present",
  "waiting_room",
  "room_changed",
  "sender_busy",
  "invalid_text",
  "focus_lost",
  "text_limited",
  "input_mismatch",
  "editor_unavailable",
  "receipt_missing",
  "device_offline",
  "device_stale",
  "sender_unready",
  "legacy",
]);
export function safeReason(value) {
  return reasons.has(value) ? value : null;
}
export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export function validText(text) {
  return (
    typeof text === "string" &&
    text.trim() === text &&
    text.length > 0 &&
    [...text].length <= 80 &&
    !/[\u0000-\u001f\u007f]/.test(text)
  );
}
