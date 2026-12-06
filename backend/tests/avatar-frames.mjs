import { execFileSync } from "node:child_process";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { userAvatar } from "../studio/display-user.mjs";

export function fixtureAvatar(label) {
  return "https://p3-webcast-sign.douyinpic.com/img/fixture-" + label +
    "~tplv!100.webp?x-expires=9999999999&x-signature=A%2fb%2BC%3D&tag=one&tag=two";
}

// Independent sender schema. A field-number change in the vendored decoder must fail the fixture.
const wireSchema = `
  syntax = "proto3";
  message Push { repeated Header headers = 5; string type = 7; bytes payload = 8; }
  message Header { string key = 1; string value = 2; }
  message Response { repeated Msg messages = 1; }
  message Msg { string method = 1; bytes payload = 2; uint64 id = 3; }
  message Chat { Author author = 2; string text = 3; Text richText = 41; }
  message Emoji { Author author = 2; Text emoji = 4; string fallback = 5; }
  message Author {
    string name = 3; Image thumb = 9; Image medium = 10; Image large = 11;
    repeated Image badges = 21; string privateId = 46; string id = 1029;
  }
  message Image { repeated string urls = 1; string uri = 2; }
  message Text { repeated Piece pieces = 4; }
  message Piece { Mention mention = 21; Illustration illustration = 25; }
  message Mention { Author user = 1; }
  message Illustration { Image image = 1; }
`;

export async function avatarDecoder(t) {
  const dir = await mkdtemp(join(tmpdir(), "tide-avatar-codec-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const modules = process.env.TIDE_CAPTURE_TEST_MODULES ??
    fileURLToPath(new URL("../studio/windows/node_modules", import.meta.url));
  await symlink(resolve(modules), join(dir, "node_modules"), process.platform === "win32" ? "junction" : "dir");
  await writeFile(join(dir, "package.json"), '{"type":"module"}');
  const compiler = fileURLToPath(new URL("../studio/windows/compile-receiver.mjs", import.meta.url));
  execFileSync(process.execPath, [compiler, join(dir, "dist")], { stdio: "pipe" });
  const { decodeFrame } = await import(pathToFileURL(join(dir, "dist/proto/douyin.proto.js")));
  const { normalize } = await import(pathToFileURL(join(dir, "dist/pipeline/normalizer.js")));
  const protobuf = createRequire(join(dir, "package.json"))("protobufjs");
  const { root } = protobuf.parse(wireSchema);
  const encode = (type, data) => root.lookupType(type).encode(data).finish();
  return function decode({ id = 1, roomId = "123456", author, emoji = false, richText }) {
    const payload = emoji
      ? encode("Emoji", { author, emoji: richText, fallback: "[合成表情]" })
      : encode("Chat", { author, text: "合成对话", richText });
    const method = emoji ? "WebcastEmojiChatMessage" : "WebcastChatMessage";
    const response = encode("Response", { messages: [{ method, payload, id }] });
    const push = encode("Push", {
      type: "msg", headers: [{ key: "compress_type", value: "gzip" }], payload: gzipSync(response),
    });
    const { messages } = decodeFrame(push);
    if (messages.length !== 1) throw Error("Expected one synthetic DyHub message");
    return normalize(messages[0], { roomId }, userAvatar);
  };
}
