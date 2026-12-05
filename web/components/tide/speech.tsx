import { appPath } from "@/lib/app-path";
import { useEffect, useRef, useState } from "react";
import type { Model, KaldiRecognizer } from "vosk-browser/dist/model";
import { Button } from "@/components/base/buttons/button";
import { time, type Workspace } from "@/lib/workspace";

declare global {
  interface Window {
    Vosk?: { Model: typeof Model };
  }
}
const assets = appPath("/speech/");
async function loadEngine() {
  if (!window.Vosk)
    await new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = assets + "vosk.js";
      script.onload = () => resolve();
      script.onerror = () => reject(Error("引擎加载失败"));
      document.head.appendChild(script);
    });
  if (!window.Vosk) throw Error("转写引擎不可用");
  return new window.Vosk.Model(location.origin + assets + "cn-0.22.tar.gz", -1);
}

export function Speech({ w, active }: { w: Workspace; active: boolean }) {
  const [status, setStatus] = useState<
    "idle" | "loading" | "live" | "finishing"
  >("idle");
  const [problem, warn] = useState("");
  const [content, edit] = useState("");
  const [partial, preview] = useState("");
  const [at, stamp] = useState<number>();
  const cancel = useRef<() => void>(() => {});
  const finish = useRef<() => void>(() => {});
  const latest = w.data.events.filter((e) => e.kind === "speech").at(-1);
  useEffect(() => {
    if (!active) cancel.current();
    return () => cancel.current();
  }, [active]);
  async function start() {
    let closed = false,
      flushing = false;
    let stream: MediaStream | undefined,
      engine: Model | undefined,
      recognizer: KaldiRecognizer | undefined,
      processor: AudioWorkletNode | undefined;
    let clock: AudioContext | undefined;
    let timer: number | undefined;
    function releaseAudio() {
      processor?.disconnect();
      if (processor) processor.port.onmessage = null;
      stream?.getTracks().forEach((track) => track.stop());
      if (clock && clock.state !== "closed") void clock.close();
      clock = undefined;
    }
    function close(message = "") {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      releaseAudio();
      engine?.terminate();
      preview("");
      setStatus("idle");
      warn(message);
    }
    cancel.current = close;
    finish.current = () => {
      if (!recognizer || closed || flushing) return close();
      flushing = true;
      setStatus("finishing");
      releaseAudio();
      clearTimeout(timer);
      timer = window.setTimeout(
        () => close("末段转写超时，请核对文本。"),
        4000,
      );
      recognizer.retrieveFinalResult();
    };
    warn("");
    setStatus("loading");
    timer = window.setTimeout(
      () => close("加载超时，请重试或手动输入。"),
      90000,
    );
    try {
      clock = new AudioContext({ sampleRate: 16000 });
      await clock.resume();
      if (closed) return;
      engine = await loadEngine();
      if (closed) {
        engine.terminate();
        return;
      }
      await new Promise<void>((resolve, reject) => {
        engine!.on("load", (msg) =>
          msg.event === "load" && msg.result
            ? resolve()
            : reject(Error("模型不可用")),
        );
        engine!.on("error", () => close("语音模型异常，可改用手动记录。"));
      });
      if (closed) return;
      await clock.audioWorklet.addModule(assets + "host.js");
      if (closed) return;
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
        video: false,
      });
      if (closed) {
        releaseAudio();
        return;
      }
      recognizer = new engine.KaldiRecognizer(clock.sampleRate);
      const clean = (text: string) =>
        text.replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, "").trim();
      recognizer.on("partialresult", (m) => {
        if (!closed && m.event === "partialresult")
          preview(clean(m.result.partial));
      });
      recognizer.on("result", (m) => {
        if (closed || m.event !== "result") return;
        const line = clean(m.result.text);
        if (line) edit((text) => (text ? text + "。" + line : line));
        preview("");
        if (flushing) close();
      });
      recognizer.on("error", () => close("识别中断，请核对已转写的内容。"));
      processor = new AudioWorkletNode(clock, "host-pcm");
      processor.port.onmessage = (e) => {
        if (!closed && !flushing)
          recognizer?.acceptWaveformFloat(e.data, 16000);
      };
      clock.createMediaStreamSource(stream).connect(processor);
      processor.connect(clock.destination);
      stream.getAudioTracks()[0].onended = () => finish.current();
      stamp(Date.now());
      setStatus("live");
      clearTimeout(timer);
      timer = window.setTimeout(() => finish.current(), 60000);
    } catch (e) {
      close(
        e instanceof DOMException && e.name === "NotAllowedError"
          ? "未获得麦克风权限，可手动记录。"
          : "转写启动失败，请检查麦克风、网络或浏览器支持。",
      );
    }
  }
  const idle = status === "idle";
  return (
    <div className="speech">
      <small>
        中文本机识别 · 首次加载约 48 MB · 每段最长 60
        秒。音频留在浏览器，核对后保存文字。
      </small>
      <div className="row">
        <Button
          size="small"
          variant="secondary"
          disabled={status === "finishing" || (idle && !!content.trim())}
          onClick={idle ? start : () => finish.current()}
        >
          {
            {
              idle: "开始转写",
              loading: "加载中 · 取消",
              live: "停止转写",
              finishing: "整理末段…",
            }[status]
          }
        </Button>
        {at && <small>{time(new Date(at).toISOString())}</small>}
      </div>
      {problem && <p role="status">{problem}</p>}
      <textarea
        aria-label="主播讲解文本"
        disabled={!idle || w.busy}
        rows={3}
        placeholder="也可手动输入本段讲解"
        value={content + (partial ? " " + partial : "")}
        onChange={(e) => {
          edit(e.target.value);
          if (!e.target.value) stamp(undefined);
        }}
      />
      {content.length > 1000 && <small>超过 1000 字，请分段记录。</small>}
      <div className="row">
        <Button
          size="small"
          disabled={!idle || w.busy || !content.trim() || content.length > 1000}
          onClick={async () => {
            if (
              await w.act("speech", {
                content,
                method: at ? "vosk" : "manual",
                at,
              })
            ) {
              edit("");
              stamp(undefined);
              warn("");
            }
          }}
        >
          保存讲解
        </Button>
        <Button
          variant="secondary"
          size="small"
          disabled={!idle || w.busy}
          onClick={() => {
            edit("");
            stamp(undefined);
            warn("");
          }}
        >
          清空草稿
        </Button>
      </div>
      {latest && (
        <p>
          已记录 · {time(latest.occurred)}　{latest.payload.content}
        </p>
      )}
    </div>
  );
}
