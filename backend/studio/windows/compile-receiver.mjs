import { readFile, writeFile, mkdir } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { dirname, join } from "node:path";

const output = process.argv[2];
if (!output) throw new Error("Expected build output directory");
const vendor = new URL("../../vendor/dyhub/", import.meta.url);
for (const name of [
  "collector/liveSession",
  "collector/roomMeta",
  "proto/douyin.proto",
  "pipeline/normalizer",
  "pipeline/dedupe",
]) {
  const source = await readFile(new URL(name + ".ts", vendor), "utf8");
  const js = stripTypeScriptTypes(source, { mode: "transform" });
  const target = join(output, name + ".js");
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, js);
}
