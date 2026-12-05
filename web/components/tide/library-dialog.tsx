import { useEffect, useRef, useState } from "react";
import {
  RiArrowLeftLine,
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
  saved: (n: number) => void;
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
  const [engine, mark] = useState("");
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLTextAreaElement>(null);
  const stopped = useRef(false),
    job = useRef(""),
    serial = useRef(0);
  const request = useRef(crypto.randomUUID());
  const workspace = w.data.workspace;
  const editing = !!item;
  const preview = !!drafts.length;
  const count = drafts.filter((x) => x.selected).length;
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
    if (preview)
      dialog.current
        ?.querySelector<HTMLInputElement>(".kb-title-input")
        ?.focus();
    else input.current?.focus();
  }, [preview]);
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
    if (busy || !raw.trim()) return;
    warn("");
    setBusy(true);
    const seq = ++serial.current;
    const active = () => !stopped.current && serial.current === seq;
    try {
      const parts = splitText(raw);
      let sections = localSections(parts);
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
              ? "豆包调用结果不确定，未自动重试。可切换本地整理。"
              : "豆包未能完成整理，原文已保留。可切换本地整理。",
          );
        sections = task.sections;
      }
      if (active()) {
        show(assemble(parts, sections, target));
        mark(useAI ? "豆包 AI 整理" : "本地分段整理");
        request.current = crypto.randomUUID();
      }
    } catch (e) {
      if (active())
        warn(e instanceof Error ? e.message : "整理失败，原文已保留。");
    } finally {
      if (active()) setBusy(false);
    }
  }
  async function store() {
    const rows = drafts.filter((x) => x.selected);
    if (!rows.length || saving) return;
    const seen = new Set<string>();
    for (const [i, row] of drafts.entries()) {
      if (!row.selected) continue;
      let error = "";
      if (!row.name.trim() || !row.detail.trim()) error = "请补充标题和正文。";
      if (
        target === "merchant" &&
        (row.price || row.category === "优惠") &&
        !row.expiry &&
        !(item?.spec?.provisional && row.category !== "优惠")
      )
        error = "请核实报价或优惠的有效期。";
      if (
        row.link &&
        (seen.has(row.link) ||
          w.data.items.some(
            (x) => x.id !== row.id && x.spec?.link === Number(row.link),
          ))
      )
        error = "该链接编号已使用，请核对。";
      if (row.link) seen.add(row.link);
      if (error) {
        warn("第 " + (i + 1) + " 条 · " + error);
        dialog.current
          ?.querySelectorAll(".kb-review-row")
          [i]?.scrollIntoView({ block: "nearest" });
        return;
      }
    }
    setSaving(true);
    warn("");
    const ok = await w.act("librarySave", {
      workspace,
      target,
      request: request.current,
      rows,
    });
    if (stopped.current) return;
    setSaving(false);
    if (ok) {
      dialog.current?.close();
      saved(rows.length);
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
          {preview ? (
            <RiFileTextLine size={23} />
          ) : (
            <RiSparklingLine size={23} />
          )}
        </span>
        <div>
          <h2 id="kb-modal-title">
            {editing ? "编辑资料" : preview ? "确认整理结果" : "新增资料"}
          </h2>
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
      <div className="kb-dialog-body">
        {!preview ? (
          <>
            <div className="kb-label">
              <label htmlFor="kb-source">资料原文</label>
              <span>{raw.length.toLocaleString("en-US")} / 12,000</span>
            </div>
            <textarea
              id="kb-source"
              ref={input}
              value={raw}
              readOnly={busy}
              aria-invalid={raw.length > 12000}
              onChange={(e) => {
                type(e.target.value);
                warn("");
              }}
              placeholder={samples[target]}
            />
            <div className="kb-hint">
              {cloud
                ? "点击「豆包 AI 整理」会将文本发送至豆包并按量计费。请移除敏感信息。"
                : "当前工作区尚未绑定豆包。可先在本机按主题分段、提取标题，不调用模型。"}
            </div>
            {busy && (
              <div role="status" className="kb-processing">
                <RiLoader4Line size={18} />
                正在整理标题和内容，请稍候…
              </div>
            )}
          </>
        ) : (
          <>
            {!editing && (
              <div className="kb-label">
                <strong>
                  {engine} · 共 {drafts.length} 条
                </strong>
                <span>已选 {count} 条</span>
              </div>
            )}
            {!editing && (
              <p className="kb-hint">
                请核对标题和原文。取消勾选的内容不会入库。
              </p>
            )}
            {drafts.map((row, i) => (
              <fieldset key={i} className="kb-review-row" disabled={saving}>
                <div className="kb-label">
                  {!editing ? (
                    <label>
                      <input
                        type="checkbox"
                        checked={row.selected}
                        onChange={(e) =>
                          update(i, { selected: e.target.checked })
                        }
                      />
                      第 {i + 1} 条
                    </label>
                  ) : (
                    <b>标题</b>
                  )}
                  <small>{row.detail.length} / 1,000</small>
                </div>
                <input
                  aria-label={"第 " + (i + 1) + " 条标题"}
                  className="kb-title-input"
                  value={row.name}
                  maxLength={60}
                  disabled={!row.selected}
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
                  disabled={!row.selected}
                  onChange={(e) => update(i, { detail: e.target.value })}
                />
                {target === "merchant" && row.selected && (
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
                    {["商品", "套餐"].includes(row.category) && (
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
                    <label>
                      价格（元）
                      <input
                        value={row.price}
                        inputMode="decimal"
                        placeholder="选填"
                        maxLength={11}
                        onChange={(e) => update(i, { price: e.target.value })}
                      />
                    </label>
                    <label>
                      有效期至
                      <input
                        type="date"
                        value={row.expiry}
                        onChange={(e) => update(i, { expiry: e.target.value })}
                      />
                    </label>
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
        {preview && !editing ? (
          <Button
            variant="ghost"
            leadingIcon={RiArrowLeftLine}
            disabled={saving}
            onClick={() => {
              show([]);
              warn("");
            }}
          >
            返回原文
          </Button>
        ) : (
          <Button variant="ghost" disabled={saving} onClick={leave}>
            取消
          </Button>
        )}
        {preview ? (
          <Button
            leadingIcon={RiCheckLine}
            disabled={!count || saving || w.busy}
            onClick={() => void store()}
          >
            {saving
              ? "保存中…"
              : editing
                ? "保存修改"
                : "确认入库（" + count + "）"}
          </Button>
        ) : busy ? (
          <Button
            variant="secondary"
            onClick={() => {
              cancel();
              setBusy(false);
              warn("已停止等待。已提交的请求可能产生用量。");
            }}
          >
            停止整理
          </Button>
        ) : (
          <>
            {cloud && (
              <Button
                variant="secondary"
                disabled={!raw.trim() || raw.length > 12000}
                onClick={() => void organize(false)}
              >
                本地整理
              </Button>
            )}
            <Button
              leadingIcon={RiSparklingLine}
              disabled={!raw.trim() || raw.length > 12000}
              onClick={() => void organize(cloud)}
            >
              {cloud ? "豆包 AI 整理" : "本地整理"}
            </Button>
          </>
        )}
      </footer>
    </dialog>
  );
}
