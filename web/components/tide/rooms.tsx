import { captureDownload, captureName, captureVersion } from "@/lib/capture-client";
import { RoomSync } from "./room-sync";
import { useState, useEffect } from "react";
import { Button } from "@/components/base/buttons/button";
import {
  RiLiveLine,
  RiHistoryLine,
  RiBookOpenLine,
} from "@remixicon/react";
import { api, type Workspace, date, modes, time } from "@/lib/workspace";
import { reviewSessionTime } from "@/lib/review-session-time";
import { stages } from "@/lib/demo";

function DesktopPair({ room }: { room?: string }) {
  const [ticket, setTicket] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    if (!ticket) return;
    const timer = setTimeout(() => {
      setTicket("");
      setNotice("配对码已过期，请重新获取。");
    }, 300000);
    return () => clearTimeout(timer);
  }, [ticket]);
  async function issue() {
    setLoading(true);
    setNotice("");
    setTicket("");
    try {
      const response = await api("pair", { room });
      setTicket((await response.json()).code);
    } catch {
      setNotice("暂时无法获取配对码，请检查房间绑定和采集服务。");
    } finally {
      setLoading(false);
    }
  }
  return (
    <details className="room-settings">
      <summary>配置采集电脑</summary>
      <div className="stack">
        <a href={captureDownload} download={captureName + "-" + captureVersion + "-win-x64.zip"}>
          下载{captureName} {captureVersion}（Windows）
        </a>
        <small>
          新采集电脑首次配对一次。已配对的电脑直接启动助手即可，副播账号在同一个直播间窗口登录。
        </small>
        {room ? (
          <>
            <div className="row">
              <Button variant="secondary" disabled={loading} onClick={issue}>
                {ticket ? "重新生成" : "获取配对码"}
              </Button>
              {ticket && (
                <Button
                  variant="secondary"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(ticket);
                      setNotice("已复制，请粘贴到客户端。");
                    } catch {
                      setNotice("请选中配对码并手动复制。");
                    }
                  }}
                >
                  复制配对码
                </Button>
              )}
            </div>
            {ticket && (
              <div className="notice">
                <code style={{ userSelect: "all", overflowWrap: "anywhere" }}>
                  {ticket}
                </code>
                <br />5 分钟内有效，限用一次。配对成功后将替换本房间原采集设备。
              </div>
            )}
            <small role="status">
              {notice ||
                "绑定房间 " + room + " · 在客户端输入配对码，保持助手运行。"}
            </small>
          </>
        ) : (
          <small>在已绑定直播间的工作区获取配对码。</small>
        )}
      </div>
    </details>
  );
}

export type RoomPane = "guide" | "history" | "record";

