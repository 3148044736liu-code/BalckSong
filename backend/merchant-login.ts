import { createServer } from "node:http";
import { randomBytes, randomInt, createHash, createHmac, scrypt, timingSafeEqual } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { execFile } from "node:child_process";
import { db } from "./workspace.ts";
import { singleStore } from "./bindings.ts";

type Input = { action?: string; username?: string; password?: string; id?: string; answer?: string };
type Gate = { blocked: number; expires: number; id: string; proof: string; image: string };
type Options = {
  file: string; secret: Buffer; verify: (username: string, password: string) => Promise<boolean>;
  render: (answer: string) => Promise<Buffer>; issue: () => Promise<string>; now?: () => number;
};

export function makeLogin(options: Options) {
  const state = new DatabaseSync(options.file);
  state.exec("CREATE TABLE IF NOT EXISTS gates (client TEXT PRIMARY KEY, blocked INTEGER, expires INTEGER DEFAULT 0, id TEXT DEFAULT '', proof TEXT DEFAULT '', image TEXT DEFAULT '')");
  state.exec("CREATE TABLE IF NOT EXISTS rates (client TEXT PRIMARY KEY, since INTEGER, count INTEGER)");
  const now = options.now ?? Date.now;
  const sign = (text: string) => createHmac("sha256", options.secret).update(text).digest("hex");
  const active = new Set<string>();
  let nextPurge = 0;
  function gate(client: string): Gate | undefined {
    return state.prepare("SELECT * FROM gates WHERE client=? AND blocked>?").get(client, now()) as Gate | undefined;
  }
  async function challenge(client: string, rotate = false) {
    const row = gate(client);
    if (!row) return { captchaRequired: false };
    if (!rotate && row.image && row.expires > now())
      return { captchaRequired: true, challenge: { id: row.id, image: row.image } };
    const answer = Array.from({length:5}, () => randomInt(2,10)).join("");
    const id = randomBytes(16).toString("hex");
    const image = "data:image/png;base64," + (await options.render(answer)).toString("base64");
    state.prepare("UPDATE gates SET id=?,proof=?,image=?,expires=? WHERE client=?")
      .run(id, sign(id + "/" + answer), image, now() + 180_000, client);
    return { captchaRequired: true, challenge: { id, image } };
  }
  function consume(client: string) {
    state.prepare("INSERT OR REPLACE INTO gates(client,blocked) VALUES(?,?)").run(client,now()+1800_000);
  }
  function limited(client: string) {
    state.prepare("INSERT INTO rates VALUES(?,?,1) ON CONFLICT(client) DO UPDATE SET count=CASE WHEN since<=? THEN 1 ELSE count+1 END,since=CASE WHEN since<=? THEN excluded.since ELSE since END")
      .run(client,now(),now()-60_000,now()-60_000);
    return Number(state.prepare("SELECT count FROM rates WHERE client=?").get(client)?.count) > 35;
  }
  async function handle(address: string, body: Input) {
    const reply = (status: number, body: object, cookie?: string) => ({status, body, cookie});
    const client = sign("client/" + address);
    if (now() >= nextPurge) {
      state.prepare("DELETE FROM gates WHERE blocked<=?").run(now());
      state.prepare("DELETE FROM rates WHERE since<=?").run(now()-60_000);
      nextPurge=now()+60_000;
    }
    if (limited(client)) return reply(429,{error:"操作太频繁，请稍等一分钟。"});
    if (active.has(client) || active.size>=3) return reply(429,{error:"登录服务正在处理请求，请稍后再试。"});
    active.add(client);
    try {
      if (body.action === "state" || body.action === "refresh")
        return reply(200,await challenge(client,body.action==="refresh"));
      if (body.action !== "login" || typeof body.username!=="string" || typeof body.password!=="string" || body.username.length>128 || body.password.length>256)
        return reply(400,{error:"请输入账号和密码。"});
      const row = gate(client);
      if (row) {
        const valid = row.expires>now() && row.id===body.id && typeof body.answer==="string" &&
          /^[2-9]{5}$/.test(body.answer) && timingSafeEqual(Buffer.from(row.proof),Buffer.from(sign(row.id+"/"+body.answer)));
        consume(client);
        if (!valid) return reply(400,{error:"验证码有误或已过期，请输入新图中的数字。",...await challenge(client)});
      }
      if (!await options.verify(body.username,body.password)) {
        consume(client);
        return reply(401,{error:"账号或密码有误，请重新输入密码和图形验证码。",...await challenge(client)});
      }
      const token = await options.issue();
      state.prepare("DELETE FROM gates WHERE client=?").run(client);
      return reply(200,{ok:true},"tide_space="+token+"; Path=/tide-copilot/api/; HttpOnly; Secure; SameSite=Strict; Max-Age=2592000");
    } finally { active.delete(client); }
  }
  return {handle,close:()=>state.close()};
}

