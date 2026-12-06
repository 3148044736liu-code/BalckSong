import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createApp } from "../server.ts";
import { db } from "../workspace.ts";
import { step } from "./worker.ts";
import { byteRange, wave } from "./http.ts";
assert.equal(
  process.env.TIDE_DB,
  "tide_postlive_test",
  "Dedicated database required",
);
assert.match(
  process.env.TIDE_POSTLIVE_DATA ?? "",
  /postlive.*test/,
  "Dedicated audio directory required",
);
test("recording → durable ASR → full-session review; owner isolation, edits and recovery", async () => {
  const app = createApp();
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  const url = "http://127.0.0.1:" + app.address().port;
  function browser() {
    let cookie = "";
    return async (path, method = "GET", data, expected = 200, headers = {}) => {
      const r = await fetch(url + path, {
        method,
        headers: {
          cookie,
          "X-Tide": "1",
          ...(data === undefined
            ? {}
            : {
                "Content-Type": Buffer.isBuffer(data)
                  ? "application/octet-stream"
                  : "application/json",
              }),
          ...headers,
        },
        body:
          data === undefined
            ? undefined
            : Buffer.isBuffer(data)
              ? data
              : JSON.stringify(data),
      });
      if (r.headers.has("set-cookie"))
        cookie = r.headers.get("set-cookie").split(";")[0];
      const type = r.headers.get("content-type") ?? "",
        body = type.includes("json")
          ? await r.json()
          : Buffer.from(await r.arrayBuffer());
      assert.equal(r.status, expected, JSON.stringify({ path, body }));
      return body;
    };
  }
  const a = browser(),
    b = browser();
  const w = (action, data = {}) => ({ action, request: randomUUID(), ...data });
  try {
    await a("/workspace", "POST", w("open"));
    await b("/workspace", "POST", w("open"));
    const snap = await a(
      "/workspace",
      "POST",
      w("start", { room: "123456", mode: "manual", title: "合成复盘测试" }),
    );
    const session = snap.view,
      started = new Date(Date.now() - 360000);
    await db.query("UPDATE sessions SET started=$2 WHERE id=$1", [
      session,
      started,
    ]);
    const rec = randomUUID(),
      clock = await a("/postlive/clock");
    assert(clock.sent >= clock.received);
    await a(
      "/postlive/sessions/" + session + "/recordings",
      "POST",
      { id: rec, source: "microphone", clock: { uncertaintyMs: 50 } },
      201,
    );
    await b("/postlive/sessions/" + session, "GET", undefined, 404);
    const pcm = Buffer.alloc(320000),
      hash = createHash("sha256").update(pcm).digest("hex");
    const upload = async (
      seq,
      start = seq * 10000,
      bytes = pcm,
      expected = 200,
    ) =>
      a(
        "/postlive/recordings/" + rec + "/chunks/" + seq,
        "PUT",
        bytes,
        expected,
        {
          "X-Start-Ms": String(start),
          "X-Samples": "160000",
          "X-Uncertainty-Ms": "50",
          "X-Sha256": hash,
        },
      );
    await upload(0);
    await upload(0);
    await upload(0, 1, pcm, 409);
    await upload(1, 10000, Buffer.alloc(10), 400);
    await b(
      "/postlive/recordings/" + rec + "/chunks/0/audio",
      "GET",
      undefined,
      404,
    );
    const ranged = await a(
      "/postlive/recordings/" + rec + "/chunks/0/audio",
      "GET",
      undefined,
      206,
      { Range: "bytes=0-43" },
    );
    assert.equal(ranged.toString("ascii", 0, 4), "RIFF");
    assert.equal(ranged.length, 44);
    await a(
      "/postlive/recordings/" + rec + "/chunks/0/audio",
      "GET",
      undefined,
      416,
      { Range: "bytes=999999-" },
    );
    for (let seq = 2; seq < 9; seq++) await upload(seq);
    const partial = await a(
      "/postlive/recordings/" + rec + "/finalize",
      "POST",
      { lastSeq: 8 },
    );
    assert.equal(partial.state, "partial");
    await upload(1);
    assert.equal(
      (
        await a("/postlive/recordings/" + rec + "/finalize", "POST", {
          lastSeq: 8,
        })
      ).state,
      "complete",
    );
    await a(
      "/postlive/recordings/" + rec + "/finalize",
      "POST",
      { lastSeq: 7 },
      409,
    );
    await a(
      "/postlive/sessions/" + session + "/analyses",
      "POST",
      { request: randomUUID() },
      409,
    );
    const events = Array.from({ length: 650 }, (_, i) => ({
      id: "test-" + i,
      type: "chat",
      at: new Date(started.getTime() + 10000 + i),
      payload: {
        content: i === 0 ? "套餐多少钱？" : i === 1 ? "停车收费吗？" : "欢迎",
        intent: i < 2 ? "咨询" : "互动",
        reply: "模型建议不算真实口播",
        timing: {
          source: "platform",
          captured_at: started.getTime() + 10000 + i,
          calibrated: true,
          uncertainty_ms: 50,
          precision_ms: 1,
        },
      },
    }));
    for (const e of events)
      await db.query(
        "INSERT INTO events(session_id,event_id,source,kind,payload,occurred) VALUES($1,$2,'test','chat',$3,$4)",
        [session, e.id, e.payload, e.at],
      );
    await a("/workspace", "POST", w("end", { session }));
    const analysisPath = "/postlive/sessions/" + session + "/analyses";
    const infoPath = "/postlive/sessions/" + session;
    const oldEnv = { ...process.env };
    try {
      process.env.TIDE_POSTLIVE_ALLOW_MODEL = "1";
      process.env.TIDE_COLLECTOR_SOCKET = "/run/test-postlive-agent.sock";
      process.env.TIDE_HUB_BINDINGS = "[]";
      const aiRequest = { request: randomUUID(), config: { model: true } };
      assert.equal((await a(infoPath)).capabilities.model, false);
      await a(analysisPath, "POST", aiRequest, 403);
      process.env.TIDE_HUB_BINDINGS = JSON.stringify([
        { owner: snap.workspace, room: "123456", roomId: "123456" },
      ]);
      assert.equal((await a(infoPath)).capabilities.model, true);
      await b(analysisPath, "POST", aiRequest, 403);
      const aiJob = await a(analysisPath, "POST", aiRequest, 202);
      assert.equal(
        (await a(analysisPath, "POST", aiRequest, 202)).id,
        aiJob.id,
      );
      await a("/postlive/jobs/" + aiJob.id, "DELETE");
    } finally {
      for (const key of [
        "TIDE_POSTLIVE_ALLOW_MODEL",
        "TIDE_COLLECTOR_SOCKET",
        "TIDE_HUB_BINDINGS",
      ]) {
        if (oldEnv[key] === undefined) delete process.env[key];
        else process.env[key] = oldEnv[key];
      }
    }
    const request = randomUUID(),
      task = await a(
        "/postlive/sessions/" + session + "/analyses",
        "POST",
        { request },
        202,
      );
    assert.equal(
      (
        await a(
          "/postlive/sessions/" + session + "/analyses",
          "POST",
          { request },
          202,
        )
      ).id,
      task.id,
    );
    await a(
      "/postlive/sessions/" + session + "/analyses",
      "POST",
      { request, config: { maxSeconds: 30 } },
      409,
    );
    await b("/postlive/jobs/" + task.id, "GET", undefined, 404);
    let asrCalls = 0;
    const fake = async () => {
      asrCalls++;
      return [
        {
          start_ms: 18000,
          end_ms: 22000,
          text: "这份套餐一百六十八元。",
          words: [],
          quality: {},
        },
        {
          start_ms: 35000,
          end_ms: 39000,
          text: "欢迎朋友们，接下来看看环境。",
          words: [],
          quality: {},
        },
      ];
    };
    assert.equal(await step({ transcribe: fake }), true);
    const job = await a("/postlive/jobs/" + task.id);
    assert(["completed", "partial"].includes(job.state), JSON.stringify(job));
    assert.equal(job.result.metrics.comments, 650);
    assert.equal(job.result.metrics.questionUnits, 2);
    assert.equal(job.result.summary.mode, "extractive");
    const legacy = await a("/workspace", "POST", w("report", { session }));
    assert.equal(legacy.host.segments, 2);
    assert.equal(legacy.host.latest[0].method, "postlive");
    assert(legacy.host.latest[0].transcriptId);
    const matches = await a("/postlive/jobs/" + task.id + "/matches");
    assert.equal(matches.items.length, 2);
    assert.equal(matches.items[0].answer.status, "possible");
    assert.equal(matches.items[1].answer.status, "not_observed");
    const transcript = await a(
      "/postlive/sessions/" +
        session +
        "/transcripts?q=" +
        encodeURIComponent("套餐"),
    );
    assert.equal(transcript.items.length, 1);
    const seg = transcript.items[0];
    await b(
      "/postlive/transcripts/" + seg.id,
      "PATCH",
      { text: "越权", revision: 0 },
      404,
    );
    await a("/postlive/transcripts/" + seg.id, "PATCH", {
      text: "这份套餐一百六十八元，适合两个人。",
      revision: 0,
    });
    await a(
      "/postlive/transcripts/" + seg.id,
      "PATCH",
      { text: "过期修改", revision: 0 },
      409,
    );
    assert.equal((await a("/postlive/jobs/" + task.id)).stale, true);
    const row = matches.items[0];
    await a("/postlive/matches/" + row.id, "PATCH", {
      revision: 0,
      status: "direct",
      completeness: "full",
      segmentIds: [seg.id],
    });
    const task2 = await a(
      "/postlive/sessions/" + session + "/analyses",
      "POST",
      { request: randomUUID(), config: { maxSeconds: 45 } },
      202,
    );
    await step({ transcribe: fake });
    assert.equal(
      asrCalls,
      1,
      "Changing window and correcting text must not repeat ASR",
    );
    const newer = await a("/postlive/jobs/" + task2.id + "/matches");
    assert.equal(newer.items[0].answer.method, "human");
    const task3 = await a(
      "/postlive/sessions/" + session + "/analyses",
      "POST",
      { request: randomUUID() },
      202,
    );
    await a("/postlive/jobs/" + task3.id, "DELETE");
    assert.equal((await a("/postlive/jobs/" + task3.id)).state, "cancelled");
    await a(
      "/workspace",
      "POST",
      w("savePlan", {
        source: session,
        reportId: task2.id,
        title: "下一场",
        opening: "先答疑",
        test: "观察回应",
        check: "检查录音",
      }),
    );
    assert.equal(
      (await a("/workspace", "POST", w("read"))).plan.reportId,
      task2.id,
    );
    console.log(
      "PASS full transcript pipeline, 650 events, audio recovery, range, isolation, revisions, reuse, manual evidence, plan",
    );
  } finally {
    await new Promise((r) => app.close(r));
    await db.end();
  }
});
test("range validation handles suffix and out-of-range without returning a whole file", () => {
  assert.deepEqual(byteRange("bytes=-10", 100), { start: 90, end: 99 });
  assert.throws(() => byteRange("bytes=30-10", 100));
  assert.throws(() => byteRange("bytes=-0", 100));
  assert.equal(wave(Buffer.alloc(32)).readUInt32LE(40), 32);
});
