import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import WebSocket from "ws";
import { db, startAuthorized } from "./workspace.ts";
import { createApp } from "./server.ts";
import { finishReplyAttempt, scheduleReplyEcho, settleReplyEchoes } from "./reply-echo.ts";
import { receiver } from "./studio/receiver.mjs";
import { serve } from "./studio/gateway.mjs";
import { EventBus } from "./vendor/dyhub/pipeline/eventBus.ts";

assert.match(process.env.PGHOST ?? "", /^\/tmp\/field15-reply-echo-pg\.[a-zA-Z0-9]+$/);
assert.match(process.env.TIDE_DB ?? "", /^tide_reply_echo(_merged)?_test$/);
db.options.host = process.env.PGHOST;
db.options.port = Number(process.env.PGPORT);
after(() => db.end());

async function transaction(fn) {
  const c = await db.connect();
  try {
    await c.query("BEGIN");
    const result = await fn(c);
    await c.query("COMMIT");
    return result;
  } catch (e) {
    await c.query("ROLLBACK");
    throw e;
  } finally { c.release(); }
}

async function poll(callback, label) {
  for (let i=0; i<160; i++) {
    const value=await callback();
    if (value) return value;
    await wait(125);
  }
  throw Error("Timed out waiting for "+label);
}

async function readEvent(s,id) {
  return (await db.query("SELECT answered,kind,payload FROM events WHERE session_id=$1 AND event_id=$2",[s,id])).rows[0];
}

