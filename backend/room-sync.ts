import type { PoolClient } from "pg";
import { bindings } from "./bindings.ts";

// Only the server operator can extend the scope of the single-store collector.
export function roomChoices(
  owner: string,
  approved = bindings(),
  env = process.env,
) {
  const base = approved.get(owner);
  if (!base) return [];
  const choices = new Set([base.room]);
  if (
    env.TIDE_SINGLE_STORE === "1" &&
    approved.size === 1 &&
    env.TIDE_COLLECTOR_SOCKET &&
    base.room === base.roomId
  ) {
    for (const raw of (env.TIDE_SYNC_ROOMS ?? "").split(",")) {
      const code = raw.trim();
      if (/^\d{1,24}$/.test(code) && /[1-9]/.test(code)) choices.add(code);
    }
  }
  return [...choices];
}
export function parseLiveRoom(input: unknown) {
  if (typeof input !== "string" || input.length > 1024) return "";
  const text = input.trim();
  const m =
    /^(?:https?:\/\/live\.douyin\.com\/)?(\d{1,24})\/?(?:[?#][^\s]*)?$/i.exec(
      text,
    );
  return m && /[1-9]/.test(m[1]) ? m[1] : "";
}

// The most recent authorized capture is the durable preference. Demo and
// manually recorded sessions never change the target. No schema change needed.
export async function preferredRoom(
  c: Pick<PoolClient, "query">,
  owner: string,
) {
  const choices = roomChoices(owner);
  if (choices.length < 2) return choices[0] ?? null;
  return (
    (
      await c.query(
        "SELECT room FROM sessions WHERE owner=$1 AND mode='dyhub' AND room=ANY($2::text[]) ORDER BY (ended IS NULL) DESC,started DESC,id DESC LIMIT 1",
        [owner, choices],
      )
    ).rows[0]?.room ?? choices[0]
  );
}
