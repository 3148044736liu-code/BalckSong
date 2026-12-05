import assert from "node:assert/strict";
import test from "node:test";
import { currentSkyHour } from "./today-sky-weather.ts";
import { localDayBounds } from "./weather.ts";

const inHainan = "Asia/Shanghai";
const date = "2026-12-05";
const day = localDayBounds(date, inHainan);
const local = (time) => date + "T" + time + ":00+08:00";
const todayRain = { time: local("17:00"), cloud: 87, conditionCode: 61 };
const tonightCloud = { time: local("20:00"), cloud: 65, conditionCode: 3 };
const tomorrow = { time: "2026-12-06T00:00:00+08:00", cloud: 0, conditionCode: 0 };

test("today uses a recent observation or this hour's forecast, not any selected preview", () => {
  const now = Date.parse(local("17:38"));
  const current = { time: local("17:24"), cloud: 91, conditionCode: 63 };
  assert.equal(currentSkyHour(day, now, [tonightCloud, todayRain, tomorrow], current), current);
  const stale = { time: local("14:00"), cloud: 5, conditionCode: 0 };
  assert.equal(currentSkyHour(day, now, [tonightCloud, todayRain, tomorrow], stale), todayRain);
});

test("the live sample advances within the civil day and stops using yesterday across midnight", () => {
  assert.equal(currentSkyHour(day, Date.parse(local("20:05")), [todayRain, tomorrow, tonightCloud]), tonightCloud);
  assert.equal(currentSkyHour(day, Date.parse(local("23:25")), [todayRain, tomorrow, tonightCloud]), null);
  const nextDay = localDayBounds("2026-12-06", inHainan);
  assert.equal(currentSkyHour(nextDay, Date.parse("2026-12-06T00:01:00+08:00"), [todayRain, tomorrow]), tomorrow);
});
