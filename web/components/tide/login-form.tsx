"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { RiArrowRightLine } from "@remixicon/react";
import { Button } from "@/components/base/buttons/button";
import { appPath } from "@/lib/app-path";

type Challenge = { id: string; image: string };
type Result = { ok?: boolean; captchaRequired?: boolean; challenge?: Challenge; error?: string };

async function request(body: object): Promise<Result> {
  const response = await fetch(appPath("/api/login"), {
    method: "POST", cache: "no-store", credentials: "same-origin",
    headers: { "Content-Type": "application/json", "X-Tide": "1" },
    body: JSON.stringify(body), signal: AbortSignal.timeout(12000),
  });
  return response.json();
}

export function LoginForm({openDesk, entryError}: {openDesk: () => Promise<boolean>; entryError: string}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [answer, setAnswer] = useState("");
  const [challenge, setChallenge] = useState<Challenge>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const pwd = useRef<HTMLInputElement>(null);
  const digits = useRef<HTMLInputElement>(null);
  useEffect(() => {
    let live = true;
    request({action:"state"}).then(result => {
      if(live){setChallenge(result.challenge);setError(result.error ?? "");}
    }).catch(()=>{if(live)setError("暂时无法连接登录服务，请重试。");})
      .finally(()=>{if(live)setBusy(false);});
    return () => { live=false; };
  }, []);
  async function run(action: "login" | "refresh") {
    if(busy) return;
    setBusy(true); setError("");
    try {
      const result = await request(action === "refresh" ? {action} :
        {action, username:username.trim(), password, id:challenge?.id, answer});
      if (result.ok) { await openDesk(); return; }
      if (typeof result.captchaRequired === "boolean") {
        setChallenge(result.challenge); setAnswer("");
      }
      setError(result.error ?? "");
      const passwordFailed=action==="login" && result.error?.startsWith("账号或密码");
      if(passwordFailed) setPassword("");
      requestAnimationFrame(()=>{(passwordFailed ? pwd : digits).current?.focus();});
    } catch { setError("暂时无法连接登录服务，请重试。"); }
    finally { setBusy(false); }
  }
  function submit(e: FormEvent) { e.preventDefault(); void run("login"); }
  return <form className="liao-login-form" onSubmit={submit} aria-label="商家登录">
    <label>账号<input name="username" autoComplete="username" required maxLength={128} value={username} onChange={e=>setUsername(e.target.value)} /></label>
    <label>密码<input ref={pwd} name="password" type="password" autoComplete="current-password" required maxLength={256} value={password} onChange={e=>setPassword(e.target.value)} /></label>
    {challenge && <div className="liao-verification">
      <label>图形验证码<input ref={digits} name="captcha" inputMode="numeric" autoComplete="off" pattern="[0-9]{5}" maxLength={5} required placeholder="5 位数字" value={answer} onChange={e=>setAnswer(e.target.value)} /></label>
      <button type="button" className="liao-code-image" title="换一张验证码" aria-label="换一张验证码" disabled={busy} onClick={()=>void run("refresh")}>
        <img src={challenge.image} width={156} height={56} alt="五位数字图形验证码" /><span>换一张</span>
      </button>
    </div>}
    {(error || entryError) && <p role="alert">{error || entryError}</p>}
    <Button type="submit" disabled={busy} trailingIcon={RiArrowRightLine}>{busy ? "请稍候…" : "登录工作台"}</Button>
  </form>;
}
