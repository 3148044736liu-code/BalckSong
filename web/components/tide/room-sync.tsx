import { useState } from "react";
import { RiRefreshLine, RiCheckboxCircleLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { captureDownload, captureVersion, supportsRoomSync } from "@/lib/capture-client";
import { date, type Workspace } from "@/lib/workspace";

function roomNumber(value: string) {
  return value.trim().match(/^(?:https?:\/\/live\.douyin\.com\/)?(\d+)\/?(?:[?#].*)?$/i)?.[1];
}

export function RoomSync({ w, title, enter, configure }: {
  w: Workspace;
  title: string;
  enter: () => void;
  configure?: () => void;
}) {
  const { data, active, busy, refreshFailed } = w;
  const room = active?.room || data.configured || "";
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  const value = draft ?? room;
  const code = roomNumber(value);
  const continuing = !!active && code === active.room;
  const device = data.connection;
  const old = device?.connected && !supportsRoomSync(device.version);
  const synced = !refreshFailed && device?.connected && device.synced && device.targetRoom === room;
  const state = refreshFailed ? "暂时无法刷新同步状态"
    : !device?.connected ? "等待采集助手上线"
    : old ? "旧版助手仅支持原绑定房间"
    : synced ? "房间已同步" : room ? "正在同步房间" : "等待连接房间";

  async function connect() {
    if (!value.trim() || busy || !data.workspace) return;
    if (continuing && active) {
      if (w.session?.id === active.id || await w.act("read", { view: active.id })) enter();
      return;
    }
    if (refreshFailed) return;
    if (!code || !data.authorizedRooms?.includes(code)) {
      setProblem(code ? "该房间未获当前商家授权，请输入已授权的房间号。" : "请输入数字房间号或 live.douyin.com 直播间链接。");
      return;
    }
    if (active && !window.confirm("切换到房间 " + code + " 将结束当前场次。录入满 5 分钟会归档，不足 5 分钟按试播结束。待发送回复将取消。继续切换吗？")) return;
    if (await w.act(active ? "switchRoom" : "start", {
      mode: "dyhub", room: code, title, workspace: data.workspace,
      session: active?.id, confirmSwitch: !!active,
    })) {
      setDraft(null);
      enter();
    }
  }

  const field = <label className="room-number-field">
    <span>抖音房间号或直播链接</span>
    <input value={value} type="text" autoComplete="off" maxLength={1024}
      aria-invalid={!!problem} placeholder="输入房间号或粘贴直播间链接"
      onChange={e => { setProblem(""); setDraft(e.target.value); }}
      onKeyDown={e => {
        if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void connect(); }
      }} />
    {problem && <small role="alert">{problem}</small>}
  </label>;
  const submit = <Button disabled={!value.trim() || !data.workspace || busy || (!!refreshFailed && !continuing)}
    onClick={connect}>{continuing ? "进入本场直播" : active ? "切换房间并连接" : "连接本场直播"}</Button>;
  const status = <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
    {synced ? <RiCheckboxCircleLine size={18} className="text-success-primary" /> : <RiRefreshLine size={18} />}
    <span>{state}</span>
    {old && <a className="link" href={captureDownload} download>下载采集助手 {captureVersion}</a>}
  </div>;

  if (active && active.mode !== "dyhub") {
    return configure ? <div className="stack">
      <h3>{active.title}</h3><p>当前场次正在记录。结束后可连接其他抖音房间。</p>
      <Button disabled={busy} onClick={async () => {
        if (w.session?.id === active.id || await w.act("read", { view: active.id })) enter();
      }}>进入本场直播</Button>
    </div> : null;
  }
  if (configure) return <ol className="room-guide-steps">
    <li><h3>选择直播间</h3>{field}</li>
    <li><h3>检查采集助手</h3>{status}
      <button type="button" className="link" onClick={configure}>采集电脑设置</button>
    </li>
    <li><h3>{active ? "继续直播" : "开始记录"}</h3>
      {active && <small>{active.title} · 房间 {active.room}<br />{date(active.started)} 开始 · 已收到 {active.chats} 条弹幕</small>}
      {submit}
    </li>
  </ol>;
  if (!room) return null;
  const editor = <div className="flex flex-col gap-3">{field}{submit}</div>;
  return <div className="flex flex-col gap-3">{status}
    <small>工作台会记住上次连接的房间。助手配对一次后，上线或重连时会自动同步。</small>
    {active ? <details><summary className="cursor-pointer text-sm font-medium">更换房间</summary>
      <div className="pt-3">{editor}</div></details> : editor}
  </div>;
}
