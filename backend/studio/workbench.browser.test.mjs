// Non-production acceptance test. All "Douyin" navigation is intercepted locally.
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {randomBytes,randomUUID} from "node:crypto";
import {once} from "node:events";
import {resolve,extname,sep} from "node:path";
import {fileURLToPath} from "node:url";
import {readFile,mkdtemp,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {createServer} from "node:http";
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import WebSocket from "ws";
import {submit,senderStatus} from "./windows/sender.mjs";
const room="123456";
const menus=[
  {link:1, name:"文昌椰奶鸡双人餐", detail:"文昌鸡半只，松阪猪肉、墨鱼丸、木瓜、玉米、响铃卷，芋头饭；含调料、锅底。"},
  {link:2, name:"海岛小聚椰奶鸡", detail:"文昌鸡一只，松阪猪肉、虾滑、墨鱼丸、玉米、响铃卷、木瓜，鲜榨椰奶、芋头饭；含调料、锅底。"},
];
async function manualControls({desk, chrome, chat}) {
  const actions=desk.getByRole("group",{name:"公屏回复操作"});
  const button=name=>actions.getByRole("button",{name,exact:true});
  const receipt=()=>actions.getByText(/手动回复.*已在抖音页面提交/).waitFor({timeout:25000});
  const longText="这道菜用椰奶煮鸡，汤底带椰香，喜欢清淡口味可以尝尝。"+"一家人来吃可以先确认人数，再看套餐里的配菜和份量。";
  chat("manual-edit","主播你好");
  await desk.locator(".chat button.message").filter({hasText:"主播你好"}).first().click();
  for(const label of ["复制","编辑","发送"]) await button(label).waitFor();
  await button("编辑").click();
  const box=actions.getByRole("textbox");
  const ready=()=>desk.waitForFunction(()=>!!document.querySelector("[data-public-send]:enabled"),null,{timeout:16000});
  await box.fill("海边见");
  await ready();
  await box.press("Shift+Enter");
  await box.press("End");
  await box.press("a");
  assert.match(await box.inputValue(),/海边见\na/);
  await box.dispatchEvent("keydown",{key:"Enter",code:"Enter",isComposing:true,bubbles:true});
  assert.deepEqual(await chrome.evaluate(()=>window.sent),[]);
  await box.fill("🌊".repeat(281));assert.ok(await button("发送").isDisabled());
  await box.fill(longText);
  await actions.getByText(/分 2 段发送/).waitFor();
  await ready();
  await desk.context().grantPermissions(["clipboard-read","clipboard-write"],{origin:new URL(desk.url()).origin});
  await button("复制").click();
  assert.equal(await desk.evaluate(()=>navigator.clipboard.readText()),longText);
  await box.press("Enter");
  await desk.keyboard.press("Enter");
  await receipt();
  await chrome.waitForFunction(()=>window.sent.length===2,null,{timeout:20000});
  assert.equal(await chrome.evaluate(()=>window.sent.join("")),longText);
  chat("manual-button","大家好");
  const select=desk.locator(".chat button.message").filter({hasText:"大家好"}).first();
  await select.click();
  await button("发送").click();
  await receipt();
  assert.equal(await chrome.evaluate(()=>window.sent.length),3);
  chat("manual-shortcut","晚上好");
  await desk.locator(".chat button.message").filter({hasText:"晚上好"}).first().click();
  await desk.keyboard.press("Enter");
  await receipt();
  assert.equal(await chrome.evaluate(()=>window.sent.length),4);
  console.log("PASS inline copy/edit/send, click, Enter from selection and editor, IME, Shift+Enter, length and duplicate-press protection");
}
async function verifyRecall({desk,chrome,chat,context,base}) {
  const a="ab".repeat(32), b="cd".repeat(32), c="ef".repeat(32);
  const select=async q => {
    const entry=desk.locator(".chat button.message").filter({hasText:q}).last();
    await entry.click();
  };
  const actions=desk.getByRole("group",{name:"公屏回复操作"});
  const review="你刚才问的是「3号套餐有什么」。";
  chat("a-menu","3号套餐有什么",a);
  await select("3号套餐有什么");
  chat("b-parking","停车场有吗",b);
  await select("停车场有吗");
  chat("a-recall","我刚问了什么",a);
  await select("我刚问了什么");
  await desk.getByText(review,{exact:true}).first().waitFor();
  assert.deepEqual(await chrome.evaluate(()=>window.sent),[]);
  await actions.getByRole("button",{name:"编辑",exact:true}).click();
  const editor=actions.getByRole("textbox");await editor.fill("3号258元，元旦也来玩。");
  await actions.getByRole("button",{name:"发送",exact:true}).click();
  await chrome.waitForFunction(()=>window.sent.length===1);
  assert.deepEqual(await chrome.evaluate(()=>window.sent),["3号258米，元旦也来玩。"]);
  const mode=desk.getByRole("region",{name:"本场自动回复"}).getByText("完全自动",{exact:true});
  const saved=desk.waitForResponse(r=>r.url().endsWith("/api/workspace") && r.request().postDataJSON().action==="setAutoReplies");
  await mode.click();assert.ok((await saved).ok());await desk.close();
  chat("b-recall","你还记得我刚刚问了啥吗？",b);
  chat("c-recall","我刚问了什么",c);
  await chrome.waitForFunction(()=>window.sent.length>=2,null,{timeout:25000});
  assert.deepEqual(await chrome.evaluate(()=>window.sent),["3号258米，元旦也来玩。","你刚才问的是「停车场有吗」。"]);
  chat("auto-price","3号多少钱",a);
  await chrome.waitForFunction(()=>window.sent.length>=3,null,{timeout:25000});
  assert.match(await chrome.evaluate(()=>window.sent[2]),/258米/);
  const read=await context.request.post(base+"api/workspace",{
    headers:{"X-Tide":"1",Origin:new URL(base).origin},data:{action:"read",request:randomUUID()}});
  assert.ok(read.ok());
  const state=await read.json();
  const other=state.events.find(e=>e.payload?.content==="我刚问了什么" && !e.delivery && e.payload?.publicDecision==="skip");
  assert.ok(other && !other.payload.publicDraft,"unknown viewer must not inherit another viewer's context");
  console.log("PASS automatic verified price written as 258米, third viewer receives no borrowed history");
  console.log("PASS screen replay, two interleaved viewer identities, manual currency conversion, automatic own-turn recall");
}
const longQuestion="为什么落日有时候看起来比中午红";
const longAnswer="夕阳的光要穿过更长的大气，蓝光更容易在路上被散射掉。" +
  "剩下的暖色光进入眼睛，所以傍晚常能看到偏红的太阳。";
async function verifyAdviceModes({desk,chrome,chat,context,base}) {
  await desk.getByRole("region",{name:"本场自动回复"}).waitFor();
  const ask="为什么海水是咸的", expected=agentExamples[0][1];
  async function snapshot(){
    const r=await context.request.post(base+"api/workspace",{headers:{"X-Tide":"1",Origin:new URL(base).origin},data:{action:"read",request:randomUUID()}});
    assert.ok(r.ok(),"read status "+r.status());return r.json();
  }
  async function result(q,index,sent){
    for(let i=0;i<110;i++){
      const data=await snapshot();
      const row=data.events.filter(e=>e.payload?.content===q)[index];
      if(row?.payload.state==="ready" && (sent ? row.delivery==="submitted" : !row.delivery)) return row;
      await new Promise(resolve=>setTimeout(resolve,230));
    }
    throw Error("missing expected advice or receipt: "+q);
  }
  for(const [i,label] of ["仅提示","智能模式","完全自动"].entries()){
    if(i){
      const changed=desk.waitForResponse(r=>r.url().endsWith("/api/workspace") && r.request().postDataJSON().action==="setAutoReplies");
      await desk.getByRole("region",{name:"本场自动回复"}).getByText(label,{exact:true}).click();assert.ok((await changed).ok());
    }
    chat("mode-advice-"+i,ask);
    const row=await result(ask,i,i===2);
    assert.equal(row.payload.publicDraft,expected);
    assert.equal(row.payload.publicDecision,"general");
    if(i===0){
      chat("long-preview",longQuestion);
      assert.equal((await result(longQuestion,0,false)).payload.publicDraft,longAnswer);
      await desk.locator(".chat button.message").filter({hasText:longQuestion}).first().click();
      const panel=desk.getByRole("group",{name:"公屏回复操作"});
      await panel.getByText(/分 2 段发送/).waitFor();
      await panel.getByRole("button",{name:"发送",exact:true}).click();
      await result(longQuestion,0,true);
      assert.equal(await chrome.evaluate(()=>window.sent.join("")),longAnswer);
    }
    if(i===1) {
      chat("smart-grounded","门店地址");
      const grounded=await result("门店地址",0,true);
      assert.equal(grounded.payload.publicDraft,"来荣山寮渔港路8号就行。");
      assert.equal(grounded.delivery_mode,"auto");
    }
  }
  assert.deepEqual(await chrome.evaluate(()=>window.sent.slice(2)),["来荣山寮渔港路8号就行。",expected]);
  console.log("PASS full model draft in preview, one click, two ordered receipts including the last sentence");
  console.log("PASS same AI draft in all three modes, hint-only silent, smart sourced answer, automatic eligible answer, no duplicate");
}
async function verifyWeather({desk,chrome,chat,context,base}){
  const mode=desk.getByRole("region",{name:"本场自动回复"}).getByText("完全自动",{exact:true});
  const changed=desk.waitForResponse(r=>r.url().endsWith("/api/workspace") && r.request().postDataJSON().action==="setAutoReplies");
  await mode.click();assert.ok((await changed).ok());await desk.close();
  for(const [index,[q,pattern]] of [["今天能看到日落吗",/17:59日落.*云量96%.*观赏条件偏弱.*现场/],
    ["今天天气好吗",/24℃.*降雨概率9%/]].entries()){
    chat("weather-repro-"+index,q);
    await chrome.waitForFunction(n=>window.sent.length>n,index,{timeout:26000});
    assert.match(await chrome.evaluate(i=>window.sent[i],index),pattern);
  }
  for(let i=0;i<30;i++){
    const res=await context.request.post(base+"api/workspace",{headers:{"X-Tide":"1",Origin:new URL(base).origin},data:{action:"read",request:randomUUID()}});
    const data=await res.json();
    const answers=data.events.filter(e=>e.delivery==="submitted" && e.delivery_mode==="auto");
    if(answers.length===2 && answers.every(e=>e.payload.agentAnswer.forecast && e.payload.reference.startsWith("Open-Meteo"))){
      assert.deepEqual(answers.map(e=>e.payload.voiceRoute),["采用已核实预报","豆包撰写"]);
      console.log("PASS model skip and numbered forecast citation: both questions submitted once with sourced receipts, workbench closed");return;
    }
    await new Promise(resolve=>setTimeout(resolve,300));
  }
  assert.fail("missing forecast receipts");
}
async function handsFree({desk,context,chrome,base,chat}) {
  const mode=desk.getByRole("region",{name:"本场自动回复"}).getByText("完全自动",{exact:true});
  const saved=desk.waitForResponse(r=>r.url().endsWith("/api/workspace") &&
    r.request().postDataJSON().action==="setAutoReplies");
  await mode.click();
  const state=await (await saved).json();
  assert.equal(state.sessions.find(s=>s.id===state.view).autoReplyMode,"auto");
  await desk.close();
  const local=process.argv.includes("--local-live");
  const party=process.argv.includes("--party-menu");
  const agent=process.argv.includes("--agent-public");
  const questions=local||party||agent?[]:["一号套餐都有啥","2号套餐呢"];
  if(!local && !party && !agent){
    for(const [i,q] of questions.entries()) chat("handsfree-"+i,q);
    const expected=menus.map(m=>m.link+"号"+m.name+"："+m.detail).join("");
    await chrome.waitForFunction(s=>window.sent.join("")===s,expected,{timeout:70000});
    const parts=await chrome.evaluate(()=>window.sent);
    assert.ok(parts.length>2 && parts.every(x=>x && [...x].length<=50));
  }
  const more=agent ? agentExamples.map(([q,reply])=>[q,new RegExp("^"+reply+"$","u")]) : party ? [
    ["四个人推荐什么套餐",/4位.*2号海岛小聚椰奶鸡.*4号海南糟粕醋（酸辣）/],
    ["有没有适合四个人的套餐",/4位.*2号海岛小聚椰奶鸡.*4号海南糟粕醋（酸辣）/],
  ] : local ? [
    ["停车位多吗",/荣山寮村第4停车场.*现场/],
    ["有晚霞吗",/17:59日落.*96%.*晚霞观赏条件偏弱/],
    ["看得到日落吗",/17:59日落.*96%.*现场/],
    ["天气咋样",/气温24℃.*降雨概率9%/],
  ] : [
    ["主播你好",/欢迎|你好|嗨/],
    ["你家有啥好吃的",/1号.*文昌椰奶鸡.*几位/],
    ["三号套餐呢",/3号.*海南椰子鸡.*文昌鸡/],
    ["文昌鸡大吗",/3号套餐.*文昌鸡1只.*重量还没核实/],

  ];
  for (const [i,[question,expect]] of more.entries()) {
    const before=await chrome.evaluate(()=>window.sent.length);
    chat("everyday-"+i,question);
    await chrome.waitForFunction(n=>window.sent.length>n,before,{timeout:20000});
    const text=await chrome.evaluate(n=>window.sent.slice(n).join(""),before);
    assert.match(text,expect,question);
    assert.ok([...text].length<=50);
    questions.push(question);
  }
  const quiet=["你猜我口袋里有几枚硬币","这个细节怎么理解","海浪卷起来是什么形状","猜猜我桌上的纸折了几次"];
  if(agent){
    const [question,reply]=agentExamples[3];
    const before=await chrome.evaluate(()=>window.sent.length);
    chat("parking-a",question);
    chat("parking-a",question); // transport replay
    chat("parking-b",question,"cd".repeat(32)); // a second viewer, same wording
    await chrome.waitForFunction(n=>window.sent.length>=n+2,before,{timeout:36000});
    assert.deepEqual(await chrome.evaluate(n=>window.sent.slice(n),before),[reply,reply]);
  }
  const beforeQuiet=await chrome.evaluate(()=>window.sent.length);
  if(agent) for(const [i,q] of quiet.entries()) chat("quiet-"+i,q);
  for(let i=0;i<90;i++){
    const res=await context.request.post(base+"api/workspace",{
      headers:{"X-Tide":"1",Origin:new URL(base).origin}, data:{action:"read",request:randomUUID()},
    });
    assert.ok(res.ok());
    const data=await res.json();
    const withheld=!agent || quiet.every(q=>data.events?.some(e=>e.payload?.content===q && e.payload.publicDecision==="skip" && !e.delivery && !e.payload.publicDraft));
    if (withheld && questions.every(q=>data.events?.some(e=>e.payload?.content===q &&
      e.delivery_mode==="auto" && e.delivery==="submitted" && (!agent || (e.payload?.publicPlanLocked==="agent" && e.payload?.publicDraft===agentExamples.find(([ask])=>ask===q)?.[1]))))){
      if(agent) {
        const parking=data.events.filter(e=>e.payload?.content===agentExamples[3][0]);
        assert.equal(parking.length,3);
        assert.equal(new Set(parking.map(e=>e.event_id)).size,3);
        if(!parking.every(e=>e.delivery==="submitted" && e.delivery_mode==="auto")) continue;
        assert.equal(await chrome.evaluate(()=>window.sent.length),beforeQuiet);
        console.log("PASS repeated viewer questions submitted individually, one event replay deduplicated");
      }
      console.log("PASS hands-free:",questions.length,"viewer questions, workbench closed, browser submitted and acknowledged each",agent?"general and grounded answers; four abstentions without delivery":party?"party menus":local?"local guide and weather":"menus and conversation");
      return;
    }
    await new Promise(r=>setTimeout(r,300));
  }
  assert.fail("missing automatic submission receipts");
}
const agentExamples=[
  ["为什么海水是咸的","河流把岩石里的盐分带进海里，海水蒸发后盐分留了下来。","咨询"],
  ["彩虹为什么是弯的","不同方向的水滴把特定角度的光送到眼睛里，我们看到的就是一段圆弧。","咨询"],
  ["四个人推荐什么套餐","4位想吃椰香可以选2号，想吃酸辣可以选4号。","套餐"],
  ["好停车吗","高德搜荣山寮村第4停车场就行，空位还得看现场。","停车"],
  ["能看到晚霞吗","预计17:59日落，云量96%，晚霞不一定能看到。","日出日落"],
  ["好停车吗？能看到晚霞吗","高德搜荣山寮村第4停车场，余位看现场。预计17:59日落，晚霞不一定看得到。","停车"],
];
assert.match(process.env.TIDE_DB??"",/^tide_[a-z0-9_]+_test$/);
if(process.argv[2]==="fixture") {
  const {db,startAuthorized}=await import("../workspace.ts");
  const {createApp}=await import("../server.ts");
  const {serve}=await import("./gateway.mjs");
  const {receiver}=await import("./receiver.mjs");
  const {EventBus}=await import("../vendor/dyhub/pipeline/eventBus.ts");
  const dir=await mkdtemp(tmpdir()+"/tide-desk-ui-"), studio=dir+"/studio";
  if(process.argv.includes("--local-live") || process.argv.includes("--agent-public")){
    const day=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
    const hours=Array.from({length:24},(_,i)=>day+"T"+String(i).padStart(2,"0")+":00");
    process.env.TIDE_FORECAST=dir+"/weather.json";
    await writeFile(process.env.TIDE_FORECAST,JSON.stringify({latitude:20.024,longitude:110.15,timezone:"Asia/Shanghai",
      updated:new Date().toISOString(),daily:{time:[day],sunrise:[day+"T07:00"],sunset:[day+"T17:59"]},
      hourly:{time:hours,temperature_2m:hours.map(()=>24),precipitation_probability:hours.map(()=>9),
        cloud_cover:hours.map(()=>96),visibility:hours.map(()=>17400)}}));
  }
  const owner=(await db.query("INSERT INTO spaces(digest) VALUES($1) RETURNING id",[randomBytes(32).toString("hex")])).rows[0].id;
  for (const m of [...menus,{link:3,name:"海南椰子鸡",detail:"文昌鸡 1 只、猪五花卷、木瓜，含锅底。"}]) await db.query(
    "INSERT INTO knowledge(owner,category,name,detail,price,spec) VALUES ($1,'套餐',$2,$3,188,$4)",
    [owner,m.link+"号｜"+m.name,m.detail,{link:m.link,aliases:[],people:m.link===1?[2]:[3,4],flavor:"椰香",provisional:true}],
  );
  if(process.argv.includes("--advice-modes")) await db.query(
    "INSERT INTO knowledge(owner,category,name,detail) VALUES($1,'门店信息','门店地址','荣山寮渔港路8号')",[owner]);
  if(process.argv.includes("--recall")) await db.query(
    "UPDATE knowledge SET price=258,valid_until=current_date+7,spec=spec-'provisional' WHERE owner=$1 AND spec->>'link'='3'",[owner]);
  if(process.argv.includes("--party-menu") || process.argv.includes("--agent-public")) await db.query(
    "INSERT INTO knowledge(owner,category,name,detail,price,spec) VALUES ($1,'套餐','4号｜海南糟粕醋','菜单菜品',188,$2)",
    [owner,{link:4,people:[3,4],aliases:[],flavor:"糟粕醋锅底，酸辣口",provisional:true}],
  );
  Object.assign(process.env,{TIDE_SINGLE_STORE:"1",TIDE_COLLECTOR_SOCKET:dir+"/collector",TIDE_HUB_BINDINGS:JSON.stringify([{owner,room,roomId:room}])});
  if(process.argv.includes("--agent-public") || process.argv.includes("--recall")){
    await db.query("UPDATE spaces SET ai_enabled=true WHERE id=$1",[owner]);
    const {step}=await import("../agent-worker.ts");
    const transport=async(_url,options)=>{
      const request=JSON.parse(options.body),packet=JSON.parse(request.messages[1].content);
      assert.match(request.messages[0].content,/45字/);
      if(process.argv.includes("--recall")){
        assert.ok(!packet.当前弹幕.includes("我刚问"),"bounded own-turn recall requires no model");
        if(packet.当前弹幕==="3号多少钱"){
          assert.match(packet.核定事实,/258元/);
          return Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify({
            decision:"grounded",scene:"意向客户",intents:["价格"],reply:packet.核定事实,sources:[]
          })}}]});
        }
      }
      assert.equal(packet.输出位置,"直播公屏");
      if(process.argv.includes("--advice-modes") && packet.当前弹幕===longQuestion)
        return Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify({
          decision:"general",scene:"一般咨询",intents:["咨询"],reply:longAnswer,sources:[]
        })}}]});
      if(process.argv.includes("--advice-modes") && packet.当前弹幕==="门店地址"){
        assert.match(packet.核定事实,/渔港路8号/);
        return Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify({
          decision:"grounded",scene:"一般咨询",intents:["地址"],reply:"来荣山寮渔港路8号就行。",sources:[]
        })}}]});
      }
      if(process.argv.includes("--weather-repro")){
        assert.equal(packet.有效资料.length,1);
        assert.equal(packet.有效资料[0].描述,packet.核定事实);
        const answer=packet.当前弹幕==="今天能看到日落吗" ? {decision:"skip"} : {
          decision:"grounded",scene:"天气环境",intents:["天气"],sources:["1"],reply:"荣山寮预报24℃，降雨概率9%。"};
        return Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify(answer)}}]});
      }
      const hit=agentExamples.find(([q])=>q===packet.当前弹幕);
      if(!hit){
        if(packet.当前弹幕==="猜猜我桌上的纸折了几次") return new Response("",{status:503});
        const filler=packet.当前弹幕==="这个细节怎么理解";
        return Response.json({choices:[{finish_reason:"stop",message:{content:packet.当前弹幕==="海浪卷起来是什么形状"?"{":JSON.stringify({
          decision:filler?"general":"skip",scene:"一般咨询",intents:["咨询"],reply:filler?"这个细节我还没查到。":"",sources:[]
        })}}]});
      }
      if(hit[0].includes("套餐")){assert.match(packet.核定事实,/2号.*4号/);assert.doesNotMatch(packet.核定事实,/188元/);}
      if(hit[0].includes("停车"))assert.match(packet.核定事实,/第4停车场/);
      if(hit[0].includes("晚霞"))assert.match(packet.核定事实,/17:59/);
      return Response.json({choices:[{finish_reason:"stop",message:{content:JSON.stringify({
        decision:hit[2]==="咨询"?"general":"grounded",scene:hit[2]==="咨询"?"一般咨询":hit[2]==="套餐"?"意向客户":"天气环境",intents:[hit[2]],reply:hit[1],sources:[]
      })}}],usage:{prompt_tokens:1,completion_tokens:1}});
    };
    let busy=false;
    setInterval(async()=>{if(busy)return;busy=true;try{await step(transport);}finally{busy=false;}},100);
  }
  const bus=new EventBus(), receiverServer=await receiver(studio,room,randomBytes(32).toString("hex"),bus);
  await serve(process.env.TIDE_COLLECTOR_SOCKET,new Set([room]),receiverServer,bus);
  const api=createApp(), root=fileURLToPath(new URL("../../web/out/",import.meta.url));
  const http=createServer(async(req,res)=>{
    if(req.url.startsWith("/tide-copilot/api/")){req.url=req.url.slice("/tide-copilot/api".length);api.emit("request",req,res);return;}
    const url=new URL(req.url,"http://localhost"), file=resolve(root,"."+url.pathname.slice("/tide-copilot".length)+(url.pathname.endsWith("/")?"index.html":""));
    if(!file.startsWith(resolve(root)+sep)) return res.writeHead(404).end();
    try{
      const bytes=await readFile(file);
      const mime={".html":"text/html; charset=utf-8",".css":"text/css",".js":"text/javascript",".svg":"image/svg+xml",".webp":"image/webp",".woff2":"font/woff2"};
      res.writeHead(200,{"Content-Type":mime[extname(file)]||"application/octet-stream"}).end(bytes);
    }catch{res.writeHead(404).end();}
  });
  http.listen(0,"127.0.0.1");await once(http,"listening");
  process.env.TIDE_ORIGIN="http://127.0.0.1:"+http.address().port;
  await startAuthorized();
  process.stdout.write(JSON.stringify({base:process.env.TIDE_ORIGIN+"/tide-copilot/",studio,code:receiverServer.issue().code})+"\n");
  process.stdin.resume();process.stdin.once("end",()=>process.exit(0));
}else{
  const req=createRequire(process.env.TIDE_TEST_PLAYWRIGHT);
  const {chromium}=req("playwright"), binary=(await import(req.resolve("@sparticuz/chromium"))).default;
  const server=spawn("runuser",["-u","tide_copilot","--","env","TIDE_DB="+process.env.TIDE_DB,"node",process.env.TIDE_TEST_FIXTURE,"fixture",...process.argv.slice(2)],{stdio:["pipe","pipe","inherit"]});
  let browser,ws,interval;
  try{
    const lines=createInterface({input:server.stdout});
    const {base,studio,code}=JSON.parse((await once(lines,"line"))[0]);lines.close();
    browser=await chromium.launch({executablePath:await binary.executablePath(),args:binary.args});
    const context=await browser.newContext({viewport:{width:1440,height:900},locale:"zh-CN"});
    await context.route("https://live.douyin.com/**",r=>r.fulfill({contentType:"text/html",body:'<meta charset="utf-8"><div data-e2e="live-chatting"><div contenteditable="true" data-slate-editor="true"><span data-slate-zero-width="n">&#8203;</span></div></div>'}));
    const chrome=await context.newPage();await chrome.goto("https://live.douyin.com/"+room);
    await context.addCookies([{name:"sessionid",value:"fixture",url:chrome.url()}]);
    await chrome.evaluate(()=>{
      const e=document.querySelector("[contenteditable]"),empty=e.innerHTML;
      window.sent=[];
      e.onbeforeinput=ev=>{if(ev.inputType==="insertText"){ev.preventDefault();e.textContent=ev.data;}};
      e.onkeydown=ev=>{if(ev.key==="Enter"){ev.preventDefault();window.sent.push(e.textContent);e.innerHTML=empty;}};
    });
    ws=new WebSocket("ws+unix://"+studio+":/studio",{headers:{authorization:"Pair "+code}});
    const boot=randomUUID();let run, sync, ticket, dispatchCount=0;
    const signal=async()=>{
      const reason=await senderStatus(chrome,room);
      if(ws.readyState===WebSocket.OPEN) ws.send(JSON.stringify({boot,run,sync,roomId:room,sender:reason==="ready",senderReason:reason,clientVersion:"1.4.3"}));
    };
    ws.on("message",async bytes=>{
      const f=JSON.parse(bytes.toString());
      if(f.token)ws.send(JSON.stringify({access:"open"}));
      if(f.ticket)ticket=f.ticket;
      if(f.command){
        dispatchCount++;const receipt=await submit(chrome,room,f.command.text,()=>f.run===run);
        ws.send(JSON.stringify({run,sync,roomId:room,ack:{id:f.command.id,...receipt}}));
      }else if(Object.hasOwn(f,"run")){
        run=f.run;sync=f.sync;if(run)ws.send(JSON.stringify({run,sync,roomId:room,status:"live"}));await signal();
      }
    });
    interval=setInterval(()=>void signal().catch(()=>{}),1000);
    for(let i=0;i<100 && !(run && ticket);i++)await new Promise(r=>setTimeout(r,100));
    assert.ok(run && ticket);
    const desk=await context.newPage(),errors=[];desk.on("pageerror",e=>errors.push(e.message));
    desk.setDefaultTimeout(11000);
    await desk.goto(base+"#device="+ticket);
    const chat = (id,content,viewer="ab".repeat(32))=>ws.send(JSON.stringify({run,sync,roomId:room,event:{
      type:"chat",id,roomId:room,ts:Date.now(),user:{viewer,nickname:viewer.startsWith("ab")?"测试观众":"第二位观众"},data:{content}
    }}));
    if (process.argv.includes("--weather-repro")) await verifyWeather({desk,chrome,chat,context,base});
    else if (process.argv.includes("--advice-modes")) await verifyAdviceModes({desk,chrome,chat,context,base});
    else if (process.argv.includes("--recall")) await verifyRecall({desk,chrome,chat,context,base});
    else if (process.argv.includes("--handsfree")) {
      if(process.argv.includes("--manual-controls")) await manualControls({desk,chrome,chat});
      await handsFree({desk,context,chrome,base,chat});
    } else {
      await desk.getByRole("group",{name:"采集端，监听中"}).waitFor();
      assert.equal(new URL(desk.url()).hash,"");
      await desk.getByRole("group",{name:"公屏发送，可发送"}).waitFor();
      await desk.getByRole("group",{name:"本机麦克风，未启用"}).waitFor();
      await desk.getByRole("group",{name:"语音识别，未启用"}).waitFor();
      const modes = desk.getByRole("region", {name:"本场自动回复"});
      const picked = page => page.getByRole("region", {name:"本场自动回复"}).locator("button[data-selected]");
      await picked(desk).filter({hasText:"仅提示"}).waitFor();
      const second = await context.newPage();
      await second.goto(base);
      for (const [label, value] of [["完全自动","auto"],["智能模式","smart"],["仅提示","off"]]) {
        const saved = desk.waitForResponse(r => r.url().endsWith("/api/workspace")
          && r.request().postDataJSON().action === "setAutoReplies");
        await modes.getByText(label, {exact:true}).click();
        const res = await saved;
        assert.ok(res.ok());
        assert.equal(res.request().postDataJSON().autoReplyMode, value);
        const state = await res.json();
        assert.equal(state.sessions.find(s => s.id === state.view).autoReplyMode, value);
        await picked(desk).filter({hasText:label}).waitFor();
        await second.reload();
        await picked(second).filter({hasText:label}).waitFor();
      }
      await second.close();
      assert.equal(dispatchCount, 0);
      console.log("PASS all three reply modes persisted across two PC views without dispatching a message");
      await manualControls({desk,chrome,chat});
      assert.equal(dispatchCount,4);
      await chrome.evaluate(()=>document.querySelector("[contenteditable]").textContent="手写草稿");await signal();
      const draft=desk.getByRole("group",{name:"公屏发送，有草稿"});await draft.hover();
      await draft.getByRole("tooltip").waitFor();
      if (process.env.TIDE_TEST_SCREENSHOT) {
        await desk.setViewportSize({width:1440,height:900});
        await desk.mouse.move(0,0);
        await desk.screenshot({path:process.env.TIDE_TEST_SCREENSHOT});
      }
      await desk.getByRole("navigation",{name:"主导航"}).getByRole("button",{name:/^(助播引导|场次管理)$/}).click();
      await desk.getByRole("heading",{name:/^(连接直播间|商家直播间)$/}).waitFor();
      assert.equal(await desk.getByText("共享商家工作台",{exact:true}).count(),0);
      assert.equal(await desk.getByText("数据来源",{exact:true}).count(),0);
      for(const width of [1280,1920]){
        await desk.setViewportSize({width,height:900});
        assert.ok(await desk.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      }
      await desk.reload();await desk.getByRole("group",{name:"采集端，监听中"}).waitFor();
      assert.deepEqual(errors,[]);
      console.log("PASS authenticated single-store PC UI → real API → PG → private WS → Chromium Slate Enter → UI receipt; draft tooltip, length, idle audio, reload, widths 1280/1920");
    }
  }finally{clearInterval(interval);ws?.terminate();await browser?.close();server.stdin.end();}
}
