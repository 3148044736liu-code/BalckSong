type Progress = { state: string; asr_live_state?: string | null };
export const processing = (item: Progress) =>
  item.state === "queued" || item.state === "running";

export function updating(info: { recordings: Progress[]; jobs: Progress[] }) {
  return (
    info.jobs.some(processing) ||
    info.recordings.some(
      (r) => r.state === "recording" || r.asr_live_state === "streaming",
    )
  );
}

export type ReadResult<T> = { data?: T; error?: string; retrying?: boolean };

// Only for GETs. Schedule after completion so a slow read never overlaps the next one.
export function reviewReader<T>(
  read: () => Promise<T>,
  label: string,
  publish: (result: ReadResult<T>) => void,
  polling?: (value: T) => boolean,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: Promise<void> | undefined;
  let disposed = false;
  let failures = 0;
  let saved: T | undefined;
  const delays = [1200, 3500, 8000];
  const run = (): Promise<void> => {
    if (disposed) return Promise.resolve();
    if (pending) return pending;
    clearTimeout(timer);
    pending = read()
      .then((data) => {
        if (disposed) return;
        failures = 0;
        saved = data;
        publish({ data });
        if (polling?.(data)) timer = setTimeout(run, 3000);
      })
      .catch((err: unknown) => {
        if (disposed) return;
        const status = (err as { status?: number })?.status;
        const transient =
          status == null || status >= 500 || status === 408 || status === 429;
        if (!transient) saved = undefined;
        const retrying = transient && failures < delays.length;
        const reason = err instanceof Error ? err.message : "连接中断。";
        const error = retrying
          ? label + "读取中断，正在自动重试…"
          : label + "读取失败。" + reason + (transient ? " 请点击刷新。" : "");
        publish({ data: saved, error, retrying });
        if (retrying) timer = setTimeout(run, delays[failures++]);
      })
      .finally(() => {
        pending = undefined;
      });
    return pending;
  };
  return {
    reload() {
      failures = 0;
      return run();
    },
    dispose() {
      disposed = true;
      clearTimeout(timer);
    },
  };
}
