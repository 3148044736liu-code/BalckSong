import { ConnectionStrip } from "./connection-strip";
import type {Connection} from "@/lib/workspace";
import { appPath } from "@/lib/app-path";
import { useEffect, useRef, useState } from "react";
import { RiMicLine, RiStopCircleLine, RiVolumeUpLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { capturePlayback, playbackLabels } from "@/lib/playback-audio";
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
  workspace, liveASR, speech, deviceStatus, refreshFailed,
}: {
  session?: Session;
  workspace: string;liveASR:boolean;speech?:{text?:string;state?:string;recording_state?:string};deviceStatus?:Connection|null;refreshFailed:boolean;
}) {
  const [setupExpanded, setSetupExpanded] = useState(false);
  const [state, setState] = useState("idle"),
    [error, setError] = useState(""),
    [level, setLevel] = useState(0);
  const [seconds, setSeconds] = useState(0),
    [pending, setPending] = useState(0),
    [source, setSource] = useState("tab");
  const [hostTrack,setHostTrack]=useState(true);
  const playback = source === "tab" || source === "system" ? source : undefined;
  const sourceLabel = playback ? playbackLabels[playback] : "录音设备";
  const [silent, setSilent] = useState(false);
  const lastSound = useRef(0);
  const starting = useRef(false);
  const activeSession = useRef(session?.id);
  activeSession.current = session?.id;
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
        if (!runtime.current && !starting.current) setState("idle");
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
        setSilent(false);
        setState("uploading");
      }
    }
    await pump.current();
  }
  async function start() {
    if (!session || runtime.current || starting.current) return;
    starting.current = true;
    setSilent(false);
    const checkSession = () => {
      if (
        !mounted.current ||
        activeSession.current !== session.id ||
        identity.current !== workspace
      )
        throw Error("场次已切换，请在当前场次重新开始录音");
    };
    setError("");
    setState("starting");
    stopping.current = false;
    let stream: MediaStream | undefined, clock: AudioContext | undefined;
    try {
      // No asynchronous work before opening the share picker.
      stream = playback
        ? await capturePlayback(playback)
        : await navigator.mediaDevices.getUserMedia({
            audio: {
              deviceId: device ? { exact: device } : undefined,
              channelCount: 1,
              echoCancellation: source === "microphone",
              noiseSuppression: source === "microphone",
            },
            video: false,
          });
      checkSession();
      if (!playback)
        setDevices(
          (await navigator.mediaDevices.enumerateDevices()).filter(
            (d) => d.kind === "audioinput",
          ),
        );
      await localRecordings();
      const probe = await probeClock();
      const track = stream.getAudioTracks()[0];
      if (!track || track.readyState !== "live")
        throw Error("音频已断开，请重新选择录音来源");
      clock = new AudioContext({ sampleRate: 16000 });
      await clock.resume();
      if (clock.sampleRate !== 16000)
        throw Error("当前设备不支持 16 kHz 录音，请更换浏览器或输入设备");
      await clock.audioWorklet.addModule(appPath("/postlive/recorder.js"));
      checkSession();
      const id = crypto.randomUUID();
      await postApi("/sessions/" + session.id + "/recordings", "POST", {
        id,
        // Audience playback can include co-hosts, music and player delay.
        source: playback ? "mixed" : source,
        liveASR,hostTrack:liveASR && hostTrack,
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
      const node = new AudioWorkletNode(clock, "tide-recorder",{processorOptions:{liveASR}});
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
          if (mounted.current) {
            setLevel(value.value);
            if (value.value > 0.0005) {
              lastSound.current = performance.now();
              setSilent(false);
            }
          }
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
      track.onended = () => {
        if (runtime.current !== r || stopping.current) return;
        setError(
          playback
            ? "声音共享已结束，正在保存本段。继续录音请重新选择共享来源。"
            : "录音设备已断开，正在保存本段。",
        );
        void stop();
      };
      if (
        !mounted.current ||
        activeSession.current !== session.id ||
        identity.current !== workspace ||
        track.readyState !== "live"
      ) {
        if (mounted.current) setError("场次已切换或音频已断开，请重新开始录音");
        await stop();
        return;
      }
      lastSound.current = performance.now();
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
    } finally {
      starting.current = false;
      if (!runtime.current && mounted.current) setState("idle");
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
      if (runtime.current && !stopping.current) {
        setSeconds((n) => n + 1);
        if (performance.now() - lastSound.current >= 8000) setSilent(true);
      }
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
  const usingMic=source==="microphone";
  const micActive=usingMic && state==="recording" && runtime.current?.stream.getAudioTracks().some(t=>t.readyState==="live" && t.enabled && !t.muted);
  const micProblem=usingMic && (error || (state==="recording" && (!micActive || silent)));
  const asrOpen=speech?.recording_state==="recording";
  const asrProblem=asrOpen && ["auth_error","retrying"].includes(speech?.state??"");
  const asrActive=asrOpen && ["streaming","waiting"].includes(speech?.state??"");
  const idleSetup = !session && state === "idle" && !pending && !error;
  return (<>
    <ConnectionStrip device={deviceStatus} refreshFailed={refreshFailed}
     mic={micProblem ? {tone:"warn",state:"需检查",detail:error||"录音中断或持续静音，请检查本机输入设备。"} :
       micActive?{tone:"good",state:"录音中",detail:"当前浏览器已获得麦克风音轨并正在录音。"} :
       {tone:"idle",state:"未启用",detail:"此状态只代表本机麦克风。录制标签页或系统声音时，麦克风保持关闭。"}}
     asr={asrProblem?{tone:"warn",state:"中断",detail:"实时转写暂时中断，请检查录音设置和转写服务。"}:
       asrActive && !refreshFailed?{tone:"good",state:"转写中",detail:"服务器已处理本场录音的实时转写任务。"}:
       {tone:"idle",state:asrOpen?"待确认":"未启用",detail:asrOpen?"等待服务上报转写状态。":"开始本场录音且启用实时转写后显示运行状态。"}}/>
    <section
      data-idle={idleSetup}
      id="postlive-recorder"
      className="panel post-recorder"
      aria-label="全程录音"
    >
      <div className="row">
        {playback ? (
          <RiVolumeUpLine size={20} aria-hidden="true" />
        ) : (
          <RiMicLine size={20} aria-hidden="true" />
        )}
        <strong>全程录音</strong>
        <span role="status">
          {state === "recording"
            ? sourceLabel + "录音中 · " + duration(seconds * 1000)
            : state === "starting"
              ? playback
                ? "请选择共享来源并勾选音频"
                : "正在连接录音设备"
              : state === "finishing"
                ? "正在保存末段"
                : pending
                  ? "待上传 " + pending + " 块"
                  : liveASR?"录音将同步至火山实时转写":"音频用于播后转写与复盘"}
        </span>
        <div
          className="post-level"
          aria-label={sourceLabel + "音量 " + Math.round(level * 100) + "%"}
        >
          <i style={{ width: Math.min(100, level * 250) + "%" }} />
        </div>
        {idleSetup && (
          <button type="button" className="recorder-setup" aria-controls="recorder-controls"
            aria-expanded={setupExpanded} onClick={() => setSetupExpanded(!setupExpanded)}>
            {setupExpanded ? "收起设备设置" : "设备设置"}
          </button>
        )}
      </div>
      <div id="recorder-controls" hidden={idleSetup && !setupExpanded}>
      <div className="row">
        <label>
          输入来源{" "}
          <select
            value={source}
            disabled={state !== "idle"}
            onChange={(e) => {
              setSource(e.target.value);setHostTrack(["tab","microphone","soundcard"].includes(e.target.value));
              setError("");
            }}
          >
            <option value="tab">直播标签页声音（推荐）</option>
            <option value="system">电脑系统声音</option>
            <option value="microphone">本机麦克风</option>
            <option value="soundcard">本机声卡输入</option>
            <option value="mixed">混合音轨（输入设备）</option>
          </select>
        </label>
        {liveASR && <label><input type="checkbox" disabled={state!=="idle"} checked={hostTrack} onChange={e=>setHostTrack(e.target.checked)}/> 单主播音轨，自动标记已回答</label>}
        {!playback && (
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
        )}
        {playback &&
          session &&
          session.mode !== "demo" &&
          /^\d{1,25}$/.test(session.room) &&
          state === "idle" && (
            <a
              href={"https://live.douyin.com/" + session.room}
              target="_blank"
              rel="noopener noreferrer"
              className="post-room-link"
            >
              打开直播间播放
            </a>
          )}
        <Button
          size="small"
          disabled={
            !session ||
            state === "starting" ||
            state === "finishing" ||
            state === "uploading"
          }
          onClick={() => void (state === "recording" ? stop() : start())}
          leadingIcon={
            state === "recording"
              ? RiStopCircleLine
              : playback
                ? RiVolumeUpLine
                : RiMicLine
          }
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
      {liveASR && speech?.text && <p>最近转写 · {speech.text}</p>}
      {liveASR && ["retrying","auth_error"].includes(speech?.state??"") && <p role="status">实时转写暂时中断，已上传的录音保留供复盘。</p>}
      {!session && <small>进入场次后即可开始录音。</small>}
      {state === "recording" ? (
        <small>
          切换工作台页面会继续录音，结束场次会保存末段。
          {playback
            ? "请保持直播有声播放，停止共享会结束本段。观众端播放可能有延迟。"
            : "请保持设备连接。"}
        </small>
      ) : playback ? (
        <small>
          {playback === "tab"
            ? "用同一浏览器另开直播间并播放。点击开始后选直播标签页，勾选「共享标签页音频」。采集助手的弹幕窗口默认静音。"
            : "点击开始后选「整个屏幕」，勾选「共享系统音频」。会录入其他应用和通知声。若没有该选项，改用直播标签页声音。"}
          仅保存音频，不上传画面。
        </small>
      ) : (
        <small>
          录制本机所选输入设备。首次授权后可选择设备，切换前请先停止本段。
        </small>
      )}
      {silent && state === "recording" && (
        <p role="status" className="post-silence">
          {playback
            ? "连续 8 秒没有检测到声音，请检查直播是否正在播放、是否静音或共享了错误的来源。"
            : "连续 8 秒没有检测到声音，请检查输入设备和音量。"}
        </p>
      )}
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
      </div>
    </section></>
  );
}