test("bounded one-to-one evidence, ownership, competing attempts and manual decisions", async () => {
  async function session() {
    const owner=(await db.query("INSERT INTO spaces(digest) VALUES($1) RETURNING id",[randomUUID()])).rows[0].id;
    return (await db.query("INSERT INTO sessions(owner,room,mode,title,request_id) VALUES($1,'123456','dyhub','test',$2) RETURNING id",[owner,randomUUID()])).rows[0].id;
  }
  const s=await session(), other=await session(), base=Date.now()-45000;
  const at = delta => new Date(base+delta);
  async function task(id,body,opts={}) {
    const target=opts.s ?? s;
    await db.query("INSERT INTO events(session_id,event_id,source,kind,payload,occurred) VALUES($1,$2,'dyhub','chat',$3,$4)",
      [target,id,{participantRole:"viewer",...opts.payload},at(-5000)]);
    return (await db.query(`INSERT INTO desktop_replies(session_id,event_id,body,mode,status,attempt_id,echo_started_at,updated)
      VALUES($1,$2,$3,'manual',$4,$5,$6,$7) RETURNING id,attempt_id`,
      [target,id,body,opts.status??"submitted",randomUUID(),at(opts.dispatch??-3000),at(opts.ack??0)])).rows[0];
  }
  async function echo(id,body,offset=0,opts={}) {
    const target=opts.s??s, payload={participantRole:"assistant",participantEvidence:"collector",replyBodyExact:true,content:body,...opts.payload};
    await db.query(`INSERT INTO events(session_id,event_id,source,kind,payload,occurred,received)
      VALUES($1,$2,$3,$4,$5,$6,$7)`,[target,id,opts.source??"dyhub",opts.kind??"staff_chat",payload,at(0),at(offset)]);
    await transaction(c => scheduleReplyEcho(c,target,{event:id}));
  }
  const expected = new Map();
  for (const [id,offset,options,yes] of [
    ["early",-3000,{},true], ["late",5000,{},true], ["too-early",-3001,{},false], ["too-late",5001,{},false],
    ["host",0,{payload:{participantRole:"host"}},false], ["name",0,{payload:{participantEvidence:"configured_nickname"}},false],
    ["viewer",0,{kind:"chat",payload:{participantRole:"viewer"}},false], ["replay",0,{source:"dyhub-replay"},false],
    ["trimmed",0,{payload:{replyBodyExact:false}},false], ["bound",0,{payload:{participantEvidence:"bound_uid"}},true],
    ["actor",0,{payload:{participantEvidence:"session_actor"}},true], ["cross-session",0,{s:other},false],
  ]) {
    await task(id,id);
    await echo("echo-"+id,id,offset,options);
    expected.set(id,yes);
  }
  for (const [id,opts] of [["manual-undo",{payload:{answerSource:"manual"}}],["ignored",{payload:{ignored:true}}],
      ["before-dispatch",{dispatch:100}],["queued",{status:"queued"}],["failed",{status:"failed"}],
      ["unknown",{status:"unknown"}],["inflight",{status:"inflight"}]]) {
    await task(id,id,opts); await echo("echo-"+id,id); expected.set(id,false);
  }
  await task("status-only","alone"); expected.set("status-only",false);
  await task("exact","完整回复。"); await echo("echo-exact","完整回复"); expected.set("exact",false);
  await task("two-echoes","repeat"); await echo("repeat-1","repeat",-500); await echo("repeat-2","repeat",2000); expected.set("two-echoes",false);
  for (const id of ["two-a","two-b"]) {await task(id,"same"); expected.set(id,false);}
  await echo("same-echo","same",1000);
  await task("uncertain","collision"); await task("uncertain-other","collision",{status:"unknown"});
  await echo("uncertain-echo","collision"); expected.set("uncertain",false);
  const stale=await task("old-attempt","old",{status:"inflight"});
  await transaction(c=>finishReplyAttempt(c,s,stale.id,randomUUID(),"submitted",null));
  assert.equal((await db.query("SELECT status FROM desktop_replies WHERE id=$1",[stale.id])).rows[0].status,"inflight");
  const history=await task("old-submitted","old-no-backfill");
  await db.query("UPDATE desktop_replies SET echo_started_at=NULL WHERE id=$1",[history.id]);
  await echo("old-staff","old-no-backfill"); expected.set("old-submitted",false);
  await Promise.all([transaction(settleReplyEchoes),transaction(settleReplyEchoes)]);
  for (const [id,yes] of expected) {
    const row=await readEvent(s,id);
    assert.equal(row.answered,yes,id);
    if (yes) assert.deepEqual([row.payload.answerSource,row.payload.replyEchoEventId],["assistant_echo","echo-"+id]);
  }
  assert.equal((await db.query("SELECT count(*)::int AS n FROM desktop_replies WHERE session_id=$1 AND echo_check_at IS NOT NULL",[s])).rows[0].n,0);
});

