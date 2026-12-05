export function acceptRoomSnapshot(frame, cached, sync) {
  if (
    !frame ||
    !(
      frame.run === null ||
      (typeof frame.run === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(frame.run))
    )
  )
    return;
  if (
    typeof frame.roomId !== "string" ||
    !/^\d{1,24}$/.test(frame.roomId) ||
    !/[1-9]/.test(frame.roomId) ||
    typeof frame.sync !== "string" ||
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(frame.sync)
  )
    return;
  if (frame.sync === sync && cached !== frame.roomId) return;
  return { roomId: frame.roomId, sync: frame.sync };
}
