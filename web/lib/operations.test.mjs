import { test } from "node:test";
import assert from "node:assert/strict";
import { automaticWeatherHour, forecastHours, nextOpeningTime, localDayBounds, localSolarDate, solarTimeline, elapsedTimePercent, openMeteoHours, sunsetHours, dusk, opportunity, photoConditions, scoreLabel } from "./weather.ts";
import { diagnose } from "./diagnose.ts";
test("sunset time zone, rollover, weak and incomplete forecasts", () => {
  const now = Date.parse("2026-12-04T18:00:00+08:00");
  const data = {
    updated: new Date(now).toISOString(),
    timezone: "Asia/Shanghai",
    daily: {
      time: ["2026-12-04", "2026-12-05"],
      sunset: ["2026-12-04T17:59", "2026-12-05T17:58"],
      sunrise: ["2026-12-04T07:00", "2026-12-05T07:01"],
    },
    hourly: {
      time: ["2026-12-05T18:00"],
      temperature_2m: [28],
      cloud_cover: [40],
      precipitation_probability: [10],
      visibility: [14000],
      wind_speed_10m: [8],
    },
  };
  const slot = opportunity(data, now);
  assert.equal(slot.start, "17:28");
  assert.equal(slot.day, "2026-12-05");
  assert.equal(slot.confidence, "中");
  assert.equal(dusk(40, 70, 10000).scene, "室内探店");
  assert.throws(() => dusk(null, 10, 500));
  assert.throws(() => opportunity(data, now + 4 * 3600000));
});
test("diagnostic evidence, queue, stale records", () => {
  const now = Date.now(),
    occurred = new Date(now).toISOString();
  const events = [100, 88, 75].map((online) => ({
    occurred,
    kind: "room",
    payload: { online },
  }));
  events.push({ occurred, kind: "speech", payload: { content: "介绍产品" } });
  assert.match(diagnose(events, now).guess, /下降/);
  for (let i = 0; i < 2; i++)
    events.push({ kind: "chat", occurred, payload: { intent: "交通" } });
  assert.match(diagnose(events, now).action, /交通/);
  assert.equal(diagnose(events, now + 301000).highlight, false);
  assert.equal(diagnose(events.slice(0, 1), now).highlight, false);
});

test("provider score and outdoor recommendation remain independent", () => {
  const data = {
    kind: "forecast",
    weather: { alerts: [], hourly: [
      { time: "2026-12-05T09:00:00Z", rainChance: 0, precipMm: 0, visibilityKm: 17, windKph: 10 },
      { time: "2026-12-05T10:00:00Z", rainChance: 0, precipMm: 0, visibilityKm: 17, windKph: 10 },
    ] },
    sunset: { time: "2026-12-05T18:00:00+08:00", score: 79 },
  };
  assert.equal(photoConditions(data).scene, "海边日落");
  assert.equal(photoConditions(data).start, "2026-12-05T09:30:00.000Z");
  data.weather.hourly[0].precipMm = 3;
  assert.equal(photoConditions(data).scene, "室内探店");
  assert.equal(data.sunset.score, 79);
  data.weather.hourly[0].precipMm = 0;
  data.sunset.stale = true;
  assert.equal(photoConditions(data).scene, "海边探店");
  assert.deepEqual([34, 35, 64, 65].map(scoreLabel), ["观赏条件较差", "观赏条件一般", "观赏条件一般", "观赏条件较好"]);
});

test("fallback distinguishes middle and high clouds from low overcast", () => {
  const data = {
    updated: "2026-12-05T04:00:00Z", timezone: "Asia/Shanghai",
    daily: { time: ["2026-12-05"], sunset: ["2026-12-05T18:00"], sunrise: ["2026-12-05T07:00"] },
    hourly: {
      time: ["2026-12-05T17:00", "2026-12-05T18:00"], temperature_2m: [26, 26], cloud_cover: [65, 65],
      cloud_cover_low: [8, 8], cloud_cover_mid: [30, 30], cloud_cover_high: [50, 50],
      precipitation_probability: [5, 5], visibility: [15000, 15000], wind_speed_10m: [8, 8],
    },
  };
  const now = Date.parse(data.updated);
  const favorable = opportunity(data, now).score;
  data.hourly.cloud_cover_low = [64, 64];
  data.hourly.cloud_cover_mid = [4, 4];
  data.hourly.cloud_cover_high = [4, 4];
  assert.ok(favorable >= 65);
  assert.ok(favorable > opportunity(data, now).score);
  data.hourly.precipitation = [3, 3];
  assert.ok(opportunity(data, now).score <= 34);
});

test("hourly display aligns the local forecast across midnight and keeps missing fields distinct from zero", () => {
  const rows = openMeteoHours({
    time: ["2026-12-06T00:00", "2026-12-05T23:00", "2026-12-05T12:00"],
    temperature_2m: [22, 23, 26], cloud_cover: [33, 45, 70],
    precipitation_probability: [0, 15, 30], wind_speed_10m: [3, 4, 5],
    visibility: [10000, null, 7000], precipitation: [0, null, 0.4],
  });
  const selected = sunsetHours(rows, "2026-12-05T15:20:00Z");
  assert.deepEqual(selected.map(h => h.tempC), [23, 22]);
  assert.equal(selected[0].visibilityKm, null);
  assert.equal(selected[1].visibilityKm, 10);
  assert.equal(selected[1].precipMm, 0);
  assert.equal(selected[0].precipMm, null);
  assert.equal(selected[0].windDirection, null);
  assert.deepEqual(sunsetHours(rows, null), []);
});

