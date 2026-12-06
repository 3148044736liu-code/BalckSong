import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { copyFile, mkdir } from "node:fs/promises";
if (process.env.TIDE_PREVIEW === "1") {
  await mkdir("out/speech", { recursive: true });
  await copyFile(
    "node_modules/vosk-browser/dist/vosk.js",
    "out/speech/vosk.js",
  );
  await copyFile("scripts/host.js", "out/speech/host.js");
  await copyFile(
    "node_modules/tesseract.js-core/LICENSE",
    "out/speech/Apache-2.0.txt",
  );
  await copyFile(
    join(
      dirname(
        createRequire(
          createRequire(import.meta.url).resolve("vosk-browser"),
        ).resolve("uuid/package.json"),
      ),
      "LICENSE.md",
    ),
    "out/speech/uuid-LICENSE.md",
  );
  if (process.env.TIDE_SPEECH_MODEL)
    await copyFile(process.env.TIDE_SPEECH_MODEL, "out/speech/cn-0.22.tar.gz");
}
