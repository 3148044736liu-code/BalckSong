import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
import test from "node:test";
import WebSocket from "ws";
import { createApp } from "./server.ts";
import { db, startAuthorized } from "./workspace.ts";
import { claim } from "./desktop.ts";
import { liveStaff } from "./participants.ts";
import { EventBus } from "./vendor/dyhub/pipeline/eventBus.ts";
import { receiver } from "./studio/receiver.mjs";
import { displayUser, publicChatText } from "./studio/display-user.mjs";
import { avatarDecoder, fixtureAvatar } from "./tests/avatar-frames.mjs";
import { acceptRoomSnapshot } from "./studio/windows/room-snapshot.mjs";
import { serve } from "./studio/gateway.mjs";

const socket = process.env.TIDE_PARTICIPANT_TEST_SOCKET;
assert.equal(process.env.TIDE_DB, "tide_participants_test");
assert.match(socket ?? "", /^\/tmp\/(?:field14-participants|field15-avatars)-pg\.[a-zA-Z0-9]+$/);
db.options.host = socket;
db.options.port = Number(process.env.PGPORT);
async function until(get, label) {
  for (let i = 0; i < 120; i++) {
    const value = await get();
    if (value) return value;
    await wait(100);
  }
  throw Error("Timed out waiting for " + label);
}

