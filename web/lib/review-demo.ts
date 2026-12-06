import type { NextPlan } from "./workspace";

export const demoTitle = "阿富哥椰奶鸡（荣山寮店）";
export const demoStart = "2026-12-05T17:50:00+08:00";
export const demoLength = 720;

export const chapters = [
  { at: 0, title: "开场与导航" },
  { at: 155, title: "开锅与套餐对比" },
  { at: 345, title: "到店与团购答疑" },
  { at: 540, title: "日落与鱼市" },
];

type Event =
  | { at: number; kind: "host" | "action"; text: string }
  | {
      at: number;
      kind: "chat";
      name: string;
      text: string;
      question?: { topic: string; answerAt?: number; deferred?: boolean };
    };

export const events: Event[] = [
  { at: 9, kind: "host", text: "刚进来的朋友晚上好，我们在海口荣山寮。这个锅还在等它开，等下给你们看一下汤是什么颜色。" },
  { at: 22, kind: "chat", name: "海口阿禾", text: "听得到，锅看得也清楚" },
  { at: 44, kind: "chat", name: "椰城小满", text: "导航搜啥呀？我搜出来两家", question: { topic: "交通与营业", answerAt: 67 } },
  { at: 52, kind: "chat", name: "白沙门散步", text: "开车过来停村里哪儿", question: { topic: "交通与营业", answerAt: 88 } },
  { at: 67, kind: "host", text: "搜店名的时候加上‘荣山寮店’。我们这家是西秀镇荣山寮村 007 号。" },
  { at: 88, kind: "host", text: "那个开车的朋友，高德可以搜‘荣山寮村第 4 停车场’，进村以后跟当天指引走，停车收费看现场牌子。" },
  { at: 112, kind: "chat", name: "咸柠七", text: "明天下午三点过去能吃吗", question: { topic: "交通与营业", answerAt: 130 } },
  { at: 130, kind: "host", text: "三点赶不上那顿哈。平时午市到两点，晚市五点开始。可以先去村里转转，再回来吃。" },
  { at: 155, kind: "action", text: "镜头切到锅边，讲解卡切到 1 号双人尝鲜餐。" },
  { at: 167, kind: "host", text: "我把勺子举近一点，你们看，是奶白色的。这个椰香浓，是老椰肉榨出来的椰浆。鸡先煮熟，再舀一口汤试试。" },
  { at: 188, kind: "chat", name: "想吃芋头饭", text: "两个人一号够不够？有饭没", question: { topic: "套餐与锅底", answerAt: 207 } },
  { at: 195, kind: "chat", name: "蓝色拖鞋", text: "等等，两个168什么区别", question: { topic: "套餐与锅底", answerAt: 229 } },
  { at: 207, kind: "host", text: "两位先看 1 号，168，是半只文昌鸡。有松阪猪肉、墨鱼丸这些配菜，也有芋头饭。" },
  { at: 229, kind: "host", text: "对，另一个 168 是 7 号盐焗鸡，配菜心、鱼饼和白米饭。想涮火锅的拍前看清楚，椰奶鸡是 1 号。" },
  { at: 234, kind: "chat", name: "椰林晚饭", text: "一家三口带小孩，1号够吗？", question: { topic: "套餐与锅底", answerAt: 242 } },
  { at: 242, kind: "host", text: "椰林晚饭，你们是两大一小对吧？1 号是半只鸡的双人餐。想点一整只就看 2 号或 3 号，饭量和汤底口味一起考虑。" },
  { at: 254, kind: "chat", name: "晚饭吃啥", text: "我们四个人，2和3差在哪，家里人怕腻", question: { topic: "套餐与锅底", answerAt: 276 } },
  { at: 262, kind: "chat", name: "蓝色拖鞋", text: "2号是一整只吗", question: { topic: "套餐与锅底", answerAt: 276 } },
  { at: 264, kind: "chat", name: "椰林晚饭", text: "那孩子怕腻，选哪个锅？", question: { topic: "套餐与锅底", answerAt: 276 } },
  { at: 271, kind: "action", text: "并排展示 2 号椰奶鸡和 3 号椰子鸡的商品卡。" },
  { at: 276, kind: "host", text: "2 号、3 号都给一整只鸡。2 号 268，椰奶味浓，配的是芋头饭。你们家想喝清一点就看 3 号，258，椰子汤底清甜，配白米饭。" },
  { at: 289, kind: "chat", name: "晚饭吃啥", text: "懂了 我妈应该选3" },
  { at: 294, kind: "chat", name: "山海之间", text: "两个都写168，刚才没讲清楚，差点选错了", question: { topic: "负面反馈", answerAt: 305 } },
  { at: 305, kind: "host", text: "刚才我说得太快了。看这里，两张卡都是 168 元，1 号是可以涮的椰奶鸡火锅，7 号是盐焗鸡。拍之前先看商品名。" },
  { at: 307, kind: "chat", name: "青椰不加糖", text: "1号可以换斑斓锅底吗要补钱吗", question: { topic: "套餐与锅底", answerAt: 328, deferred: true } },
  { at: 328, kind: "host", text: "店里有斑斓口味。1 号能不能换、要不要补钱，我现在没核到这张券的说明，先看链接里列的锅底选项。" },
  { at: 356, kind: "chat", name: "椰城小满", text: "周日可以直接去？要打电话不", question: { topic: "到店与核销", answerAt: 378 } },
  { at: 368, kind: "chat", name: "小吴带娃出门", text: "今晚靠海的桌还能留吗", question: { topic: "到店与核销", answerAt: 404, deferred: true } },
  { at: 378, kind: "host", text: "资料写的是全周可用、免预约。不过周日饭点也可能要排队。要订包厢或者人多，先问一下店里。" },
  { at: 404, kind: "host", text: "靠海的桌我这边看不到实时余位，想要这个位置，先联系门店确认一下。" },
  { at: 419, kind: "chat", name: "干饭三人组", text: "一桌能用两张吗 能加鱼饼吗", question: { topic: "到店与核销", answerAt: 444 } },
  { at: 444, kind: "host", text: "套餐券一桌一张，想加一份鱼饼就看 9 号，26 块。5、6、7 号已经有鱼饼，可以先看你买的是哪一档。" },
  { at: 472, kind: "chat", name: "鱼饼要趁热", text: "12块那份生蚝有几个呀", question: { topic: "套餐与锅底" } },
  { at: 498, kind: "host", text: "锅边这个是小青柠，挤一点，加沙姜和酱油。我平时就这么蘸，先喝汤再蘸，不然第一口只剩蘸料味了。" },
  { at: 540, kind: "action", text: "镜头从餐桌切向海边，开始回答看日落和鱼市的问题。" },
  { at: 550, kind: "chat", name: "追光小孟", text: "今天太阳几点下去？我才到村口", question: { topic: "日落与鱼市", answerAt: 573 } },
  { at: 558, kind: "chat", name: "海口阿禾", text: "看完日落还赶得上鱼市吗", question: { topic: "日落与鱼市", answerAt: 607, deferred: true } },
  { at: 573, kind: "host", text: "今天是 12 月 5 日，资料估算六点左右日落。能不能看到太阳下去，还得看西边那片云。已经到村里的，找允许通行、面海无遮挡的位置就行。" },
  { at: 607, kind: "host", text: "鱼市那位朋友等一下，今天的靠岸时间我没核实。鱼市跟着船走，专程来买鱼的话，先看看村里最新通知。" },
  { at: 636, kind: "chat", name: "周末看海", text: "懂了 先去看海，鱼市等通知" },
  { at: 683, kind: "host", text: "要来吃晚饭的，导航带上‘荣山寮店’。今天先到这儿，想吃浓一点的记住是椰奶鸡，清一点的看椰子鸡。" },
];

export const chapterAt = (seconds: number) =>
  chapters.findLastIndex((chapter) => chapter.at <= seconds);

const clock = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Shanghai",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export const clockAt = (seconds: number) => clock.format(Date.parse(demoStart) + seconds * 1000);

export const points = [38, 51, 63, 70, 83, 79, 102, 119, 134, 168, 148, 137, 143,
  132, 115, 101, 95, 87, 93, 108, 121, 110, 103, 93, 81].map((online, i) => ({
  minute: i,
  time: clockAt(i * 30).slice(0, 5),
  online,
  stage: chapterAt(i * 30),
}));

export const demoPlan: NextPlan = {
  source: { id: "", title: demoTitle, mode: "demo", room: "", started: demoStart },
  title: demoTitle + " · 先讲清两种汤底",
  opening: "欢迎来到荣山寮。四个人一起吃的朋友，想喝浓一点的椰奶汤，还是清甜一点的椰子汤？",
  test: "讲 2、3 号时同时展示汤底、价格和主食，对比两场同长度窗口的重复追问次数。",
  check: "开播前核对 1 号可选锅底和 8 号每份只数。介绍鱼市前核对村里当日靠岸预告。",
};
