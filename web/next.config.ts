import type { NextConfig } from "next";
const config: NextConfig = {
  devIndicators: false,
  outputFileTracingRoot: process.cwd(),
  ...(process.env.TIDE_PREVIEW === "1"
    ? { output: "export", basePath: process.env.NEXT_PUBLIC_TIDE_BASE_PATH ?? "/tide-copilot", trailingSlash: true }
    : {}),
};
export default config;
