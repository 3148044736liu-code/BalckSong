import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { db } from "../workspace.ts";
import { step } from "./worker.ts";
assert.equal(process.env.TIDE_DB, "tide_postlive_test");
test("worker recovers leases, preserves uncertain model calls, cancels, times out and fails closed", async () => {
  const owner = randomUUID(),
    session = randomUUID(),
    recording = randomUUID(),
    started = new Date(Date.now() - 100000),
    ended = new Date();
  await db.query("INSERT INTO spaces(id,digest) VALUES($1,$2)", [
    owner,
    createHash("sha256").update(randomUUID()).digest("hex"),
  ]);
  await db.query(
    "INSERT INTO sessions(id,owner,room,title,mode,started,ended,request_id) VALUES($1,$2,'123456','合成故障验收','manual',$3,$4,gen_random_uuid())",
    [session, owner, started, ended],
  );
  await db.query(
    "INSERT INTO post_recordings(id,owner,session_id,source,state,last_seq) VALUES($1,$2,$3,'microphone','complete',0)",
    [recording, owner, session],
  );
  await db.query(
    "INSERT INTO post_chunks(recording_id,seq,start_ms,samples,sha256,uncertainty_ms) VALUES($1,0,0,160000,$2,50)",
    [recording, "0".repeat(64)],
  );
  const input = {
    recordings: [{ id: recording, revision: 0 }],
    watermark: { seq: "0" },
    started: started.toISOString(),
    ended: ended.toISOString(),
  };
  async function enqueue(
    config = {},
    state = "queued",
    progress = {},
    cancel = false,
  ) {
    const id = randomUUID();
    await db.query(
      "INSERT INTO post_jobs(id,owner,session_id,request_id,input_hash,input,config,state,progress,lease_id,lease_until,cancel_requested) VALUES($1,$2,$3,$4,'test',$5,$6,$7,$8,$9,now()-interval '1 second',$10)",
      [
        id,
        owner,
        session,
        randomUUID(),
        input,
        config,
        state,
        progress,
        randomUUID(),
        cancel,
      ],
    );
    return id;
  }
  async function state(id) {
    return (await db.query("SELECT * FROM post_jobs WHERE id=$1", [id]))
      .rows[0];
  }
  const asr = async () => [
    {
      start_ms: 1000,
      end_ms: 5000,
      text: "欢迎来到直播间",
      words: [],
      quality: {},
    },
  ];
  try {
    const uncertain = await enqueue({ model: true }, "running", {
      inFlight: true,
    });
    const cancelled = await enqueue({}, "running", {}, true);
    const recover = await enqueue({}, "running", {});
    await step({ transcribe: asr });
    assert.equal((await state(uncertain)).state, "unknown");
    assert.equal((await state(cancelled)).state, "cancelled");
    assert.equal((await state(recover)).state, "partial");
    const failure = await enqueue({ model: true });
    await step({
      transcribe: asr,
      complete: async () => {
        throw Error("transport interrupted");
      },
    });
    assert.equal((await state(failure)).state, "unknown");
    assert.equal((await state(failure)).progress.modelCalls, 1);
    assert.equal((await state(failure)).result.summary.mode, "extractive");
    await step({
      transcribe: asr,
      complete: async () => {
        throw Error("must not retry");
      },
    });
    assert.equal((await state(failure)).progress.modelCalls, 1);
    const stale = await enqueue();
    await db.query(
      "UPDATE post_recordings SET revision=revision+1 WHERE id=$1",
      [recording],
    );
    await step({ transcribe: asr });
    assert.equal((await state(stale)).state, "failed");
    input.recordings[0].revision = 1;
    await db.query(
      "UPDATE post_recordings SET asr_state='pending' WHERE id=$1",
      [recording],
    );
    const slow = await enqueue();
    process.env.TIDE_POSTLIVE_TIMEOUT_MS = "20";
    await step({
      transcribe: async (_chunks, signal) =>
        new Promise((resolve, reject) => {
          signal.addEventListener("abort", () => reject(Error("aborted")), {
            once: true,
          });
        }),
    });
    assert.equal((await state(slow)).state, "timed_out");
    delete process.env.TIDE_POSTLIVE_TIMEOUT_MS;
    const invalid = await enqueue();
    await step({
      transcribe: async () => [
        { start_ms: 1000, end_ms: 50000, text: "超出录音范围", words: [] },
      ],
    });
    assert.equal((await state(invalid)).state, "failed");
    const event = await db.query(
      "INSERT INTO events(session_id,event_id,source,kind,occurred,payload) VALUES($1,'model-test','test','chat',$2,$3) RETURNING seq::text",
      [
        session,
        new Date(started.getTime() + 500),
        {
          content: "这是什么模型？",
          intent: "咨询",
          timing: {
            captured_at: started.getTime() + 500,
            calibrated: true,
            uncertainty_ms: 50,
          },
        },
      ],
    );
    input.watermark.seq = event.rows[0].seq;
    const room = await db.query(
      "INSERT INTO events(session_id,event_id,source,kind,occurred,payload) VALUES($1,'model-traffic','test','room',$2,$3) RETURNING seq::text",
      [session, new Date(started.getTime() + 1000), { online: 0 }],
    );
    input.watermark.seq = room.rows[0].seq;
    const good = await enqueue({ model: true });
    let sawQuestionInSummary = false,
      calls = 0;
    const complete = async (_instruction, input) => {
      calls++;
      if (input.questions)
        return {
          value: {
            matches: input.questions.map((q) => ({
              key: q.key,
              status: "direct",
              completeness: "full",
              reason: "回答模型用途",
              evidence: [{ id: q.segments[0].id, quote: q.segments[0].text }],
            })),
          },
          usage: { inputTokens: 5, outputTokens: 5, model: "mock" },
        };
      if (input.transcripts.some((x) => x.id.startsWith("q:")))
        sawQuestionInSummary = true;
      assert.equal(input.session.traffic.peak.online, 0);
      assert.equal(input.session.questions.questionUnits, 1);
      const id = input.transcripts[0].id;
      return {
        value: {
          overview: "样本讲解与观众提问",
          findings: [{ text: "主播介绍语音识别", evidence: [id] }],
          recommendations: [
            { text: "下场先介绍用途并核对观众反馈", evidence: [id] },
          ],
        },
        usage: { inputTokens: 5, outputTokens: 5, model: "mock" },
      };
    };
    await step({ transcribe: asr, complete });
    const completed = await state(good);
    assert.equal(completed.state, "partial");
    assert.equal(completed.result.summary.mode, "model");
    assert(sawQuestionInSummary);
    assert.equal(
      calls,
      2,
      "A single chapter does not require a second summary",
    );
    assert.equal(completed.result.summary.traffic.samples, 1);
    assert.equal(completed.result.metrics.questionUnits, 1);
    assert.equal(
      Object.keys(completed.result.summary.questionEvidence).length,
      1,
    );
    const mismatch = await enqueue({ model: true });
    await step({
      transcribe: asr,
      complete: async (instruction, input) => {
        if (input.questions)
          return {
            value: {
              matches: [
                {
                  key: "0",
                  status: "direct",
                  completeness: "full",
                  reason: "缺少依据",
                  evidence: [{ id: "invalid", quote: "编造" }],
                },
              ],
            },
            usage: { model: "mock" },
          };
        assert.equal(input.session.ruleOnlyQuestions, 1);
        return complete(instruction, input);
      },
    });
    const checked = await state(mismatch);
    assert.equal(checked.result.summary.mode, "model");
    assert.equal(checked.result.metrics.statuses.direct ?? 0, 0);
    assert(
      checked.result.summary.limitations.some((x) =>
        x.includes("保留规则判断"),
      ),
    );
    // Force a new ASR revision and exercise the multi-chapter reduction.
    await db.query(
      "UPDATE post_recordings SET asr_state='pending' WHERE id=$1",
      [recording],
    );
    const long = await enqueue({ model: true });
    await step({
      transcribe: async () =>
        Array.from({ length: 108 }, (_, i) => ({
          start_ms: 1000 + i * 60,
          end_ms: 1055 + i * 60,
          text: "口播" + i,
          words: [],
          quality: {},
        })),
      complete,
    });
    const reduced = await state(long);
    assert.equal(reduced.result.summary.mode, "model");
    assert(reduced.result.summary.chapters.length > 1);
    assert(reduced.result.summary.highlights[0].evidence.length > 0);
    assert(
      reduced.result.summary.highlights[0].evidence.every(
        (id) => !id.startsWith("chapter-"),
      ),
    );
  } finally {
    await db.query(
      "UPDATE post_jobs SET state='cancelled' WHERE owner=$1 AND state IN ('queued','running')",
      [owner],
    );
    await db.end();
  }
});
