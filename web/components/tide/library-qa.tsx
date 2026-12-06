import { useEffect, useRef, useState } from "react";
import {
  RiChatSmile2Line,
  RiCloseLine,
  RiArrowRightUpLine,
  RiLoader4Line,
  RiFileTextLine,
  RiSendPlane2Line,
} from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { api } from "@/lib/workspace";
import { libraries, type LibraryKey } from "@/lib/library";
import type { QuestionJob, QuestionScope } from "@/lib/library-qa";
const prompts = {
  service: [
    "客人问价格时怎么介绍？",
    "直播结束时可以说什么？",
    "遇到订单问题怎么回复？",
  ],
  village: ["荣山寮在哪里？", "开车去哪里停车？", "什么时候适合看日落？"],
  merchant: ["店里有哪些套餐？", "双人套餐多少钱？", "到店需要提前预约吗？"],
  all: [
    "荣山寮适合看日落吗？",
    "有哪些套餐可以推荐？",
    "怎么回应客人的订单问题？",
  ],
};
const stateText: Partial<Record<QuestionJob["state"], string>> = {
  failed: "本次回答未能通过资料核验，或模型服务暂不可用。请稍后再试。",
  unknown: "本次请求超时，结果尚不确定。系统没有自动重试。",
  cancelled: "已停止本次问答。",
  stale: "知识库资料已更新，本次答案已失效。请重新提问。",
};
export function LibraryQA({
  workspace,
  target,
  close,
}: {
  workspace: string;
  target: LibraryKey;
  close: () => void;
}) {
  const [scope, choose] = useState<QuestionScope>(target);
  const [question, type] = useState("");
  const [job, show] = useState<QuestionJob>();
  const [busy, loading] = useState(false);
  const [error, warn] = useState("");
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLTextAreaElement>(null);
  const generation = useRef(0),
    stopped = useRef(false),
    gate = useRef(false);
  const current = useRef<{ id: string; scope: QuestionScope } | undefined>(
    undefined,
  );
  const request = useRef(crypto.randomUUID());
  function cancel() {
    generation.current++;
    const task = current.current;
    current.current = undefined;
    gate.current = false;
    if (task)
      void api("libraryAskCancel", {
        workspace,
        job: task.id,
        scope: task.scope,
      }).catch(() => {});
  }
  useEffect(() => {
    stopped.current = false;
    const node = dialog.current!;
    node.showModal();
    input.current?.focus();
    return () => {
      stopped.current = true;
      cancel();
      node.close();
    };
  }, []);
  function leave() {
    cancel();
    dialog.current?.close();
    close();
  }
  function changeQuestion(value: string) {
    type(value);
    show(undefined);
    warn("");
    request.current = crypto.randomUUID();
  }
  async function ask() {
    if (gate.current || !question.trim() || question.length > 500) return;
    gate.current = true;
    loading(true);
    warn("");
    show(undefined);
    const sequence = ++generation.current;
    const active = () => !stopped.current && generation.current === sequence;
    try {
      let answer: QuestionJob = await (
        await api("libraryAsk", {
          workspace,
          scope,
          question,
          consent: true,
          request: request.current,
        })
      ).json();
      if (!active()) {
        void api("libraryAskCancel", {
          workspace,
          job: answer.id,
          scope,
        }).catch(() => {});
        return;
      }
      current.current = { id: answer.id, scope };
      show(answer);
      const deadline = Date.now() + 95000;
      while (answer.state === "queued" || answer.state === "running") {
        if (Date.now() > deadline)
          throw Error("等待回答超时，系统没有自动重试。可稍后重新提问。");
        await new Promise((resolve) => setTimeout(resolve, 1200));
        if (!active()) return;
        answer = await (
          await api("libraryAnswer", { workspace, scope, job: answer.id })
        ).json();
        if (!active()) return;
        show(answer);
      }
      current.current = undefined;
    } catch (e) {
      if (active()) {
        const task = current.current;
        current.current = undefined;
        if (task)
          void api("libraryAskCancel", {
            workspace,
            scope: task.scope,
            job: task.id,
          }).catch(() => {});
        warn(e instanceof Error ? e.message : "问答暂时不可用，请稍后再试。");
      }
    } finally {
      if (active()) {
        gate.current = false;
        loading(false);
      }
    }
  }
  const answer = job?.state === "ready" ? job.answer : undefined;
  return (
    <dialog
      ref={dialog}
      className="kb-dialog kb-qa"
      aria-labelledby="kb-qa-title"
      onCancel={(e) => {
        e.preventDefault();
        leave();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) leave();
      }}
    >
      <header className="kb-dialog-head">
        <div className="kb-symbol">
          <RiChatSmile2Line size={24} />
        </div>
        <div>
          <h2 id="kb-qa-title">问问知识库</h2>
          <p>从已收录资料中找答案，每条回答都可查看依据。</p>
        </div>
        <Button
          variant="ghost"
          iconOnly
          leadingIcon={RiCloseLine}
          aria-label="关闭知识库问答"
          onClick={leave}
        />
      </header>
      <div className="kb-dialog-body kb-qa-body">
        <div className="kb-qa-scope">
          <label htmlFor="kb-qa-scope">查询范围</label>
          <select
            id="kb-qa-scope"
            disabled={busy}
            value={scope}
            onChange={(e) => {
              choose(e.target.value as QuestionScope);
              show(undefined);
              warn("");
              request.current = crypto.randomUUID();
            }}
          >
            {Object.entries(libraries).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
            <option value="all">全部知识库</option>
          </select>
          <span>仅使用有效资料</span>
        </div>
        <div className="kb-qa-examples" aria-label="试着这样问">
          {prompts[scope].map((text) => (
            <Button
              variant="secondary"
              size="small"
              key={text}
              disabled={busy}
              trailingIcon={RiArrowRightUpLine}
              onClick={() => {
                changeQuestion(text);
                input.current?.focus();
              }}
            >
              {text}
            </Button>
          ))}
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void ask();
          }}
        >
          <div className="kb-label">
            <label htmlFor="kb-qa-input">你的问题</label>
            <span>{question.length} / 500</span>
          </div>
          <textarea
            ref={input}
            id="kb-qa-input"
            placeholder="例如：两个人到店吃饭，有什么套餐？"
            value={question}
            maxLength={500}
            readOnly={busy}
            onChange={(e) => changeQuestion(e.target.value)}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                e.preventDefault();
                void ask();
              }
            }}
          />
          <div className="kb-qa-submit">
            <p>
              豆包依据资料回答，按量计费。
              <br />
              支持 Ctrl / ⌘ + Enter 提问
            </p>
            {busy ? (
              <Button
                variant="secondary"
                onClick={() => {
                  cancel();
                  loading(false);
                  show(undefined);
                  warn("已停止本次问答。");
                  request.current = crypto.randomUUID();
                }}
              >
                停止回答
              </Button>
            ) : (
              <Button
                type="submit"
                disabled={!question.trim()}
                leadingIcon={RiSendPlane2Line}
              >
                查询知识库
              </Button>
            )}
          </div>
        </form>
        {busy && (
          <div role="status" className="kb-processing">
            <RiLoader4Line size={18} />
            {job?.state === "running"
              ? "正在核对资料、整理回答…"
              : "正在查找知识库资料…"}
          </div>
        )}
        {error && (
          <p role="alert" className="kb-qa-notice">
            {error}
          </p>
        )}
        {!busy && job && stateText[job.state] && (
          <p role="status" className="kb-qa-notice">
            {stateText[job.state]}
            <Button
              variant="ghost"
              size="small"
              onClick={() => {
                request.current = crypto.randomUUID();
                void ask();
              }}
            >
              重新提问
            </Button>
          </p>
        )}
        {answer && (
          <section
            className="kb-qa-answer"
            aria-label="知识库回答"
            aria-live="polite"
          >
            <div className="kb-qa-answer-title">
              <RiChatSmile2Line size={20} />
              <h3>
                {answer.status === "missing"
                  ? "暂未找到回答依据"
                  : "知识库回答"}
              </h3>
              <small>
                {new Date(job!.created).toLocaleTimeString("zh-CN", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </small>
            </div>
            {answer.status === "missing" && (
              <p>
                当前查询范围内没有能回答这个问题的有效资料。可以切换到全部知识库，或先新增相关资料再提问。
              </p>
            )}
            {answer.status === "partial" && (
              <p className="kb-qa-notice">
                以下资料可以回答部分问题，其他细节还需要补充或核实。
              </p>
            )}
            {answer.passages.map(({ source, quote }, index) => (
              <article className="kb-qa-passage" key={source.id + ":" + index}>
                <p>{quote}</p>
                <details>
                  <summary>
                    <RiFileTextLine size={15} />[{index + 1}] {source.title}
                    <span>{libraries[source.scope]}</span>
                  </summary>
                  <div className="kb-qa-source">
                    <small>
                      资料版本：{source.version}
                      {source.expiry ? ` · 有效期至 ${source.expiry}` : ""}
                    </small>
                    <p>{source.text}</p>
                  </div>
                </details>
              </article>
            ))}
            <p className="kb-qa-footnote">
              模拟、待核及过期资料不参与回答。今日天气、库存等动态信息以实时查询或商家确认为准。
            </p>
          </section>
        )}
      </div>
    </dialog>
  );
}
