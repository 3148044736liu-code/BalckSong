import { fitsPublicReply, publicParts, maxReplyLength } from "../web/lib/public-reply.ts";
export * from "../web/lib/public-reply.ts";

export function publicDraftFor(candidates: unknown[]): string {
  for (const text of candidates) {
    if (typeof text !== "string" || !text.trim() || [...text].length > maxReplyLength) continue;
    if (fitsPublicReply(text) || publicParts(text).length) return text;
  }
  return "";
}
