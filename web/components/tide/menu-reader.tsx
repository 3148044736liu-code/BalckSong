import { useState, useEffect, useRef } from "react";
import { Button } from "@/components/base/buttons/button";
import { candidate, chineseReader, lines } from "@/lib/ocr";

export function MenuReader() {
  const [file, choose] = useState<File>();
  const [options, set] = useState<string[]>([]);
  const [message, notify] = useState("");
  const [busy, working] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  async function read() {
    if (!file || busy) return;
    if (file.size > 5 * 1024 * 1024)
      return notify("请使用 5 MB 以内的菜单图片");
    const current = ++generation.current;
    working(true);
    notify("正在本机识别…");
    let engine, bitmap;
    let timer: number | undefined;
    try {
      bitmap = await createImageBitmap(file);
      if (bitmap.width * bitmap.height > 24000000) throw Error();
      const scale = Math.min(2, 2200 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width * scale;
      canvas.height = bitmap.height * scale;
      const context = canvas.getContext("2d")!;
      context.fillStyle = "white";
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      engine = await chineseReader(() => {});
      const result = await Promise.race([
        engine.recognize(canvas),
        new Promise<never>((_, reject) => {
          timer = window.setTimeout(reject, 30000);
        }),
      ]);
      if (current !== generation.current) return;
      const resultLines = lines(result.data.text);
      set(resultLines);
      notify(
        resultLines.length
          ? "选一行填入空白字段，核对名称、价格和有效期后再保存。"
          : "未找到可读文字，请手动录入。",
      );
    } catch {
      if (current === generation.current)
        notify("识别失败，请尝试清晰的小图或手动录入。");
    } finally {
      window.clearTimeout(timer);
      bitmap?.close();
      await engine?.terminate();
      if (current === generation.current) working(false);
    }
  }
  function apply(line: string) {
    const form = input.current?.form;
    if (!form) return;
    const item = candidate(line);
    const field = (key: string) =>
      form.elements.namedItem(key) as HTMLInputElement;
    if (field("name").value && field("name").value !== item.name) {
      notify("请先核对并清空已有名称和价格，再选择其他商品。");
      return;
    }
    if (item.name.length > 60) {
      notify("这行超过 60 字，请手动摘录名称。");
      return;
    }
    if (!field("name").value) {
      if (field("price").value) {
        notify("请先核对已有价格，再填写新名称。");
        return;
      }
      field("category").value = item.category;
      field("name").value = item.name;
    }
    if (!field("price").value && item.price) field("price").value = item.price;
    if (!field("detail").value && item.name) field("detail").value = item.name;
    notify("已填入候选值，请补充使用规则，并核对价格和有效期。");
  }
  return (
    <>
      <label>
        关联素材
        <input
          type="file"
          name="media"
          ref={input}
          accept="image/png,image/jpeg,video/mp4,application/pdf"
          onChange={(e) => {
            generation.current++;
            choose(e.target.files?.[0]);
            notify("");
            set([]);
            working(false);
          }}
        />
      </label>
      {file && ["image/jpeg", "image/png"].includes(file.type) && (
        <>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={read}
          >
            识别菜单或海报
          </Button>
          {message && <small role="status">{message}</small>}
          {options.length > 0 && (
            <div className="menu-lines">
              {options.map((line, i) => (
                <button key={i} type="button" onClick={() => apply(line)}>
                  {line}
                </button>
              ))}
            </div>
          )}
        </>
      )}
    </>
  );
}
