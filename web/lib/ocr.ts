import { appPath } from "@/lib/app-path";
import type { Worker } from "tesseract.js";
export async function chineseReader(onError: () => void) {
  const { createWorker, OEM, PSM } = await import("tesseract.js");
  const root = location.origin + appPath("/ocr");
  const engine: Worker = await createWorker("chi_sim", OEM.LSTM_ONLY, {
    workerPath: root + "/worker.min.js",
    corePath: root + "/tesseract-core-lstm.wasm.js",
    langPath: root,
    errorHandler: onError,
  });
  try {
    await engine.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
    return engine;
  } catch (error) {
    await engine.terminate();
    throw error;
  }
}
export function lines(text: string) {
  return text
    .split("\n")
    .map((s) =>
      s.trim().replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, ""),
    )
    .filter(Boolean);
}
export function candidate(line: string) {
  const price = line.match(
    /(?:[￥¥]\s*(\d{1,8}(?:\.\d{1,2})?)|(\d{1,8}(?:\.\d{1,2})?)\s*元)\s*$/,
  );
  const name = (price ? line.slice(0, price.index) : line).trim();
  const category = /套餐/.test(name)
    ? "套餐"
    : /客房|大床房|双床房/.test(name)
      ? "房型"
      : /预约|预订/.test(name)
        ? "预约规则"
        : /停车|交通/.test(name)
          ? "停车交通"
          : "商品";
  return { name, category, price: price?.[1] || price?.[2] || "" };
}
