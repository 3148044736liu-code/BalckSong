import { useState } from "react";
import { Button } from "@/components/base/buttons/button";
import { api, type Entry, type Workspace } from "@/lib/workspace";

export function ShareWorkspace({ bound }: { bound: boolean }) {
  const [code, setCode] = useState(""),
    [notice, setNotice] = useState(""),
    [busy, setBusy] = useState(false);
  async function submit() {
    setBusy(true);
    try {
      if (bound) {
        const data = await (await api("inviteWorkspace")).json();
        setNotice("一次性加入码 " + data.code + "（5 分钟内有效）");
      } else {
        await api("joinWorkspace", { code: code.trim() });
        window.location.reload();
      }
    } catch (e) {
      setNotice(e instanceof Error ? e.message : "操作失败");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel stack">
      <h2>共享商家工作台</h2>
      <small>
        {bound
          ? "在另一台电脑的「直播间管理」输入加入码，即可查看本场弹幕并协作回复。"
          : "输入已绑定商家工作台生成的加入码。这台浏览器将切换到该商家的工作台。"}
      </small>
      {!bound && (
        <input
          aria-label="工作台加入码"
          value={code}
          maxLength={24}
          onChange={(e) => setCode(e.target.value)}
        />
      )}
      <Button
        variant="secondary"
        disabled={busy || (!bound && code.trim().length !== 24)}
        onClick={submit}
      >
        {bound ? "生成工作台加入码" : "加入商家工作台"}
      </Button>
      <small role="status" style={{ userSelect: "all" }}>
        {notice}
      </small>
    </section>
  );
}
const states: Record<string, string> = {
  queued: "等待采集电脑",
  inflight: "正在提交",
  submitted: "已提交至直播间输入框",
  unknown: "待核实，请查看直播间公屏",
  failed: "未提交，请检查副播账号或输入框",
  expired: "已超时，未提交",
  cancelled: "已取消",
};
export function DesktopReply({ w, event }: { w: Workspace; event: Entry }) {
  const [draft, edit] = useState<string | null>(null);
  const body = draft ?? event.payload.brief ?? event.payload.reply ?? "";
  return (
    <div className="stack">
      {event.delivery && (
        <small role="status">
          {event.delivery_mode === "auto" ? "自动回复" : "手动回复"} ·{" "}
          {states[event.delivery] ?? event.delivery}
        </small>
      )}
      {(!event.delivery ||
        ["failed", "expired", "cancelled"].includes(event.delivery)) && (
        <>
          <label>
            发往直播间公屏
            <input
              aria-label="公屏回复内容"
              value={body}
              onChange={(e) => edit(e.target.value)}
            />
          </label>
          <Button
            variant="secondary"
            disabled={
              w.busy ||
              !w.data.senderReady ||
              !body.trim() ||
              [...body.trim()].length > 80
            }
            onClick={() =>
              w.act("sendReply", {
                session: w.session?.id,
                event: event.event_id,
                text: body.trim(),
              })
            }
          >
            确认发送
          </Button>
        </>
      )}
    </div>
  );
}
export function AutoReply({ w }: { w: Workspace }) {
  return (
    <div className="stack">
      <small>
        {w.data.senderReady
          ? "副播账号已就绪"
          : "采集助手等待副播账号登录或直播间就绪"}
      </small>
      <label>
        <input
          type="checkbox"
          disabled={w.busy}
          checked={!!w.session?.auto_replies}
          onChange={(e) =>
            w.act("setAutoReplies", { enabled: e.target.checked })
          }
        />{" "}
        本场自动回答门店地址和营业时间
      </label>
      <small>
        仅引用商家已确认的有效资料。价格、预订、投诉和复合问题交给主播。
      </small>
    </div>
  );
}
