import { test } from "node:test";
import assert from "node:assert/strict";
import { estimateClock, captureTiming } from "./clock-sync.mjs";
test("collector calibration ignores local wall clock jumps and reports uncertainty", () => {
  const calibration = estimateClock(1000, 1700000000010, 1700000000012, 1022);
  assert.deepEqual(calibration, { offset: 1699999999000, uncertainty: 20 });
  assert.equal(
    captureTiming(
      { timestampSource: "platform", timestampPrecisionMs: 1000 },
      calibration,
      1100,
      0,
    ).captured_at,
    1700000000100,
  );
  assert.equal(captureTiming({}, null, 1100, 1700000050000).calibrated, false);
  assert.equal(estimateClock(1000, 1010, 1011, 7000), null);
  assert.equal(estimateClock(1000, 1010, 1009, 1022), null);
});
