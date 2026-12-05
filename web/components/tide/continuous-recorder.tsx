import { appPath } from "@/lib/app-path";
import { useEffect, useRef, useState, useImperativeHandle, type Ref } from "react";
import { createPortal } from "react-dom";
import { Button as Trigger, Dialog, DialogTrigger, Popover } from "react-aria-components";
import { RiMicLine, RiStopCircleLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import styles from "./recorder-button.module.css";
import { capturePlayback } from "@/lib/playback-audio";
import type { Light } from "./connection-strip";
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

const captureLock = (id: string) => "tide-recording:" + id;

// Keep ownership across async chunk writes. Closing the tab releases the browser lock.
function holdCapture(id: string): Promise<() => void> {
  if (!navigator.locks) return Promise.resolve(() => {});
  return new Promise((acquired, reject) => {
    void navigator.locks.request(captureLock(id), () =>
      new Promise<void>(release => acquired(release)),
    ).catch(reject);
  });
}

export function ContinuousRecorder({
  session,
  workspace, liveASR, speech, onMicStatus, beforeLogout, panelVisible, showActivity, openSettings, toolbar,
}: {
  beforeLogout?: Ref<() => Promise<void>>;
  panelVisible: boolean;
  toolbar: HTMLDivElement | null;
  showActivity: boolean;
  openSettings: () => void;
  session?: Session; onMicStatus:(value:Light)=>void;
  workspace: string;liveASR:boolean;speech?:{text?:string;state?:string};
}) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const controlsVisible = panelVisible || (!!toolbar && popoverOpen);
  useEffect(() => {
    if (!toolbar) setPopoverOpen(false);
  }, [toolbar]);
  const [state, setState] = useState("idle"),
    [error, setError] = useState(""),
    [level, setLevel] = useState(0);
  const [seconds, setSeconds] = useState(0),
    [pending, setPending] = useState(0),
    [source, setSource] = useState("tab");
  const [hostTrack,setHostTrack]=useState(true);
  const playback = source === "tab" ? "tab" : undefined;
  const [silent, setSilent] = useState(false);
  const lastSound = useRef(0);
  const starting = useRef(false);
  const activeSession = useRef(session?.id);
  activeSession.current = session?.id;
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [device, setDevice] = useState("");
  const [micPermission, setMicPermission] = useState<PermissionState>("prompt");
  const [hasStream, setHasStream] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let status: PermissionStatus | undefined;
    const update = () => { if (status) setMicPermission(status.state); };
    navigator.permissions?.query({ name: "microphone" as PermissionName }).then(result => {
      if (cancelled) return;
      status = result;
      update();
      status.addEventListener("change", update);
    }).catch(() => {});
    return () => { cancelled = true; status?.removeEventListener("change", update); };
  }, []);

  useEffect(() => {
    if (!controlsVisible || playback || !navigator.mediaDevices?.enumerateDevices) return;
    let cancelled = false;
    const refresh = async () => {
      const list = (await navigator.mediaDevices.enumerateDevices())
        .filter(d => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default");
      if (cancelled) return;
      setDevices(list);
      setDevice(previous => list.some(d => d.deviceId === previous) ? previous : "");
    };
    const refreshSafely = () => { void refresh().catch(() => {}); };
    refreshSafely();
    navigator.mediaDevices.addEventListener("devicechange", refreshSafely);
    return () => {
      cancelled = true;
      navigator.mediaDevices.removeEventListener("devicechange", refreshSafely);
    };
  }, [controlsVisible, playback, micPermission]);

  const runtime = useRef<
    | {
        stream: MediaStream;
        clock: AudioContext;
        node: AudioWorkletNode;
        record: LocalRecording;
        calibration: number;
        uncertainty: number;
        releaseCapture: () => void;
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
  const saving = useRef<Promise<void> | undefined>(undefined);
  function saveLastChunk(): Promise<void> {
    if (saving.current) return saving.current;
    if (!runtime.current) return Promise.resolve();
    saving.current = finishRecording().finally(() => { saving.current = undefined; });
    return saving.current;
  }
  useImperativeHandle(beforeLogout, () => saveLastChunk);
  async function stop() {
    await saveLastChunk();
    await pump.current();
  }
  async function finishRecording() {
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
      r.releaseCapture();
      r.stream.getTracks().forEach((t) => t.stop());
      r.node.disconnect();
      await r.clock.close().catch(() => {});
      runtime.current = undefined;
      stopping.current = false;
      setHasStream(false);
      if (mounted.current) {
        setLevel(0);
        setSilent(false);
        setState("uploading");
      }
    }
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
    let releaseCapture: (() => void) | undefined;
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
      setHasStream(true);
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
      releaseCapture = await holdCapture(id);
      checkSession();
      await postApi("/sessions/" + session.id + "/recordings", "POST", {
        id,
        // Audience playback can include co-hosts, music and player delay.
        source: playback || !hostTrack ? "mixed" : "microphone",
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
        releaseCapture,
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
            // RMS over 200 ms. Tiny background noise still produces nonzero samples.
            if (value.value >= 0.01) {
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
      releaseCapture?.();
      stream?.getTracks().forEach((t) => t.stop());
      await clock?.close().catch(() => {});
      runtime.current = undefined;
      setState("idle");
      setHasStream(false);
      setError(e instanceof DOMException && e.name === "NotAllowedError"
        ? "麦克风未获授权，请检查浏览器地址栏中的麦克风权限。"
        : e instanceof Error ? e.message : "录音启动失败");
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
          if (!navigator.locks || runtime.current?.record.id === r.id) continue;
          await navigator.locks.request(captureLock(r.id), { ifAvailable: true }, async lock => {
            if (!lock) return;
            const latest = (await localRecordings()).find(x => x.id === r.id);
            if (!latest || latest.stopped || latest.finalized) return;
            await saveRecording({ ...latest, stopped: true });
            if (mounted.current) setError("上次录音已中断，正在恢复已保存的音频");
          });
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
      void saveLastChunk();
    },
    [],
  );
  useEffect(()=>{
    const mic=source==="microphone", active=state==="recording";
    const track=runtime.current?.stream.getAudioTracks()[0];
    if(mic && (error || micPermission==="denied" || (active && (silent || !track?.enabled || track.muted || track.readyState!=="live")))) {
      onMicStatus({tone:"warn",state:"需检查",detail:error||(micPermission==="denied"?"本机麦克风权限已关闭。":silent?"输入音量持续偏低，请在录音设置确认设备并试说一句。":"本机输入设备已静音或断开，请检查设备。")});
    }else if(mic && active && hasStream) {
      onMicStatus({tone:"good",state:"录音中",detail:"此浏览器已获得麦克风音轨并正在录音。"});
    }else onMicStatus({tone:"idle",state:"未启用",detail:"仅显示本机麦克风。未开始录音或采集标签页声音时，此项保持灰色。"});
  },[source,state,error,silent,hasStream,micPermission,onMicStatus]);
  const recording = state === "recording";
  const granted = hasStream || (!playback && micPermission === "granted");
  const status = recording ? "正在录音" : state === "starting" ? "正在连接音源"
    : state === "finishing" || state === "uploading" ? "正在保存"
    : granted ? "已授权" : !playback && micPermission === "denied" ? "麦克风权限已关闭" : "待授权";
  if (!panelVisible && !toolbar) {
    if (!showActivity || (state === "idle" && !error && !pending)) return null;
    return <div className={styles.activity} role="status">
      <RiMicLine size={16} aria-hidden />
      <span>{error || (pending && state === "idle" ? "录音待上传" : status)}</span>
      <button type="button" className={styles.link} onClick={openSettings}>查看录音</button>
    </div>;
  }
  const controls = (
      <section id="postlive-recorder" className={"panel " + styles.panel} aria-label="录音设置">
        <div className={styles.heading}>
          <h2><RiMicLine size={19} aria-hidden />录音设置</h2>
          <span role="status">{status}{recording && " · " + duration(seconds * 1000)}</span>
        </div>
        <label className={styles.field}>输入来源
          <select value={source} disabled={state !== "idle"} onChange={e => {
            setSource(e.target.value); setError("");
          }}>
            <option value="tab">直播标签页声音</option>
            <option value="microphone">本设备输入</option>
          </select>
        </label>
        {!playback && devices.length > 0 && <label className={styles.field}>输入设备
          <select value={device} disabled={state !== "idle"} onChange={e => setDevice(e.target.value)}>
            <option value="">系统默认设备</option>
            {devices.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || "音频输入"}</option>)}
          </select>
        </label>}
        {liveASR && <label className={styles.host}>
          <input type="checkbox" disabled={state !== "idle"} checked={hostTrack}
            onChange={e => setHostTrack(e.target.checked)} /> 单主播音轨，自动标记已回答
        </label>}
        {recording && <div className="post-level" aria-label={"输入音量 " + Math.round(level * 100) + "%"}>
          <i style={{ width: Math.min(100, level * 250) + "%" }} />
        </div>}
        <small>{!session ? "进入场次后即可开始录音。"
          : recording ? "关闭设置或切换工作台页面，录音会继续。"
          : playback ? "选择直播标签页，并勾选「共享标签页音频」。"
          : "可使用本机麦克风或接入的声卡。"}</small>
        {playback && session && session.mode !== "demo" && /^\d{1,25}$/.test(session.room) && state === "idle" &&
          <a className={styles.link} href={"https://live.douyin.com/" + session.room} target="_blank" rel="noopener noreferrer">打开直播间播放</a>}
        {liveASR && speech?.text && <p>最近转写 · {speech.text}</p>}
        {liveASR && ["retrying", "auth_error"].includes(speech?.state ?? "") &&
          <p role="status">实时转写暂时中断，已上传的录音保留供复盘。</p>}
        {silent && recording && <p role="status">输入音量已连续偏低 8 秒，录音仍在保存。请检查{playback ? "直播播放和共享来源" : "输入设备和音量"}。</p>}
        {error && <p role="alert">{error}</p>}
        {pending > 0 && <button type="button" className={styles.link} onClick={() => void pump.current()}>重试上传（{pending}）</button>}
        <Button size="small" disabled={!session} aria-disabled={!session || (!recording && state !== "idle")}
          onClick={() => {
            if (recording) void stop();
            else if (state === "idle") void start();
          }} leadingIcon={recording ? RiStopCircleLine : RiMicLine}>
          {recording ? "停止并保存" : "开始全程录音"}
        </Button>
      </section>
  );
  if (panelVisible) return controls;
  if (!toolbar) return null;
  const label = "麦克风 · 录音设置 · " + (error || status);
  return createPortal(
    <DialogTrigger isOpen={popoverOpen} onOpenChange={setPopoverOpen}>
      <Trigger className={styles.trigger} aria-label={label}
        data-recording={recording || undefined} data-warning={!!error || undefined}>
        <span title={label}><RiMicLine size={21} aria-hidden /></span>
      </Trigger>
      <Popover className={styles.popover} placement="bottom end" offset={6} containerPadding={8}>
        <Dialog className={styles.dialog} aria-label="录音设置">{controls}</Dialog>
      </Popover>
    </DialogTrigger>, toolbar
  );
}