test("workspace manual echo before receipt, automatic echo after receipt, durable manual undo", async t => {
  const room="123456", boot=randomUUID(), bus=new EventBus(), dir=await mkdtemp(join(tmpdir(),"tide-reply-echo-device-"));
  process.env.TIDE_COLLECTOR_SOCKET=dir+"/collector";
  process.env.TIDE_FORECAST=dir+"/absent";
  delete process.env.TIDE_HUB_BINDINGS; delete process.env.TIDE_SINGLE_STORE;
  const device=await receiver(dir+"/studio",room,createHash("sha256").update(randomBytes(32)).digest("hex"),bus);
  const stop=await serve(dir+"/collector",new Set([room]),device,bus);
  const app=createApp(); app.listen(0,"127.0.0.1"); await once(app,"listening");
  let cookie="",socket,timer,frame,session;
  async function action(action,params={}) {
    const res=await fetch("http://127.0.0.1:"+app.address().port+"/workspace",{method:"POST",
      headers:{cookie,"content-type":"application/json","x-tide":"1"},body:JSON.stringify({action,request:randomUUID(),...params})});
    if (res.headers.has("set-cookie")) cookie=res.headers.get("set-cookie").split(";")[0];
    assert.equal(res.status,200,action);
    return res.json();
  }
  t.after(async()=>{
    try {
      if (session) {
        await action("end",{session});
        await poll(() => frame?.run === null,"release private collector subscription");
      }
    } finally { clearInterval(timer); socket?.terminate(); await stop(); device.close();
      await new Promise(r=>app.close(r)); await rm(dir,{recursive:true,force:true}); }
  });
  const {workspace:owner}=await action("open");
  process.env.TIDE_HUB_BINDINGS=JSON.stringify([{owner,room,roomId:room}]);
  const {code}=await action("pair",{room});
  socket=new WebSocket("ws+unix://"+dir+"/studio:/studio",{headers:{authorization:"Pair "+code}});
  const commands=[];
  const send=data=>socket.send(JSON.stringify({run:frame?.run,roomId:frame?.roomId,sync:frame?.sync,...data}));
  const beat=()=>send({clientVersion:"1.4.2",boot,sender:!!frame?.run,senderReason:frame?.run?"ready":"waiting_room"});
  socket.on("message",raw=>{
    const msg=JSON.parse(raw);
    if (msg.command) {commands.push(msg.command); return;}
    if (Object.hasOwn(msg,"run")) {frame=msg;beat();if(frame.run)send({status:"live"});}
  });
  await once(socket,"open"); beat(); timer=setInterval(beat,800);
  await startAuthorized();
  session=await poll(async()=>{const d=await action("read");return d.senderReady && d.view;},"fake device");
  function chat(id,content,staff=false) {
    send({event:{roomId:room,id,type:"chat",ts:Date.now(),user:{nickname:"同名合成用户",viewer:(staff?"a":"b").repeat(64),
      isSender:staff,isAnchor:false},data:{content}}});
  }
  const view=async id=>(await action("read")).events.find(e=>e.event_id===id);
  chat("q-manual","合成问题");
  await poll(()=>view("q-manual"),"manual question");
  await action("sendReply",{session,event:"q-manual",text:"合成手动答复"});
  const manual=await poll(()=>commands[0],"manual dispatch");
  chat("early-echo",manual.text,true);
  await poll(()=>readEvent(session,"early-echo"),"echo committed before acknowledgement");
  assert.equal((await view("q-manual")).answered,false);
  send({ack:{id:manual.id,state:"submitted"}});
  await poll(async()=>(await view("q-manual"))?.delivery==="submitted","submitted");
  assert.equal((await view("q-manual")).answered,false);
  await poll(async()=>(await view("q-manual"))?.answered,"manual answer settled");
  assert.equal((await view("q-manual")).payload.replyEchoEventId,"early-echo");
  await action("answer",{session,event:"q-manual",answered:false});
  chat("early-echo",manual.text,true);
  send({ack:{id:manual.id,state:"submitted"}});
  await action("save",{name:"营业时间",category:"营业时间",detail:"09:00-18:00"});
  await action("setAutoReplies",{session,autoReplyMode:"smart"});
  chat("q-auto","几点开门");
  const automatic=await poll(()=>commands[1],"automatic dispatch");
  send({ack:{id:automatic.id,state:"submitted"}});
  await poll(async()=>(await view("q-auto"))?.delivery==="submitted","automatic receipt");
  chat("namesake",automatic.text);
  chat("spaced"," "+automatic.text+" ",true);
  await poll(()=>readEvent(session,"spaced"),"different raw body");
  assert.equal((await readEvent(session,"spaced")).payload.replyBodyExact,undefined);
  assert.equal((await view("q-auto")).answered,false);
  chat("late-echo",automatic.text,true);
  await poll(async()=>(await view("q-auto"))?.answered,"automatic answer settled");
  assert.equal((await view("q-auto")).payload.replyEchoEventId,"late-echo");
  assert.equal((await view("q-auto")).delivery_mode,"auto");
  assert.equal((await view("namesake")).answered,false);
  const undone=await view("q-manual");
  assert.equal(undone.answered,false);
  assert.equal(undone.payload.answerSource,"manual");
});
