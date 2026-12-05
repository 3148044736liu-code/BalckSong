import { useState } from "react";
import { RiRefreshLine, RiCheckboxCircleLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { captureDownload, captureVersion, supportsRoomSync } from "@/lib/capture-client";
import type { Workspace } from "@/lib/workspace";

export function RoomSync({
  w,
  title,
  enter,
}: {
  w: Workspace;
  title: string;
  enter: () => void;
}) {
  const { data, active, busy, refreshFailed } = w;
  const saved = data.configured;
  const device = data.connection;
  const [draft, setDraft] = useState<string | null>(null);
  const [problem, setProblem] = useState("");
  if (!saved || (active && active.mode !== "dyhub")) return null;
  const room = active?.room || saved;
  const value = draft ?? room;
  const old = device?.connected && !supportsRoomSync(device.version);
  const synced =
    !refreshFailed &&
    device?.connected &&
    device.synced &&
    device.targetRoom === room;
  const state = refreshFailed
    ? "暂时无法刷新同步状态"
    : !device?.connected
      ? "等待采集助手上线"
      : old
        ? "旧版助手仅支持原绑定房间"
        : synced
          ? "房间已同步"
          : "正在同步房间";
  async function connect() {
    const input = value.trim();
    if (!input || busy || refreshFailed) return;
    const code = input.match(
      /^(?:https?:\/\/live\.douyin\.com\/)?(\d+)\/?(?:[?#].*)?$/i,
    )?.[1];
    if (!code || !data.authorizedRooms?.includes(code)) {
      setProblem(
        code
          ? "该房间未获当前商家授权，已保留原房间。"
          : "请输入房间号或抖音直播间链接。",
      );
      return;
    }
    if (active && code === room) {
      enter();
      return;
    }
    if (
      active &&
      !window.confirm(
        "切换到房间 " +
          code +
          " 会结束并归档当前场次，未发送的回复将取消。继续切换吗？",
      )
    )
      return;
    if (
      await w.act(active ? "switchRoom" : "start", {
        mode: "dyhub",
        room: input,
        title,
        workspace: data.workspace,
        session: active?.id,
        confirmSwitch: !!active,
      })
    ) {
      setDraft(null);
      enter();
    }
  }
  const editor = (
    <div className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">
          已授权的抖音房间号或直播链接
        </span>
        <input
          value={value}
          inputMode="text"
          maxLength={1024}
          autoComplete="off"
          placeholder="输入房间号或粘贴直播间链接"
          onChange={(e) => {
            setProblem("");
            setDraft(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void connect();
            }
          }}
        />
      </label>
      {problem && (
        <p role="alert" className="text-sm text-error-primary">
          {problem}
        </p>
      )}
      <Button
        disabled={!value.trim() || busy || !!refreshFailed}
        onClick={connect}
      >
        {active ? "切换并连接" : "连接本场直播"}
      </Button>
    </div>
  );
  return (
    <div className="flex flex-col gap-3">
      <div role="status" className="flex flex-wrap items-center gap-2 text-sm">
        {synced ? (
          <RiCheckboxCircleLine size={18} className="text-success-primary" />
        ) : (
          <RiRefreshLine size={18} />
        )}
        <span>{state}</span>
        {old && (
          <a
            className="link"
            href={captureDownload}
            download
          >
            下载采集助手 {captureVersion}
          </a>
        )}
      </div>
      <small>
        工作台会记住上次连接的房间。助手配对一次后，上线或重连时会自动同步。
      </small>
      {active ? (
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            更换房间
          </summary>
          <div className="pt-3">{editor}</div>
        </details>
      ) : (
        editor
      )}
    </div>
  );
}
