import { useState } from "react";
import { Button } from "@/components/base/buttons/button";
import { RiBookOpenLine, RiAddLine, RiFileList3Line } from "@remixicon/react";
import { type Workspace, type Item, date } from "@/lib/workspace";

function readFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}
export function Library({ w }: { w: Workspace }) {
  const [editing, edit] = useState<Item>();
  const [query, search] = useState("");
  const [saved, notify] = useState("");
  const [revision, reset] = useState(0);
  const items = w.data.items.filter((x) =>
    (x.name + x.category + x.detail).includes(query.trim()),
  );
  function clear() {
    edit(undefined);
    reset((i) => i + 1);
  }
  return (
    <>
      <div className="heading">
        <h1>商家知识库</h1>
        <span>{w.data.items.length} 条资料</span>
        <Button
          className="ml-auto"
          variant="secondary"
          leadingIcon={RiAddLine}
          onClick={() => {
            clear();
            notify("");
          }}
        >
          新增资料
        </Button>
      </div>
      <div className="manager">
        <section className="panel">
          <h2>
            <RiBookOpenLine />
            {editing ? "编辑资料" : "新增商家资料"}
          </h2>
          <form
            className="stack"
            key={editing?.id ?? revision}
            onSubmit={async (e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const file = data.get("media") as File;
              if (file.size > 5 * 1024 * 1024) {
                w.fail("单份素材最大 5 MB");
                return;
              }
              data.delete("media");
              try {
                const ok = await w.act("save", {
                  ...Object.fromEntries(data),
                  id: editing?.id,
                  file: file.size ? await readFile(file) : null,
                  removeFile: data.has("removeFile"),
                });
                if (ok) {
                  clear();
                  notify("已保存，新咨询将使用最新资料。");
                  search("");
                }
              } catch {
                w.fail("素材读取失败，请重新选择");
              }
            }}
          >
            <div className="fields">
              <label>
                类别
                <select
                  name="category"
                  defaultValue={editing?.category ?? "套餐"}
                >
                  {[
                    "商品",
                    "套餐",
                    "房型",
                    "预约规则",
                    "停车交通",
                    "环境",
                    "优惠",
                    "其他",
                  ].map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <label>
                资料名称
                <input
                  name="name"
                  required
                  maxLength={60}
                  defaultValue={editing?.name}
                  placeholder="例如 双人套餐"
                />
              </label>
            </div>
            <div className="fields">
              <label>
                价格（元）
                <input
                  name="price"
                  type="number"
                  min={0}
                  max={99999999.99}
                  step="0.01"
                  defaultValue={editing?.price ?? ""}
                  placeholder="可选"
                />
              </label>
              <label>
                有效期至
                <input
                  name="expiry"
                  type="date"
                  defaultValue={editing?.expiry ?? ""}
                />
              </label>
            </div>
            <small>
              价格、优惠需填写有效期。过期内容保留在库中，自动退出回复匹配。
            </small>
            <label>
              内容与使用规则
              <textarea
                name="detail"
                required
                rows={4}
                maxLength={1000}
                defaultValue={editing?.detail}
                placeholder="可直接用于主播口播的套餐内容、预约条件或到店指引。"
              />
            </label>
            <label>
              关联素材
              <input
                type="file"
                name="media"
                accept="image/png,image/jpeg,video/mp4,application/pdf"
              />
            </label>
            <small>
              PNG、JPG、PDF 或 MP4，单份最大 5 MB，工作区总计 25 MB。
            </small>
            {editing?.mime && (
              <label className="row">
                <input type="checkbox" name="removeFile" />
                移除原素材
              </label>
            )}
            <Button type="submit" disabled={w.busy || !w.data.workspace}>
              确认并保存
            </Button>
            {saved && <p role="status">{saved}</p>}
          </form>
        </section>
        <section className="panel">
          <h2>
            <RiFileList3Line />
            资料与素材
          </h2>
          <input
            className="search"
            aria-label="搜索资料"
            placeholder="搜索商品、类别或规则"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {!items.length && (
            <div className="empty">
              {query
                ? "没有匹配的资料"
                : "添加资料后，可在直播工作台输入“双人套餐多少钱？”测试匹配。"}
            </div>
          )}
          {items.map((item) => (
            <article className="entry" key={item.id}>
              <div className="row">
                <em>{item.category}</em>
                <b>{item.name}</b>
                {item.price && <strong>¥{item.price}</strong>}
                {!item.valid && <small>已过期</small>}
              </div>
              <p>{item.detail}</p>
              <small>
                商家确认 · {date(item.updated)}{" "}
                {item.expiry && " · 有效期至 " + item.expiry}
              </small>
              <div className="row">
                <Button
                  size="small"
                  variant="secondary"
                  onClick={() => {
                    edit(item);
                    notify("");
                  }}
                >
                  编辑
                </Button>
                {item.mime && (
                  <Button
                    size="small"
                    variant="secondary"
                    onClick={() => w.act("file", { id: item.id })}
                  >
                    下载素材
                  </Button>
                )}
                <Button
                  size="small"
                  variant="ghost"
                  onClick={async () => {
                    if (
                      confirm("确认移除这条资料和关联素材？") &&
                      (await w.act("remove", { id: item.id }))
                    ) {
                      if (editing?.id === item.id) clear();
                      notify("已移除");
                    }
                  }}
                >
                  移除
                </Button>
              </div>
            </article>
          ))}
        </section>
      </div>
    </>
  );
}
