import { source } from "./collector.ts";
export type ParticipantIds = { hostUserId?: string; assistantUserId?: string };
type Binding = { owner: string; room: string; roomId: string } & ParticipantIds;

function validRoom(value: unknown) {
  return (
    typeof value === "string" && /^\d{1,24}$/.test(value) && /[1-9]/.test(value)
  );
}

export function singleStore(){
  const approved=bindings();
  return approved.size===1 ? approved.values().next().value : undefined;
}

// Only the service operator may supply approved room mappings.
export function bindings(env = process.env): Map<string, Binding> {
  const { TIDE_OWNER, TIDE_ROOM, TIDE_DYHUB_ROOM, TIDE_HUB_BINDINGS } = env;
  const result = new Map<string, Binding>();
  const target = source(env);
  if (!target) return result;
  let rows: Binding[];
  if (TIDE_HUB_BINDINGS !== undefined) {
    if (
      TIDE_OWNER ||
      TIDE_ROOM ||
      TIDE_DYHUB_ROOM ||
      typeof target === "number"
    )
      throw Error("Use a dedicated endpoint for TIDE_HUB_BINDINGS");
    try {
      rows = JSON.parse(TIDE_HUB_BINDINGS);
    } catch {
      throw Error("Invalid TIDE_HUB_BINDINGS JSON");
    }
    if (!Array.isArray(rows)) throw Error("Expected a list of room bindings");
  } else {
    if (!TIDE_OWNER || !TIDE_ROOM || !TIDE_DYHUB_ROOM) return result;
    rows = [{ owner: TIDE_OWNER, room: TIDE_ROOM, roomId: TIDE_DYHUB_ROOM,
      ...(env.TIDE_HOST_USER_ID ? {hostUserId: env.TIDE_HOST_USER_ID} : {}),
      ...(env.TIDE_ASSISTANT_USER_ID ? {assistantUserId: env.TIDE_ASSISTANT_USER_ID} : {}),
    }];
  }
  const upstream = new Set<string>();
  const rooms = new Set<string>();
  for (const row of rows) {
    if (
      typeof row?.owner !== "string" ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(row.owner) ||
      !validRoom(row.room) ||
      !validRoom(row.roomId) ||
      [row.hostUserId, row.assistantUserId].some(id => id !== undefined && (typeof id !== "string" || !/^[1-9]\d{3,30}$/.test(id))) ||
      (typeof target === "object" && row.room !== row.roomId) ||
      result.has(row.owner) ||
      rooms.has(row.room) ||
      upstream.has(row.roomId)
    )
      throw Error("Invalid or duplicate authorized room mapping");
    result.set(row.owner, row);
    upstream.add(row.roomId);
    rooms.add(row.room);
  }
  return result;
}