test("authorized capture, historical roles and staff re-entry", async t => {
  const dir = await mkdtemp(tmpdir()+"/field14-participant-device-");
  const room = "123456", otherRoom = "654321", boot = randomUUID(), bus = new EventBus();
  process.env.TIDE_SYNC_ROOMS = otherRoom;
  delete process.env.TIDE_SINGLE_STORE;
  delete process.env.TIDE_HUB_BINDINGS;
  process.env.TIDE_COLLECTOR_SOCKET = dir+"/collector";
  process.env.TIDE_FORECAST = dir+"/no-forecast";
  const device = await receiver(dir+"/studio",room,createHash("sha256").update(randomBytes(32)).digest("hex"),bus);
  const stop = await serve(dir+"/collector",new Set([room]),device,bus);
  const app = createApp();
  app.listen(0,"127.0.0.1");
  await once(app,"listening");
  let ws, heartbeat, run, snapshot, finishSession, version = "1.3.0";
  let heldId, heldCommand;
  t.after(async () => {
    try {
      if (finishSession) await finishSession();
    } finally {
      clearInterval(heartbeat);
      ws?.terminate();
      await stop();
      device.close();
      await new Promise(resolve => app.close(resolve));
      await db.end();
      await rm(dir,{recursive:true,force:true});
    }
  });
  function browser() {
    let cookie = "";
    return async (action, params={}, status=200) => {
      const response = await fetch("http://127.0.0.1:"+app.address().port+"/workspace", {
        method:"POST",headers:{"content-type":"application/json","x-tide":"1",cookie},
        body:JSON.stringify({action,request:randomUUID(),...params}),
      });
      if (response.headers.has("set-cookie")) cookie = response.headers.get("set-cookie").split(";")[0];
      const body = await response.json();
      assert.equal(response.status,status, action+" "+(body.error ?? ""));
      return body;
    };
  }
  const a = browser(), guest = browser();
  const {workspace:owner} = await a("open");
  await guest("open");
  process.env.TIDE_HUB_BINDINGS = JSON.stringify([{owner,room,roomId:room}]);
  await guest("participantSettings",{},403);
  const empty = await a("participantSettings");
  assert.equal(empty.revision,null);
  await a("saveParticipantSettings",{...empty,hostNickname:"同名",assistantNickname:"同名"},400);
  const names = {...empty,hostNickname:"主持测试",assistantNickname:"副播测试"};
  await a("saveParticipantSettings",{...names,workspace:randomUUID()},403);
  const settings = await a("saveParticipantSettings",names);
  assert.equal(settings.assistantNickname,names.assistantNickname);
  await a("saveParticipantSettings",{...names,assistantNickname:"过期修改"},400);
  process.env.TIDE_SINGLE_STORE = "1";
  assert.equal((await guest("read")).access,"locked");
  const {code} = await a("pair",{room});
  ws = new WebSocket("ws+unix://"+dir+"/studio:/studio",{headers:{authorization:"Pair "+code}});
  function sendFrame(payload) {
    const scope = version === "1.3.0" ? {run} : {run,roomId:snapshot?.roomId,sync:snapshot?.sync};
    ws.send(JSON.stringify({...scope,...payload}));
  }
  function beat() {
    if (ws.readyState === WebSocket.OPEN)
      sendFrame({boot,sender:!!run,senderReason:run?"ready":"waiting_room",clientVersion:version});
  }
  async function flushFrames() {
    const client=performance.now();
    let acknowledged=false;
    const listen=raw=>{
      const f=JSON.parse(raw);
      if (f.clock==="pong" && f.client===client) acknowledged=true;
    };
    ws.on("message",listen);
    try {
      sendFrame({clock:"ping",client});
      await until(()=>acknowledged,"receiver processed preceding frames");
    } finally { ws.off("message",listen); }
  }
  ws.on("message",raw => {
    const f = JSON.parse(raw);
    if (f.command) {
      if (version !== "1.3.0") {
        assert.deepEqual({roomId:f.roomId,run:f.run,sync:f.sync},snapshot);
      }
      if (f.command.id === heldId) { heldCommand=f; return; }
      sendFrame({ack:{id:f.command.id,state:"submitted"}});
    } else if (Object.hasOwn(f,"run")) {
      const target = acceptRoomSnapshot(f,snapshot?.roomId,snapshot?.sync);
      assert.ok(target,"receiver sent a valid authoritative snapshot");
      run = f.run;
      snapshot = {...target,run};
      beat();
      if (run) sendFrame({status:"live"});
    }
  });
  await once(ws,"open");
  beat(); heartbeat=setInterval(beat,800);
  await startAuthorized();
  let session = await until(async()=>{const d=await a("read");return d.senderReady && d.view;},"1.3 device");
  finishSession = async () => { await a("end",{session}); await until(()=>run === null,"device release"); };
  const sess = {id:session,owner,room,mode:"dyhub"};
  await db.query("UPDATE spaces SET ai_enabled=true WHERE id=$1",[owner]);
  await db.query("INSERT INTO knowledge(owner,category,name,detail) VALUES($1,'营业时间','营业时间','09:00-18:00')",[owner]);
  await a("setAutoReplies",{session,enabled:true});
  function say(id,nickname,viewer,content,flags={},envelope={}) {
    sendFrame({event:{id,roomId:snapshot.roomId,ts:Date.now(),type:"chat",user:{nickname,viewer,...flags},data:{content}},...envelope});
  }
  async function row(id) {
    return (await db.query("SELECT kind,payload FROM events WHERE session_id=$1 AND event_id=$2",[session,id])).rows[0];
  }
  const keyA = "a".repeat(64), keyH = "b".repeat(64), keyV = "c".repeat(64);
  await t.test("1.3 nickname fallback, ordinary identical body, manual/auto/AI and idempotency",async()=>{
    say("legacy-a",names.assistantNickname,keyA,"几点开门");
    say("legacy-h",names.hostNickname,keyH,"[比心]");
    say("legacy-a",names.assistantNickname,keyA,"几点开门");
    say("empty-staff",names.hostNickname,keyH,"");
    await until(()=>row("empty-staff"),"staff capture");
    assert.equal((await row("empty-staff")).payload.content,"");
    const assistant=await row("legacy-a");
    assert.equal(assistant.kind,"staff_chat");
    assert.equal(assistant.payload.participantRole,"assistant");
    assert.equal(assistant.payload.state,undefined);
    assert.equal(assistant.payload.purchase,undefined);
    assert.equal((await row("legacy-h")).payload.participantRole,"host");
    assert.equal((await db.query("SELECT count(*)::int AS n FROM desktop_replies WHERE session_id=$1",[session])).rows[0].n,0);
    for (const action of ["sendReply","retry","answer"])
      await a(action,{session,event:"legacy-a",text:"回复",answered:true},400);
    for (const mode of ["manual","auto"]) {
      await db.query("INSERT INTO desktop_replies(session_id,event_id,body,mode) VALUES($1,'legacy-a','测试',$2) ON CONFLICT(session_id,event_id) DO UPDATE SET status='queued',mode=excluded.mode",[session,mode]);
      const c=await db.connect();
      try {
        await c.query("BEGIN"); assert.equal(await claim(c,sess),null); await c.query("COMMIT");
      } finally { c.release(); }
      assert.equal((await db.query("SELECT status FROM desktop_replies WHERE session_id=$1 AND event_id='legacy-a'",[session])).rows[0].status,"cancelled");
    }
    say("normal","普通测试",keyV,"几点开门");
    await until(()=>row("normal"),"viewer capture");
    assert.equal((await row("normal")).kind,"chat");
    assert.equal((await row("normal")).payload.state,"queued");
    await until(async()=>(await db.query("SELECT 1 FROM desktop_replies WHERE session_id=$1 AND event_id='normal' AND status IN ('queued','inflight','submitted')",[session])).rowCount,"viewer auto reply");
    const snap=await a("read");
    const staff=snap.events.filter(e=>e.kind==="staff_chat");
    assert.equal(staff.length,3);
    assert.equal(snap.sessions[0].chats,1);
    for (const e of staff) {
      assert.equal(e.payload.viewer,undefined);
      assert.equal(e.payload.participantScope,undefined);
      assert.equal(e.payload.group,undefined);
      assert.equal(e.delivery,null);
    }
  });
  await t.test("1.4.1 synchronized capture identifies staff and preserves same-name audience",async()=>{
    version="1.4.1"; beat();
    await until(async()=>{
      const {connection}=await a("read");
      return connection.version===version && connection.synced && connection.sender;
    },"1.4.1 capability confirmed for this room and run");
    say("before-proof","另一显示名",keyA,"开门了吗");
    say("proved-viewer","另一显示名",keyA,"测试互动",{isAnchor:false,isSender:false});
    say("proof",names.hostNickname,keyA,"确认发言",{isAnchor:false,isSender:true});
    say("namesake",names.assistantNickname,keyV,"怎么买套餐");
    say("renamed","已改名",keyA,"改名后发言");
    say("negative",names.hostNickname,"d".repeat(64),"明确非主播",{isAnchor:false,isSender:false});
    say("host-both",names.assistantNickname,keyH,"主播本人",{isAnchor:true,isSender:true});
    await until(()=>row("host-both"),"ordered staff signals");
    assert.equal((await row("proof")).payload.participantRole,"assistant");
    assert.equal((await row("namesake")).kind,"chat");
    assert.equal((await row("namesake")).payload.state,"queued");
    assert.equal((await row("renamed")).payload.participantEvidence,"session_actor");
    assert.equal((await row("negative")).kind,"chat");
    assert.equal((await row("host-both")).payload.participantRole,"host");
    const c = await db.connect();
    try {
      assert.equal(await liveStaff(c, sess, {nickname:names.assistantNickname,displayNickname:names.assistantNickname}),undefined);
      assert.equal(await liveStaff(c, {...sess,id:randomUUID()}, {nickname:names.assistantNickname,
        displayNickname:names.assistantNickname,assistantIdConfigured:true}),undefined);
    } finally { c.release(); }
    assert.equal((await row("before-proof")).kind,"chat");
    await a("sendReply",{session,event:"before-proof",text:"测试回复"},400);
    const ids=["proof","before-proof","proved-viewer","namesake","renamed","negative","host-both","missing"];
    assert.deepEqual((await a("participantRoles",{session,eventIds:ids})).roles,{
      proof:"assistant","before-proof":"assistant","proved-viewer":"viewer",namesake:"viewer",renamed:"assistant",negative:"viewer","host-both":"host"});
    await guest("participantRoles",{session,eventIds:ids},403);
    await a("participantRoles",{session:randomUUID(),eventIds:ids},403);
    await a("participantRoles",{session,eventIds:Array(501).fill("x")},400);
  });

  await t.test("legacy timeline projection requires independent, unique evidence and preserves stored rows",async()=>{
    const archived=randomUUID();
    await db.query("INSERT INTO sessions(id,owner,room,title,mode,request_id,started,ended) VALUES($1,$2,$3,'测例','dyhub',$4,now()-interval '2 days',now()-interval '1 day')",[archived,owner,room,randomUUID()]);
    const time = Date.now()-36*3600_000, actor="e".repeat(64);
    async function add(id,seconds,payload,kind="chat",source="dyhub") {
      await db.query("INSERT INTO events(session_id,event_id,occurred,received,kind,source,payload) VALUES($1,$2,$3,$3,$4,$5,$6)",[archived,id,new Date(time+seconds*1000),kind,source,payload]);
    }
    await add("old-author",0,{viewer:actor,nickname:"旧名",content:"合成历史",avatarUrl:fixtureAvatar("historical")});
    await add("old-proof",1,{viewer:actor,nickname:"新名",content:"合成历史",participantRole:"host",participantEvidence:"collector",avatarUrl:"https://outside.invalid/a"},"staff_chat");
    async function receipt(index,seconds,status,body) {
      const id="source-"+index;
      await add(id,seconds-30,{content:"原始提问",nickname:"测试观众"});
      await db.query("INSERT INTO desktop_replies(session_id,event_id,mode,body,status,updated) VALUES($1,$2,'manual',$3,$4,$5)",
        [archived,id,body,status,new Date(time+seconds*1000)]);
    }
    const msg=(content,nickname=names.assistantNickname)=>({nickname,content});
    await receipt(1,10,"submitted","唯一回执");
    await add("old-echo",10,msg("唯一回执"));
    await receipt(5,220,"submitted","强依据优先");
    await add("host-over-echo",220,{...msg("强依据优先"),viewer:actor});
    await add("too-late",60,msg("唯一回执"));
    await receipt(2,40,"submitted","重叠文本");
    await add("ambiguous-a",40,msg("重叠文本"));
    await add("ambiguous-b",41,msg("重叠文本","不同观众"));
    await receipt(3,80,"unknown","未知回执"); await add("unknown",80,msg("未知回执"));
    await receipt(4,100,"submitted","同文观众"); await add("other",100,msg("同文观众","观众乙"));
    await add("name-only",150,{...msg("仅同名"),avatarUrl:"https://outside.invalid/b"}); await add("ocr",10,msg("唯一回执"),"chat","ocr");
    await add("cross-run",180,{viewer:"f".repeat(64),content:"不同匿名账号",nickname:"旧名"});
    await add("voice",200,{content:"测试口播"},"speech","host");
    const ids=["old-author","old-proof","host-over-echo","old-echo","too-late","ambiguous-a","ambiguous-b","unknown","other","name-only","ocr","cross-run","voice"];
    const before=(await db.query("SELECT kind,payload FROM events WHERE session_id=$1 ORDER BY seq",[archived])).rows;
    const {roles}=await a("participantRoles",{session:archived,eventIds:ids});
    for (const id of ids) assert.equal(roles[id],["old-author","old-proof","host-over-echo","voice"].includes(id)?"host":id==="old-echo"?"assistant":"unknown",id);
    const history=await a("read",{view:archived});
    assert.equal(history.events.filter(e=>e.kind==="staff_chat").length,4);
    const projected = history.events.find(e => e.event_id === "old-author");
    assert.equal(projected.kind, "staff_chat");
    assert.equal(projected.payload.avatarUrl, fixtureAvatar("historical"));
    for (const id of ["old-proof","name-only","old-echo"]) {
      assert.equal(Object.hasOwn(history.events.find(e => e.event_id === id).payload, "avatarUrl"), false);
    }
    assert.equal(history.sessions.find(s=>s.id===archived).chats,before.filter(e=>e.kind==="chat").length-3);
    assert.deepEqual((await db.query("SELECT kind,payload FROM events WHERE session_id=$1 ORDER BY seq",[archived])).rows,before);
    await db.query(`INSERT INTO events(session_id,event_id,source,occurred,kind,payload)
      SELECT $1,'staff-series-'||n,'dyhub',now(),'staff_chat','{"participantRole":"host","content":"测试","nickname":"测试"}' FROM generate_series(1,510) n`,[archived]);
    const busy=await a("read",{view:archived});
    assert.equal(busy.events.filter(e=>e.kind==="staff_chat").length,250);
    assert.ok(busy.events.some(e=>e.event_id==="name-only" && e.kind==="chat"));
  });

  await t.test("1.4.1 room switch isolates author identity, event frames, status and acknowledgements",async()=>{
    const previous={...snapshot};
    const moved=await a("switchRoom",{workspace:owner,session,room:otherRoom,mode:"dyhub",title:"切房测试",confirmSwitch:true});
    assert.ok(moved.view && moved.view!==session);
    session=moved.view;
    await until(()=>snapshot.roomId===otherRoom && run && run!==previous.run &&
      device.device().synced && device.device().sender,"new capture room");
    assert.notEqual(snapshot.sync,previous.sync);

    const staleFlags={isSender:true};
    say("stale-revision","旧页",keyA,"过期批次",staleFlags,{sync:previous.sync});
    say("stale-room","旧页",keyA,"过期房间",staleFlags,{roomId:previous.roomId});
    say("stale-run","旧页",keyA,"过期场次",staleFlags,{run:previous.run});
    sendFrame({event:{id:"stale-inner",roomId:previous.roomId,ts:Date.now(),type:"chat",user:staleFlags,data:{content:"旧页"}}});
    sendFrame({sync:previous.sync,status:"closed"});
    say("fresh-viewer","测试同名",keyA,"身份属于新房间");
    say("fresh-staff","测试同名",keyV,"本房副播确认",{isAnchor:false,isSender:true});
    await until(()=>row("fresh-staff"),"fresh staff frame");
    assert.equal((await row("fresh-viewer")).kind,"chat");
    assert.equal((await row("fresh-staff")).payload.participantRole,"assistant");
    for (const id of ["stale-revision","stale-room","stale-run","stale-inner"]) assert.equal(await row(id),undefined);
    assert.equal(device.device().roomStatus,"live");

    clearInterval(heartbeat);
    try {
      sendFrame({boot,clientVersion:version,sender:true,sync:previous.sync});
      await until(()=>!device.device().synced && !device.device().sender,"stale capability rejected");
      beat();
      await until(()=>device.device().synced && device.device().sender,"current capability restored");
      heldId=randomUUID();
      let settled=false;
      const receipt=device.reply(heldId,run,"回执测试").then(value=>{settled=true;return value;});
      await until(()=>heldCommand?.command.id===heldId,"scoped reply command");
      const ack={id:heldId,state:"submitted"};
      sendFrame({ack,sync:previous.sync});
      sendFrame({ack,roomId:previous.roomId});
      sendFrame({ack,run:previous.run});
      await flushFrames();
      assert.equal(settled,false);
      sendFrame({ack});
      assert.equal((await receipt).state,"submitted");
    } finally { heartbeat=setInterval(beat,800); }
  });

  await t.test("1.4.2 signed author avatars survive capture, storage and the authorized workspace", async t => {
    version = "1.4.2";
    beat();
    await until(async () => {
      const { connection } = await a("read");
      return connection.version === version && connection.synced && connection.sender;
    }, "1.4.2 scoped heartbeat");
    const decode = await avatarDecoder(t);
    const ids = { hostUserId: "79002", assistantUserId: "79003" };
    const cases = [
      {id: 78001, actor: "79001", role: "viewer", field: "thumb"},
      {id: 78002, actor: ids.hostUserId, role: "host", field: "medium"},
      {id: 78003, actor: ids.assistantUserId, role: "assistant", field: "large"},
    ];
    const count = (await a("read")).sessions.find(s => s.id === session).chats;
    for (const { id, actor, role, field } of cases) {
      const event = decode({ id, roomId: snapshot.roomId, emoji: role === "host",
        author: { id: actor, name: "同名合成用户", privateId: "synthetic-only", [field]: { urls: [fixtureAvatar(role)] } } });
      const { type, roomId, ts } = event;
      const frame = { id: event.id, type, roomId, ts, user: displayUser(event, run, ids), data: { content: publicChatText(event) } };
      sendFrame({ event: { ...frame, id: "old-avatar-frame" }, sync: "stale-revision" });
      sendFrame({ event: frame });
    }
    say("bad-avatar", "合成观众", "5".repeat(64), "合成对话", {avatarUrl:"https://cdn.invalid/a",isAnchor:false,isSender:false});
    await until(() => row("bad-avatar"), "1.4.2 avatar rows persisted");
    const snap = await a("read");
    assert.equal(snap.sessions.find(s => s.id === session).chats, count + 2);
    for (const { id, role } of cases) {
      const key = String(id);
      const stored = await row(key), visible = snap.events.find(e => e.event_id === key);
      assert.equal(stored.kind, role === "viewer" ? "chat" : "staff_chat");
      assert.equal(visible.kind, stored.kind);
      for (const payload of [stored.payload, visible.payload]) {
        assert.equal(payload.participantRole, role);
        assert.equal(payload.avatarUrl, fixtureAvatar(role));
        assert.equal(payload.privateId, undefined);
        assert.equal(payload.id, undefined);
      }
      assert.equal(visible.payload.viewer, undefined);
    }
    assert.equal(await row("old-avatar-frame"), undefined);
    for (const key of ["bad-avatar","fresh-viewer","fresh-staff"]) {
      assert.equal(Object.hasOwn((await row(key)).payload, "avatarUrl"), false);
      assert.equal(Object.hasOwn(snap.events.find(e => e.event_id === key).payload, "avatarUrl"), false);
    }
    const locked = await guest("read", { view: session });
    assert.equal(locked.access, "locked");
    assert.ok(!locked.events?.length);
  });
});
