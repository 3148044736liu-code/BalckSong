import { appPath } from "./app-path";

export const captureVersion = "1.4.1";

export function supportsRoomSync(version?: string | null) {
  return version === "1.4.0" || version === captureVersion;
}
export const captureDownload = appPath(
  "/TideCapture-" + captureVersion + "-win-x64.zip",
);
