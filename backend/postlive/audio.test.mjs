import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, realpath, stat, truncate, unlink } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "../workspace.ts";
import { byteRange, postlive, wave } from "./http.ts";
import { buildAudioTestUi, checkBrowserAudio, checkLongBrowserAudio } from "./audio-browser.mjs";
import { audioTestGateway } from "./audio-test-gateway.mjs";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
function signal(samples, seed) {
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i++) data.writeInt16LE((i * 97 + seed * 73) % 60001 - 30000, i * 2);
  return data;
}

test("WAV header counts actual PCM samples and byte ranges include its header", () => {
  const wav = wave(signal(123, 7));
  assert.equal(wav.readUInt32LE(4) + 8, wav.length);
  assert.equal(wav.readUInt32LE(40), 246);
  assert.deepEqual(byteRange("bytes=-13", wav.length), { start: wav.length - 13, end: wav.length - 1 });
  for (const bad of ["bytes=-0", "bytes=7-2", "bytes=0-2,4-5"]) assert.throws(() => byteRange(bad, wav.length));
});

const socket = process.env.TIDE_AUDIO_TEST_SOCKET;
test("isolated recording upload and authenticated full-session media", { skip: !socket && "set a private fixture PostgreSQL socket" }, async (t) => {
  assert.match(process.env.TIDE_DB ?? "", /_test$/);
  const host = await realpath(socket);
  assert.notEqual(host, await realpath("/var/run/postgresql"));
  assert.equal((await stat(host)).mode & 0o077, 0);
  db.options.host = host;
  const database = await db.query("SELECT current_database() AS name,current_setting('data_directory') AS dir");
  assert.equal(database.rows[0].name, process.env.TIDE_DB);
  assert.equal(await realpath(database.rows[0].dir), join(host, "data"));
  const root = await mkdtemp(join(process.env.TIDE_AUDIO_TEST_DIR ?? tmpdir(), "audio-test-"));
  process.env.TIDE_POSTLIVE_DATA = join(root, "pcm");
  delete process.env.TIDE_SINGLE_STORE;
  const space = async () => {
    const key = randomBytes(32).toString("hex");
    const id = randomUUID();
    await db.query("INSERT INTO spaces(id,digest) VALUES($1,$2)", [id, hash(key)]);
    return { id, cookie: "tide_space=" + key };
  };
  const owner = await space(), other = await space();
  const device = randomBytes(32).toString("hex");
  await db.query("INSERT INTO workspace_devices(digest,owner) VALUES($1,$2)", [hash(device), owner.id]);
  const worklet = await readFile(new URL("../../web/public/postlive/recorder.js", import.meta.url));
  const uiBundle = process.env.TIDE_TEST_CHROME ? await buildAudioTestUi(root) : undefined;
  const server = createServer(async (req, res) => {
    if (req.url.startsWith("/postlive/")) { await postlive(req, res); return; }
    if (req.url === "/fixture-ready") { res.writeHead(204).end(); return; }
    if (req.url === "/audio-worklet.js") { res.writeHead(200, { "Content-Type": "text/javascript" }).end(worklet); return; }
    if (req.url === "/audio-component.js" && uiBundle) {
      res.writeHead(200, { "Content-Type": "text/javascript" }).end(await readFile(uiBundle)); return;
    }
    if (req.url.startsWith("/audio-fixture")) {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Set-Cookie": owner.cookie + "; HttpOnly; SameSite=Lax; Path=/" })
        .end('<!doctype html><html lang="zh"><meta charset="utf-8"><div id="fixture"></div>' +
          (uiBundle && req.url.includes("?ui") ? '<script src="/audio-component.js"></script>' : "") + "</html>");
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const direct = "http://127.0.0.1:" + server.address().port;
  let gateway;
  t.after(async () => {
    try { await gateway?.stop(); }
    finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); await db.end(); }
  });
  gateway = await audioTestGateway(root, direct);
  process.env.TIDE_ORIGIN = gateway.origin;
  const inside = direct + "/postlive", outside = gateway.origin + "/tide-copilot/api/postlive";
  async function call(path, { method = "GET", cookie = owner.cookie, expected = 200, data, headers = {}, base = outside } = {}) {
    const binary = Buffer.isBuffer(data);
    const r = await fetch(base + path, { method, headers: { ...(cookie ? { Cookie: cookie } : {}),
      ...(data === undefined ? {} : { "X-Tide": "1", "Content-Type": binary ? "application/octet-stream" : "application/json" }),
      ...headers }, body: data === undefined ? undefined : binary ? data : JSON.stringify(data) });
    assert.equal(r.status, expected, method + " synthetic route expected " + expected + ", got " + r.status);
    return r;
  }
  async function session(ageMs = 90000) {
    const id = randomUUID();
    await db.query("INSERT INTO sessions(id,owner,room,title,mode,started,request_id) VALUES($1,$2,'123','合成录音测试','demo',now()-$4::int*interval '1 millisecond',$3)", [id, owner.id, randomUUID(), ageMs]);
    return id;
  }
  async function end(id, ms) {
    await db.query("UPDATE sessions SET ended=started+$2::int*interval '1 millisecond' WHERE id=$1", [id, ms]);
  }
  async function recording(id) {
    const rec = randomUUID();
    await call("/sessions/" + id + "/recordings", { method: "POST", expected: 201, data: { id: rec, source: "mixed" } });
    return rec;
  }
  const upload = (rec, seq, start, data, expected = 200) => call("/recordings/" + rec + "/chunks/" + seq, {
    method: "PUT", data, expected, headers: { "X-Start-Ms": String(start), "X-Samples": String(data.length / 2),
      "X-Uncertainty-Ms": "5", "X-Sha256": hash(data) } });
  const seal = (rec, lastSeq) => call("/recordings/" + rec + "/finalize", { method: "POST", data: { lastSeq } });
  const manifest = async (id) => (await call("/sessions/" + id + "/audio-manifest")).json();
  const bytes = async (response) => Buffer.from(await response.arrayBuffer());

  await t.test("two recordings, a time gap, header/middle/boundary/tail ranges and independent FFmpeg decode", async () => {
    const id = await session(), first = await recording(id);
    const blocks = [signal(32000, 1), signal(32000, 2), signal(12000, 3), signal(24000, 4)];
    await upload(first, 1, 3000, blocks[1]);
    await upload(first, 0, 1000, blocks[0]);
    await upload(first, 2, 5000, blocks[2]);
    await upload(first, 0, 1000, blocks[0]);
    await seal(first, 2);
    const second = await recording(id);
    await upload(second, 0, 8000, blocks[3]); await seal(second, 0); await end(id, 10000);
    const m = await manifest(id), endpoint = "/sessions/" + id + "/audio", url = endpoint + "?v=" + m.version;
    assert.equal(m.status, "ready"); assert.equal(m.finalized, true);
    assert.equal(m.sessionDurationMs, 10000); assert.equal(m.playableMs, 6250); assert.equal(m.coverageMs, 6250);
    assert.deepEqual(m.spans.map((s) => [s.startMs, s.endMs, s.mediaStartMs, s.mediaEndMs]),
      [[1000, 5750, 0, 4750], [8000, 9500, 4750, 6250]]);
    assert.deepEqual(m.gaps.map((g) => [g.startMs, g.endMs]), [[0, 1000], [5750, 8000], [9500, 10000]]);
    const head = await call(url, { method: "HEAD" });
    assert.equal(head.headers.get("content-length"), "200044"); assert.equal((await bytes(head)).length, 0);
    assert.equal(head.headers.get("etag"), '"' + m.version + '"'); assert.equal(head.headers.get("accept-ranges"), "bytes");
    const wav = await bytes(await call(url)), pcm = Buffer.concat(blocks);
    assert.equal(wav.length, 200044); assert.equal(wav.readUInt32LE(40), pcm.length);
    assert.ok(wav.subarray(44).equals(pcm));
    const decoded = spawnSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-i", "pipe:0", "-f", "s16le", "-c:a", "pcm_s16le", "pipe:1"], { input: wav });
    assert.equal(decoded.status, 0); assert.ok(decoded.stdout.equals(pcm), "decoded PCM including the final sample");
    for (const [range, a, b] of [["0-1", 0, 1], ["42-47", 42, 47], ["64041-64048", 64041, 64048],
      ["98003-98019", 98003, 98019], ["152041-152050", 152041, 152050], ["199997-", 199997, 200043],
      ["-13", 200031, 200043], ["200040-999999", 200040, 200043]]) {
      const response = await call(url, { expected: 206, headers: { Range: "bytes=" + range } });
      assert.equal(response.headers.get("content-range"), "bytes " + a + "-" + b + "/200044");
      assert.equal(Number(response.headers.get("content-length")), b - a + 1);
      assert.ok((await bytes(response)).equals(wav.subarray(a, b + 1)), "byte range " + range);
    }
    const unsatisfied = await call(url, { expected: 416, headers: { Range: "bytes=200044-" } });
    assert.equal(unsatisfied.headers.get("content-range"), "bytes */200044");
    assert.equal((await unsatisfied.json()).code, "RANGE");
    const changed = await call(endpoint + "?v=stale", { expected: 409 });
    assert.equal((await changed.json()).code, "AUDIO_CHANGED");
    const old = await bytes(await call("/recordings/" + first + "/chunks/0/audio"));
    assert.equal(old.length, 64044);
    assert.ok((await bytes(await call(url, { base: inside, headers: { Range: "bytes=10-11", "If-Range": '"old"' } }))).equals(wav));
    for (const base of [inside, outside]) {
      for (const target of [url, endpoint + "-manifest", "/recordings/" + first + "/chunks/0/audio"]) {
        await call(target, { base, cookie: "", expected: 401, headers: { Range: "bytes=0-1" } });
        await call(target, { base, cookie: other.cookie, expected: 404 });
      }
      await call(url, { base, method: "HEAD", cookie: "", expected: 401 });
      await call(url, { base, method: "HEAD", cookie: "tide_space=" + device });
    }
    Object.assign(process.env, { TIDE_SINGLE_STORE: "1", TIDE_OWNER: owner.id, TIDE_ROOM: "123", TIDE_DYHUB_ROOM: "456", TIDE_HUB_SOCKET: join(root, "unused.sock") });
    try {
      for (const base of [inside, outside]) {
        await call(url, { base, method: "HEAD" });
        await call(url, { base, method: "HEAD", cookie: other.cookie, expected: 403 });
      }
    } finally { delete process.env.TIDE_SINGLE_STORE; }
    t.diagnostic("100000 decoded PCM samples; 200044-byte WAV; 8 exact byte ranges; 2 s legacy chunk; internal/proxy 401/403/404 and authorized 200/206");
  });

  await t.test("unuploaded sequences, lost/short files, and idempotent restoration", async () => {
    const id = await session(), rec = await recording(id), url = "/sessions/" + id + "/audio";
    assert.equal((await manifest(id)).status, "recording");
    await call(url, { expected: 404 });
    const blocks = [1, 2, 3, 4].map((seed) => signal(32000, seed));
    await upload(rec, 0, 500, blocks[0]); await upload(rec, 2, 4500, blocks[2]); await seal(rec, 3);
    const partial = await manifest(id);
    assert.equal(partial.status, "partial"); assert.equal(partial.playableMs, 4000);
    assert.deepEqual(partial.missing.map((m) => [m.firstSeq, m.lastSeq, m.reason]), [[1, 1, "not-uploaded"], [3, 3, "not-uploaded"]]);
    assert.equal((await (await call(url, { expected: 409 })).json()).code, "AUDIO_INCOMPLETE");
    assert.ok((await bytes(await call(url + "?v=" + partial.version))).subarray(44).equals(Buffer.concat([blocks[0], blocks[2]])));
    const dir = join(process.env.TIDE_POSTLIVE_DATA, rec);
    await unlink(join(dir, "0.pcm")); await truncate(join(dir, "2.pcm"), 8);
    const damaged = await manifest(id);
    assert.equal(damaged.playableMs, 0);
    assert.deepEqual(damaged.missing.map((m) => m.reason), ["missing-file", "not-uploaded", "size-mismatch", "not-uploaded"]);
    await call(url + "?v=" + partial.version, { expected: 409 });
    await call(url + "?v=" + damaged.version, { expected: 409 });
    await call("/recordings/" + rec + "/chunks/2/audio", { expected: 409 });
    await upload(rec, 0, 500, blocks[2], 409);
    for (let seq = 0; seq < 4; seq++) await upload(rec, seq, 500 + seq * 2000, blocks[seq]);
    await seal(rec, 3); await end(id, 8500);
    const repaired = await manifest(id);
    assert.deepEqual(repaired.missing, []); assert.equal(repaired.playableMs, 8000);
    assert.ok((await bytes(await call(url))).subarray(44).equals(Buffer.concat(blocks)));
  });

  await t.test("real Chromium AudioWorklet upload, browser decode and native audio seek through ended",
    { skip: !process.env.TIDE_TEST_CHROME && "set isolated Chromium executable" }, async () => {
      const partial = await session(), partialRec = await recording(partial);
      await upload(partialRec, 0, 500, signal(32000, 0)); await upload(partialRec, 2, 4500, signal(32000, 2));
      await seal(partialRec, 2); await end(partial, 9000);
      const id = await session(), rec = await recording(id);
      const result = await checkBrowserAudio(gateway.origin, id, rec, partial);
      t.diagnostic(JSON.stringify(result));
      await end(id, 90000);
    });


  await t.test("142 legacy PCM files preserve the last 736 ms and Chromium seeks over the gateway", async () => {
    const id = await session(360000), rec = await recording(id);
    const digest = createHash("sha256");
    for (let seq = 0; seq < 142; seq++) {
      const pcm = signal(seq === 141 ? 11776 : 32000, seq);
      digest.update(pcm);
      await (await upload(rec, seq, 39899 + seq * 2000, pcm)).arrayBuffer();
    }
    await seal(rec, 141); await end(id, 322537);
    const m = await manifest(id);
    assert.equal(m.playableMs, 282736); assert.equal(m.samples, 4523776);
    assert.deepEqual(m.missing, []); assert.equal(m.spans.length, 1);
    assert.deepEqual([m.spans[0].startMs, m.spans[0].endMs, m.sessionDurationMs], [39899, 322635, 322537]);
    const wav = await bytes(await call("/sessions/" + id + "/audio?v=" + m.version));
    assert.equal(wav.length, 9047596);
    const decoded = spawnSync("ffmpeg", ["-v", "error", "-i", "pipe:0", "-c:a", "pcm_s16le", "-f", "s16le", "pipe:1"],
      { input: wav, maxBuffer: wav.length + 4096 });
    assert.equal(decoded.status, 0); assert.equal(decoded.stdout.length, 9047552);
    assert.equal(hash(decoded.stdout), digest.digest("hex"));
    if (process.env.TIDE_TEST_CHROME) t.diagnostic(JSON.stringify(await checkLongBrowserAudio(gateway.origin, id)));
  });
});
