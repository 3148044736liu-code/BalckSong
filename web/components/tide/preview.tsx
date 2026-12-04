import { useRef, useState, useEffect } from "react";
import { Button } from "@/components/base/buttons/button";

export function Preview() {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(false);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    const element = video.current;
    return () => {
      (element?.srcObject as MediaStream | null)
        ?.getTracks()
        .forEach((t) => t.stop());
    };
  }, []);
  async function start() {
    setError("");
    setWaiting(true);
    try {
      const feed = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      });
      if (!video.current) {
        feed.getTracks().forEach((t) => t.stop());
        return;
      }
      video.current.srcObject = feed;
      feed.getVideoTracks()[0].onended = () => setPlaying(false);
      setPlaying(true);
    } catch {
      setError("未共享窗口。请在支持屏幕共享的 HTTPS 或本机页面重试。");
    } finally {
      setWaiting(false);
    }
  }
  function stop() {
    (video.current?.srcObject as MediaStream | null)
      ?.getTracks()
      .forEach((t) => t.stop());
    setPlaying(false);
  }
  return (
    <div className="preview">
      <video ref={video} autoPlay muted playsInline hidden={!playing} />
      <p>{error || "选择直播窗口后仅在本页预览，收起即停止。"}</p>
      <Button
        size="small"
        variant="secondary"
        disabled={waiting}
        onClick={playing ? stop : start}
      >
        {playing ? "停止预览" : "选择直播窗口"}
      </Button>
    </div>
  );
}
