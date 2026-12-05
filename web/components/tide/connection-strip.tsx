import { useId } from "react";
import { captureDownload, captureVersion, supportsRoomSync } from "@/lib/capture-client";
import type { Connection } from "@/lib/workspace";
import { RiPulseLine } from "@remixicon/react";

const reasons: Record<string, string> = {
  auto_mode_changed: "本场已切换回复模式，这条回复已从自动发送队列撤下。",
  evidence_changed: "发送前复核时条件已有变化，请重新核对资料和回复内容。",
  device_offline: "请在采集电脑启动助手，确认它已连接商家后台。",
  device_stale: "采集助手心跳中断，请检查采集电脑的网络。",
  window_closed: "在采集助手点击「登录副播账号」打开直播间窗口。",
  wrong_room: "采集窗口离开了绑定的直播间。请回到本场后再发送。",
  login_required: "在采集助手打开的直播间窗口登录非开播的抖音账号。",
  editor_missing:
    "采集窗口没有可用的发言框。请检查直播状态、账号登录，以及网页是否提示验证或限制发言。",
  draft_present: "采集窗口已有草稿，可能是上次只写入了一部分。请先核对公屏，再手动保留或清空草稿。",
  waiting_room: "采集助手已连接，进入场次后会打开直播间。",
  room_changed: "发送前场次或窗口已切换，请重新选择本场弹幕。",
  sender_busy: "采集电脑正在提交上一条回复，请稍后重试。",
  invalid_text: "公屏回复限 1 至 50 个字符。请精简后再发送。",
  focus_lost: "输入焦点已离开直播间发言框。请查看采集窗口中的草稿。",
  text_limited:
    "直播页只接收了部分文字。请处理输入框里的草稿，并缩短回复后重试。",
  input_mismatch: "直播页输入框与待发文字不一致。请在采集电脑查看草稿。",
  editor_unavailable: "直播间发言框暂时无法操作，请查看采集电脑上的窗口。",
  receipt_missing:
    "已尝试提交，但未取得明确回执。请核对公屏，系统不会自动重发。",
  sender_unready: "直播间尚未就绪，请查看采集窗口。",
  legacy: "旧版采集端不能报告具体原因。请升级到新版采集助手。",
};
export const reasonText = (reason?: string | null) =>
  reasons[reason ?? ""] ?? "请查看采集电脑上的直播间。";
export type Light = { tone: "good" | "warn" | "idle"; state: string; detail: string };
export function asrLight(speech:{state?:string;recording_state?:string}|undefined, stale:boolean):Light {
  if(speech?.recording_state!=="recording") return {tone:"idle",state:"未启用",detail:"本场开始录音并启用实时转写后，此处显示服务状态。"};
  if(stale || ["auth_error","retrying"].includes(speech.state??""))return {tone:"warn",state:"待检查",detail:"实时转写状态未刷新或服务已中断，请检查录音设置。"};
  if(["streaming","waiting"].includes(speech.state??""))return {tone:"good",state:"转写中",detail:"服务器已开始处理本场录音的实时转写任务。"};
  return {tone:"idle",state:"等待音频",detail:"已开始录音，等待实时转写服务处理首段音频。"};
}
function Indicator({ name, light }: { name: string; light: Light }) {
  const id = useId();
  return (
    <span
      className="room-indicator"
      data-tone={light.tone}
      tabIndex={0}
      role="group"
      aria-describedby={id}
      aria-label={name + "，" + light.state}
    >
      <i aria-hidden="true" />
      <b>{name}</b>
      <span>{light.state}</span>
      <span role="tooltip" id={id}>
        {light.detail}
      </span>
    </span>
  );
}
export function ConnectionStrip({
  device,
  refreshFailed,
  mic,
  asr,
}: {
  device?: Connection | null;
  refreshFailed: boolean;
  mic: Light;
  asr: Light;
}) {
  let capture: Light = {
    tone: "warn",
    state: "未连接",
    detail: reasonText("device_offline"),
  };
  if (device?.connected) {
    const status = device.roomStatus;
    capture = (
      {
        live: {
          tone: "good",
          state: "监听中",
          detail: "已连接采集电脑，正在监听本场新增弹幕。",
        },
        idle: {
          tone: "good",
          state: "已连接",
          detail: "采集电脑已就绪，开始场次后自动监听。",
        },
        connecting: {
          tone: "warn",
          state: "连接中",
          detail: "助手正在打开直播间，等待页面确认直播状态。",
        },
        closed: {
          tone: "warn",
          state: "未检测到直播",
          detail: "采集窗口报告未开播或已关闭。请在采集电脑核对直播状态。",
        },
      } as Record<string, Light>
    )[status] ?? {
      tone: "warn",
      state: "需检查",
      detail: "采集窗口异常，请在助手中重新打开直播间。",
    };
    if (device.reason === "device_stale")
      capture = {
        tone: "warn",
        state: "心跳中断",
        detail: reasonText("device_stale"),
      };
  }
  if (device?.connected && supportsRoomSync(device.version) && device.synced===false)
    capture={tone:"warn",state:"正在同步房间",detail:"正在等待采集助手确认本场房间号。"};
  let sender: Light = device?.sender
    ? {
        tone: "good",
        state: "可发送",
        detail: "已登录本场副播账号，公屏输入框可用。",
      }
    : {
        tone: "warn",
        state:
          device?.reason === "login_required"
            ? "待登录"
            : device?.reason === "draft_present"
              ? "有草稿"
              : "未就绪",
        detail: reasonText(
          device?.reason === "ready" ? "sender_unready" : device?.reason,
        ),
      };
  if (device?.connected && !device.version)
    sender = { tone: "warn", state: "旧版助手", detail: reasonText("legacy") };
  if (refreshFailed)
    capture = sender = {
      tone: "warn",
      state: "状态过期",
      detail: "工作台未能刷新设备状态，请检查与服务器的连接。",
    };
  return (
    <section className="room-services" aria-label="直播设备状态">
      <div className="room-services-title">
        <RiPulseLine size={19} />
        设备状态
      </div>
      <div className="room-services-items">
        <Indicator name="采集端" light={capture} />
        <Indicator name="公屏发送" light={sender} />
        <Indicator name="本机麦克风" light={mic} />
        <Indicator name="语音识别" light={asr} />
      </div>
      {device?.connected && device.version !== captureVersion && (
        <a
          className="room-upgrade"
          href={captureDownload}
          download
        >
          升级采集助手 {captureVersion}
        </a>
      )}
    </section>
  );
}
