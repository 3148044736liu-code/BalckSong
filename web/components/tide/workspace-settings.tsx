import { useEffect, useRef, useState } from "react";
import { ParticipantSettings } from "./participant-settings";
import { api, type ParticipantSettingsData } from "@/lib/workspace";
import { RiLiveLine, RiPlayCircleLine, RiSettings3Line, RiTeamLine } from "@remixicon/react";

export function WorkspaceSettings({ openSettings, openDemo }: {
  openSettings: () => void;
  openDemo: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [access, setAccess] = useState<ParticipantSettingsData | null>(null);
  const [editing, setEditing] = useState<ParticipantSettingsData | null>(null);
  const [accessError, setAccessError] = useState("");
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const first = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setAccess(null);
    setAccessError("");
    void api("participantSettings").then(r => r.json()).then(settings => {
      if (active) setAccess(settings);
    }).catch(error => { if (active) setAccessError(error instanceof Error ? error.message : "身份设置暂不可用"); });
    first.current?.focus({ preventScroll: true });
    function outside(event: PointerEvent) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => { active = false; document.removeEventListener("pointerdown", outside); };
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    <div className="workspace-settings" ref={container}
      onBlur={event => {
        if (event.relatedTarget && !container.current?.contains(event.relatedTarget as Node)) setOpen(false);
      }}
      onKeyDown={event => {
        if (event.key === "Escape" && open) { event.preventDefault(); close(); }
      }}>
      <button ref={trigger} className="settings-trigger" aria-label="设置" title="设置"
        aria-expanded={open} aria-controls="workspace-settings-list"
        onClick={() => setOpen(!open)}><RiSettings3Line size={21} aria-hidden /></button>
      <div id="workspace-settings-list" role="group" aria-label="工作台设置" hidden={!open}>
        <button ref={first} onClick={() => { close(); openSettings(); }}><RiLiveLine size={18} />直播间设置</button>
        <button disabled={!access} title={accessError || undefined}
          onClick={() => { close(); setEditing(access); }}><RiTeamLine size={18} />公屏发言身份</button>
        <button onClick={() => { close(); openDemo(); }}><RiPlayCircleLine size={18} />演示模式</button>
      </div>
      {editing && <ParticipantSettings initial={editing} close={() => { setEditing(null); trigger.current?.focus(); }} />}
    </div>
  );
}