export function Rooms({
  w, enter, review, prepared, settings, configure, home, pane, setPane,
}: {
  w: Workspace;
  pane: RoomPane;
  setPane: (pane: RoomPane) => void;
  enter: () => void;
  review: (id: string) => void;
  prepared?: { room: string; title: string };
  settings: boolean;
  configure: () => void;
  home: () => void;
}) {
  const {act,busy,data,session}=w;
  const show = pane === "record";
  const latest=data.sessions.find(s=>s.ended);
  const room=data.configured, title=prepared?.title||"荣山寮直播";
  async function open(id: string, historical: boolean) {
    if (await act("read", { view: id })) {
      setPane(historical ? "record" : "guide");
      if (!historical) enter();
    }
  }
  return (
    <>
      <div hidden={!settings}>
        <section className="panel stack"><h2>采集电脑</h2>
          <p>{room?"已绑定抖音房间 "+room:"尚未绑定"}</p>
          <RoomSync key={room} w={w} title={title} enter={enter}/>
          <DesktopPair room={room??undefined}/>
          <Button size="small" variant="secondary" onClick={home}>返回AI直播助手</Button>
        </section>
      </div>
      <div hidden={settings} className="rooms-board">
        <div className="rooms-picker" role="group" aria-label="助播引导面板">
          <button type="button" aria-pressed={pane === "guide"} onClick={() => setPane("guide")}>助播引导</button>
          <button type="button" aria-pressed={pane !== "guide"} onClick={() => setPane("history")}>历史场次</button>
        </div>
        <div className="manager rooms-manager" data-pane={pane === "guide" ? "guide" : "history"}>
          <section className="panel rooms-guide" aria-label="助播引导">
            <h2><RiLiveLine/>连接直播间</h2>
            <div className="rooms-scroll">
              <RoomSync key={room} w={w} title={title} configure={configure}
                enter={()=>{setPane("guide");enter()}} />
            </div>
          </section>
          <section className="panel rooms-history" aria-label="历史场次">
            <h2>
              <RiHistoryLine />
              历史场次
              {data.workspace && <small className="session-count">最近 {data.sessions.length} 场</small>}
              {latest && !(show && session?.ended) && (
                <Button
                  size="small"
                  className="ml-auto"
                  variant="secondary"
                  onClick={() => review(latest.id)}
                >
                  最近一场复盘
                </Button>
              )}
            </h2>
            {show && session?.ended && <div className="rooms-record-actions">
              <Button size="small" variant="secondary" onClick={() => setPane("history")}>返回场次列表</Button>
              <Button size="small" onClick={() => review(session.id)}>查看完整复盘</Button>
            </div>}
            <div className="rooms-scroll" hidden={!!(show && session?.ended)}
              role="region" aria-label="历史场次列表" tabIndex={0}>
            {!data.sessions.length && (
              <div className="empty">
                {data.workspace ? "场次录入满 5 分钟，结束后可在这里回看弹幕、在线人数和主播操作。" : w.error ? "场次列表暂时无法加载。" : "正在读取场次…"}
              </div>
            )}
            {data.sessions.map((s) => (
              <button
                className="history-row"
                disabled={busy}
                key={s.id}
                onClick={() => open(s.id, !!s.ended)}
              >
                <span>
                  <b>{s.title}</b>
                  <small>
                    {reviewSessionTime(s.started, s.ended ?? new Date().toISOString())}{!s.ended && " · 直播中"}
                    {s.room && " · " + s.room}{s.mode !== "dyhub" && " · " + modes[s.mode]}
                  </small>
                </span>
                <span>{s.chats} 条弹幕</span>
                <strong>{s.ended ? "查看记录" : "继续本场"}</strong>
              </button>
            ))}
            </div>
            {show && session?.ended && <div className="rooms-scroll" role="region"
              aria-label="场次记录" tabIndex={0}><Timeline w={w} /></div>}
          </section>
        </div>
      </div>
    </>
  );
}
export function Timeline({ w }: { w: Workspace }) {
  const { session, messages, metrics, data } = w;
  if (!session) return null;
  return (
    <section className="panel timeline">
      <h2>
        <RiBookOpenLine />
        {session.title} · {modes[session.mode]}
      </h2>
      <p>
        {date(session.started)} 至{" "}
        {session.ended ? date(session.ended) : "现在"} · 最近{" "}
        {data.events.length} 条事件 ·{" "}
        {messages.filter((m) => m.answered).length} 条已回答 · 在线峰值{" "}
        {metrics.length
          ? Math.max(...metrics.map((x) => x.payload.online))
          : "—"}
      </p>
      {data.events
        .slice()
        .reverse()
        .map((e) => {
          const p = e.payload;
          const summary: Record<string, string> = {
            start: "开始记录",
            end: "结束记录",
            room: "在线 " + p.online + " 人",
            answer: p.answered ? "已回答" : "撤销已答",
            stage: stages[p.stage]?.[1],
            chat: p.content,
            speech:
              (p.method === "vosk" ? "语音转写 · " : "手动讲解 · ") + p.content,
            connection: p.status,
            roomStatus: p.status,
          };
          return (
            <div key={e.event_id} className="event">
              <time>{time(e.occurred)}</time>
              <span>
                {summary[e.kind]}
                {e.kind === "chat" && (
                  <small>
                    {p.nickname} · {p.intent} · {e.answered ? "已答" : "未答"} ·{" "}
                    {p.reply} {p.reference}
                  </small>
                )}
              </span>
              <small>
                {e.source === "host"
                  ? "主播操作"
                  : e.source === "ocr"
                    ? "窗口识别"
                    : modes[session.mode]}
              </small>
            </div>
          );
        })}
    </section>
  );
}
