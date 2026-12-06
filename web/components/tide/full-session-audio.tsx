"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { duration, postApi, postBase } from "@/lib/postlive";

type Seek = { time: number; end: number };
type Span = { startMs: number; endMs: number; mediaStartMs: number; mediaEndMs: number };
type Manifest = {
  version: string; status: "ready" | "partial" | "recording" | "empty"; playableMs: number;
  spans: Span[]; gaps: { startMs: number; endMs: number }[];
  missing: { recordingId: string; firstSeq: number; lastSeq: number; reason: "not-uploaded" | "missing-file" | "size-mismatch" }[];
};
type Props = { sessionId: string; refreshKey?: string | number; seek?: Seek };
type Position = { time: number; end?: number; play: boolean };

function stamp(ms: number) {
  const rounded = Math.round(ms), fraction = rounded % 1000;
  return duration(rounded) + (fraction ? "." + String(fraction).padStart(3, "0").replace(/0+$/, "") : "");
}

export function FullSessionAudio(props: Props) {
  return <SessionPlayer key={props.sessionId} {...props} />;
}

function SessionPlayer({ sessionId, refreshKey, seek }: Props) {
  const player = useRef<HTMLAudioElement>(null);
  const current = useRef<Manifest | null>(null);
  const pending = useRef<Position | null>(null);
  const clip = useRef<{ from: number; to: number; sessionEnd: number } | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const checkedError = useRef("");
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState(0);
  const path = "/sessions/" + encodeURIComponent(sessionId);
  const src = manifest?.playableMs ? postBase + path + "/audio?v=" + encodeURIComponent(manifest.version) : undefined;

  const checkEnd = useCallback(function check() {
    window.clearTimeout(timer.current);
    const audio = player.current, range = clip.current;
    if (!audio || !range || audio.paused || audio.seeking) return;
    const left = range.to - audio.currentTime;
    if (left > 0.002) {
      timer.current = window.setTimeout(check, Math.max(8, left * 1000 / audio.playbackRate));
      return;
    }
    clip.current = null;
    audio.pause();
    audio.currentTime = range.to;
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const applyPosition = useCallback(() => {
    const audio = player.current, request = pending.current, data = current.current;
    if (!audio || !request || !data) return;
    const i = data.spans.findIndex((s) => s.startMs <= request.time && request.time < s.endMs);
    if (i < 0) {
      audio.pause(); clip.current = null; pending.current = null;
      setNotice("该时刻没有录音");
      return;
    }
    if (!src || audio.readyState < 1 || audio.currentSrc !== new URL(src, window.location.href).href) return;
    pending.current = null;
    const span = data.spans[i];
    const from = (span.mediaStartMs + request.time - span.startMs) / 1000;
    clip.current = null;
    setNotice("");
    if (request.end !== undefined && request.end > request.time) {
      let last = i;
      while (data.spans[last].endMs < request.end && data.spans[last + 1]?.startMs === data.spans[last].endMs) last++;
      const boundary = data.spans[last];
      const end = Math.min(request.end, boundary.endMs);
      clip.current = { from, to: (boundary.mediaStartMs + end - boundary.startMs) / 1000, sessionEnd: request.end };
      setNotice("证据回听 " + stamp(request.time) + " 至 " + stamp(end) +
        (request.end > end ? "，到录音中断处停止" : ""));
    }
    audio.currentTime = from;
    if (request.play) void audio.play().catch((error: DOMException) => {
      if (error.name !== "AbortError") setNotice("请点击播放器继续播放");
    });
    checkEnd();
  }, [src, checkEnd]);

  useEffect(() => {
    let active = true;
    void postApi(path + "/audio-manifest").then((next: Manifest) => {
      if (!active) return;
      setLoadError("");
      const previous = current.current;
      if (previous?.version === next.version) return;
      const audio = player.current;
      if (!pending.current && previous && audio && audio.readyState >= 1 && !audio.ended) {
        const ms = audio.currentTime * 1000;
        const span = previous.spans.find((s) => s.mediaStartMs <= ms && ms < s.mediaEndMs);
        if (span) pending.current = { time: span.startMs + ms - span.mediaStartMs, end: clip.current?.sessionEnd, play: !audio.paused };
      }
      clip.current = null;
      current.current = next;
      setManifest(next);
      setNotice("");
    }).catch((error: Error) => { if (active) setLoadError(error.message); });
    return () => { active = false; };
  }, [path, refreshKey, retry]);

  useEffect(() => {
    if (seek) pending.current = { ...seek, play: true };
  }, [seek]);
  useEffect(() => { applyPosition(); }, [seek, manifest, applyPosition]);

  function replay() {
    const audio = player.current;
    if (!audio || !manifest?.spans.length) return;
    pending.current = { time: manifest.spans[0].startMs, play: true };
    applyPosition();
  }
  function retryAudio() {
    setRetry((n) => n + 1);
    if (src && player.current?.error) player.current.load();
  }
  const missingCount = manifest?.missing.reduce((n, m) => n + m.lastSeq - m.firstSeq + 1, 0) ?? 0;

  return <section className="post-player" aria-label="全场录音">
    <strong>全场录音</strong>
    {manifest && <span>{manifest.playableMs ? "可播 " + stamp(manifest.playableMs) : "暂无可播录音"}
      {manifest.status === "recording" && " · 录音尚未封存"}</span>}
    <audio ref={player} controls preload="metadata" src={src} aria-label="全场录音播放器"
      onLoadedMetadata={applyPosition} onPlaying={checkEnd} onTimeUpdate={checkEnd} onRateChange={checkEnd}
      onPause={() => window.clearTimeout(timer.current)} onSeeked={checkEnd}
      onSeeking={() => {
        const audio = player.current, range = clip.current;
        if (audio && range && (audio.currentTime < range.from - 0.002 || audio.currentTime > range.to + 0.002)) {
          clip.current = null; setNotice("");
        }
      }}
      onError={() => {
        if (!src) return;
        setNotice("音频加载失败，可重新读取录音");
        if (checkedError.current !== src) { checkedError.current = src; setRetry((n) => n + 1); }
      }} />
    {!!manifest?.playableMs && <button type="button" onClick={replay}>从头播放全场</button>}
    {missingCount > 0 && <p role="status">有 {missingCount} 个录音分片缺失或长度异常，仅可回听现存部分。</p>}
    {!!manifest?.gaps.length && <details>
      <summary>未录到的时段（{manifest.gaps.length}）</summary>
      <ul>{manifest.gaps.map((gap) => <li key={gap.startMs}>{stamp(gap.startMs)} 至 {stamp(gap.endMs)}</li>)}</ul>
    </details>}
    {notice && <p role="status">{notice}</p>}
    {loadError && <p role="alert">{loadError}</p>}
    {(loadError || notice.startsWith("音频加载失败")) && <button type="button" onClick={retryAudio}>重试加载</button>}
  </section>;
}
