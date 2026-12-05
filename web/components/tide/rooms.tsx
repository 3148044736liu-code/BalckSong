import { appPath } from "@/lib/app-path";
import { ShareWorkspace } from "./desktop-controls";
import { useState, useEffect } from "react";
import { Button } from "@/components/base/buttons/button";
import {
  RiLiveLine,
  RiHistoryLine,
  RiArrowRightLine,
  RiBookOpenLine,
} from "@remixicon/react";
import { api, type Workspace, date, modes, time } from "@/lib/workspace";
import { stages } from "@/lib/demo";

// Accept the same room shortcuts as DyHub, but never forward arbitrary URLs.
function roomNumber(input: string) {
  const normalized = input
    .trim()
    .replace(/[０-９]/g, (digit) =>
      String.fromCharCode(digit.charCodeAt(0) - 0xfee0),
    );
  const link = normalized.match(
    /^https?:\/\/live\.douyin\.com\/([0-9]{1,24})\/?(?:[?#].*)?$/i,
  );
  if (link) return link[1];
  return /^[0-9]{1,24}$/.test(normalized) ? normalized : "";
}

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
    <section className="panel stack">
      <div className="between">
        <h2>潮汐采集助手</h2>
        <a href={appPath("/TideCapture-1.2.0-win-x64.zip")} download>
          下载 Windows 采集助手 1.2 ↓
        </a>
      </div>
      <small>
        将压缩包完整解压，在装有 Chrome
        的电脑上双击「潮汐采集助手.exe」。首次配对后会记住设备，下次启动自动接入。发送公屏回复时，请在助手中登录副播账号。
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
    </section>
  );
}

export function Rooms({
  w,
  enter,
  library,
  review,
  prepared,
}: {
  w: Workspace;
  enter: () => void;
  library: () => void;
  review: (id: string) => void;
  prepared?: { room: string; title: string };
}) {
  const { act, busy, data, active, session, probe } = w;
  const [input, setRoom] = useState(prepared?.room);
  const room = input ?? data.configured ?? "";
  const [selection, setMode] = useState("");
  const [title, setTitle] = useState(prepared?.title ?? "荣山寮直播");
  const [show, setShow] = useState(false);
  const latest = data.sessions.find((s) => s.ended);
  const code = roomNumber(room);
  const bound =
    probe?.room === code ? probe.authorized : data.configured === code;
  const valid = Boolean(data.workspace && code && /[1-9]/.test(code));
  const mode =
    selection === "dyhub" && !bound
      ? "manual"
      : selection || (bound ? "dyhub" : "manual");
  async function open(id: string, historical: boolean) {
    if (await act("read", { view: id })) {
      setShow(historical);
      if (!historical) enter();
    }
  }
  return (
    <>
      <div className="heading">
        <h1>直播间管理</h1>
        <span>最近 {data.sessions.length} 场</span>
        <Button variant="secondary" className="ml-auto" onClick={library}>
          商家知识库
        </Button>
      </div>
      <div className="manager">
        <div className="stack">
          {" "}
          <section className="panel">
            <h2>
              <RiLiveLine />
              {active ? "当前场次" : "新建场次"}
            </h2>
            {active ? (
              <div className="stack">
                <h3>{active.title}</h3>
                <p>
                  房间号 {active.room} · {modes[active.mode]}
                </p>
                <p>
                  {date(active.started)} 开始 · {active.chats} 条弹幕
                </p>
                <Button onClick={() => open(active.id, false)}>继续本场</Button>
              </div>
            ) : (
              <form
                className="stack"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (await act("start", { room: code, mode, title })) {
                    setShow(false);
                    enter();
                  }
                }}
              >
                <label>抖音直播间号</label>
                <div className="row">
                  <input
                    aria-label="抖音直播间号"
                    required
                    maxLength={2048}
                    placeholder="直播间号或抖音直播链接"
                    value={room}
                    onChange={(e) => {
                      setRoom(e.target.value);
                      setMode("");
                    }}
                  />
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy}
                    onClick={() => act("probe", { room: code })}
                  >
                    检查接入
                  </Button>
                </div>
                {valid && (
                  <div className="notice" role="status">
                    {bound
                      ? "已绑定房间，点击「连接直播间」后等待首条弹幕。"
                      : "当前工作区尚未绑定潮汐采集助手。可在下方输入工作台加入码。"}{" "}
                    <a
                      target="_blank"
                      rel="noreferrer"
                      href={"https://live.douyin.com/" + code}
                    >
                      打开抖音房间 ↗
                    </a>
                  </div>
                )}
                <label>
                  场次名称
                  <input
                    required
                    maxLength={80}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                </label>
                <label>
                  数据来源
                  <select
                    value={mode}
                    onChange={(e) => setMode(e.target.value)}
                  >
                    <option value="manual">窗口识别</option>
                    <option value="demo">模拟验收</option>
                    <option value="dyhub" disabled={!bound}>
                      潮汐采集助手
                      {bound
                        ? ""
                        : valid
                          ? "（当前工作区未绑定）"
                          : "（请输入房间号）"}
                    </option>
                  </select>
                </label>
                <small>
                  {mode === "demo"
                    ? "模拟弹幕与在线人数会独立保存。"
                    : mode === "manual"
                      ? "开始记录后，在「实时弹幕」旁点击「识别弹幕」。请在能看到弹幕的电脑上操作。"
                      : "请在采集电脑上打开潮汐采集助手并完成配对，再连接直播间。"}
                </small>
                <Button
                  disabled={busy || !valid}
                  type="submit"
                  trailingIcon={RiArrowRightLine}
                >
                  {mode === "dyhub" ? "连接直播间" : "开始记录"}
                </Button>
              </form>
            )}
          </section>
          <ShareWorkspace bound={!!data.configured} />
          <DesktopPair
            key={data.configured}
            room={data.configured ?? undefined}
          />
        </div>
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
      <p className="footnote">
        工作区 ID <code>{data.workspace}</code> ·
        数据保存在服务器，当前浏览器凭证有效期 30
        天。清除站点数据后将失去访问权限。
      </p>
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
