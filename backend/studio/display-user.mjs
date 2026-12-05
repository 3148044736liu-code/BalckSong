import { createHmac, randomBytes } from "node:crypto";
const salt = randomBytes(32);
// Numeric image-CDN hosts only. Return the input verbatim: escaping, query order
// and repeated parameters can all be part of the CDN signature.
const avatarHost = /^p[0-9]+(?:-[a-z0-9]+)*\.(?:douyinpic|douyincdn|byteimg|byteacctimg)\.com$/;
export function safeAvatarUrl(value) {
  if (typeof value !== "string" || value.length > 2048 || Buffer.byteLength(value, "utf8") > 2048 ||
      !/^https:\/\/[a-z0-9.-]+(?::443)?\//i.test(value) || /[\s\u0000-\u001f\u007f-\u009f\\#<>"]/.test(value)) return;
  try {
    const url = new URL(value);
    if (url.protocol === "https:" && avatarHost.test(url.hostname) && url.pathname !== "/") return value;
  } catch { /* An invalid URL leaves the chat without an image. */ }
}

export function userAvatar(user) {
  const normalized = safeAvatarUrl(user?.avatarUrl) ?? safeAvatarUrl(user?.avatar);
  if (normalized) return normalized;
  for (const image of [user?.avatarThumb, user?.avatarMedium, user?.avatarLarge]) {
    if (!Array.isArray(image?.urlList)) continue;
    for (const candidate of image.urlList) {
      const url = safeAvatarUrl(candidate);
      if (url) return url;
    }
  }
}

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
  const avatarUrl = userAvatar(event.user);
  const nickname = typeof name === "string" && name.trim().length <= 64 ? name.trim() : "";
  const id = event.user?.id;
  const key =
    run && typeof id === "string" && /^[1-9]\d{3,30}$/.test(id)
      ? createHmac("sha256", salt)
          .update(run + ":" + id)
          .digest("hex")
      : event.user?.viewer;
  const viewer = typeof key === "string" && /^[a-f0-9]{64}$/.test(key) ? key : undefined;
  if (!nickname && !viewer && !avatarUrl && !flags.isAnchor && !flags.isSender) return;
  return { ...(nickname ? { nickname } : {}), ...(viewer ? { viewer } : {}), ...(avatarUrl ? { avatarUrl } : {}), ...flags };
}
