import { useCallback, useEffect, useRef, useState } from "react";
import { postApi } from "@/lib/postlive";
import { reviewReader, type ReadResult } from "@/lib/review-read";
export { updating, processing } from "@/lib/review-read";

export function useReviewRead<T>(
  path: string,
  label: string,
  polling?: (value: T) => boolean,
) {
  const [state, set] = useState<ReadResult<T> & { path: string }>({ path: "" });
  const refresh = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    if (!path) {
      refresh.current = async () => {};
      set({ path });
      return;
    }
    const reader = reviewReader<T>(
      () => postApi(path),
      label,
      (result) => set({ ...result, path }),
      polling,
    );
    refresh.current = reader.reload;
    void reader.reload();
    return reader.dispose;
  }, [path, label, polling]);
  const reload = useCallback(() => refresh.current(), []);
  return { ...(state.path === path ? state : {}), reload };
}
