import type { PoolClient } from "pg";

type Comment = { at: number; text: string; intent: string; answered: boolean };
type Speech = {
  at: number;
  text: string;
  method: string;
  transcriptId?: string;
};
type Point = {
  speech?: Speech;
  at: number;
  online: number;
  stage: number | null;
  index: number;
  comment?: Comment;
};
type Sample = {
  at: Date;
  kind: string;
  answered: boolean;
  payload: {
    stage: number;
    intent: string;
    content: string;
    method: string;
    transcriptId?: string;
    online: number;
    reference?: string;
  };
  total: number;
};

function increment(counts: Map<string, number>, key: string) {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}
function sorted(counts: Map<string, number>) {
  return [...counts]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ name, count }));
}

// Read an immutable archive in event time order. Keep the full-session extrema
// and a bounded set of samples so the live feed's 500-event limit never skews totals.
export async function buildReport(c: PoolClient, session: string) {
  const intents = new Map<string, number>();
  const products = new Map<string, number>();
  const stages = new Map<
    number,
    { stage: number; samples: number; sum: number; questions: number }
  >();
  const pending: Comment[] = [];
  const questionExamples = new Map<string, Comment[]>();
  const interactionExamples: Comment[] = [];
  function addExample(list: Comment[], comment: Comment) {
    if (comment.text && list.length < 2 && !list.some(item => item.text === comment.text)) list.push(comment);
  }
  const points: Point[] = [];
  let peak: Point | undefined, low: Point | undefined, last: Point | undefined;
  let previous: Comment | undefined;
  let lastSpeech: Speech | undefined;
  let segments = 0,
    prompts = 0,
    repeats = 0;
  const latest: Speech[] = [];
  let stage: number | null = null;
  let comments = 0,
    questions = 0,
    answered = 0,
    samples = 0;
  let waiting = new Set<Point>();
  const transcriptSource = process.env.TIDE_POSTLIVE_DATA
    ? `UNION ALL
       SELECT session.started + t.start_ms * interval '1 millisecond', 'speech', false,
              jsonb_build_object('content',t.text,'method','postlive','transcriptId',t.id), 0::bigint
       FROM post_segments t
       JOIN post_recordings recording ON recording.id=t.recording_id AND recording.asr_revision=t.asr_revision
       JOIN sessions session ON session.id=t.session_id
       WHERE t.session_id=$1`
    : "";
  await c.query(
    `DECLARE history NO SCROLL CURSOR FOR
     WITH timeline AS (
       SELECT occurred AS at,kind,answered,payload,seq AS ordering
       FROM events e WHERE session_id=$1 AND kind IN ('stage','room','chat','speech')
         AND (kind<>'chat' OR NOT EXISTS (SELECT 1 FROM tide_legacy_staff($1) staff WHERE staff.event_id=e.event_id))
       ${transcriptSource}
     )
     SELECT at,kind,answered,payload,
       (count(*) FILTER (WHERE kind='room') OVER ())::int AS total
     FROM timeline ORDER BY at,ordering`,
    [session],
  );
  for (;;) {
    const { rows } = await c.query<Sample>("FETCH FORWARD 512 FROM history");
    if (!rows.length) break;
    for (const row of rows) {
      const p = row.payload;
      const at = row.at.getTime();
      if (row.kind === "speech") {
        segments++;
        if (/[?？]|大家觉得|想看|哪一个|想听|有没有/.test(p.content)) prompts++;
        if (lastSpeech?.text === p.content) repeats++;
        lastSpeech = {
          at,
          text: p.content,
          method: p.method,
          ...(p.transcriptId ? { transcriptId: p.transcriptId } : {}),
        };
        latest.push(lastSpeech);
        if (latest.length > 5) latest.shift();
        continue;
      }
      if (row.kind === "stage") {
        stage = p.stage;
        if (!stages.has(stage))
          stages.set(stage, { stage, samples: 0, sum: 0, questions: 0 });
        continue;
      }
      const group = stage === null ? undefined : stages.get(stage);
      if (row.kind === "chat") {
        comments++;
        const comment = {
          at,
          text: p.content,
          intent: p.intent,
          answered: row.answered,
        };
        for (const point of waiting) {
          const distance = at - point.at;
          if (
            distance <= 60000 &&
            (!point.comment || distance < point.at - point.comment.at)
          )
            point.comment = comment;
        }
        waiting.clear();
        previous = comment;
        if (!p.intent || p.intent === "互动" || p.intent === "问候") {
          addExample(interactionExamples, comment);
          continue;
        }
        let examples = questionExamples.get(p.intent);
        if (!examples) {
          examples = [];
          questionExamples.set(p.intent, examples);
        }
        addExample(examples, comment);
        questions++;
        if (group) group.questions++;
        increment(intents, p.intent);
        if (p.reference)
          increment(products, p.reference.split(" · 商家确认 · ")[0]);
        if (row.answered) answered++;
        else if (pending.length < 20) pending.push(comment);
        continue;
      }
      const point: Point = { at, online: p.online, stage, index: samples++ };
      if (group) {
        group.samples++;
        group.sum += p.online;
      }
      if (lastSpeech && at - lastSpeech.at <= 90000) point.speech = lastSpeech;
      if (previous && at - previous.at <= 60000) point.comment = previous;
      if (!peak || p.online > peak.online) peak = point;
      if (!low || p.online < low.online) low = point;
      waiting.add(point);
      last = point;
      if (point.index % Math.ceil(row.total / 180) === 0) points.push(point);
    }
    // Only retained points need the next chat for comparison.
    waiting = new Set(
      [...points, peak, low, last].filter(
        (p): p is Point => !!p && waiting.has(p),
      ),
    );
  }
  await c.query("CLOSE history");
  const series = [...new Set([...points, peak, low, last])]
    .filter((p): p is Point => !!p)
    .sort((a, b) => a.index - b.index);
  return {
    session,
    host: { segments, prompts, repeats, latest },
    comments,
    questions,
    answered,
    samples,
    series,
    peak: peak ? series.indexOf(peak) : -1,
    low: low ? series.indexOf(low) : -1,
    pending,
    intents: sorted(intents).map(topic => ({ ...topic, examples: questionExamples.get(topic.name) ?? [] })),
    interactionExamples,
    matches: sorted(products).slice(0, 5),
    stages: [...stages.values()].map(({ stage, samples, sum, questions }) => ({
      stage,
      samples,
      questions,
      average: samples ? Math.round(sum / samples) : null,
    })),
  };
}
