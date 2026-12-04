type Binding = { owner: string; room: string; roomId: string };

function validRoom(value: unknown) {
  return (
    typeof value === "string" && /^\d{1,24}$/.test(value) && /[1-9]/.test(value)
  );
}

// Only the service operator may supply approved room mappings.
export function bindings(env = process.env): Map<string, Binding> {
  const { TIDE_OWNER, TIDE_ROOM, TIDE_DYHUB_ROOM, TIDE_HUB_BINDINGS } = env;
  const result = new Map<string, Binding>();
  if (!env.TIDE_HUB_SOCKET && !env.TIDE_DYHUB_PORT) return result;
  let rows: Binding[];
  if (TIDE_HUB_BINDINGS !== undefined) {
    if (TIDE_OWNER || TIDE_ROOM || TIDE_DYHUB_ROOM || env.TIDE_DYHUB_PORT)
      throw Error("Use only the private socket for TIDE_HUB_BINDINGS");
    try {
      rows = JSON.parse(TIDE_HUB_BINDINGS);
    } catch {
      throw Error("Invalid TIDE_HUB_BINDINGS JSON");
    }
    if (!Array.isArray(rows)) throw Error("Expected a list of room bindings");
  } else {
    if (!TIDE_OWNER || !TIDE_ROOM || !TIDE_DYHUB_ROOM) return result;
    rows = [{ owner: TIDE_OWNER, room: TIDE_ROOM, roomId: TIDE_DYHUB_ROOM }];
  }
  const upstream = new Set<string>();
  const rooms = new Set<string>();
  for (const row of rows) {
    if (
      typeof row?.owner !== "string" ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(row.owner) ||
      !validRoom(row.room) ||
      !validRoom(row.roomId) ||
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
