import { closingLines } from "@/lib/closing-lines";
import { displayText } from "@/lib/library";
import { useState } from "react";
import { Button } from "@/components/base/buttons/button";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@/components/base/segmented-control/segmented-control";
import {
  RiAddLine,
  RiArrowRightSLine,
  RiBookOpenLine,
  RiChatQuoteLine,
  RiCheckLine,
  RiCompass3Line,
  RiStore2Line,
  RiFileTextLine,
  RiSparklingLine,
  RiDownloadLine,
  RiEditLine,
  RiDeleteBinLine,
  RiLockLine,
  RiMapPinLine,
  RiSunLine,
  RiCustomerService2Line,
  RiMoneyCnyCircleLine,
  RiTimeLine,
  RiRestaurantLine,
  RiCarLine,
  RiInformationLine,
  RiChatSmile2Line,
  RiShoppingBag3Line,
} from "@remixicon/react";
import { type Item, type Workspace } from "@/lib/workspace";
import { libraryFor, libraries, type LibraryKey } from "@/lib/library";
import { LibraryDialog } from "./library-dialog";
import { LibraryQA } from "./library-qa";

const icons = {
  service: RiChatQuoteLine,
  village: RiCompass3Line,
  merchant: RiStore2Line,
};
function iconFor(title: string) {
  if (/口味/.test(title)) return RiRestaurantLine;
  if (/价格|报价/.test(title)) return RiMoneyCnyCircleLine;
  if (/订单/.test(title)) return RiShoppingBag3Line;
  if (/天气|观景/.test(title)) return RiSunLine;
  if (/进度|时间/.test(title)) return RiTimeLine;
  if (/问候/.test(title)) return RiChatSmile2Line;
  if (/停车/.test(title)) return RiCarLine;
  if (/地址|公厕/.test(title)) return RiMapPinLine;
  if (/介绍|村名/.test(title)) return RiInformationLine;
  if (/服务|反馈/.test(title)) return RiCustomerService2Line;
  return RiFileTextLine;
}
function ReferenceControls({ w }: { w: Workspace }) {
  const o = w.data.options;
  if (!o) return null;
  return (
    <section className="kb-options" aria-label="直播引用设置">
      <strong>直播引用</strong>
      {(
        [
          ["common", "荣山寮村公共库"],
          ["merchant", "本店知识库"],
          ["ai", "豆包实时副播"],
        ] as const
      ).map(([id, name]) => {
        const locked = id === "ai" && !w.data.allowed;
        return (
          <button
            type="button"
            role="switch"
            key={id}
            aria-label={name}
            aria-checked={o[id]}
            disabled={w.busy || locked}
            onClick={() => void w.act("configure", { ...o, [id]: !o[id] })}
            title={
              locked
                ? "仅绑定账号可用"
                : id === "ai"
                  ? "开启后，豆包会按调用量计费"
                  : undefined
            }
          >
            <i aria-hidden="true" />
            {name}
            {locked ? (
              <small>
                <RiLockLine size={13} />
                限绑定账号
              </small>
            ) : id === "ai" ? (
              <small>按量计费</small>
            ) : null}
          </button>
        );
      })}
      <div className="kb-unit">
        <span>口播价格单位</span>
        <SegmentedControl
          aria-label="口播价格单位"
          selectedKeys={[o.voiceUnit ?? "元"]}
          isDisabled={w.busy}
          onSelectionChange={(keys) => {
            const unit = Array.from(keys)[0];
            if (unit === "元" || unit === "米")
              void w.act("configure", { ...o, voiceUnit: unit });
          }}
        >
          {["元", "米"].map((unit) => (
            <SegmentedControlItem id={unit} key={unit}>
              {unit}
            </SegmentedControlItem>
          ))}
        </SegmentedControl>
      </div>
    </section>
  );
}
export function Library({ w }: { w: Workspace }) {
  const [active, pick] = useState<LibraryKey>("service");
  const [dialog, open] = useState<{ target: LibraryKey; item?: Item }>();
  const [qa, openQA] = useState(false);
  const [query, search] = useState("");
  const [saved, notify] = useState("");
  const [deleting, ask] = useState("");
  const base = {
    service: [
      ...Object.entries(w.data.servicePolicy ?? {}),
      ...closingLines.map(({ title, text }) => ["直播结束话术 · " + title, text] as const),
    ],
    village: Object.entries(w.data.village ?? {}),
    merchant: [],
  };
  const items = (key: LibraryKey) =>
    [
      ...w.data.items,
      ...(w.data.simulationItems ?? []),
      ...(w.data.pendingItems ?? []),
    ]
      .sort((a, b) =>
        String(b.updated ?? "").localeCompare(String(a.updated ?? "")),
      )
      .filter((x) => libraryFor(x.category) === key);
  const mine = items(active);
  const matches = (...values: (string | undefined | null)[]) =>
    values.join(" ").toLowerCase().includes(query.trim().toLowerCase());
  const found = mine.filter((x) =>
    matches(
      x.name,
      x.detail,
      x.category,
      x.price,
      x.simulated ? "模拟测试" : x.pending ? "待补有效期" : "",
    ),
  );
  const builtins = base[active].filter(([name, detail]) =>
    matches(name, detail),
  );
  const version = {
    service: w.data.policyVersion?.match(/v[\d.]+/)?.[0],
    village: w.data.villageVersion?.match(/\d{4}-\d\d-\d\d/)?.[0],
    merchant: undefined,
  };
  const labels = {
    service: "服务话术",
    village: "公共资料",
    merchant: "本店资料",
  };
  const start = (item?: Item) => {
    ask("");
    notify("");
    open({ target: active, item });
  };
  return (
    <section className="kb" aria-label="商家知识库">
      <header className="kb-top">
        <div>
          <h1>商家知识库</h1>
          <p>管理直播中使用的服务话术、荣山寮资料和本店信息。</p>
        </div>
        <div className="kb-top-actions">
        <Button variant="secondary" leadingIcon={RiChatSmile2Line} disabled={!w.data.workspace} onClick={() => openQA(true)}>知识库问答</Button>
        <Button
          leadingIcon={RiAddLine}
          disabled={!w.data.workspace}
          onClick={() => start()}
        >
          新增资料
        </Button>
        </div>
      </header>
      <ReferenceControls w={w} />
      <SegmentedControl
        aria-label="选择知识库"
        variant="plain"
        className="kb-choices"
        selectedKeys={[active]}
        onSelectionChange={(keys) => {
          const key = Array.from(keys)[0] as LibraryKey;
          if (key && libraries[key]) {
            pick(key);
            search("");
            notify("");
            ask("");
          }
        }}
      >
        {(Object.keys(libraries) as LibraryKey[]).map((key) => {
          const Icon = icons[key],
            n = items(key).length;
          return (
            <SegmentedControlItem className="kb-choice" id={key} key={key}>
              <span className="kb-symbol">
                <Icon size={25} />
              </span>
              <span className="kb-choice-name">
                <b>{libraries[key]}</b>
                <small>
                  {base[key].length + n} 条{key === "service" ? "话术" : "资料"}
                  {version[key] ? "　·　" + version[key] : ""}
                </small>
              </span>
              <span className="kb-indicator">
                {active === key ? (
                  <RiCheckLine size={17} />
                ) : (
                  <RiArrowRightSLine size={19} />
                )}
              </span>
            </SegmentedControlItem>
          );
        })}
      </SegmentedControl>
      {saved && (
        <div className="kb-saved" role="status">
          <RiCheckLine size={19} />
          {saved}
          <button onClick={() => notify("")}>知道了</button>
        </div>
      )}
      <section className="kb-sheet" aria-label={libraries[active]}>
        <div className="kb-section-head">
          <h2>
            {labels[active]}
            <small>{mine.length + base[active].length}</small>
          </h2>
          <span>
            {active === "merchant"
              ? "仅当前工作区可见"
              : "内置内容只读，新增内容仅本工作区可见"}
          </span>
        </div>
        {!w.data.workspace ? (
          <p role="status" className="kb-empty">
            正在读取工作区…
          </p>
        ) : (
          <>
            {(mine.length > 0 || base[active].length > 0) && (
              <div className="kb-filter">
                <input
                  type="search"
                  aria-label="搜索当前知识库"
                  placeholder="搜索标题、正文或类别"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                {query.trim() && (
                  <span role="status">
                    找到 {found.length + builtins.length} 条
                  </span>
                )}
              </div>
            )}
            {query.trim() && !found.length && !builtins.length && (
              <div className="kb-empty">
                没有找到相关资料。
                <Button variant="ghost" onClick={() => search("")}>
                  清空搜索
                </Button>
              </div>
            )}
            {found.map((item) => (
              <article className="kb-entry" key={item.id}>
                <h3>
                  <RiBookOpenLine size={19} />
                  <span>{item.name}</span>
                </h3>
                <div>
                  <div className="kb-meta">
                    <span>
                      {active === "merchant" ? item.category : "本工作区"}
                    </span>
                    {item.pending && (
                      <span className="kb-sample-label">
                        待补有效期 · 暂停引用
                      </span>
                    )}
                    {item.simulated && (
                      <span className="kb-sample-label">模拟测试</span>
                    )}
                    {item.spec?.link && <span>{item.spec.link} 号链接</span>}
                    {item.price && <b>¥{Number(item.price)}</b>}
                    {item.expiry && (
                      <span>
                        {item.valid
                          ? "有效期至 " + item.expiry
                          : "已过期 · 暂停引用"}
                      </span>
                    )}
                  </div>
                  <p>{displayText(item)}</p>
                </div>
                <div className="kb-actions">
                  {deleting === item.id ? (
                    <>
                      <span>移除这条资料？</span>
                      <Button
                        variant="secondary"
                        size="small"
                        onClick={() => ask("")}
                      >
                        取消
                      </Button>
                      <Button
                        size="small"
                        disabled={w.busy}
                        onClick={async () => {
                          if (await w.act("remove", { id: item.id })) {
                            ask("");
                            notify("已移除该条资料。");
                          }
                        }}
                      >
                        确认移除
                      </Button>
                    </>
                  ) : (
                    <>
                      {item.mime && (
                        <Button
                          size="small"
                          variant="ghost"
                          onClick={() => void w.act("file", { id: item.id })}
                          leadingIcon={RiDownloadLine}
                        >
                          附件
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="small"
                        leadingIcon={RiEditLine}
                        onClick={() => start(item)}
                      >
                        编辑
                      </Button>
                      <Button
                        variant="ghost"
                        size="small"
                        iconOnly
                        leadingIcon={RiDeleteBinLine}
                        aria-label={"移除" + item.name}
                        onClick={() => ask(item.id)}
                      />
                    </>
                  )}
                </div>
              </article>
            ))}
            {builtins.map(([name, detail]) => {
              const Icon = iconFor(name);
              return (
                <article className="kb-entry" key={name}>
                  <h3>
                    <Icon size={19} />
                    {name}
                  </h3>
                  <p>{detail}</p>
                </article>
              );
            })}
            {!mine.length && !base[active].length && (
              <div className="kb-empty">
                <RiSparklingLine size={30} />
                <h3>还没有本店资料</h3>
                <p>
                  粘贴菜单、套餐说明或营业时间，整理后直接入库，随时可以编辑。
                </p>
                <Button
                  variant="secondary"
                  leadingIcon={RiAddLine}
                  onClick={() => start()}
                >
                  新增本店资料
                </Button>
              </div>
            )}
          </>
        )}
      </section>
      {qa && <LibraryQA workspace={w.data.workspace} target={active} close={() => openQA(false)} />}
      {dialog && (
        <LibraryDialog
          {...dialog}
          w={w}
          close={() => open(undefined)}
          saved={(n, method, merged) => {
            search("");
            notify(
              dialog.item
                ? "已更新资料。"
                : !n
                  ? method +
                    "整理完成，" +
                    merged +
                    " 条资料已存在，无需重复添加。"
                  : method +
                    "整理完成，已新增 " +
                    n +
                    " 条至「" +
                    libraries[dialog.target] +
                    "」。" +
                    (merged ? "已跳过 " + merged + " 条重复资料。" : ""),
            );
            open(undefined);
          }}
        />
      )}
    </section>
  );
}
