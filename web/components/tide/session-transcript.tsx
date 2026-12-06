import { useEffect, useMemo, useState } from "react";
import { RiPlayCircleLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import type { Session } from "@/lib/workspace";
import { duration, postApi, type AudioChunk } from "@/lib/postlive";
import styles from "./session-transcript.module.css";

type Line = {
  key: string;
  role: "host" | "assistant" | "viewer" | "mixed" | "staff";
  channel: "speech" | "chat";
  speaker: string;
  text: string;
  atMs: number;
  endMs: number | null;
  segment: string | null;
  revision: number | null;
  clock: "asr" | "recorded" | "collector" | "platform" | "received";
  edited: boolean;
  unclear: boolean;
};
type Page = { items: Line[]; next: string | null };
const localTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const roleLabels = {
  viewer: "观众",
  host: "主播",
  assistant: "AI 助手",
  mixed: "直播原声",
  staff: "工作人员",
};
const clockLabels = {
  asr: "录音时间（转写对齐）",
  recorded: "记录时间",
  collector: "采集电脑校准时间",
  platform: "平台消息时间",
  received: "服务器收到时间",
};

function playableRanges(chunks?: AudioChunk[]) {
  const result: { start: number; end: number }[] = [];
  for (const chunk of chunks ?? []) {
    const start = Number(chunk.start_ms),
      end = start + (chunk.samples * 1000) / chunk.rate;
    const last = result.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else result.push({ start, end });
  }
  return result;
}

export function SessionTranscript({
  session,
  reviewRoles,
  chunks,
  version,
  onPlayback,
  onEdited,
}: {
  session: Session;
  reviewRoles?: Record<string,string>;
  chunks?: AudioChunk[];
  version?: string;
  onPlayback: (start: number, end: number) => void;
  onEdited: () => Promise<void>;
}) {
  const [input, setInput] = useState(""),
    [query, setQuery] = useState("");
  const [cursors, setCursors] = useState<string[]>([]),
    [page, setPage] = useState<Page>();
  const [editing, setEditing] = useState<string>(),
    [draft, setDraft] = useState("");
  const [error, setError] = useState(""),
    [saving, setSaving] = useState(false);
  const [generation, refresh] = useState(0);
  const cursor = cursors.at(-1) ?? "";
  const audioRanges = useMemo(() => playableRanges(chunks), [chunks]);

  useEffect(() => {
    let current = true;
    const params = new URLSearchParams();
    if (cursor) params.set("after", cursor);
    if (query) params.set("q", query);
    setPage(undefined);
    setError("");
    setEditing(undefined);
    void postApi("/sessions/" + session.id + "/timeline?" + params)
      .then((data: Page) => {
        if (current) setPage(data);
      })
      .catch((e: Error) => {
        if (current) setError(e.message);
      });
    return () => {
      current = false;
    };
  }, [session.id, cursor, query, generation, version]);

  async function save(line: Line) {
    if (!line.segment || saving || !draft.trim()) return;
    setSaving(true);
    setError("");
    try {
      await postApi("/transcripts/" + line.segment, "PATCH", {
        text: draft.trim(),
        revision: line.revision,
      });
      setEditing(undefined);
      refresh((n) => n + 1);
      await onEdited();
    } catch (e) {
      setError(e instanceof Error ? e.message : "保存校对失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section role="tabpanel" className={styles.panel} aria-label="全程文字稿">
      <div className={styles.toolbar}>
        <div>
          <h3>直播实录</h3>
          <small>北京时间 · 按发言先后排列</small>
        </div>
        <form
          className={styles.search}
          onSubmit={(e) => {
            e.preventDefault();
            setQuery(input.trim());
            setCursors([]);
          }}
        >
          <input
            aria-label="搜索全场文字或昵称"
            maxLength={100}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="搜索发言或昵称"
          />
          <Button size="small" variant="secondary" type="submit">
            搜索
          </Button>
          {query && (
            <button
              type="button"
              className="post-link"
              onClick={() => {
                setInput("");
                setQuery("");
                setCursors([]);
              }}
            >
              清除
            </button>
          )}
        </form>
      </div>
      {error && (
        <div role="alert" className="notice">
          {error}{" "}
          <button className="post-link" onClick={() => refresh((n) => n + 1)}>
            重新加载
          </button>
        </div>
      )}
      {!error && !page && (
        <p role="status" className="empty">
          正在读取本场发言…
        </p>
      )}
      {page && !page.items.length && (
        <p className="empty">
          {query
            ? "没有找到匹配的发言或昵称。"
            : "本场尚无已保存的弹幕或讲解文字。"}
        </p>
      )}
      {!!page?.items.length && (
        <ol className={styles.lines} tabIndex={0} aria-label="按时间排列的发言">
          {page.items.map((line) => {
            const projected = line.role==="viewer" && line.channel==="chat" ? reviewRoles?.[line.key] : undefined;
            const staff = projected==="suspected" || projected==="assistant" || projected==="host" || projected==="staff";
            const when = new Date(
              new Date(session.started).getTime() + line.atMs,
            );
            const time = localTime.format(when);
            const audio = audioRanges.find(
              (r) => r.start <= line.atMs && r.end > line.atMs,
            );
            const side =
              staff || line.role === "assistant" ||
              line.role === "host" ||
              line.role === "staff"
                ? "staff"
                : "audience";
            return (
              <li
                key={line.key}
                className={
                  styles.line + (line.segment ? " post-transcript" : "")
                }
                data-side={side}
                data-role={staff?"staff":line.role}
              >
                <time
                  dateTime={when.toISOString()}
                  title={
                    when.toLocaleString("zh-CN", {
                      timeZone: "Asia/Shanghai",
                    }) +
                    " · " +
                    clockLabels[line.clock]
                  }
                >
                  {time}
                </time>
                <div className={styles.entry}>
                  <div className={styles.byline}>
                    <b>{projected==="suspected"?"疑似副播":projected==="assistant"?"副播":projected==="host"?"主播":projected==="staff"?"工作人员":roleLabels[line.role]}</b>
                    {line.speaker && <span>{line.speaker}</span>}
                    <small>
                      {line.channel === "chat"
                        ? "公屏"
                        : line.role === "mixed"
                          ? "混合音轨"
                          : "讲解"}
                    </small>
                  </div>
                  {editing === line.key ? (
                    <div className={styles.edit}>
                      <textarea
                        aria-label="校对转写"
                        value={draft}
                        maxLength={3000}
                        onChange={(e) => setDraft(e.target.value)}
                      />
                      <div className="row">
                        <Button
                          size="small"
                          disabled={saving || !draft.trim()}
                          onClick={() => void save(line)}
                        >
                          保存校对
                        </Button>
                        <Button
                          size="small"
                          variant="secondary"
                          disabled={saving}
                          onClick={() => setEditing(undefined)}
                        >
                          取消
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <p>{line.text}</p>
                  )}
                  {(audio || line.segment) && (
                    <div className={styles.actions}>
                      {audio && (
                        <button
                          className="post-link"
                          aria-label={"从 " + time + " 回听"}
                          onClick={() =>
                            onPlayback(
                              line.atMs,
                              Math.min(
                                audio.end,
                                line.endMs ?? line.atMs + 10000,
                              ),
                            )
                          }
                        >
                          <RiPlayCircleLine size={15} aria-hidden="true" /> 回听{" "}
                          {duration(line.atMs)}
                        </button>
                      )}
                      {line.segment && (
                        <>
                          <small>
                            {line.edited
                              ? "已人工校对"
                              : line.unclear
                                ? "识别不清"
                                : "语音转写"}
                          </small>
                          {editing !== line.key && (
                            <button
                              className="post-link"
                              onClick={() => {
                                setEditing(line.key);
                                setDraft(line.text);
                              }}
                            >
                              校对文字
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {(cursors.length > 0 || page?.next) && (
        <nav aria-label="文字稿翻页" className={styles.pager}>
          <Button
            size="small"
            variant="secondary"
            disabled={!cursors.length}
            onClick={() => setCursors((c) => c.slice(0, -1))}
          >
            上一页
          </Button>
          <span>第 {cursors.length + 1} 页</span>
          <Button
            size="small"
            variant="secondary"
            disabled={!page?.next}
            onClick={() => {
              if (page?.next) setCursors((c) => [...c, page.next!]);
            }}
          >
            下一页
          </Button>
        </nav>
      )}
    </section>
  );
}
