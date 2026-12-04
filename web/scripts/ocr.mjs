import { copyFile, mkdir } from "node:fs/promises";
if (process.env.TIDE_PREVIEW === "1") {
  await mkdir("out/ocr", { recursive: true });
  for (const path of [
    "tesseract.js/dist/worker.min.js",
    "tesseract.js/dist/worker.min.js.LICENSE.txt",
    "tesseract.js/LICENSE.md",
    "tesseract.js-core/LICENSE",
    "tesseract.js-core/tesseract-core-lstm.wasm.js",
    "@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz",
  ]) {
    await copyFile("node_modules/" + path, "out/ocr/" + path.split("/").at(-1));
  }
}
