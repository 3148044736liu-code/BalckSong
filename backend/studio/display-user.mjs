import { createHmac, randomBytes } from "node:crypto";
const salt = randomBytes(32);
// Only the collector sees the platform identifier. Rotate the pseudonym with each run.
export function displayUser(event, run) {
  const name = event.user?.nickname;
  if (event.type !== "chat" || typeof name !== "string") return;
  const nickname = name.trim();
  if (!nickname || nickname.length > 64) return;
  const id = event.user.id;
  const key =
    run && typeof id === "string" && /^[1-9]\d{3,30}$/.test(id)
      ? createHmac("sha256", salt)
          .update(run + ":" + id)
          .digest("hex")
      : event.user.viewer;
  return typeof key === "string" && /^[a-f0-9]{64}$/.test(key)
    ? { nickname, viewer: key }
    : { nickname };
}
