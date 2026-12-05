import type { LibraryKey } from "./library";
export type QuestionScope = LibraryKey | "all";
export type KnowledgeSource = {
  id: string;
  scope: LibraryKey;
  title: string;
  text: string;
  version: string;
  expiry?: string | null;
};
export type KnowledgeAnswer = {
  status: "answered" | "partial" | "missing";
  passages: { source: KnowledgeSource; quote: string }[];
};
export type QuestionJob = {
  id: string;
  scope: QuestionScope;
  question: string;
  state:
    | "queued"
    | "running"
    | "ready"
    | "failed"
    | "cancelled"
    | "unknown"
    | "stale";
  revision: string;
  created: number;
  answer?: KnowledgeAnswer;
};
