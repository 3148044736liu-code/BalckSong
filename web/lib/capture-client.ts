import { appPath } from "./app-path";

export const captureName = "聊一寮Agent助手";
export const captureVersion = "1.4.3";

export function supportsRoomSync(version?: string | null) {
  return version === "1.4.0" || version === "1.4.1" || version === "1.4.2" || version === captureVersion;
}
export const captureDownload = appPath(
  "/LiaoYiLiao-Agent-" + captureVersion + "-win-x64.zip",
);
