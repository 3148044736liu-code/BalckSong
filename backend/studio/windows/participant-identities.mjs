// Observe only identity-bearing responses of the dedicated room's own main frame.
// Keep account IDs in this page's memory. Capture sends only the comparison booleans.
function numericId(...values) {
  const ids = new Set(values.map(value => Number.isSafeInteger(value) ? String(value) : value)
    .filter(value => typeof value === "string" && /^[1-9]\d{3,30}$/.test(value)));
  return ids.size === 1 ? [...ids][0] : undefined;
}
function userId(user) {
  return numericId(user?.uid, user?.id_str, user?.id);
}

export function observeParticipants(page, room) {
  let generation = 0, hostSequence = 0, senderSequence = 0;
  let hostUserId, assistantUserId, senderCheckedAt = 0;
  const requests = new WeakMap();
  const ownMessages = new Set();
  const recentAuthors = new Map();
  const here = () => page.url().split(/[?#]/)[0].replace(/\/$/, "") === "https://live.douyin.com/" + room;

  page.on("framenavigated", frame => {
    if (frame !== page.mainFrame()) return;
    generation++;
    senderCheckedAt = 0;
    hostUserId = assistantUserId = undefined;
    ownMessages.clear();
    recentAuthors.clear();
  });

  page.on("request", request => {
    try {
      if (!here() || request.frame() !== page.mainFrame()) return;
      const url = new URL(request.url());
      const live = url.origin === "https://live.douyin.com";
      const web = url.origin === "https://www.douyin.com";
      if (!live && !web) return;
      const path = url.pathname.replace(/\/$/, "");
      if (/^\/passport\/.*(?:logout|switch_account|login)(?:\/|$)/.test(path)) {
        senderSequence++;
        senderCheckedAt = 0;
        assistantUserId = undefined;
        ownMessages.clear();
        recentAuthors.clear();
      }
      let kind, sequence;
      if (request.method() === "GET" && live && path === "/webcast/room/web/enter" && url.searchParams.get("web_rid") === room) {
        kind = "room";
        sequence = ++hostSequence;
        hostUserId = undefined;
      } else if (request.method() === "GET" && ((live && path === "/webcast/user/me") ||
        (web && path === "/aweme/v1/web/user/profile/self"))) {
        kind = "self";
        sequence = ++senderSequence;
        assistantUserId = undefined;
      } else if (request.method() === "POST" && live && path === "/webcast/room/chat") {
        kind = "sent";
        sequence = senderSequence;
      }
      if (kind) requests.set(request, { kind, sequence, generation });
    } catch { /* Requests without a page frame carry no identity evidence. */ }
  });

  page.on("response", async response => {
    const request = response.request(), entry = requests.get(request);
    if (!entry || response.status() !== 200) return;
    try {
      const body = await response.json();
      if (!here() || entry.generation !== generation || body?.status_code !== 0) return;
      if (entry.kind === "room") {
        if (entry.sequence !== hostSequence) return;
        const rooms = body.data?.data;
        if (Array.isArray(rooms) && rooms.length === 1) {
          const info = rooms[0];
          hostUserId = numericId(userId(info?.owner), info?.owner_user_id_str);
        }
      } else if (entry.sequence === senderSequence) {
        if (entry.kind === "self") {
          assistantUserId = userId(body.user ?? body.data?.user ?? body.data);
        } else {
          const msg = body.data?.message;
          const id = numericId(body.data?.msg_id_str, body.data?.msg_id, msg?.common?.msg_id_str);
          if (id) {
            ownMessages.add(id);
            if (ownMessages.size > 128) ownMessages.delete(ownMessages.values().next().value);
          }
          const sender = numericId(userId(msg?.user), id && recentAuthors.get(id));
          if (sender) assistantUserId = sender;
        }
      }
    } catch { /* Missing or changed platform fields leave the role unverified. */ }
  });

  function idsFor(event) {
    if (!here() || event.type !== "chat") return {};
    const author = numericId(event.user?.id);
    if (author) {
      recentAuthors.set(event.id, author);
      if (recentAuthors.size > 128) recentAuthors.delete(recentAuthors.keys().next().value);
      if (ownMessages.has(event.id)) assistantUserId = author;
    }
    return { hostUserId, assistantUserId: Date.now() - senderCheckedAt < 8500 ? assistantUserId : undefined };
  }
  return {
    idsFor,
    senderStatus(reason) {
      senderCheckedAt = reason === "ready" || reason === "draft_present" ? Date.now() : 0;
      if (reason === "login_required") {
        senderSequence++;
        assistantUserId = undefined;
        ownMessages.clear();
        recentAuthors.clear();
      }
    },
  };
}
