export type EventTiming = {
  source: string;
  precision_ms: number;
  captured_at: number;
  uncertainty_ms: number;
  calibrated: boolean;
  server_received_at: number;
};
export function eventTiming(
  value: unknown,
  now = Date.now(),
): EventTiming | undefined {
  if (!value || typeof value !== "object") return;
  const v = value as Record<string, unknown>;
  if (
    !["platform", "collector_fallback", "legacy_unknown"].includes(
      String(v.source),
    ) ||
    !Number.isSafeInteger(v.captured_at) ||
    Number(v.captured_at) < 1e12 ||
    Number(v.captured_at) > now + 60000 ||
    !Number.isInteger(v.precision_ms) ||
    Number(v.precision_ms) < 1 ||
    Number(v.precision_ms) > 60000 ||
    !Number.isInteger(v.uncertainty_ms) ||
    Number(v.uncertainty_ms) < 0 ||
    Number(v.uncertainty_ms) > 60000
  )
    return;
  return {
    source: String(v.source),
    precision_ms: Number(v.precision_ms),
    captured_at: Number(v.captured_at),
    uncertainty_ms: Number(v.uncertainty_ms),
    calibrated: v.calibrated === true,
    server_received_at: now,
  };
}
