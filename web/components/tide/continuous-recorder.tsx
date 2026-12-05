import { useEffect, useRef, useState } from "react";
import { RiMicLine, RiStopCircleLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import type { Session } from "@/lib/workspace";
import {
  postApi,
  postBase,
  duration,
  probeClock,
  localRecordings,
  pendingChunks,
  saveRecording,
  saveChunk,
  removeChunk,
  type LocalRecording,
} from "@/lib/postlive";

export function ContinuousRecorder({
  session,
  workspace,
}: {
  session?: Session;
  workspace: string;
}) {
  const [state, setState] = useState("idle"),
    [error, setError] = useState(""),
    [level, setLevel] = useState(0);
  const [seconds, setSeconds] = useState(0),
    [pending, setPending] = useState(0),
    [source, setSource] = useState("microphone");
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [device, setDevice] = useState("");
  const runtime = useRef<
    | {
        stream: MediaStream;
        clock: AudioContext;
        node: AudioWorkletNode;
        record: LocalRecording;
        calibration: number;
        uncertainty: number;
        done?: () => void;
      }
    | undefined
  >(undefined);
  const stopping = useRef(false),
    busy = useRef(false),
    mounted = useRef(true),
    identity = useRef(workspace),
    writes = useRef(Promise.resolve());
  const pendingRef = useRef(0);
  pendingRef.current = pending;
  identity.current = workspace;
  const pump = useRef(async () => {});
  pump.current = async () => {
    if (busy.current || !identity.current) return;
    busy.current = true;
    try {
      const recs = (await localRecordings()).filter(
        (r) => r.workspace === identity.current && !r.finalized,
      );
      for (const r of recs) {
        const chunks = (await pendingChunks())
          .filter((x) => x.recording === r.id)
          .sort((a, b) => a.seq - b.seq);
        if (mounted.current) setPending(chunks.length);
        for (const chunk of chunks) {
          const res = await fetch(
            postBase + "/recordings/" + r.id + "/chunks/" + chunk.seq,
            {
              method: "PUT",
              headers: {
                "X-Tide": "1",
                "Content-Type": "application/octet-stream",
                "X-Start-Ms": String(chunk.startMs),
                "X-Samples": String(chunk.samples),
                "X-Uncertainty-Ms": String(chunk.uncertainty),
                "X-Sha256": chunk.hash,
              },
              body: chunk.pcm,
              signal: AbortSignal.timeout(15000),
            },
          );
          if (!res.ok) {
            const data = await res.json().catch(() => ({}));
            throw Error(data.error || "录音上传暂停，网络恢复后会继续");
          }
          await removeChunk(chunk.key);
          if (mounted.current) setPending((n) => Math.max(0, n - 1));
        }
        // Re-read after uploading: the recorder may have saved another block meanwhile.
        const latest = (await localRecordings()).find((x) => x.id === r.id);
        if (
          latest?.stopped &&
          !(await pendingChunks()).some((x) => x.recording === r.id)
        ) {
          await postApi("/recordings/" + r.id + "/finalize", "POST", {
            lastSeq: latest.lastSeq,
          });
          await saveRecording({ ...latest, finalized: true });
        }
      }
      if (mounted.current) {
        if (!runtime.current) setState("idle");
        setError((previous) =>
          /网络中断|Failed to fetch|录音上传/.test(previous) ? "" : previous,
        );
      }
    } catch (e) {
      if (mounted.current)
        setError(
          e instanceof TypeError
            ? "网络中断，录音已缓存，恢复后自动补传"
            : e instanceof Error
              ? e.message
              : "录音上传失败",
        );
    } finally {
      busy.current = false;
    }
  };
  async function stop() {
    const r = runtime.current;
    if (!r || stopping.current) return;
    stopping.current = true;
    setState("finishing");
    try {
      await new Promise<void>((resolve) => {
        r.done = resolve;
        r.node.port.postMessage("stop");
        setTimeout(resolve, 2000);
      });
      await writes.current;
      const record =
        (await localRecordings()).find((x) => x.id === r.record.id) ?? r.record;
      await saveRecording({ ...record, stopped: true });
    } catch (e) {
      if (mounted.current)
        setError(
          e instanceof Error ? e.message : "末段保存失败；请保留页面并重试",
        );
    } finally {
      r.stream.getTracks().forEach((t) => t.stop());
      r.node.disconnect();
      await r.clock.close().catch(() => {});
      runtime.current = undefined;
      stopping.current = false;
      if (mounted.current) {
        setLevel(0);
        setState("uploading");
      }
    }
    await pump.current();
  }
  async function start() {
    if (!session || runtime.current) return;
    setError("");
    setState("starting");
    stopping.current = false;
    let stream: MediaStream | undefined, clock: AudioContext | undefined;
    try {
      await localRecordings();
      const probe = await probeClock();
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          deviceId: device ? { exact: device } : undefined,
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
        },
        video: false,
      });
      setDevices(
        (await navigator.mediaDevices.enumerateDevices()).filter(
          (d) => d.kind === "audioinput",
        ),
      );
      clock = new AudioContext({ sampleRate: 16000 });
      await clock.resume();
      if (clock.sampleRate !== 16000)
        throw Error("当前设备不支持 16 kHz 录音，请更换浏览器或输入设备");
      await clock.audioWorklet.addModule("/tide-copilot/postlive/recorder.js");
      const id = crypto.randomUUID();
      await postApi("/sessions/" + session.id + "/recordings", "POST", {
        id,
        source,
        clock: { uncertaintyMs: probe.uncertainty },
      });
      const record: LocalRecording = {
        id,
        workspace,
        session: session.id,
        started: session.started,
        lastSeq: -1,
        stopped: false,
      };
      await saveRecording(record);
      const node = new AudioWorkletNode(clock, "tide-recorder");
      const r = {
        stream,
        clock,
        node,
        record,
        calibration:
          performance.now() + probe.offset - clock.currentTime * 1000,
        uncertainty: probe.uncertainty,
      };
      runtime.current = r;
      let anchor: number | undefined,
        originFrame = 0;
      node.port.onmessage = (event) => {
        const value = event.data;
        if (value.type === "stopped") {
          runtime.current?.done?.();
          return;
        }
        if (value.type === "level") {
          if (mounted.current) setLevel(value.value);
          return;
        }
        if (value.type !== "chunk") return;
        if (anchor === undefined) {
          originFrame = value.frame;
          anchor =
            performance.now() +
            probe.offset -
            (r.clock.currentTime - value.frame / 16000) * 1000 -
            Date.parse(record.started);
        }
        const startMs = Math.max(
          0,
          Math.round(anchor + (value.frame - originFrame) / 16),
        );
        const pcm = value.pcm as ArrayBuffer;
        writes.current = writes.current
          .then(async () => {
            const queued = await pendingChunks();
            if (
              queued.reduce((n, x) => n + x.pcm.byteLength, 0) +
                pcm.byteLength >
              19200000
            )
              throw Error("离线录音缓存已满，已停止录音；请恢复网络后重试");
            const hash = Array.from(
              new Uint8Array(await crypto.subtle.digest("SHA-256", pcm)),
            )
              .map((x) => x.toString(16).padStart(2, "0"))
              .join("");
            record.lastSeq = value.seq;
            await saveChunk(
              {
                key: id + ":" + value.seq,
                recording: id,
                seq: value.seq,
                startMs,
                samples: pcm.byteLength / 2,
                uncertainty: r.uncertainty,
                hash,
                pcm,
              },
              { ...record },
            );
            if (mounted.current) setPending((n) => n + 1);
            void pump.current();
          })
          .catch((e) => {
            setError(e.message);
            setTimeout(() => void stop(), 0);
          });
      };
      r.clock.createMediaStreamSource(stream).connect(node);
      node.connect(r.clock.destination);
      stream.getTracks()[0].onended = () => void stop();
      clock.onstatechange = () => {
        if (clock?.state === "suspended" && !stopping.current) {
          setError("录音设备暂停，已保存可用片段；恢复后请重新开始");
          void stop();
        }
      };
      setState("recording");
      setSeconds(0);
    } catch (e) {
      stream?.getTracks().forEach((t) => t.stop());
      await clock?.close().catch(() => {});
      runtime.current = undefined;
      setState("idle");
      setError(e instanceof Error ? e.message : "录音启动失败");
    }
  }
  useEffect(() => {
    mounted.current = true;
    if (!workspace) return;
    void localRecordings()
      .then(async (rows) => {
        for (const r of rows.filter(
          (x) => x.workspace === workspace && !x.finalized && !x.stopped,
        )) {
          if (runtime.current?.record.id !== r.id) {
            await saveRecording({ ...r, stopped: true });
            setError("上次录音已中断，正在恢复已保存的音频");
          }
        }
        await pump.current();
      })
      .catch(() => setError("浏览器缓存不可用，无法保证录音恢复"));
    const timer = setInterval(() => void pump.current(), 5000);
    const count = setInterval(() => {
      if (runtime.current && !stopping.current) setSeconds((n) => n + 1);
    }, 1000);
    const calibration = setInterval(() => {
      const r = runtime.current;
      if (!r || stopping.current) return;
      void probeClock()
        .then((probe) => {
          if (runtime.current !== r) return;
          const delta = Math.abs(
            performance.now() +
              probe.offset -
              r.clock.currentTime * 1000 -
              r.calibration,
          );
          if (delta > 500) {
            setError(
              "录音时钟发生漂移，已保存当前片段；请重新开始录音以重新对时",
            );
            void stop();
          } else
            r.uncertainty = Math.min(
              60000,
              Math.ceil(probe.uncertainty + delta),
            );
        })
        .catch(() => {
          r.uncertainty = 60000;
        });
    }, 60000);
    const unload = (e: BeforeUnloadEvent) => {
      if (runtime.current || busy.current || pendingRef.current > 0) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", unload);
    return () => {
      clearInterval(timer);
      clearInterval(count);
      clearInterval(calibration);
      window.removeEventListener("beforeunload", unload);
    };
  }, [workspace]);
  useEffect(() => {
    if (
      runtime.current &&
      (runtime.current.record.session !== session?.id ||
        runtime.current.record.workspace !== workspace)
    )
      void stop();
  }, [session?.id, workspace]);
  useEffect(
    () => () => {
      mounted.current = false;
      const r = runtime.current;
      r?.stream.getTracks().forEach((t) => t.stop());
      void r?.clock.close();
    },
    [],
  );
  return (
    <section
      id="postlive-recorder"
      className="panel post-recorder"
      aria-label="全程录音"
    >
      <div className="row">
        <RiMicLine size={20} aria-hidden="true" />
        <strong>全程录音</strong>
        <span role="status">
          {state === "recording"
            ? "正在录音 · " + duration(seconds * 1000)
            : state === "starting"
              ? "正在连接麦克风"
              : state === "finishing"
                ? "正在保存末段"
                : pending
                  ? "待上传 " + pending + " 块"
                  : "音频用于播后转写与复盘"}
        </span>
        <div
          className="post-level"
          aria-label={"麦克风音量 " + Math.round(level * 100) + "%"}
        >
          <i style={{ width: Math.min(100, level * 250) + "%" }} />
        </div>
      </div>
      <div className="row">
        <label>
          输入来源{" "}
          <select
            value={source}
            disabled={state !== "idle"}
            onChange={(e) => setSource(e.target.value)}
          >
            <option value="microphone">主播麦克风</option>
            <option value="soundcard">主播声卡</option>
            <option value="mixed">混合音轨（多人）</option>
          </select>
        </label>
        <label>
          录音设备{" "}
          <select
            value={device}
            disabled={state !== "idle"}
            onChange={(e) => setDevice(e.target.value)}
          >
            <option value="">系统默认设备</option>
            {devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label || "音频输入"}
              </option>
            ))}
          </select>
        </label>
        <Button
          size="small"
          disabled={
            !session ||
            state === "starting" ||
            state === "finishing" ||
            state === "uploading"
          }
          onClick={() => void (state === "recording" ? stop() : start())}
          leadingIcon={state === "recording" ? RiStopCircleLine : RiMicLine}
        >
          {state === "recording" ? "停止并保存" : "开始全程录音"}
        </Button>
        {!!pending && (
          <Button
            variant="secondary"
            size="small"
            onClick={() => void pump.current()}
          >
            重试上传
          </Button>
        )}
      </div>
      {!session && (
        <small>进入真实或模拟场次后开启。浏览器会请求麦克风权限。</small>
      )}
      <small>
        切换工作台页面会继续录音；结束场次会保存末段。关闭页面、休眠或断开设备会产生缺口。
      </small>
      {error && (
        <p role="alert">
          {error}{" "}
          <button
            onClick={() => {
              setError("");
              void pump.current();
            }}
          >
            重试
          </button>
        </p>
      )}
    </section>
  );
}