test("the red time reference respects local dates and stops at the ends of its interval", () => {
  const start = Date.parse("2026-12-05T23:00:00+08:00");
  const end = Date.parse("2026-12-06T01:00:00+08:00");
  assert.equal(elapsedTimePercent(start, end, start - 60000), 0);
  assert.equal(elapsedTimePercent(start, end, start), 0);
  assert.equal(elapsedTimePercent(start, end, Date.parse("2026-12-05T16:00:00Z")), 50);
  assert.equal(elapsedTimePercent(start, end, end), 100);
  assert.equal(elapsedTimePercent(start, end, end + 60000), 100);
  assert.equal(elapsedTimePercent(end, start, end), null);
  assert.equal(elapsedTimePercent(start, start, start), null);
  assert.equal(elapsedTimePercent(NaN, end, start), null);
});

test("a local day continues through both night segments and changes phase at the actual solar events", () => {
  const date = "2026-12-05", zone = "Asia/Shanghai";
  const bounds = localDayBounds(date, zone);
  const at = t => Date.parse(date + "T" + t + ":00+08:00");
  const timeline = t => solarTimeline(bounds, date + "T07:00:00+08:00", date + "T17:59:00+08:00", at(t));
  assert.equal(bounds.start, at("00:00"));
  assert.equal(localSolarDate(at("01:30"), zone), date);
  assert.deepEqual(["00:00", "06:59", "07:00", "12:00", "17:58", "17:59", "23:59"].map(t => timeline(t).phase),
    ["night", "night", "day", "day", "day", "night", "night"]);
  assert.equal(timeline("12:00").progress, 50);
  assert.ok(timeline("23:59").progress > timeline("20:00").progress);
  assert.equal(solarTimeline(bounds, null, null, bounds.end).relation, "past");
  assert.equal(solarTimeline(bounds, null, null, bounds.end).progress, null);
  const tomorrow = localDayBounds("2026-12-06", zone);
  assert.equal(tomorrow.start, bounds.end);
  assert.equal(solarTimeline(tomorrow, null, null, at("23:59")).progress, null);
  assert.equal(solarTimeline(tomorrow, null, null, tomorrow.start).progress, 0);
});

test("solar bounds follow the location including DST and fractional UTC offsets", () => {
  const spring = localDayBounds("2026-03-08", "America/New_York");
  const autumn = localDayBounds("2026-11-01", "America/New_York");
  assert.equal(spring.end - spring.start, 23 * 3600000);
  assert.equal(autumn.end - autumn.start, 25 * 3600000);
  assert.equal(localDayBounds("2026-12-05", "Asia/Kathmandu").start, Date.parse("2026-12-04T18:15:00Z"));
  assert.equal(localDayBounds("2026-02-30", "Asia/Shanghai"), null);
});

test("missing or wrong-date astronomy leaves the live clock neutral", () => {
  const bounds = localDayBounds("2026-12-05", "Asia/Shanghai");
  for (const [rise, set] of [[null, null], [null, "2026-12-05T10:00Z"], ["2026-12-04T23:00Z","2026-12-06T10:00Z"], ["2026-12-05T10:00Z","2026-12-05T08:00Z"]]) {
    const slot = solarTimeline(bounds, rise, set, bounds.start + 3600000);
    assert.equal(slot.phase, null);
    assert.equal(slot.known, false);
    assert.ok(slot.progress > 0);
  }
});

test("automatic topics follow the current hour and leave yesterday's samples outside the chart", () => {
  const zone = "Asia/Shanghai";
  const day = "2026-12-05";
  const event = day + "T17:59:00+08:00";
  const samples = ["15", "16", "17", "18", "19", "20", "21"].map(h => ({ time: day + "T" + h + ":00:00+08:00" }));
  samples.push({ time: "2026-12-06T00:00:00+08:00" });
  const at = time => Date.parse(day + "T" + time + ":00+08:00");
  const hours = forecastHours(samples, event, day, zone, at("17:30"));
  assert.equal(automaticWeatherHour(hours, at("17:59"), at("17:29"), true).stamp, at("17:00"));
  assert.equal(automaticWeatherHour(hours, at("18:00"), at("17:29"), true).stamp, at("18:00"));
  assert.equal(automaticWeatherHour(hours, at("20:06"), at("17:29"), false).stamp, at("17:00"));
  assert.equal(nextOpeningTime(hours, at("17:30")), at("17:35"));
  assert.equal(nextOpeningTime(hours, at("20:06")), at("20:10"));
  assert.equal(nextOpeningTime(hours, at("22:00")), null);
  const tomorrow = forecastHours(samples, "2026-12-06T17:59:00+08:00", "2026-12-06", zone,
    Date.parse("2026-12-06T00:01:00+08:00"));
  assert.deepEqual(tomorrow.map(hour => hour.time), ["2026-12-06T00:00:00+08:00"]);
});
