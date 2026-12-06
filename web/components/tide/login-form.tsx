"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { RiArrowRightLine, RiEyeLine, RiEyeOffLine, RiLockLine, RiUserLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { appPath } from "@/lib/app-path";

type Challenge = { id: string; image: string };
type Result = { ok?: boolean; captchaRequired?: boolean; challenge?: Challenge; error?: string };
const rememberKey = "liaoyiliao.login.remember";

async function offerPasswordSave(id: string, password: string) {
  const Password = (window as Window & {
    PasswordCredential?: new (data: { id: string; password: string }) => Credential;
  }).PasswordCredential;
  if (Password && navigator.credentials?.store) {
    try {
      await navigator.credentials.store(new Password({ id, password }));
    } catch {
      // Native saving can be declined or disabled. Sign-in is already complete.
    }
  }
}

async function request(body: object): Promise<Result> {
  const response = await fetch(appPath("/api/login"), {
    method: "POST", cache: "no-store", credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-Tide": "1" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(12000),
  });
  return response.json();
}

export function LoginForm({openDesk, entryError}: {openDesk: () => Promise<boolean>; entryError: string}) {
  const [remember, setRemember] = useState(false);
  const [visible, setVisible] = useState(false);
  const [answer, setAnswer] = useState("");
  const [challenge, setChallenge] = useState<Challenge>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const pwd = useRef<HTMLInputElement>(null);
  const digits = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    try { setRemember(localStorage.getItem(rememberKey) === "1"); } catch {}
    request({action:"state"}).then(result => {
      if(live){setChallenge(result.challenge);setError(result.error ?? "");}
    }).catch(()=>{if(live)setError("暂时无法连接登录服务，请重试。");})
      .finally(()=>{if(live)setBusy(false);});
    return () => { live=false; };
  }, []);
  function changeRemember(value: boolean) {
    setRemember(value);
    try {
      if (value) localStorage.setItem(rememberKey, "1");
      else localStorage.removeItem(rememberKey);
    } catch {}
  }
  async function run(action: "login" | "refresh", fields?: FormData) {
    if(busy) return;
    setBusy(true); setError("");
    // Read the submitted form, including fields filled by a password manager.
    const username = String(fields?.get("username") ?? "").trim();
    const password = String(fields?.get("password") ?? "");
    try {
      const result = await request(action === "refresh" ? {action} :
        {action, username, password, id:challenge?.id, answer});
      if (action === "login" && result.ok) {
        if (remember) void offerPasswordSave(username, password);
        setVisible(false);
        await openDesk();
        return;
      }
      if (typeof result.captchaRequired === "boolean") {
        setChallenge(result.challenge); setAnswer("");
      }
      setError(result.error ?? "");
      const passwordFailed=action==="login" && result.error?.startsWith("账号或密码");
      if(passwordFailed && pwd.current) { pwd.current.value = ""; setVisible(false); }
      requestAnimationFrame(()=>{(passwordFailed ? pwd : digits).current?.focus();});
    } catch { setError("暂时无法连接登录服务，请重试。"); }
    finally { setBusy(false); }
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void run("login", new FormData(e.currentTarget));
  }
  return <form className="liao-login-form" onSubmit={submit} method="post" autoComplete={remember ? "on" : "off"} aria-label="商家登录">
    <div className="login-field">
      <label htmlFor="merchant-account">账号</label>
      <div className="login-input"><RiUserLine aria-hidden="true" />
        <input id="merchant-account" name="username" autoComplete={remember ? "username" : "off"}
          placeholder="请输入账号" autoCapitalize="none" spellCheck={false} required maxLength={128} />
      </div>
    </div>
    <div className="login-field">
      <label htmlFor="merchant-password">密码</label>
      <div className="login-input"><RiLockLine aria-hidden="true" />
        <input id="merchant-password" ref={pwd} name="password" type={visible ? "text" : "password"}
          autoComplete={remember ? "current-password" : "off"} autoCapitalize="none" spellCheck={false}
          placeholder="请输入密码" required maxLength={256} />
        <button className="password-eye" type="button" aria-label={visible ? "隐藏密码" : "显示密码"}
          title={visible ? "隐藏密码" : "显示密码"} aria-controls="merchant-password"
          onMouseDown={e => e.preventDefault()} onClick={() => setVisible(v => !v)}>
          {visible ? <RiEyeOffLine aria-hidden="true" /> : <RiEyeLine aria-hidden="true" />}
        </button>
      </div>
    </div>
    {challenge && <div className="liao-verification">
      <label>图形验证码<input ref={digits} name="captcha" inputMode="numeric" autoComplete="off" pattern="[0-9]{5}" maxLength={5} required placeholder="5 位数字" value={answer} onChange={e=>setAnswer(e.target.value)} /></label>
      <button type="button" className="liao-code-image" title="换一张验证码" aria-label="换一张验证码" disabled={busy} onClick={()=>void run("refresh")}>
        <img src={challenge.image} width={156} height={56} alt="五位数字图形验证码" /><span>换一张</span>
      </button>
    </div>}
    <label className="login-remember" title="登录成功后由浏览器密码管理器保存">
      <input type="checkbox" checked={remember} disabled={busy} onChange={e => changeRemember(e.target.checked)} />记住密码
    </label>
    {(error || entryError) && <p role="alert">{error || entryError}</p>}
    <Button type="submit" disabled={busy} trailingIcon={RiArrowRightLine}>{busy ? "请稍候…" : "登录工作台"}</Button>
  </form>;
}
