import { participantFlags, userAvatar } from "./studio/display-user.mjs";
import type { ParticipantIds } from "./bindings.ts";
import { eventTiming } from "./event-time.ts";
import { createHmac, randomBytes } from "node:crypto";
const viewerSalt = randomBytes(32);
import { listenRoom, type Source } from "./collector.ts";
import { EventBus } from "./vendor/dyhub/pipeline/eventBus.ts";
import { EventDeduplicator } from "./vendor/dyhub/pipeline/dedupe.ts";
import type { DanmakuEvent } from "./vendor/dyhub/types/events.ts";

export type Scope = {
  merchant_id: string;
  session_id: string;
  roomId: string;
  simulated: boolean;
};

export function suggest(content: string) {
  const rules: [RegExp, string, string][] = [
    [
      /投诉|退款|差评|不满意/,
      "售后",
      "我先把问题记下来，请通过平台订单联系店铺客服，别在弹幕里发个人信息。",
    ],
    [
      /怎么买|哪里买|怎么拍|在哪拍|想买|我要买|想下单|怎么下单|购买链接|团购链接|发个链接|帮我订|我要订|帮我预订/,
      "购买意向",
      "想订哪款、哪天用？我先核对适用条件和预订入口，再带你确认。",
    ],
    [
      /价格|多少钱|怎么卖|几块|多少元/,
      "价格",
      "想问的是哪一款？我先核对一下今天的价格，再给你准确答复。",
    ],
    [
      /预订|预约|预留|余位|还有位置|空位|能订|可订|怎么订|有房|还有房/,
      "预约",
      "你们哪天来、几个人？我先核实那天的余位。",
    ],
    [
      /停车|路线|怎么走|怎么去|开车/,
      "交通",
      "你准备自驾还是打车？我先确认今天的入口和停车安排。",
    ],
    [
      /优惠|便宜|折扣/,
      "优惠",
      "我先对一下活动日期和适用条件，再告诉你这次能不能用。",
    ],
    [
      /套餐|包含|双人|几人|人份/,
      "套餐",
      "你们准备几个人来？我把对应的套餐清单逐项讲一下。",
    ],
    [/房型|大床|民宿/, "房型", "计划哪天入住？我帮你核对房型和当日房态。"],
    [
      /日落|看海|营位|海景|环境/,
      "环境",
      "我把镜头转向海边，让你看看现场的视角。",
    ],
    [/[?？吗呢]|如何|怎么/, "咨询", "我先确认一下具体情况，稍后回复你。"],
  ];
  const match = rules.find(([pattern]) => pattern.test(content));
  return match
    ? { intent: match[1], reply: match[2] }
    : { intent: "互动", reply: "谢谢你来直播间！还想看看营地的哪个角落？" };
}

export function parse(input: unknown, scope: Scope, captured?: ParticipantIds) {
  if (!input || typeof input !== "object") return;
  const e = input as Partial<DanmakuEvent>;
  if (
    e.roomId !== scope.roomId ||
    e.platform !== "douyin" ||
    typeof e.id !== "string" ||
    !e.id.trim() ||
    e.id.length > 160
  )
    return;
  if (
    typeof e.ts !== "number" ||
    !Number.isSafeInteger(e.ts) ||
    e.ts < 1e12 ||
    e.ts > 8640000000000000 ||
    (!scope.simulated && e.ts > Date.now() + 60000)
  )
    return;
  const base = {
    ...scope,
    source: scope.simulated ? "dyhub-replay" : "dyhub",
    event_id: e.id,
    timestamp: new Date(e.ts).toISOString(),
    received_at: new Date().toISOString(),
    timing: eventTiming(e.timing),
  };
  if (e.type === "chat") {
    if (typeof e.data?.content !== "string") return;
    const content = e.data.content.trim();
    if (
      content.length > 500 || content.includes("\0") ||
      (!captured && !/[\p{L}\p{N}]/u.test(content.replace(/\[[^\]]*\]/g, "")))
    )
      return;
    const nick = e.user?.nickname;
    const displayNickname = typeof nick === "string" && nick.trim() && nick.trim().length <= 64 ? nick.trim() : undefined;
    const flags = captured ? participantFlags(e.user, captured) : {};
    const boundRole = Boolean(e.user?.id && (flags.isAnchor ? captured?.hostUserId === e.user.id : flags.isSender && captured?.assistantUserId === e.user.id));
    const token = (e.user as { viewer?: unknown } | undefined)?.viewer;
    const identity =
      typeof token === "string" && /^[a-f0-9]{64}$/.test(token)
        ? token
        : e.user?.id;
    return {
      ...base,
      type: e.type,
      hostIdConfigured: !!captured?.hostUserId,
      assistantIdConfigured: !!captured?.assistantUserId,
      viewer:
        typeof identity === "string" &&
        /^(?:[1-9]\d{3,30}|[a-f0-9]{64})$/.test(identity)
          ? createHmac("sha256", viewerSalt)
              .update(
                scope.merchant_id + ":" + scope.session_id + ":" + identity,
              )
              .digest("hex")
          : undefined,
      displayNickname,
      avatarUrl: userAvatar(e.user),
      exactReplyBody: e.data.content === content,
      nickname: displayNickname ?? "观众",
      isAnchor: flags.isAnchor as boolean | undefined,
      isSender: flags.isSender as boolean | undefined,
      boundRole,
      content,
      ...suggest(content),
    };
  }
  if (e.type === "room") {
    const total = e.data?.total;
    if (typeof total !== "number" || !Number.isSafeInteger(total) || total < 0)
      return;
    return { ...base, type: e.type, online: total };
  }
  if (
    e.type === "roomStatus" &&
    typeof e.data?.status === "string" &&
    ["live", "connecting", "closed", "error", "stopped"].includes(e.data.status)
  ) {
    return { ...base, type: e.type, status: e.data.status };
  }
}
export type TideEvent = NonNullable<ReturnType<typeof parse>>;

export function pipeline(scope: Scope, sink: (event: TideEvent) => void, captured?: ParticipantIds) {
  const bus = new EventBus();
  const seen = new EventDeduplicator(10000);
  bus.subscribe(
    { roomId: scope.roomId, type: ["chat", "room", "roomStatus"] },
    (raw) => {
      const event = parse(raw, scope, captured);
      if (event && !seen.isDuplicate(event.event_id)) sink(event);
    },
  );
  return (input: unknown) => {
    if (input && typeof input === "object") bus.publish(input as DanmakuEvent);
  };
}

export function subscribe(
  scope: Scope,
  target: Source,
  sink: (event: TideEvent) => void,
  state: (status: string) => void,
  captured: ParticipantIds = {},
) {
  if (
    scope.simulated ||
    !scope.roomId ||
    !scope.session_id ||
    !scope.merchant_id ||
    (typeof target === "string" && !target.startsWith("/")) ||
    (typeof target === "number" &&
      (!Number.isInteger(target) || target < 1 || target > 65535))
  )
    throw Error("Invalid subscription");
  return listenRoom(target, scope.roomId, pipeline(scope, sink, captured), state);
}
