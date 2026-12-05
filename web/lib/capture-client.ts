import { appPath } from "./app-path";

export const captureVersion = "1.4.3";

export function supportsRoomSync(version?: string | null) {
  return version === "1.4.0" || version === "1.4.1" || version === "1.4.2" || version === captureVersion;
}
export const captureDownload = appPath(
  "/TideCapture-" + captureVersion + "-win-x64.zip",
);
