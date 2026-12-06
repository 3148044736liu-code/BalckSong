import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
function harness() {
  const messages = [];
  let Processor;
  class Base {
    port = { postMessage: (m) => messages.push(m), onmessage: null };
  }
  const context = vm.createContext({
    AudioWorkletProcessor: Base,
    sampleRate: 16000,
    currentFrame: 0,
    Int16Array,
    Math,
    registerProcessor: (_name, c) => {
      Processor = c;
    },
  });
  vm.runInContext(
    readFileSync(
      new URL("../../web/public/postlive/recorder.js", import.meta.url),
      "utf8",
    ),
    context,
  );
  return { processor: new Processor(), context, messages };
}
test("audio worklet keeps silence, clips PCM16 and preserves a gap without time compression", () => {
  const h = harness();
  h.processor.process([[new Float32Array(128)]]);
  h.context.currentFrame = 128;
  h.processor.process([]);
  h.context.currentFrame = 5000;
  h.processor.process([[Float32Array.from([2, -2, 0])]]);
  h.processor.port.onmessage({ data: "stop" });
  const chunks = h.messages.filter((m) => m.type === "chunk");
  assert.equal(chunks.length, 2);
  assert.equal(chunks[0].frame, 0);
  assert.equal(chunks[0].pcm.byteLength, 256);
  assert.equal(chunks[1].frame, 5000);
  assert.equal(chunks[1].seq, 1);
  assert.deepEqual([...new Int16Array(chunks[1].pcm)], [32767, -32768, 0]);
  assert.equal(h.processor.process([]), false);
});
test("stereo input retains right-channel speech; ten-second and final chunks keep exact counts", () => {
  const h = harness();
  h.processor.process([
    [new Float32Array(160003), new Float32Array(160003).fill(1)],
  ]);
  h.processor.port.onmessage({ data: "stop" });
  const chunks = h.messages.filter((m) => m.type === "chunk");
  assert.deepEqual(
    chunks.map((m) => m.pcm.byteLength),
    [320000, 6],
  );
  assert.equal(chunks[1].frame, 160000);
  assert.equal(new Int16Array(chunks[0].pcm)[0], 16384);
});
