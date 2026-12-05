import assert from "node:assert/strict";
import { test } from "node:test";
import { cameraAdvice, weatherTheme } from "./weather-presentation.ts";

const event = "2026-12-05T17:59:00+08:00";
const clear = {
  time: "2026-12-05T17:00:00+08:00",
  cloud: 10, conditionCode: 0, rainChance: 10, precipMm: 0,
  visibilityKm: 12, windKph: 9,
};

test("hourly theme follows the provider's condition or precipitation, never rain probability alone", () => {
  assert.equal(weatherTheme({ ...clear, conditionCode: 1000 }, "weatherapi"), "clear");
  assert.equal(weatherTheme({ ...clear, conditionCode: 1087 }, "weatherapi"), "storm");
  assert.equal(weatherTheme({ ...clear, conditionCode: 45 }, "open-meteo"), "fog");
  assert.equal(weatherTheme({ ...clear, conditionCode: null, cloud: 87, rainChance: 82 }, "open-meteo"), "cloudy");
  assert.equal(weatherTheme({ ...clear, conditionCode: null, precipMm: 2 }, "open-meteo"), "rain");
});

test("selecting sunny, rainy and night hours gives different camera advice", () => {
  const advise = (hour, extra) => cameraAdvice({ hour, event, source: "open-meteo", ...extra });
  assert.equal(advise(clear).label, "户外看夕阳");
  assert.equal(advise({ ...clear, time: "2026-12-05T18:00:00+08:00" }).label, "户外看晚霞");
  assert.equal(advise({ ...clear, conditionCode: 63, rainChance: 82, precipMm: 3 }).label, "室内探店");
  assert.equal(advise({ ...clear, time: "2026-12-05T19:00:00+08:00" }).label, "夜间探店");
  assert.equal(advise({ ...clear, time: "2026-12-05T01:00:00+08:00" },
    { sunrise: "2026-12-05T07:00:00+08:00" }).label, "夜间探店");
  assert.equal(advise(clear, { stale: true }).label, "开播前复核");
  assert.equal(advise(clear, { severe: true }).label, "优先室内机位");
  assert.equal(advise(clear, { history: true }).label, "历史时段");
  assert.equal(advise({ ...clear, rainChance: null }).label, "店内开场");
});
