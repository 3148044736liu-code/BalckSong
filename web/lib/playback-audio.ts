export const playbackLabels = {
  tab: "直播标签页声音",
  system: "电脑系统声音",
} as const;

export type PlaybackSource = keyof typeof playbackLabels;

// Call directly from the button handler. A display picker needs fresh user activation.
export async function capturePlayback(source: PlaybackSource) {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    throw Error(
      "当前浏览器不支持共享声音，请用电脑端 Chrome 或 Edge 打开工作台",
    );
  }
  const tab = source === "tab";
  const surface = tab ? "browser" : "monitor";
  const help = tab
    ? "请选择正在播放直播的浏览器标签页，勾选「共享标签页音频」"
    : "请选择「整个屏幕」并勾选「共享系统音频」。没有此选项时请改用直播标签页声音";
  const options = {
    video: { displaySurface: surface },
    audio: {
      suppressLocalAudioPlayback: false,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    selfBrowserSurface: "exclude",
    surfaceSwitching: "exclude",
    systemAudio: tab ? "exclude" : "include",
    monitorTypeSurfaces: tab ? "exclude" : "include",
  } as const;
  const shared = await navigator.mediaDevices
    .getDisplayMedia(options)
    .catch((error) => {
      if (error?.name === "NotAllowedError" || error?.name === "AbortError") {
        throw Error("未授权共享，录音没有开始。" + help);
      }
      throw Error("无法共享声音。" + help);
    });
  try {
    const video = shared.getVideoTracks()[0];
    const audio = shared.getAudioTracks().find((t) => t.readyState === "live");
    // Fail closed if a tab request becomes desktop capture, even in browsers
    // that ignore the source-picker hints. Never fall back to a microphone.
    if (video?.getSettings().displaySurface !== surface || !audio)
      throw Error("没有获得所选来源的音频。" + help);
    const stream = new MediaStream([audio]);
    // The picker requires video, but only the audio track enters the worklet.
    for (const track of shared.getTracks()) if (track !== audio) track.stop();
    return stream;
  } catch (error) {
    shared.getTracks().forEach((track) => track.stop());
    throw error;
  }
}
