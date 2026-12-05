import { useEffect, useRef, useState } from "react";
import {
  RiCheckLine,
  RiCloseLine,
  RiSparklingLine,
  RiFileTextLine,
  RiLoader4Line,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { api, type Item, type Workspace } from "@/lib/workspace";
import {
  assemble,
  isSampleText,
  uniqueDrafts,
  categories,
  fromItem,
  libraries,
  localSections,
  splitText,
  type Draft,
  type DraftJob,
  type LibraryKey,
} from "@/lib/library";

type Props = {
  target: LibraryKey;
  w: Workspace;
  item?: Item;
  close: () => void;
  saved: (n: number, method: string, merged: number) => void;
};
const samples = {
  service:
    "例如，客人问周末要不要预约时，先说明周末可用，再解释预约规则。遇到订单问题，请引导客人从订单页联系平台客服。",
  village:
    "例如，粘贴荣山寮村的交通指南、停车指引、鱼市介绍和日落观赏建议。不同主题可以分行写。",
  merchant:
    "例如，粘贴多条商品介绍、套餐内容、价格和有效期，或直接输入门店地址、营业时间与使用规则。",
};
export function LibraryDialog({ target, w, item, close, saved }: Props) {
  const [raw, type] = useState("");
  const [drafts, show] = useState<Draft[]>(() =>
    item ? [fromItem(item)] : [],
  );
  const [error, warn] = useState("");
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const gate = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLTextAreaElement>(null);
  const stopped = useRef(false),
    job = useRef(""),
    serial = useRef(0);
  const request = useRef(crypto.randomUUID());
  const workspace = w.data.workspace;
  const editing = !!item;

  const simulated = !!item?.simulated || (!item && isSampleText(raw));
  const cloud = !!w.data.allowed;
  function cancel() {
    serial.current++;
    const id = job.current;
    job.current = "";
    if (id) void api("libraryCancel", { workspace, job: id }).catch(() => {});
  }
  useEffect(() => {
    const node = dialog.current!;
    stopped.current = false;
    node.showModal();
    return () => {
      stopped.current = true;
      cancel();
      node.close();
    };
  }, []);
  useEffect(() => {
    if (editing)
      dialog.current
        ?.querySelector<HTMLInputElement>(".kb-title-input")
        ?.focus();
    else input.current?.focus();
  }, [editing]);
  function leave() {
    if (saving) return;
    cancel();
    dialog.current?.close();
    close();
  }
  function update(index: number, patch: Partial<Draft>) {
    warn("");
    request.current = crypto.randomUUID();
    show((previous) =>
      previous.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  }
  async function organize(useAI: boolean) {
    if (gate.current || busy || saving || !raw.trim()) return;
    gate.current = true;
    warn("");
    setBusy(true);
    const seq = ++serial.current;
    const active = () => !stopped.current && serial.current === seq;
    try {
      const parts = splitText(raw);
      let sections: DraftJob["sections"];
      if (useAI) {
        const response = await api("libraryDraft", {
          workspace,
          target,
          parts,
          consent: true,
        });
        let task: DraftJob = await response.json();
        if (!active()) {
          if (task.id)
            void api("libraryCancel", { workspace, job: task.id }).catch(
              () => {},
            );
          return;
        }
        job.current = task.id;
        const end = Date.now() + 100000;
        while (task.state === "queued" || task.state === "running") {
          if (Date.now() > end)
            throw Error("等待超时，调用结果待核对。可使用本地整理。");
          await new Promise((resolve) => setTimeout(resolve, 1200));
          if (!active()) return;
          task = await (
            await api("libraryStatus", { workspace, job: task.id })
          ).json();
          if (!active()) return;
        }
        job.current = "";
        if (task.state !== "ready" || !task.sections || task.target !== target)
          throw Error(
            task.state === "unknown"
              ? "豆包调用结果不确定，未自动重试，未入库。可切换本地整理。"
              : "豆包未能完成整理，原文已保留。可切换本地整理。",
          );
        sections = task.sections;
      }
      if (active()) {
        const organized = uniqueDrafts(
          assemble(parts, sections ?? localSections(parts), target, useAI),
        );
        if (organized.items.length > 50)
          throw Error(
            "共整理出 " +
              organized.items.length +
              " 条，请分批导入，每批最多 50 条。",
          );
        await store(
          organized.items,
          useAI ? "豆包 AI" : "本地规则",
          organized.merged,
        );
      }
    } catch (e) {
      if (active())
        warn(e instanceof Error ? e.message : "整理失败，原文已保留。");
    } finally {
      if (active()) {
        setBusy(false);
        gate.current = false;
      }
    }
  }
  async function store(rows: Draft[], method: string, merged = 0) {
    if (!rows.length || saving) return;
    if (editing && (!rows[0].name.trim() || !rows[0].detail.trim())) {
      warn("请填写资料标题与正文。");
      return;
    }
    const previous = [
      ...w.data.items,
      ...(w.data.simulationItems ?? []),
      ...(w.data.pendingItems ?? []),
    ];
    if (!editing) {
      const fresh = rows.filter(
        (r) =>
          !previous.some(
            (x) =>
              !!x.simulated === simulated &&
              x.detail.trim() === r.detail.trim() &&
              (target === "merchant"
                ? x.category === r.category
                : x.category ===
                  (target === "service" ? "服务话术" : "村庄资料")) &&
              (x.expiry ?? "") === (simulated ? "" : r.expiry) &&
              Number(x.price ?? 0) === Number(r.price || 0) &&
              (simulated || (x.spec?.link ?? 0) === Number(r.link || 0)),
          ),
      );
      merged += rows.length - fresh.length;
      rows = fresh;
      if (!rows.length) {
        dialog.current?.close();
        saved(0, method, merged);
        return;
      }
    }
    setSaving(true);
    warn("");
    const ok = await w.act("librarySave", {
      workspace,
      target,
      simulated,
      autoImport: !editing,
      request: request.current,
      rows,
    });
    if (stopped.current) return;
    setSaving(false);
    if (ok) {
      dialog.current?.close();
      saved(rows.length, method, merged);
    } else warn("保存未完成，请检查资料和工作区状态。");
  }
  return (
    <dialog
      className="kb-dialog"
      ref={dialog}
      aria-labelledby="kb-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
    >
      <div className="kb-dialog-head">
        <span className="kb-symbol">
          {editing ? (
            <RiFileTextLine size={23} />
          ) : (
            <RiSparklingLine size={23} />
          )}
        </span>
        <div>
          <h2 id="kb-modal-title">{editing ? "编辑资料" : "新增资料"}</h2>
          <p>
            保存至 <b>{libraries[target]}</b>
          </p>
        </div>
        <Button
          variant="ghost"
          iconOnly
          leadingIcon={RiCloseLine}
          aria-label="关闭"
          disabled={saving}
          onClick={leave}
        />
      </div>
      {simulated && (
        <div role="status" className="kb-sample-note">
          <strong>模拟测试资料</strong>
          会标为模拟测试，不参与正式直播和自动回复。
        </div>
      )}
      <div className="kb-dialog-body">
        {!editing ? (
          <>
            <div className="kb-label">
              <label htmlFor="kb-source">资料原文</label>
              <span>{raw.length.toLocaleString("en-US")} / 12,000</span>
            </div>
            <textarea
              id="kb-source"
              ref={input}
              value={raw}
              readOnly={busy || saving}
              aria-invalid={raw.length > 12000}
              onChange={(e) => {
                type(e.target.value);
                request.current = crypto.randomUUID();
                warn("");
              }}
              placeholder={samples[target]}
            />
            <div className="kb-hint">
              {cloud
                ? "使用豆包整理后直接入库，按量计费。请先移除敏感信息。"
                : "当前工作区未绑定豆包，将按本地规则整理并直接入库。"}
            </div>
            {busy && (
              <div role="status" className="kb-processing">
                <RiLoader4Line size={18} />
                {saving ? "正在保存资料…" : "正在整理资料…"}
              </div>
            )}
          </>
        ) : (
          <>
            {item?.pending && (
              <p className="kb-hint">
                这条资料缺少报价有效期，补充后才能用于直播。
              </p>
            )}
            {drafts.map((row, i) => (
              <fieldset key={i} className="kb-review-row" disabled={saving}>
                <div className="kb-label">
                  <b>标题</b>
                  <small>{row.detail.length} / 1,000</small>
                </div>
                <input
                  aria-label={"第 " + (i + 1) + " 条标题"}
                  className="kb-title-input"
                  value={row.name}
                  maxLength={60}

                  onChange={(e) => update(i, { name: e.target.value })}
                />
                <textarea
                  aria-label={"第 " + (i + 1) + " 条内容"}
                  rows={Math.min(
                    8,
                    Math.max(3, row.detail.split("\n").length + 1),
                  )}
                  maxLength={1000}
                  value={row.detail}

                  onChange={(e) => update(i, { detail: e.target.value })}
                />
                {target === "merchant" && (
                  <div className="kb-data">
                    <label>
                      类别
                      <select
                        value={row.category}
                        onChange={(e) =>
                          update(i, {
                            category: e.target.value,
                            link: ["商品", "套餐"].includes(e.target.value)
                              ? row.link
                              : "",
                          })
                        }
                      >
                        {categories.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </select>
                    </label>
                    {!simulated && ["商品", "套餐"].includes(row.category) && (
                      <label>
                        链接编号
                        <input
                          value={row.link}
                          inputMode="numeric"
                          maxLength={3}
                          placeholder="选填"
                          onChange={(e) => update(i, { link: e.target.value })}
                        />
                      </label>
                    )}
                    {(["商品", "套餐", "房型", "优惠"].includes(row.category) ||
                      !!row.price) && (
                      <label>
                        {simulated ? "模拟直播价（元）" : "价格（元）"}
                        <input
                          value={row.price}
                          inputMode="decimal"
                          placeholder="选填"
                          maxLength={11}
                          onChange={(e) => update(i, { price: e.target.value })}
                        />
                      </label>
                    )}
                    {!simulated &&
                      (item?.pending ||
                        ["商品", "套餐", "房型", "优惠"].includes(
                          row.category,
                        ) ||
                        !!row.price ||
                        !!row.expiry) && (
                        <label>
                          报价有效期至
                          <input
                            type="date"
                            value={row.expiry}
                            onChange={(e) =>
                              update(i, { expiry: e.target.value })
                            }
                          />
                        </label>
                      )}
                  </div>
                )}
              </fieldset>
            ))}
          </>
        )}
      </div>
      {(error || raw.length > 12000) && (
        <p role="alert" className="kb-error">
          {raw.length > 12000
            ? "超过 12,000 字，请分批粘贴。"
            : error +
              (error.startsWith("保存") && w.error ? " " + w.error : "")}
        </p>
      )}
      <footer className="kb-footer">
        <Button variant="ghost" disabled={saving} onClick={leave}>
          {busy && !saving ? "停止整理" : "取消"}
        </Button>
        {editing ? (
          <Button
            leadingIcon={RiCheckLine}
            disabled={saving || w.busy}
            onClick={() => void store(drafts, "编辑")}
          >
            {saving ? "保存中…" : "保存修改"}
          </Button>
        ) : (
          <>
            {cloud && !busy && (
              <Button
                variant="secondary"
                disabled={!raw.trim() || raw.length > 12000}
                onClick={() => void organize(false)}
              >
                本地整理入库
              </Button>
            )}
            <Button
              leadingIcon={RiSparklingLine}
              disabled={busy || saving || !raw.trim() || raw.length > 12000}
              onClick={() => void organize(cloud)}
            >
              {saving
                ? "正在入库…"
                : busy
                  ? "正在整理…"
                  : cloud
                    ? "豆包整理并入库"
                    : "本地整理并入库"}
            </Button>
          </>
        )}
      </footer>
    </dialog>
  );
}
