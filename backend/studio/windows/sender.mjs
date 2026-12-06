// Use the ordinary Slate editor in the same visible room used for capture.
const selector =
  '[data-e2e="live-chatting"] [data-slate-editor="true"][contenteditable="true"]';

function correctRoom(page, room) {
  try {
    const url = new URL(page.url());
    return (
      url.origin === "https://live.douyin.com" &&
      url.pathname.replace(/\/$/, "") === "/" + room
    );
  } catch {
    return false;
  }
}

async function editorText(editor) {
  return editor.evaluate(
    (el) => {
      const copy = el.cloneNode(true);
      copy
        .querySelectorAll("[data-slate-placeholder]")
        .forEach((node) => node.remove());
      return (copy.textContent || "").replace(/[\u200b\ufeff]/g, "").trim();
    },
    undefined,
    { timeout: 900 },
  );
}
function editorOf(page) {
  return page.locator(selector).filter({ visible: true }).first();
}
export async function senderStatus(page, room) {
  if (!page || page.isClosed()) return "window_closed";
  if (!correctRoom(page, room)) return "wrong_room";
  try {
    const cookies = await page.context().cookies(page.url());
    if (
      !cookies.some(
        (c) => ["sessionid", "sessionid_ss"].includes(c.name) && c.value,
      )
    )
      return "login_required";
    const editor = editorOf(page);
    if (!(await editor.isVisible())) return "editor_missing";
    return (await editorText(editor)) ? "draft_present" : "ready";
  } catch {
    return "editor_missing";
  }
}

export async function submit(page, room, text, current) {
  const fail = (reason) => ({ state: "failed", reason });
  if (
    typeof text !== "string" ||
    !text.trim() ||
    text !== text.trim() ||
    [...text].length > 80 ||
    /[\u0000-\u001f\u007f]/.test(text)
  )
    return fail("invalid_text");
  const stillHere = () =>
    current() && page && !page.isClosed() && correctRoom(page, room);
  let enterStarted = false;
  try {
    const status = await senderStatus(page, room);
    if (status !== "ready") return fail(status);
    if (!stillHere()) return fail("room_changed");
    const editor = editorOf(page);
    await editor.click({ timeout: 1300 });
    const focused = () =>
      editor.evaluate(
        (el) => el.contains(el.ownerDocument.activeElement),
        undefined,
        { timeout: 700 },
      );
    if (!stillHere() || !(await focused())) return fail("focus_lost");
    if (await editorText(editor)) return fail("draft_present");
    await page.keyboard.insertText(text);
    // Slate's DOM can lag its beforeinput event by a render.
    let written = "";
    for (let i = 0; i < 6; i++) {
      written = await editorText(editor);
      if (written === text) break;
      await new Promise((resolve) => setTimeout(resolve, 65));
    }
    if (written !== text)
      return fail(
        written && text.startsWith(written) ? "text_limited" : "input_mismatch",
      );
    if (!stillHere() || !(await focused())) return fail("focus_lost");
    enterStarted = true;
    await page.keyboard.press("Enter");
    for (let i = 0; i < 9; i++) {
      if (!stillHere()) break;
      if (!(await editorText(editor))) return { state: "submitted" };
      await new Promise((resolve) => setTimeout(resolve, 140));
    }
    return { state: "unknown", reason: "receipt_missing" };
  } catch {
    return enterStarted
      ? { state: "unknown", reason: "receipt_missing" }
      : fail("editor_unavailable");
  }
}
