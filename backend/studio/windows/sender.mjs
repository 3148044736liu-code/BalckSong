// Normal visible Douyin chat editor. The account profile stays on the capture PC.
const editorSelector =
  '[data-e2e="live-chatting"] [data-slate-editor="true"][contenteditable="true"]';
function correctRoom(page, room) {
  try {
    const u = new URL(page.url());
    return (
      u.origin === "https://live.douyin.com" &&
      u.pathname.replace(/\/$/, "") === "/" + room
    );
  } catch {
    return false;
  }
}
export async function ready(page, room) {
  if (!page || page.isClosed() || !correctRoom(page, room)) return false;
  const signedIn = (await page.context().cookies(page.url())).some(
    (c) => ["sessionid", "sessionid_ss"].includes(c.name) && Boolean(c.value),
  );
  return signedIn && (await page.locator(editorSelector).first().isVisible());
}
export async function submit(page, room, text, current) {
  let attempted = false;
  try {
    if (
      !current() ||
      typeof text !== "string" ||
      !text.trim() ||
      [...text].length > 80 ||
      /[\u0000-\u001f\u007f]/.test(text) ||
      !(await ready(page, room))
    )
      return "failed";
    const editor = page.locator(editorSelector).first();
    if ((await editor.innerText({ timeout: 1000 })).trim()) return "failed";
    await editor.fill(text, { timeout: 1500 });
    if (
      !current() ||
      !correctRoom(page, room) ||
      (await editor.innerText({ timeout: 1000 })).trim() !== text
    )
      return "failed";
    attempted = true;
    await editor.press("Enter", { timeout: 1500 });
    for (let i = 0; i < 6; i++) {
      if (!correctRoom(page, room)) return "unknown";
      if (!(await editor.innerText({ timeout: 500 })).trim())
        return "submitted";
      await new Promise((r) => setTimeout(r, 150));
    }
    return "unknown";
  } catch {
    return attempted ? "unknown" : "failed";
  }
}
