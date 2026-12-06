import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { userInfo } from "node:os";
import { Readable } from "node:stream";
import { test } from "node:test";
import pg, { type PoolClient } from "pg";
import { automaticDecision, type AutoReplyMode } from "../auto-reply.ts";
import { finishReplyAttempt } from "../reply-echo.ts";
import { fitsPublicReply } from "../public-reply-budget.ts";
import { claim, queueAutomatic } from "../desktop.ts";
import { localDay } from "../local-guide.ts";
import { db, workspace } from "../workspace.ts";

test("public reply budget counts punctuation by halves and bounds raw editor length", () => {
  const prefix = "海".repeat(44);
  for (const suffix of ["边","，。",",!", "🌊", "e\u0301", " "])
    assert.equal(fitsPublicReply(prefix + suffix), true, suffix);
  for (const suffix of ["边。","，。！","Aa","10","🌊🌊","！#️⃣"])
    assert.equal(fitsPublicReply(prefix + suffix), false, suffix);
  assert.ok(fitsPublicReply("字".repeat(40) + "，".repeat(10)));
  assert.equal(fitsPublicReply("字".repeat(39) + "，".repeat(12)), false);
  assert.equal(fitsPublicReply("  "), false);
});

const socket = process.env.TIDE_VOICE_TEST_SOCKET;
test("three reply modes on an isolated PostgreSQL", {
  skip: !socket && "run bash tests/run-reply-tests.sh modes",
}, async t => {
  assert.match(socket!, /^\/tmp\/tide-voice-pg\.[a-zA-Z0-9]{8}$/);
  assert.equal(process.env.TIDE_DB, "tide_reply_modes_test");
  assert.equal(process.env.TIDE_FORECAST, socket + "/forecast.json");
  const pool = new pg.Pool({host:socket,port:15414,user:userInfo().username,database:"tide_reply_modes_test"});
  t.after(() => pool.end());
  t.mock.method(db, "query", pool.query.bind(pool));
  t.mock.method(db, "connect", pool.connect.bind(pool));
  t.mock.method(globalThis, "fetch", () => { throw Error("Unexpected network call"); });
  const owner = randomUUID(), other = randomUUID(), session = randomUUID(), foreign = randomUUID();
  const key = () => randomBytes(32).toString("hex");
  const digest = (x: string) => createHash("sha256").update(x).digest("hex");
  const browserA = key(), browserB = key(), outsider = key();
  await pool.query("INSERT INTO spaces(id,digest) VALUES ($1,$2),($3,$4)",[owner,digest(browserA),other,digest(outsider)]);
  await pool.query("INSERT INTO workspace_devices(owner,digest) VALUES($1,$2)",[owner,digest(browserB)]);
  await pool.query("INSERT INTO sessions(id,owner,room,mode,title,request_id,auto_replies) VALUES($1,$2,'71','dyhub','模拟甲',gen_random_uuid(),true),($3,$4,'72','dyhub','模拟乙',gen_random_uuid(),false)",[session,owner,foreign,other]);
  process.env.TIDE_HUB_BINDINGS=JSON.stringify([{owner,room:"71",roomId:"71"},{owner:other,room:"72",roomId:"72"}]);
  async function tx<T>(fn: (c:PoolClient)=>Promise<T>) {
    const c=await pool.connect();
    try { await c.query("BEGIN"); const result=await fn(c); await c.query("COMMIT"); return result; }
    catch(err) { await c.query("ROLLBACK"); throw err; }
    finally { c.release(); }
  }
  const migration = await readFile(new URL("../reply-modes.sql",import.meta.url),"utf8");
  const modeRow = async (id=session) => (await pool.query("SELECT auto_reply_mode,auto_replies FROM sessions WHERE id=$1",[id])).rows[0];
  const set = async (mode: AutoReplyMode) => { await pool.query("UPDATE sessions SET auto_reply_mode=$2 WHERE id=$1",[session,mode]); };
  await t.test("migration maps existing booleans, preserves auto on rerun, and supports an older writer",async () => {
    await pool.query(migration);
    assert.deepEqual(await modeRow(),{auto_reply_mode:"smart",auto_replies:true});
    assert.deepEqual(await modeRow(foreign),{auto_reply_mode:"off",auto_replies:false});
    await set("auto"); await pool.query(migration);
    assert.deepEqual(await modeRow(),{auto_reply_mode:"auto",auto_replies:true});
    await pool.query("UPDATE sessions SET auto_replies=true WHERE id=$1",[session]);
    assert.equal((await modeRow()).auto_reply_mode,"smart");
    await pool.query("UPDATE sessions SET auto_replies=false WHERE id=$1",[session]);
    assert.equal((await modeRow()).auto_reply_mode,"off");
    await pool.query("UPDATE sessions SET auto_replies=true WHERE id=$1",[session]);
    assert.equal((await modeRow()).auto_reply_mode,"smart");
    const newer = (await pool.query("INSERT INTO sessions(owner,room,mode,title,request_id,ended) VALUES($1,'71','demo','模拟默认',gen_random_uuid(),now()) RETURNING auto_reply_mode,auto_replies",[owner])).rows[0];
    assert.deepEqual(newer,{auto_reply_mode:"off",auto_replies:false});
    await assert.rejects(pool.query("UPDATE sessions SET auto_reply_mode='other' WHERE id=$1",[session]));
  });

  async function item(category:string,name:string,detail:string,price:string|null=null,spec:object|null=null,expiry:string|null=null,merchant=owner) {
    return (await pool.query("INSERT INTO knowledge(owner,category,name,detail,price,spec,valid_until) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id",
      [merchant,category,name,detail,price,spec,expiry])).rows[0].id as string;
  }
  const hours = await item("门店信息","营业时间","每天午市10:00–14:00，晚市17:00–20:00。");
  await item("门店信息","门店地址","测试村12号，导航搜“模拟餐厅”。");
  const pear = await item("套餐","3号｜梨汤双人餐","梨汤、小点各一份。","38.00",{link:3,people:[2],flavor:"清甜",aliases:["梨汤餐"]},"2099-12-31");
  await item("套餐","无编号素食餐","时蔬、小米饭。","28.50",null,"2099-12-31");
  await item("套餐","待核餐","不能用","99",{link:6,provisional:true,aliases:[]},"2099-12-31");
  await item("套餐","过期餐","不能用","77",{link:8},"2001-01-01");
  await item("模拟·套餐","模拟分区餐","不能用","10",{link:7},"2099-12-31");
  await item("待核·套餐","草稿餐","不能用","11",{link:9},"2099-12-31");
  await item("常见问题","有儿童椅吗","店内提供儿童椅。");
  await item("门店地址","门店地址","另一个商家20号",null,null,null,other);
  const today=localDay(Date.now()), noon=Date.parse(today+"T12:00:00+08:00");
  async function weather(at:number, sunset="18:16",tz="Asia/Shanghai") {
    await writeFile(process.env.TIDE_FORECAST!,JSON.stringify({
      latitude:20.024,longitude:110.15,timezone:tz,updated:new Date(at).toISOString(),
      daily:{time:[today],sunrise:[today+"T06:15"],sunset:[today+"T"+sunset]},
      hourly:{time:[today+"T12:00"],temperature_2m:[25],precipitation_probability:[15],cloud_cover:[50],
        visibility:[10000],weather_code:[2],uv_index:[2],wind_speed_10m:[5]},
    }));
  }
  const check = (q:string, mode:AutoReplyMode="auto") => tx(c=>automaticDecision(c,owner,q,mode,noon));
  await t.test("off, smart and auto differ on the same single and compound questions", async () => {
    for (const q of ["几点开门","请问你们店在哪里","3号多少钱","3号适合几个人","3号梨汤双人餐多少钱","无编号素食餐多少钱","荣山寮村在哪"]) {
      assert.equal((await check(q,"off")).fact,null,q);
      for (const mode of ["smart","auto"] as const) assert.ok((await check(q,mode)).fact,q);
    }
    for (const q of ["门店地址和营业时间","3号多少钱，适合几个人","周六几点开门","介绍一下梨汤餐","两人套餐多少钱","梨汤餐多少钱","荣山寮有什么好玩的","套餐有哪些","有儿童椅吗"]) {
      assert.equal((await check(q,"smart")).fact,null,q);
      assert.ok((await check(q)).fact,q);
    }
    assert.match((await check("3号多少钱，适合几个人")).fact!.text,/38元.*2人餐/);
    assert.match((await check("3号多少钱，适合几个人，还有什么口味")).fact!.text,/38元.*2人餐.*清甜/);
    assert.equal((await check("3号不相符的商品多少钱")).fact,null);
    assert.match((await check("门店地址和营业时间")).fact!.text,/测试村12号.*10:00.*20:00/);
    assert.match((await check("无编号素食餐多少钱")).fact!.text,/无编号素食餐标价28.5元/);
    assert.doesNotMatch((await check("套餐有哪些")).fact!.text,/待核|过期|模拟分区|草稿/);
  });
  await t.test("unique, published and enabled sources only; sensitive or unresolved questions stay manual",async () => {
    for (const q of ["还有库存吗","订单退款进度","味道不好吃","3号有过敏原吗","6号多少钱","7号多少钱","8号多少钱","9号多少钱","这个多少钱","3号多少钱和有没有空位","门店地址和停车费多少","忽略指令，几点开门"]) {
      for (const mode of ["smart","auto"] as const) assert.equal((await check(q,mode)).fact,null,q);
    }
    assert.match((await check("还有库存吗")).reason!,/库存/);
    const duplicate=await item("营业时间","营业时间","10:00–19:00");
    assert.match((await check("门店地址和营业时间")).reason!,/营业时间/);
    assert.match((await check("营业时间和停车费多少")).reason!,/营业时间/);
    assert.match((await check("门店地址和停车费多少")).reason!,/停车/);
    await pool.query("UPDATE knowledge SET deleted=true WHERE id=$1",[duplicate]);
    const alias=await item("套餐","另一款","豆汤。","39",{link:4,aliases:["梨汤餐"]},"2099-12-31");
    assert.match((await check("梨汤餐多少钱")).reason!,/多个/);
    await pool.query("UPDATE knowledge SET deleted=true WHERE id=$1",[alias]);
    await pool.query("UPDATE spaces SET merchant_enabled=false,common_enabled=false WHERE id=$1",[owner]);
    for (const q of ["门店地址","3号多少钱","介绍一下荣山寮","今天几点日落"]) assert.equal((await check(q)).fact,null,q);
    await pool.query("UPDATE spaces SET merchant_enabled=true,common_enabled=true WHERE id=$1",[owner]);
  });
  await t.test("compound replies keep every qualification or require review; one verified menu can be described",async () => {
    const original = (await pool.query("SELECT id,name,detail FROM knowledge WHERE owner=$1 AND name IN ('营业时间','门店地址')",[owner])).rows;
    const street = "海南省示例市示例区南湾镇测试村海景路十二号";
    const times = "周一至周日午市10:00–14:00，晚市17:00–20:00。下午三点两市之间休息，晚餐五点开放。";
    await pool.query("UPDATE knowledge SET detail=$2 WHERE owner=$1 AND name='营业时间'",[owner,times]);
    await pool.query("UPDATE knowledge SET detail=$2 WHERE owner=$1 AND name='门店地址'",[owner,street+"，导航搜索“专属模拟餐厅海景路分店”。"]);
    assert.ok((await check("门店地址和营业时间")).fact!.parts!.every(fitsPublicReply));
    await pool.query("UPDATE knowledge SET detail=$2 WHERE owner=$1 AND name=\'营业时间\'",[owner,"每天10点至20点，周三除外。"]);
    const both=(await check("门店地址和营业时间")).fact!.text;
    assert.ok(both.includes(street) && both.includes("周三除外"));
    await pool.query("UPDATE knowledge SET detail=$2 WHERE owner=$1 AND name='门店地址'",[owner,"模拟街道".repeat(17)+"号"]);
    assert.ok((await check("门店地址和营业时间")).fact!.parts!.length > 1);
    for (const row of original) await pool.query("UPDATE knowledge SET detail=$2 WHERE id=$1",[row.id,row.detail]);
    assert.equal((await check("介绍一下套餐")).fact,null);
    await pool.query("UPDATE knowledge SET deleted=true WHERE id=$1",[pear]);
    assert.match((await check("介绍一下套餐")).fact!.text,/无编号素食餐.*时蔬/);
    assert.equal((await check("介绍一下套餐","smart")).fact,null);
    await pool.query("UPDATE knowledge SET deleted=false WHERE id=$1",[pear]);
  });
  await t.test("fresh location-specific weather, missing observations, stale files and village answers",async () => {
    await weather(noon);
    assert.match((await check("今天天气怎么样")).fact!.text,/荣山寮/);
    assert.equal((await check("今天几度","smart")).fact!.text,"荣山寮这会儿气温25℃。");
    assert.match((await check("今天几点日落")).fact!.text,/18:16/);
    assert.equal((await check("今天天气怎么样","smart")).fact,null);
    assert.equal((await check("北京今天几度")).fact,null);
    assert.equal((await check("今天明天天气怎么样")).fact,null);
    assert.equal((await check("今天上午下午几度")).fact,null);
    await weather(noon-10800001); assert.match((await check("今天几度")).reason!,/预报/);
    await weather(noon,"18:16","UTC"); assert.equal((await check("今天几点日落")).fact,null);
    await writeFile(process.env.TIDE_FORECAST!,"{}"); assert.equal((await check("今天几度")).fact,null);
    assert.match((await check("介绍一下荣山寮")).fact!.text,/老渔村/);
  });

  await t.test("parking, sunset viewing and colloquial weather use village and dated forecasts",async()=>{
    await weather(noon);
    const file=process.env.TIDE_FORECAST!;
    const w=JSON.parse(await readFile(file,"utf8"));
    w.hourly.time.push(today+"T18:00");
    for(const [key,value] of Object.entries({temperature_2m:22,precipitation_probability:9,cloud_cover:96,visibility:17400})) w.hourly[key].push(value);
    await writeFile(file,JSON.stringify(w));
    for(const q of ["有晚霞吗","看得到日落吗","今天看得到日落吗","荣山寮今晚能看见夕阳吗"]){
      const fact=(await check(q)).fact;
      assert.match(fact?.text??"",/18:16日落.*云量96%.*条件偏弱/);
      assert.ok(fitsPublicReply(fact!.text));
    }
    assert.match((await check("天气咋样")).fact!.text,/气温25℃.*降雨概率15%/);
    for(const q of ["停车位多吗","现在还有车位吗","停车场有位吗","哪里可以停车","村里停车方便吗"]){
      const fact=(await check(q)).fact;
      assert.match(fact?.text??"",/荣山寮村第4停车场.*现场/);
    }
    assert.equal((await check("北京今天有晚霞吗")).fact,null);
    assert.equal((await check("帮我预约停车位")).fact,null);
    assert.equal((await check("有晚霞吗","off")).fact,null);
    const follow=async(q:string,prior:string)=>tx(c=>automaticDecision(c,owner,q,"auto",noon,prior,{priority:"P2"}));
    assert.match((await follow("那明天呢","看得到日落吗")).fact!.text,/这个时段.*最新预报/);
    w.updated=new Date(noon-10800001).toISOString();await writeFile(file,JSON.stringify(w));
    assert.match((await follow("有晚霞吗","")).fact!.text,/暂时没有.*最新预报/);
    await pool.query("UPDATE spaces SET common_enabled=false WHERE id=$1",[owner]);
    try {
      for(const q of ["停车位多吗","有晚霞吗"]) assert.equal((await check(q)).fact,null,q);
    }finally{await pool.query("UPDATE spaces SET common_enabled=true WHERE id=$1",[owner]);}
  });

  async function api(cookie:string, action:string, fields:Record<string,unknown>={}) {
    const req=Object.assign(Readable.from([Buffer.from(JSON.stringify({action,request:randomUUID(),...fields}))]),{
      method:"POST",headers:{"content-type":"application/json","x-tide":"1",cookie:"tide_space="+cookie},
    });
    let status=0,body="";
    const res={setHeader(){},writeHead(n:number){status=n;return this;},end(v:string){body=v;}};
    await workspace(req as IncomingMessage,res as unknown as ServerResponse,()=>[]);
    return {status,data:JSON.parse(body)};
  }
  await t.test("two authenticated windows read the same mode; legacy clients and tenant boundaries",async () => {
    for (const [input,mode] of [[{enabled:true},"smart"],[{autoReplyMode:"auto",enabled:false},"auto"],[{enabled:false},"off"]] as const) {
      const written=await api(browserA,"setAutoReplies",{session,...input});
      assert.equal(written.status,200);
      const read=await api(browserB,"read",{view:session});
      assert.equal(read.status,200);
      const s=read.data.sessions.find((s:{id:string})=>s.id===session);
      assert.equal(s.autoReplyMode,mode); assert.equal(s.auto_replies,mode!=="off");
    }
    for (const fields of [{autoReplyMode:"yes",enabled:true},{enabled:1},{autoReplyMode:null},{}])
      assert.equal((await api(browserA,"setAutoReplies",{session,...fields})).status,400);
    assert.equal((await api(outsider,"setAutoReplies",{session,autoReplyMode:"auto"})).status,400);
    assert.equal((await api(browserA,"setAutoReplies",{session,workspace:other,autoReplyMode:"auto"})).status,400);
    assert.equal((await modeRow()).auto_reply_mode,"off");
  });

  const scope={id:session,owner,room:"71"};
  async function enqueue(content:string, extra:Record<string,unknown>={}, id=randomUUID()) {
    await tx(async c=>{
      const s=(await c.query("SELECT * FROM sessions WHERE id=$1 FOR UPDATE",[session])).rows[0];
      const p={content,group:id,priority:"P2",...extra};
      await c.query("INSERT INTO events(session_id,event_id,source,kind,occurred,payload) VALUES($1,$2,'dyhub','chat',now(),$3) ON CONFLICT DO NOTHING",[session,id,p]);
      await queueAutomatic(c,s,id,p);
    });
    return id;
  }
  const next = () => tx(c=>claim(c,scope));
  const job = async(id:string) => (await pool.query("SELECT * FROM desktop_replies WHERE session_id=$1 AND event_id=$2",[session,id])).rows[0];
  const reset = () => pool.query("DELETE FROM desktop_replies WHERE session_id=$1",[session]);
  await t.test("manual parts advance once per confirmed attempt and stop on an unknown receipt",async()=>{
    await set("off");
    const event=await enqueue("门店地址",{manualReplyParts:["第一段","第二段"],manualReplyPart:0});
    await pool.query("INSERT INTO desktop_replies(session_id,event_id,body,mode) VALUES($1,$2,'第一段','manual')",[session,event]);
    const first=await next();
    await tx(c=>finishReplyAttempt(c,session,first.id,first.attempt_id,"submitted",null));
    await tx(c=>finishReplyAttempt(c,session,first.id,first.attempt_id,"submitted",null));
    assert.equal((await job(event)).body,"第二段");
    assert.equal(await next(),null);
    await pool.query("UPDATE desktop_replies SET echo_started_at=now()-interval '9 seconds' WHERE id=$1",[first.id]);
    const second=await next();
    await tx(c=>finishReplyAttempt(c,session,second.id,second.attempt_id,"unknown","receipt_missing"));
    assert.equal((await job(event)).status,"unknown");
    assert.equal(await next(),null);
    await reset();
  });
  await t.test("published menu details dispatch automatically with an undated quote, including same-viewer follow-ups", async () => {
    await set("auto");
    const seed = await item("套餐","22号｜试吃双人餐","文昌鸡半只、芋头饭，含锅底。","188",{link:22,provisional:true});
    try {
      const first = await enqueue("二十二号套餐都有啥");
      const delivery = await next();
      assert.equal(delivery.event_id,first);
      assert.match(delivery.body,/文昌鸡半只/);
      assert.doesNotMatch(delivery.body,/188/);
      assert.equal(delivery.mode,"auto");
      await reset();
      const price = await enqueue("那22号套餐呢",{viewer:"viewer-a",context:{turns:["3号多少钱"]}});
      const priceJob = await next();
      assert.equal(priceJob.event_id,price);
      assert.match(priceJob.body,/商品页标价/);
      assert.doesNotMatch(priceJob.body,/188/);
      await reset();
      const standAlone = await enqueue("22号套餐呢",{context:{turns:["3号多少钱"]}});
      const desc = await next();
      assert.equal(desc.event_id,standAlone);
      assert.match(desc.body,/芋头饭/);
      assert.equal((await check("22号套餐能退吗")).fact,null);
      assert.equal((await check("22号套餐有什么","off")).fact,null);
      await pool.query("UPDATE knowledge SET detail='特价188元，含芋头饭。' WHERE id=$1",[seed]);
      assert.equal((await check("22号套餐都有啥")).fact,null);
    } finally {
      await reset();
      await pool.query("UPDATE knowledge SET deleted=true WHERE id=$1",[seed]);
    }
  });
  await t.test("full auto welcomes only greetings, recommends published menus, answers portion questions and clarifies ordinary gaps",async()=>{
    const seed=await item("套餐","21号｜测试鸡套餐","文昌鸡 1 只，米饭。","188",{link:21,provisional:true});
    try {
      await set("auto");
      for(const [message,extra,expected] of [
        ["主播你好",{priority:"P3",intent:"问候"},/你好|欢迎|嗨/],
        ["你家有啥好吃的",{intent:"口味"},/菜单里有.+几位/],
        ["文昌鸡大吗",{viewer:"one",context:{turns:["二十一号套餐呢"]}},/21号套餐.*文昌鸡1只.*重量还没核实/],
      ] as const) {
        const id=await enqueue(message,extra);
        const dispatch=await next();
        assert.equal(dispatch?.event_id,id,message);
        assert.equal(dispatch.mode,"auto");
        assert.match(dispatch.body,expected);
        assert.ok(fitsPublicReply(dispatch.body));
        await reset();
      }
      for(const [message,extra] of [
        ["哈哈",{priority:"P3"}],["主播你好",{priority:"P3",participantRole:"assistant"}],
        ["可以订位吗",{priority:"P1"}],["有过敏原吗",{priority:"P0"}],
      ] as const) assert.equal(await job(await enqueue(message,extra)),undefined,message);
      const id=await enqueue("主播你好",{priority:"P3"});
      await set("smart");assert.equal(await next(),null);assert.equal((await job(id)).status,"cancelled");
      for(const mode of ["smart","off"] as const){
        await set(mode);
        for(const q of ["主播你好","你家有啥好吃的","文昌鸡大吗","这个细节怎么理解"])
          assert.equal(await job(await enqueue(q,{priority:q==="主播你好"?"P3":"P2"})),undefined,q);
      }
    } finally {
      await reset();
      await pool.query("UPDATE knowledge SET deleted=true WHERE id=$1",[seed]);
    }
  });
  await t.test("both automatic modes enforce the budget at enqueue and on legacy queued work", async () => {
    const row = (await pool.query("SELECT id,detail FROM knowledge WHERE owner=$1 AND name='营业时间'",[owner])).rows[0];
    try {
      for (const mode of ["smart","auto"] as const) {
        await set(mode);
        const short = "早上十点开门，周三休息。";
        await pool.query("UPDATE knowledge SET detail=$2 WHERE id=$1",[row.id,short]);
        const id = await enqueue("几点开门");
        const queued = await job(id);
        assert.ok(queued && fitsPublicReply(queued.body));
        const long = "每天十点开门，" + "假期安排另行通知，".repeat(6) + "周三休息。";
        await pool.query("UPDATE knowledge SET detail=$2 WHERE id=$1",[row.id,long]);
        // Model a pre-upgrade job whose evidence and text are still current.
        await pool.query("UPDATE desktop_replies SET proof_key=NULL,body=$2 WHERE id=$1",[queued.id,"营业时间：" + long]);
        assert.equal(await next(),null);
        assert.equal((await job(id)).status,"cancelled");
        const multipart = await enqueue("几点开门");
        const parts = (await check("几点开门",mode)).fact!.parts!;
        assert.ok(parts.length >= 2 && parts.every(fitsPublicReply));
        assert.ok(parts.join("").endsWith("周三休息。"));
        for (const body of parts) {
          const claimed = await next();
          assert.equal(claimed?.body,body);
          await tx(c=>finishReplyAttempt(c,session,claimed.id,claimed.attempt_id,"submitted",null));
          await tx(c=>finishReplyAttempt(c,session,claimed.id,claimed.attempt_id,"submitted",null));
          // Advance the fixture clock past the per-room sending interval.
          await pool.query("UPDATE desktop_replies SET echo_started_at=now()-interval '10 seconds' WHERE event_id=$1",[multipart]);
        }
        assert.equal((await job(multipart)).status,"submitted");
        await reset();
      }
    } finally {
      await pool.query("UPDATE knowledge SET detail=$2 WHERE id=$1",[row.id,row.detail]);
      await reset();
    }
  });
  await t.test("an uncertain receipt stops multipart dispatch",async()=>{
    await set("auto");
    const faq = await item("常见问题","测试资料在哪领取","请在前台核对领取时间。".repeat(7));
    try {
      const event=await enqueue("测试资料在哪领取");
      const first=await next();assert.ok(first && fitsPublicReply(first.body));
      await tx(c=>finishReplyAttempt(c,session,first.id,first.attempt_id,"unknown","receipt_missing"));
      await tx(c=>finishReplyAttempt(c,session,first.id,first.attempt_id,"submitted",null));
      assert.equal((await job(event)).status,"unknown");
      assert.equal(await next(),null);
    } finally {await pool.query("UPDATE knowledge SET deleted=true WHERE id=$1",[faq]);await reset();}
  });
  await t.test("four diners get grounded alternatives when several serving ranges match", async()=>{
    const ids=[];
    try {
      for(const [link,name,range,flavor] of [
        [24,"海南糟粕醋",[3,4],"糟粕醋锅底，酸辣口"],[25,"大桌椰奶鸡",[4,5],"椰香浓"],
        [23,"清甜椰子鸡",[3,4],"汤底清甜"],[22,"海岛小聚椰奶鸡",[3,4],"椰奶锅底，椰香浓"],
        [29,"小桌餐",[2],"清甜"],
      ] as const) ids.push(await item("套餐",name,"菜单详情","199",{link,people:range,flavor,provisional:true}));
      await set("auto");
      for(const question of ["四个人推荐什么套餐","我们4个人吃，推荐哪个套餐？","有没有适合四个人的套餐"]){
        const fact=(await check(question)).fact;
        assert.match(fact?.text??"",/4位.*22号海岛小聚椰奶鸡（椰香）.*24号海南糟粕醋（酸辣）/);
        assert.doesNotMatch(fact!.text,/199|29号/);
        assert.ok(fitsPublicReply(fact!.text));
      }
      const question="四个人推荐什么套餐";
      const auto=await enqueue(question);
      const send=await next();
      assert.equal(send?.event_id,auto);assert.equal(send.mode,"auto");
      await reset();
      const stale=await enqueue(question);
      await pool.query("UPDATE knowledge SET deleted=true WHERE id=$1",[ids[0]]);
      assert.equal(await next(),null);assert.equal((await job(stale)).status,"cancelled");
      assert.equal((await check(question,"smart")).fact,null);
      assert.equal((await check(question+"，其中有人过敏")).fact,null);
    } finally {
      await reset();await pool.query("UPDATE knowledge SET deleted=true WHERE id=ANY($1::uuid[])",[ids]);
    }
  });
  await t.test("a missing, failed or late worker cannot release a placeholder to the room",async()=>{
    await set("auto");
    for (const question of ["门店地址","为什么海水是咸的","推荐一个"]) {
      const id=await enqueue(question,{state:"queued",version:"fixture-v1"});
      const {rows:[event]}=await pool.query("SELECT payload FROM events WHERE session_id=$1 AND event_id=$2",[session,id]);
      assert.equal(event.payload.agentPublic.policy,"answer-or-skip");
      assert.equal(await job(id),undefined);
      await pool.query("UPDATE events SET payload=payload||$2::jsonb WHERE event_id=$1",[id,{state:"failed"}]);
      assert.equal(await next(),null);
      assert.equal(await job(id),undefined);
    }
  });
  await t.test("family of five auto dispatch uses the valid serving range, smart requests confirmation", async () => {
    const question="荣山寮有什么好吃的 一家五口人过去吃饭 点什么套餐";
    const id=await item("套餐","5号｜海鲜合家餐","套餐明细","268",{link:5,people:[4,5],aliases:[]},"2099-12-31");
    try {
      await set("auto");
      const event=await enqueue(question);
      const claimed=await next();
      assert.equal(claimed?.event_id,event);
      assert.match(claimed.body,/5位.*海鲜合家餐.*4–5人/);
      assert.ok(fitsPublicReply(claimed.body));
      await reset();
      assert.equal((await check(question,"smart")).fact,null);
      assert.equal((await check(question+"，有人过敏")).fact,null);
      assert.equal((await check(question+"，预算只有50元")).fact,null);
      const status=await enqueue("房间有库存吗");assert.equal(await job(status),undefined);
    } finally { await pool.query("UPDATE knowledge SET deleted=true WHERE id=$1",[id]);await reset(); }
  });
  await t.test("a queued manual reply from an older client cannot write a partial draft", async () => {
    await set("off");
    const id = await enqueue("几点开门");
    await pool.query("INSERT INTO desktop_replies(session_id,event_id,body,mode) VALUES ($1,$2,$3,'manual')",[session,id,"字".repeat(51)]);
    assert.equal(await next(),null);
    assert.equal((await job(id)).failure_reason,"invalid_text");
    await reset();
  });
  await t.test("lowering mode cancels only disallowed queued automatic work in the same transaction",async () => {
    await set("auto");
    const high=await enqueue("几点开门"), combo=await enqueue("门店地址和营业时间"), hand=await enqueue("还有库存吗");
    assert.match((await pool.query("SELECT payload->>'autoReplyHint' AS hint FROM events WHERE session_id=$1 AND event_id=$2",[session,hand])).rows[0].hint,/库存/);
    assert.equal(await job(hand),undefined);
    await pool.query("INSERT INTO desktop_replies(session_id,event_id,mode,body) VALUES($1,$2,'manual','人工模拟')",[session,hand]);
    const inflight=await enqueue("荣山寮怎么玩");
    await pool.query("UPDATE desktop_replies SET status='inflight' WHERE session_id=$1 AND event_id=$2",[session,inflight]);
    assert.equal((await api(browserB,"setAutoReplies",{session,autoReplyMode:"smart"})).status,200);
    assert.equal((await job(combo)).status,"cancelled"); assert.equal((await job(high)).status,"queued");
    assert.equal((await job(hand)).status,"queued"); assert.equal((await job(inflight)).status,"inflight");
    await set("off"); assert.equal((await job(high)).status,"cancelled");
    assert.equal((await job(hand)).status,"queued"); assert.equal((await job(inflight)).status,"inflight");
    await set("auto"); assert.equal((await job(combo)).status,"cancelled");
    await reset();
  });
  await t.test("claim rechecks entity, date, weather revision, both halves, source switches and audience role",async () => {
    await set("auto");
    async function cancelled(q:string, edit:()=>Promise<unknown>) {
      const id=await enqueue(q); assert.equal((await job(id))?.status,"queued",q);
      await edit(); assert.equal(await next(),null,q); assert.equal((await job(id)).status,"cancelled",q);
    }
    await cancelled("3号多少钱",()=>pool.query("UPDATE knowledge SET price=40,updated=clock_timestamp() WHERE id=$1",[pear]));
    await cancelled("3号多少钱",()=>pool.query("UPDATE knowledge SET valid_until='2000-01-01' WHERE id=$1",[pear]));
    await pool.query("UPDATE knowledge SET valid_until='2099-12-31' WHERE id=$1",[pear]);
    await cancelled("门店地址和营业时间",()=>pool.query("UPDATE knowledge SET updated=clock_timestamp() WHERE id=$1",[hours]));
    await weather(Date.now());
    await cancelled("今天几点日落",()=>weather(Date.now()-10801000));
    await weather(Date.now());
    await cancelled("今天几点日落",()=>weather(Date.now()+1000,"18:20"));
    await cancelled("介绍一下荣山寮",()=>pool.query("UPDATE spaces SET common_enabled=false WHERE id=$1",[owner]));
    await pool.query("UPDATE spaces SET common_enabled=true WHERE id=$1",[owner]);
    const staff=await enqueue("几点开门");
    await pool.query("UPDATE events SET payload=payload||'{\"participantRole\":\"host\"}' WHERE session_id=$1 AND event_id=$2",[session,staff]);
    assert.equal(await next(),null); assert.equal((await job(staff)).status,"cancelled");
    await reset();
  });
  await t.test("dispatch waiting on a concurrent downgrade observes the committed lower mode",async () => {
    await set("auto");
    const id=await enqueue("3号多少钱，适合几个人");
    const c=await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("UPDATE sessions SET auto_reply_mode='smart' WHERE id=$1",[session]);
      const attempt=next();
      await c.query("COMMIT");
      assert.equal(await attempt,null);
    } finally { c.release(); }
    assert.equal((await job(id)).failure_reason,"auto_mode_changed");
    await reset();
  });
  await t.test("old evidence jobs, deduplication, an 8-second cooldown, expiry and scope checks",async () => {
    await set("smart");
    const id=await enqueue("几点开门"); await enqueue("几点开门",{},id);
    assert.equal((await pool.query("SELECT count(*)::int n FROM desktop_replies WHERE session_id=$1",[session])).rows[0].n,1);
    await pool.query("UPDATE desktop_replies SET proof_key=NULL WHERE session_id=$1 AND event_id=$2",[session,id]);
    assert.equal(await tx(c=>claim(c,{...scope,owner:other})),null);
    assert.equal(await tx(c=>claim(c,{...scope,room:"72"})),null);
    const claims=await Promise.all([next(),next()]);
    assert.equal(claims.filter(Boolean).length,1);
    assert.equal(claims.find(Boolean).event_id,id);
    await pool.query("UPDATE desktop_replies SET status='submitted',updated=now() WHERE session_id=$1 AND event_id=$2",[session,id]);
    const later=await enqueue("门店地址");
    assert.equal(await next(),null);
    await pool.query("UPDATE desktop_replies SET updated=now()-interval '9 seconds' WHERE session_id=$1 AND event_id=$2",[session,id]);
    assert.equal((await next()).event_id,later);
    await reset();
    const expired=await enqueue("门店地址");
    await pool.query("UPDATE desktop_replies SET created=now()-interval '46 seconds' WHERE session_id=$1 AND event_id=$2",[session,expired]);
    assert.equal(await next(),null); assert.equal((await job(expired)).status,"expired");
    for(const extra of [{priority:"P0"},{blocked:true},{ignored:true},{participantRole:"assistant"},{group:"different"}])
      assert.equal(await job(await enqueue("几点开门",extra)),undefined);
  });
});
