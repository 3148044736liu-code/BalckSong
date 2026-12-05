import { captureDownload, captureVersion } from "@/lib/capture-client";
import { useState, useEffect } from "react";
import { Button } from "@/components/base/buttons/button";
import {
  RiLiveLine,
  RiHistoryLine,
  RiBookOpenLine,
} from "@remixicon/react";
import { api, type Workspace, date, modes, time } from "@/lib/workspace";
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
        <a href={captureDownload} download>
          下载 Windows 采集助手 {captureVersion}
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

export function Rooms({
  w, enter, review, prepared, settings, configure, home,
}: {
  w: Workspace;
  enter: () => void;
  review: (id: string) => void;
  prepared?: { room: string; title: string };
  settings: boolean;
  configure: () => void;
  home: () => void;
}) {
  const {act,busy,data,active,session}=w;
  const [show,setShow]=useState(false);
  const latest=data.sessions.find(s=>s.ended);
  const room=data.configured, title=prepared?.title||"荣山寮直播";
  async function open(id: string, historical: boolean) {
    if (await act("read", { view: id })) {
      setShow(historical);
      if (!historical) enter();
    }
  }
  return (
    <>
      <div hidden={!settings}>
        <div className="heading"><h1>直播间设置</h1></div>
        <section className="panel stack"><h2>采集电脑</h2>
          <p>{room?"已绑定抖音房间 "+room:"尚未绑定"}</p>
          <DesktopPair room={room??undefined}/>
          <Button size="small" variant="secondary" onClick={home}>返回直播工作台</Button>
        </section>
      </div>
      <div hidden={settings}>
        <div className="heading">
          <h1>场次管理</h1>
          {data.workspace && <span>最近 {data.sessions.length} 场</span>}
        </div>
        <div className="manager">
          <section className="panel">
            <h2><RiLiveLine/>商家直播间</h2>
            <div className="stack room-overview"><h3>{active?.title||title}</h3>
              <span className="room-id">{room?"抖音房间 "+room:"尚未配置采集电脑"}</span>
              {active?<><small>{date(active.started)} 开始 · 已收到 {active.chats} 条弹幕</small>
                <Button onClick={()=>open(active.id,false)}>进入本场直播</Button></>:
                <><small>{data.connection?.connected?"采集助手在线，可以连接本场。":"启动采集电脑上的助手，工作台会自动接入。"}</small>
                <Button disabled={!room||busy||!data.connection?.connected||w.refreshFailed} onClick={async()=>{
                  if(await act("start",{mode:"dyhub",room,title})){setShow(false);enter();}
                }}>连接本场直播</Button></>}
              <button className="link" onClick={configure}>采集电脑设置</button>
            </div>
          </section>
          <section className="panel">
            <h2>
              <RiHistoryLine />
              历史场次
              {latest && !show && (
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
            {!data.sessions.length && (
              <div className="empty">
                结束一场记录后，可在这里回看弹幕、在线人数和主播操作。
              </div>
            )}
            {data.sessions.map((s) => (
              <button
                className="history-row"
                key={s.id}
                onClick={() => open(s.id, !!s.ended)}
              >
                <span>
                  <b>{s.title}</b>
                  <small>
                    {s.room} · {modes[s.mode]} · {date(s.started)}
                  </small>
                </span>
                <span>{s.chats} 条弹幕</span>
                <strong>{s.ended ? "查看记录" : "继续本场"}</strong>
              </button>
            ))}
          </section>
        </div>
        {show && session?.ended && (
          <>
            <Button onClick={() => review(session.id)}>查看完整复盘</Button>
            <Timeline w={w} />
          </>
        )}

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
