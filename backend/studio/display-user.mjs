// Keep the platform's display name only, including any masking applied upstream.
export function displayUser(event) {
  const name = event.user?.nickname;
  if (event.type !== "chat" || typeof name !== "string") return;
  const nickname = name.trim();
  if (!nickname || nickname.length > 64) return;
  return { nickname };
}
