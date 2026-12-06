import { appPath } from "@/lib/app-path";
import { useState, useEffect, useRef } from "react";
export type Session = {
  id: string;
  title: string;
  room: string;
  mode: "manual" | "demo" | "dyhub";
  started: string;
  ended: string | null;
  step: number;
  stage: number;
  chats: number;
  auto_replies?: boolean;
  autoReplyMode?: "auto" | "smart" | "off";
};
export type Item = {
  simulated?: boolean;
  pending?: boolean;
  spec?: {
    link: number;
    aliases: string[];
    flavor: string;
    people: number[];
    provisional?: boolean;
  };
  id: string;
  name: string;
  category: string;
  price: string | null;
  detail: string;
  expiry: string | null;
  mime: string | null;
  valid: boolean;
  updated: string;
};
export type ParticipantRole = "host" | "assistant" | "viewer" | "unknown";
export type ParticipantSettingsData = {
  workspace: string; room: string; hostNickname: string; assistantNickname: string; revision: string | null;
};
export type Entry = {
  event_id: string;
  delivery?: string;
  delivery_mode?: string;
  delivery_reason?:string|null;
  occurred: string;
  received: string;
  source: string;
  kind: string;
  answered: boolean;
  payload: {
    online: number;
    nickname: string;
    participantRole?: ParticipantRole;
    avatarUrl?: string;
    autoReplyHint?: string;
    method?: "manual" | "vosk";
    intent: string;
    scene?: string;
    intents?: string[];
    state?: string;
    hostAnswer?: {quote:string;startMs:number;endMs:number;segmentId:string;recordingId:string};
    voiceRoute?: string;
    skipReason?: string;
    priority?: string;
    purchase?: string;
    brief?: string;
    publicDraft?: string;
    publicDecision?: "general" | "grounded" | "skip";
    manualReplyPart?: number;
    manualReplyParts?: string[];
    publicReplyPart?: number;
    publicReplyParts?: string[];
    followup?: string;
    missing?: string[];
    group?: string;
    count?: number;
    people?: number;
    ignored?: boolean;
    ids?: string[];
    version?: string;
    context?: { previous?: string; trail?: string[]; hint?: number };
    contextNote?: string;
    hasViewer?: boolean;
    usage?: { ms?: number; cached?: boolean };

    reply: string;
    content: string;
    reference?: string;
    material?: string;
    stage: number;
    status: string;
    answered: boolean;
  };
};
export type NextPlan = {
  reportId?: string;
  source:
    | (Pick<Session, "id" | "title" | "mode" | "room" | "started"> & { reviewable?: boolean })
    | {
        id: null;
        title: string;
        mode: "forecast";
        room: string;
        started: string;
      };
  title: string;
  opening: string;
  test: string;
  check: string;
  revision?: string;
};
export type Connection={targetRoom?:string|null;synced?:boolean;connected:boolean;sender:boolean;roomStatus:string;reason:string;seenAt:number|null;version:string|null};
type Snapshot = {
  libraryResult?: {added:number;merged:number};
  access?:"merchant"|"locked"; singleStore?:boolean; connection?:Connection|null;
  allowed?: boolean;
  liveASR?: boolean;
  liveSpeech?: { recording_state?:string; text?:string; state?:string; start_ms?:string; end_ms?:string };
  senderReady?: boolean;
  options?: {
    common: boolean;
    merchant: boolean;
    ai: boolean;
    voiceUnit?: "元" | "米";
  };
  village?: Record<string, string>;
  servicePolicy?: Record<string, string>;
  policyVersion?: string;
  villageVersion?: string;
  plan: NextPlan | null;
  workspace: string;
  items: Item[];
  simulationItems?: Item[];
  pendingItems?: Item[];
  sessions: Session[];
  endedReview?: { archived: boolean };
  events: Entry[];
  view: string | null;
  activeSession?: string|null;
  authorizedRooms?: string[];
  configured: string | null;
};
export const modes = {
  forecast: "天气策划",
  manual: "本地采集",
  demo: "模拟验收",
  dyhub: "已授权数据源",
};
export const time = (value: string) =>
  new Date(value).toLocaleTimeString("zh-CN", {
    hourCycle: "h23",
    timeZone: "Asia/Shanghai",
  });
export const date = (value: string) =>
  new Date(value).toLocaleDateString("zh-CN", { timeZone: "Asia/Shanghai" }) +
  " " +
  time(value);