export async function renderImage(answer: string): Promise<Buffer> {
  return new Promise((resolve,reject)=>{
    const proc=execFile("/usr/bin/python3",["login-captcha.py"],{encoding:"buffer",timeout:3500,maxBuffer:100_000},
      (err,buf)=>err?reject(err):resolve(buf));
    proc.stdin?.on("error",()=>{});
    proc.stdin?.end(answer);
  });
}

if (import.meta.main) {
  const hex = (name:string,len:number) => {
    const v=process.env[name]??"";
    if(v.length!==len*2 || !/^[a-f0-9]+$/.test(v)) throw Error("Missing login configuration: "+name);
    return Buffer.from(v,"hex");
  };
  const salt=hex("TIDE_ADMIN_SALT",16), verifier=hex("TIDE_ADMIN_HASH",32);
  const cfg=makeLogin({
    file:process.env.STATE_DIRECTORY+"/auth.sqlite",secret:hex("TIDE_LOGIN_SECRET",32),render:renderImage,
    verify:async(user,pass)=>{
      const candidate=await new Promise<Buffer>((resolve,reject)=>scrypt(pass,salt,32,{N:65536,r:8,p:1,maxmem:96*1024*1024},
        (e,v)=>e?reject(e):resolve(v)));
      return timingSafeEqual(candidate,verifier) && user==="admin";
    },
    issue:async()=>{
      const merchant=singleStore();
      if(!merchant) throw Error("Merchant binding unavailable");
      const token=randomBytes(32).toString("hex");
      await db.query("INSERT INTO workspace_devices(owner,digest) VALUES($1,$2)",[merchant.owner,createHash("sha256").update(token).digest("hex")]);
      return token;
    }
  });
  createServer(async(req,res)=>{
    res.setHeader("Cache-Control","private, no-store");
    res.setHeader("Content-Type","application/json; charset=utf-8");
    const send=(status:number,data:object)=>{res.statusCode=status;res.end(JSON.stringify(data));};
    try {
      if(req.method!=="POST" || req.url!=="/login" || req.headers.origin!=="https://himice.net" || req.headers["x-tide"]!=="1" ||
         req.headers["content-type"]?.split(";")[0]!=="application/json") return send(403,{error:"请从工作台登录页提交。"});
      const addr=req.headers["x-real-ip"];
      if(typeof addr!=="string" || !addr) return send(503,{error:"登录服务暂时不可用。"});
      let size=0;const chunks:Buffer[]=[];
      for await(const part of req){size+=part.length;if(size>4096)return send(413,{error:"输入过长。"});chunks.push(part);}
      let body:Input;
      try { body=JSON.parse(Buffer.concat(chunks).toString()); } catch {return send(400,{error:"请求格式错误。"});}
      if(!body || typeof body!=="object") return send(400,{error:"请求格式错误。"});
      if (body.action === "logout") {
        const token = req.headers.cookie?.match(/(?:^|;\s*)tide_space=([a-f0-9]{64})(?:;|$)/)?.[1];
        if (token) {
          const merchant = singleStore();
          if (!merchant) throw Error("Missing merchant binding");
          const digest = createHash("sha256").update(token).digest("hex");
          await db.query("SELECT public.tide_revoke_browser($1,$2)", [merchant.owner, digest]);
        }
        res.setHeader("Set-Cookie", "tide_space=; Path=/tide-copilot/api/; HttpOnly; Secure; SameSite=Strict; Max-Age=0");
        return send(200, {ok:true});
      }
      const result=await cfg.handle(addr,body);
      if(result.cookie) res.setHeader("Set-Cookie",result.cookie);
      send(result.status,result.body);
    } catch { send(503,{error:"登录服务暂时不可用，请稍后重试。"}); }
  }).listen({fd:3});
}
