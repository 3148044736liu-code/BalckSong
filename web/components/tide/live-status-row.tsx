import type { ReactNode } from "react";

export function LiveStatusRow({ children }: { children: ReactNode }) {
  return (
    <div className="live-status-wrap">
      <div className="live-status-line">
        {children}
      </div>
    </div>
  );
}
