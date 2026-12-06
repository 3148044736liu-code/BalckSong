import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button } from "@/components/base/buttons/button";
import { api, type ParticipantSettingsData } from "@/lib/workspace";

export function ParticipantSettings({ initial, close }: { initial: ParticipantSettingsData; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [settings, setSettings] = useState(initial);
  const [host, setHost] = useState(initial.hostNickname);
  const [assistant, setAssistant] = useState(initial.assistantNickname);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);

  function dismiss() {
    dialog.current?.close();
    close();
  }

  async function update(save: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = save
        ? await api("saveParticipantSettings", { workspace: settings.workspace, room: settings.room,
            revision: settings.revision, hostNickname: host, assistantNickname: assistant })
        : await api("participantSettings");
      const next: ParticipantSettingsData = await response.json();
      setSettings(next);
      setHost(next.hostNickname);
      setAssistant(next.assistantNickname);
      setNotice(save ? "已保存，新采集的公屏发言按此设置识别。" : "已读取当前设置。");
    } catch (err) {
      setError(err instanceof Error ? err.message : "暂时无法读取或保存设置");
    } finally {
      setBusy(false);
    }
  }

  const duplicate = !!host.trim() && host.trim() === assistant.trim();
  return createPortal(
    <dialog ref={dialog} className="kb-dialog" aria-labelledby="participant-settings-title"
      onCancel={e => { e.preventDefault(); dismiss(); }}>
      <header className="kb-dialog-head"><h2 id="participant-settings-title">公屏发言身份</h2></header>
      <form className="kb-dialog-body stack" onSubmit={e => { e.preventDefault(); void update(true); }}>
        <p>采集端能确认账号时，优先按账号识别。使用采集助手 1.3 时，可填写本直播间的完整显示昵称。</p>
        <label>主播昵称<input maxLength={64} value={host} onChange={e => { setHost(e.target.value); setNotice(""); }}
          autoComplete="off" disabled={busy} /></label>
        <label>副播昵称<input maxLength={64} value={assistant} onChange={e => { setAssistant(e.target.value); setNotice(""); }}
          autoComplete="off" disabled={busy} /></label>
        <small>留空可关闭对应昵称匹配。仅凭昵称识别时，同名观众也会带上该角色标识。</small>
        {(duplicate || error) && <p role="alert">{duplicate ? "主播和副播请填写不同的昵称。" : error}</p>}
        {notice && <p role="status">{notice}</p>}
        <div className="row">
          <Button type="submit" disabled={busy || duplicate}>保存</Button>
          {error && <Button type="button" variant="secondary" disabled={busy} onClick={() => void update(false)}>重新读取</Button>}
          <Button type="button" variant="secondary" onClick={dismiss}>关闭</Button>
        </div>
      </form>
    </dialog>, document.body);
}
