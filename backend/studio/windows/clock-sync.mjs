// Translate the collector's monotonic clock into server time. Wall-clock changes
// on the desktop do not move events that have already been recorded.
export function estimateClock(client, received, sent, now) {
  if (
    ![client, received, sent, now].every(Number.isFinite) ||
    sent < received ||
    now < client
  )
    return null;
  const rtt = now - client - (sent - received);
  if (rtt < 0 || rtt >= 5000) return null;
  return {
    offset: (received + sent - client - now) / 2,
    uncertainty: Math.ceil(rtt / 2) + 10,
  };
}
export function captureTiming(event, clock, monotonic, wall) {
  return {
    source: event.timestampSource ?? "legacy_unknown",
    precision_ms: event.timestampPrecisionMs ?? 1000,
    captured_at: Math.round(clock ? monotonic + clock.offset : wall),
    uncertainty_ms: clock?.uncertainty ?? 60000,
    calibrated: !!clock,
  };
}
