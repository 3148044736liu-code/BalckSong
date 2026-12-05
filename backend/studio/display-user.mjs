import { createHmac, randomBytes } from "node:crypto";
const salt = randomBytes(32);
// Both flags describe this author in this room. A receiver must never infer them from message text or badges.
export function participantFlags(user, binding) {
  const result = {};
  const id = typeof user?.id === "string" && /^[1-9]\d{3,30}$/.test(user.id) ? user.id : undefined;
  for (const [flag, configured] of [["isAnchor", binding?.hostUserId], ["isSender", binding?.assistantUserId]]) {
    if (id && typeof configured === "string" && /^[1-9]\d{3,30}$/.test(configured))
      result[flag] = id === configured;
    else if (typeof user?.[flag] === "boolean") result[flag] = user[flag];
  }
  return result;
}
export function publicChatText(event) {
  const data = event.data;
  if (typeof data?.content === "string" && data.content.trim()) return data.content;
  const text = Array.isArray(data?.parts) ? data.parts.map(part => {
    if (part?.type === "text" || part?.type === "mention") return typeof part.text === "string" ? part.text : "";
    if (part?.type === "emote") return part.name || "[表情]";
    return "";
  }).join("") : "";
  return text || (data?.sticker === true ? "[表情]" : "");
}
// Only the collector sees the platform identifier. Rotate the pseudonym with each run.
export function displayUser(event, run, binding) {
  const name = event.user?.nickname;
  if (event.type !== "chat") return;
  const flags = participantFlags(event.user, binding);
  const nickname = typeof name === "string" && name.trim().length <= 64 ? name.trim() : "";
  const id = event.user?.id;
  const key =
    run && typeof id === "string" && /^[1-9]\d{3,30}$/.test(id)
      ? createHmac("sha256", salt)
          .update(run + ":" + id)
          .digest("hex")
      : event.user?.viewer;
  const viewer = typeof key === "string" && /^[a-f0-9]{64}$/.test(key) ? key : undefined;
  if (!nickname && !viewer && !flags.isAnchor && !flags.isSender) return;
  return { ...(nickname ? { nickname } : {}), ...(viewer ? { viewer } : {}), ...flags };
}
