// Keep resource and API URLs on the same deployment, including isolated previews.
export function appPath(path: string) {
  return (process.env.NEXT_PUBLIC_TIDE_BASE_PATH ?? "/tide-copilot") + path;
}
