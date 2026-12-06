import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes, createHash } from "node:crypto";
import { once } from "node:events";
import { db } from "../workspace.ts";
import { createApp } from "../server.ts";

assert.match(process.env.TIDE_DB ?? "", /^tide_[a-z0-9_]+_test$/);
assert.match(process.env.TIDE_POSTLIVE_DATA ?? "", /test/);

test("session minutes preserve roles, timestamps, active transcript revisions and owner-scoped paging", async () => {
  const cookie = randomBytes(32).toString("hex"),
    session = randomUUID(),
    rec = randomUUID();
  const started = new Date("2026-06-01T08:00:00Z");
  const owner = (
    await db.query("INSERT INTO spaces(digest) VALUES($1) RETURNING id", [
      createHash("sha256").update(cookie).digest("hex"),
    ])
  ).rows[0].id;
  await db.query(
    "INSERT INTO sessions(id,owner,room,title,mode,started,ended,request_id) VALUES($1,$2,'12','复盘验收','dyhub',$3,$3::timestamptz+interval '1 hour',$4)",
    [session, owner, started, randomUUID()],
  );
  const app = createApp();
  app.listen(0, "127.0.0.1");
  await once(app, "listening");
  const base =
    "http://127.0.0.1:" +
    app.address().port +
    "/postlive/sessions/" +
    session +
    "/timeline";
  const get = (query = "", key = cookie) =>
    fetch(base + query, {
      headers: key ? { cookie: "tide_space=" + key } : {},
    });
  const moment = (ms) => new Date(+started + ms);
  async function log(kind, payload, at, received) {
    await db.query(
      "INSERT INTO events(session_id,event_id,kind,source,occurred,received,payload) VALUES($1,$2,$3,$4,$5,$6,$7)",
      [
        session,
        randomUUID(),
        kind,
        kind === "speech" ? "host" : "dyhub",
        moment(at),
        moment(received),
        payload,
      ],
    );
  }
  try {
    await log(
      "chat",
      {
        content: "几点开始？",
        nickname: "海星",
        timing: { source: "platform" },
      },
      14000,
      18000,
    );
    await log(
      "chat",
      {
        content: "路边有空位吗",
        nickname: "旅客",
        timing: { calibrated: true, captured_at: +started + 4000 },
      },
      3000,
      11000,
    );
    await log("chat", { content: "刚进来", nickname: "访客" }, 1000, 9000);
    await log(
      "staff_chat",
      {
        content: "这里可以预约",
        nickname: "小店助手",
        participantRole: "assistant",
      },
      11000,
      12000,
    );
    await log(
      "staff_chat",
      {
        content: "我把地址贴出来",
        nickname: "店主本人",
        participantRole: "host",
      },
      12000,
      13000,
    );
    await log(
      "speech",
      { content: "大家看这边", method: "manual" },
      10000,
      20000,
    );
    let page = await (await get()).json();
    assert.deepEqual(
      page.items.map((x) => x.atMs),
      [4000, 9000, 10000, 12000, 13000, 14000],
    );
    assert.deepEqual(
      page.items.map((x) => x.role),
      ["viewer", "viewer", "host", "assistant", "host", "viewer"],
    );
    assert.deepEqual(
      page.items.map((x) => x.clock),
      ["collector", "received", "recorded", "received", "received", "platform"],
    );
    assert.equal(page.next, null);
    assert.equal(
      (await get("?q=" + encodeURIComponent("海星")).then((r) => r.json()))
        .items[0].text,
      "几点开始？",
    );
    assert.equal((await get("?after=broken")).status, 400);
    assert.equal((await get("", "")).status, 401);
    const otherKey = randomBytes(32).toString("hex");
    await db.query("INSERT INTO spaces(digest) VALUES($1)", [
      createHash("sha256").update(otherKey).digest("hex"),
    ]);
    assert.equal((await get("", otherKey)).status, 404);
    await db.query(
      "INSERT INTO post_recordings(id,owner,session_id,state,source,asr_revision) VALUES($1,$2,$3,'complete','mixed','final')",
      [rec, owner, session],
    );
    for (const revision of ["live", "final"]) {
      await db.query(
        "INSERT INTO post_segments(id,owner,session_id,recording_id,asr_revision,start_ms,end_ms,text_raw,text,quality) VALUES($1,$2,$3,$4,$5,12500,14200,'原稿',$6,$7)",
        [
          randomUUID(),
          owner,
          session,
          rec,
          revision,
          revision === "final" ? "校对后的原声" : "旧版文字",
          { edited: revision === "final" },
        ],
      );
    }
    page = await (await get()).json();
    const clip = page.items.find((x) => x.channel === "speech" && x.segment);
    assert.equal(clip.role, "mixed");
    assert.equal(clip.atMs, 12500);
    assert.equal(clip.text, "校对后的原声");
    assert.equal(clip.edited, true);
    assert.equal(page.items.length, 7);
    await db.query(
      "INSERT INTO events(session_id,event_id,kind,source,occurred,received,payload) SELECT $1,'tie-'||n,'chat','dyhub',$2,$2,jsonb_build_object('content','同时发言') FROM generate_series(1,104)n",
      [session, moment(22000)],
    );
    const first = await (await get()).json(),
      second = await (
        await get("?after=" + encodeURIComponent(first.next))
      ).json();
    assert.equal(first.items.length, 100);
    assert.equal(second.items.length, 11);
    assert.equal(second.next, null);
    assert.equal(
      new Set([...first.items, ...second.items].map((x) => x.key)).size,
      111,
    );
  } finally {
    await new Promise((resolve) => app.close(resolve));
    await db.end();
  }
});
