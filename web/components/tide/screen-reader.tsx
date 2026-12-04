import { useRef, useState, useEffect, type PointerEvent } from "react";
import type { Worker } from "tesseract.js";
import type { Workspace } from "@/lib/workspace";
import { Button } from "@/components/base/buttons/button";

const full = { x: 0, y: 0, width: 1, height: 1 };
function point(e: PointerEvent<HTMLVideoElement>) {
  const rect = e.currentTarget.getBoundingClientRect();
  const limit = (n: number) => Math.min(1, Math.max(n, 0));
  return {
    x: limit((e.clientX - rect.left) / rect.width),
    y: limit((e.clientY - rect.top) / rect.height),
  };
}
export function ScreenReader({
  w,
  added,
}: {
  w: Workspace;
  added: () => void;
}) {
  const modal = useRef<HTMLDialogElement>(null);
  const screen = useRef<HTMLVideoElement>(null);
  const worker = useRef<Worker | null>(null);
  const capture = useRef<MediaStream | null>(null);
  const generation = useRef(0);
  const start = useRef(full);
  const [crop, select] = useState(full);
  const [message, status] = useState("");
  const [scanning, setScanning] = useState(false);
  const [ready, setReady] = useState(false);
  const [lines, update] = useState<string[]>([]);
  const [content, edit] = useState("");
  function stop() {
    generation.current++;
    capture.current?.getTracks().forEach((t) => t.stop());
    capture.current = null;
    void worker.current?.terminate();
    worker.current = null;
    if (screen.current) screen.current.srcObject = null;
  }
  useEffect(() => stop, []);
  async function share() {
    modal.current?.showModal();
    select(full);
    update([]);
    edit("");
    status("请选择已获授权的直播窗口");
    setScanning(false);
    setReady(false);
    const current = ++generation.current;
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      if (generation.current !== current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      capture.current = stream;
      stream.getVideoTracks()[0].onended = () => modal.current?.close();
      screen.current!.srcObject = stream;
      await screen.current!.play();
      if (current === generation.current) {
        status("拖动框选弹幕区域，然后识别当前画面");
        setReady(true);
      }
    } catch {
      if (current === generation.current) {
        stop();
        status("共享未启动。请在电脑端 Chrome 或 Edge 中允许共享窗口。");
      }
    }
  }
  async function read() {
    const v = screen.current!;
    const current = generation.current;
    const width = crop.width * v.videoWidth,
      height = crop.height * v.videoHeight;
    if (width < 20 || height < 10) return status("请重新框选弹幕区");
    const canvas = document.createElement("canvas");
    const scale = Math.min(2, 2000 / width, 2000 / height);
    canvas.width = width * scale;
    canvas.height = height * scale;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(
      v,
      crop.x * v.videoWidth,
      crop.y * v.videoHeight,
      width,
      height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    setScanning(true);
    status(worker.current ? "识别中…" : "正在加载本地中文识别引擎…");
    update([]);
    edit("");
    try {
      if (!worker.current) {
        const { createWorker, OEM, PSM } = await import("tesseract.js");
        const root = location.origin + "/tide-copilot/ocr";
        const engine = await createWorker("chi_sim", OEM.LSTM_ONLY, {
          workerPath: root + "/worker.min.js",
          corePath: root + "/tesseract-core-lstm.wasm.js",
          langPath: root,
          errorHandler: () => {
            if (current === generation.current)
              status("识别引擎异常，请关闭并重试");
          },
        });
        if (current !== generation.current) {
          await engine.terminate();
          return;
        }
        worker.current = engine;
        await engine.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK });
      }
      const { data } = await worker.current!.recognize(canvas);
      if (current !== generation.current) return;
      const results = [
        ...new Set(
          data.text
            .split("\n")
            .map((t) =>
              t
                .trim()
                .replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, ""),
            )
            .filter(Boolean),
        ),
      ];
      update(results);
      edit(results[0] || "");
      status(
        results.length
          ? "请选择并核对一条弹幕，移除昵称等个人信息"
          : "未识别到文字，请缩小范围或放大字体",
      );
    } catch {
      if (current === generation.current)
        status("识别失败，请关闭后重试或手动录入");
    } finally {
      if (current === generation.current) setScanning(false);
    }
  }
  return (
    <>
      <Button size="small" variant="secondary" onClick={share}>
        识别弹幕
      </Button>
      <dialog ref={modal} className="ocr-window" onClose={stop}>
        <div className="stack">
          <div className="row">
            <strong>窗口弹幕识别</strong>
            <Button
              className="ml-auto"
              variant="secondary"
              onClick={() => modal.current?.close()}
            >
              停止共享并关闭
            </Button>
          </div>
          <p>画面在本机处理，仅提交你确认的文字。{message}</p>
          <div className="ocr-frame">
            <video
              ref={screen}
              muted
              playsInline
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                start.current = { ...full, ...point(e) };
              }}
              onPointerMove={(e) => {
                if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
                const p = point(e),
                  s = start.current;
                select({
                  x: Math.min(s.x, p.x),
                  y: Math.min(s.y, p.y),
                  width: Math.abs(s.x - p.x),
                  height: Math.abs(s.y - p.y),
                });
              }}
            />
            <span
              style={{
                left: crop.x * 100 + "%",
                top: crop.y * 100 + "%",
                width: crop.width * 100 + "%",
                height: crop.height * 100 + "%",
              }}
            />
          </div>
          <div className="row">
            <Button disabled={!ready || scanning} onClick={read}>
              识别当前画面
            </Button>
            <Button variant="secondary" onClick={() => select(full)}>
              重置范围
            </Button>
          </div>
          {lines.length > 0 && (
            <>
              <select
                aria-label="识别结果"
                size={Math.min(4, lines.length)}
                onChange={(e) => edit(e.target.value)}
              >
                {lines.map((line) => (
                  <option key={line}>{line}</option>
                ))}
              </select>
              <div className="row">
                <input
                  aria-label="核对弹幕"
                  value={content}
                  onChange={(e) => edit(e.target.value)}
                />
                <Button
                  disabled={w.busy || !content.trim() || content.length > 500}
                  onClick={async () => {
                    if (await w.act("note", { content, ocr: true })) {
                      added();
                      modal.current?.close();
                    }
                  }}
                >
                  确认录入
                </Button>
              </div>
            </>
          )}
        </div>
      </dialog>
    </>
  );
}
