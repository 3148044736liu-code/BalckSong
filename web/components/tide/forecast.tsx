import { useEffect, useState } from "react";
import { RiSunFoggyLine, RiCalendarScheduleLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { date, type NextPlan, type Workspace } from "@/lib/workspace";
import { opportunity, type Forecast } from "@/lib/weather";

export function ForecastPanel({
  w,
  change,
}: {
  w: Workspace;
  change: (p: NextPlan) => void;
}) {
  const [data, set] = useState<Forecast>();
  const [error, fail] = useState("");
  const [version, reload] = useState(0);
  const [room, setRoom] = useState(
    w.data.plan?.source.room ?? w.data.sessions[0]?.room ?? "",
  );
  const [choice, select] = useState("");
  const [activity, describe] = useState("");
  useEffect(() => {
    let active = true;
    set(undefined);
    fail("");
    fetch("/tide-copilot/weather.json", {
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
    })
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then((data) => {
        opportunity(data);
        if (active) set(data);
      })
      .catch(() => {
        if (active) fail("天气预报暂不可用或已过期，请稍后刷新。");
      });
    const tick = setTimeout(() => reload((v) => v + 1), 15 * 60000);
    return () => {
      active = false;
      clearTimeout(tick);
    };
  }, [version]);
  let slot: ReturnType<typeof opportunity> | undefined;
  try {
    if (data) slot = opportunity(data);
  } catch {
    slot = undefined;
  }
  const items = w.data.items.filter(
    (i) =>
      i.valid &&
      ["商品", "套餐", "房型", "优惠"].includes(i.category) &&
      (!i.expiry || !slot || i.expiry >= slot.day),
  );
  const product = items.find((i) => i.id === choice);
  function generate() {
    if (!data || !slot) return;
    const scene = slot.scene;
    const item = product?.name || "到店体验";
    const event = activity.trim();
    const action =
      scene === "海边日落"
        ? "带大家看看现在的海面和天空"
        : "带大家看看店里的环境和服务";
    change({
      source: {
        id: null,
        room,
        mode: "forecast",
        started: slot.day + "T" + slot.start + ":00+08:00",
        title:
          "日落 " +
          slot.sunset +
          " · " +
          slot.label +
          " · 云量 " +
          slot.cloud +
          "% · 降雨概率 " +
          slot.rain +
          "%",
      },
      title: ("荣山寮" + scene + " · " + item).slice(0, 80),
      opening:
        "欢迎来荣山寮！先" +
        action +
        "。大家想先了解" +
        item +
        "，还是先看周边环境？",
      test:
        "先" +
        action +
        "，再介绍" +
        item +
        "。" +
        (event ? "现场活动：" + event + "。" : "") +
        "记录两段在线人数和咨询量，观察讲解切换前后的变化。",
      check:
        "开播前核对天气和现场条件，准备" +
        (product?.mime ? "「" + item + "」对应素材" : "实景和路线图") +
        "。核对当日价格、可预约时段和使用条件。收尾前逐条回答未解决的咨询。",
      revision: w.data.plan?.revision,
    });
  }
  return (
    <section className="panel forecast">
      <div className="between">
        <h2>
          <RiSunFoggyLine />
          荣山寮 · 直播机会
        </h2>
        <Button
          size="small"
          variant="secondary"
          onClick={() => reload((v) => v + 1)}
        >
          刷新预报
        </Button>
      </div>
      {slot ? (
        <>
          <div className="forecast-body">
            <div>
              <h3>
                {slot.day}　建议 {slot.start} 开播
              </h3>
              <p>
                日出 {slot.sunrise} · 日落 {slot.sunset} · 提前 30 分钟预热
              </p>
              <div className="weather">
                {[
                  ["气温", slot.temp + "°C"],
                  ["云量", slot.cloud + "%"],
                  ["降雨概率", slot.rain + "%"],
                  ["能见度", (slot.visibility / 1000).toFixed(1) + " km"],
                  ["风速", slot.wind + " km/h"],
                ].map(([k, v]) => (
                  <div key={k}>
                    {k}
                    <strong>{v}</strong>
                  </div>
                ))}
              </div>
              <small>
                <a
                  href="https://open-meteo.com/"
                  target="_blank"
                  rel="noreferrer"
                >
                  Open-Meteo 预报
                </a>{" "}
                · {slot.hour} 时段 · 抓取于 {date(slot.updated)}（北京时间）
              </small>
            </div>
            <div className="tint">
              <h3>{slot.label}</h3>
              <p>{slot.reason}</p>
              <small>
                晚霞为规则估算 · 置信度{slot.confidence} · 未计入西侧云层高度
              </small>
            </div>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              generate();
            }}
          >
            <label>
              直播间号
              <input
                aria-label="策划直播间号"
                pattern="[0-9]{1,24}"
                required
                inputMode="numeric"
                maxLength={24}
                value={room}
                onChange={(e) => setRoom(e.target.value)}
              />
            </label>
            <label>
              主推内容
              <select value={choice} onChange={(e) => select(e.target.value)}>
                <option value="">到店体验</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.name}
                  </option>
                ))}
              </select>
            </label>
            <label>
              当地活动或优惠
              <input
                maxLength={80}
                placeholder="选填，请填写已核实内容"
                value={activity}
                onChange={(e) => describe(e.target.value)}
              />
            </label>
            <Button
              type="submit"
              disabled={!w.data.workspace || w.busy || !/[1-9]/.test(room)}
              leadingIcon={RiCalendarScheduleLine}
            >
              生成天气策划
            </Button>
          </form>
        </>
      ) : (
        <p role="status">
          {error || (data ? "预报已过期，请刷新。" : "正在读取预报…")}
        </p>
      )}
    </section>
  );
}