export async function api(
  action: string,
  params: Record<string, unknown> = {},
) {
  const res = await fetch(appPath("/api/workspace"), {
    method: "POST",
    cache: "no-store",
    headers: { "Content-Type": "application/json", "X-Tide": "1" },
    body: JSON.stringify({ action, request: crypto.randomUUID(), ...params }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw Error(data.error || "服务连接失败，请重试");
  }
  return res;
}
export function useWorkspace() {
  const [data, set] = useState<Snapshot>({
    workspace: "",
    plan: null,
    items: [],
    sessions: [],
    events: [],
    configured: null,
    view: null,
  });
  const [actionError, setActionError] = useState("");
  const [archiveNotice, setArchiveNotice] = useState("");
  const [refreshError, setRefreshError] = useState("");
  function fail(message: string) {
    setActionError(message);
    setRefreshError("");
  }
  const [busy, loading] = useState(false);
  const lock = useRef(false);
  const actionRevision = useRef(0);
  const dataRef=useRef(data);
  dataRef.current=data;
  const active = data.sessions.find((s) => !s.ended);
  const session = data.sessions.find((s) => s.id === data.view);
  const [probe, setProbe] = useState<{ room: string; authorized: boolean }>();
  async function act(action: string, params: Record<string, unknown> = {}, onLibrary?: (summary: {added:number;merged:number})=>void) {
    // A background read can finish while the organizer is processing the paste.
    if (action === "librarySave") {
      for (let i = 0; lock.current && i < 100; i++)
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    if (lock.current) return false;
    lock.current = true;
    actionRevision.current++;
    loading(true);
    fail("");
    try {
      let loginError="";
      if(action==="open" && window.location.hash.startsWith("#device=")){
        const code=window.location.hash.slice(8);
        history.replaceState(null,"",location.pathname+location.search);
        try {
          if(!/^[a-f0-9]{48}$/.test(code)) throw Error("登录链接格式无效，请从采集助手重新打开");
          await api("desktopLogin",{code});
        } catch(e){loginError=e instanceof Error?e.message:"登录链接已失效";}
      }
      const r = await api(action, { session: session?.id, ...params });
      if (action === "probe") setProbe(await r.json());
      else if (action === "file") {
        const blob = await r.blob();
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download =
          "tide-" + params.id + "." + (blob.type.split("/")[1] || "bin");
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      } else {
        const snapshot:Snapshot=await r.json();
        set(snapshot);
        if (snapshot.endedReview) {
          setArchiveNotice(snapshot.endedReview.archived ? "本场已归档，可在播后复盘中查看。" : "本场录入不足 5 分钟，已按试播结束。");
        } else if (action === "start") setArchiveNotice("");
        if (snapshot.libraryResult) onLibrary?.(snapshot.libraryResult);
        if(loginError && snapshot.access==="locked") fail(loginError);
        setProbe(undefined);
      }
      return true;
    } catch (err) {
      fail(err instanceof Error ? err.message : "操作失败");
      return false;
    } finally {
      loading(false);
      lock.current = false;
    }
  }
  useEffect(() => {
    void act("open");
  }, []);
  useEffect(() => {
    if ((!session || session.ended) && !data.configured) return;
    const id = session?.id;
    let disposed = false;
    let reading = false;

    // A background snapshot never locks the UI. An explicit user operation
    // invalidates any earlier snapshot, even if that response arrives last.
    async function refresh() {
      if (reading || lock.current) return;
      reading = true;
      const revision = actionRevision.current;
      try {
        const response = await api(session?.ended?"connectionStatus":"read", { session: id });
        let snapshot: Snapshot = await response.json();
        const changed=session?.ended && snapshot.activeSession!==undefined &&
          snapshot.activeSession!==(dataRef.current.sessions.find(s=>!s.ended)?.id??null);
        if(changed && !disposed && actionRevision.current===revision)
          snapshot=await (await api("read",{view:id})).json();
        if (!disposed && actionRevision.current === revision) {
          if(session?.ended&&!changed) set(previous=>({...previous,configured:snapshot.configured??previous.configured,connection:snapshot.connection,senderReady:snapshot.senderReady}));
          else set(snapshot);
          setRefreshError("");
        }
      } catch (err) {
        if (!disposed && actionRevision.current === revision)
          setRefreshError(err instanceof Error ? err.message : "直播数据刷新失败");
      } finally {
        reading = false;
      }
    }

    const interval = !session || session.ended ? 3000 : data.options?.ai ? 900 : session.mode === "dyhub" ? 1500 : 3500;
    const onVisible=()=>{if(!document.hidden)void refresh();};
    document.addEventListener("visibilitychange",onVisible);
    const timer = setInterval(refresh, interval);
    return () => {
      document.removeEventListener("visibilitychange",onVisible);
      disposed = true;
      clearInterval(timer);
    };
  }, [session?.id, session?.ended, session?.mode, data.options?.ai, data.configured]);
  const messages = data.events.filter((e) => e.kind === "chat");
  const metrics = data.events.filter((e) => e.kind === "room");
  return {
    data,
    act,
    active,
    session,
    events: data.events,
    messages,
    archiveNotice,
    setArchiveNotice,
    metrics,
    probe,
    busy,
    refreshFailed:!!refreshError,
    error: actionError || refreshError,
    fail,
  };
}
export type Workspace = ReturnType<typeof useWorkspace>;
