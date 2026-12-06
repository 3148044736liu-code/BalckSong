import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import { acceptRoomSnapshot, captureWindowAction } from "./room-snapshot.mjs";

// Run the real control loop with a fake workbench socket, Chrome and clock.
test("a workbench reconnect, ended room and closed window never launch or reload Chrome", async t => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const logs = [], sockets = [], pages = [];
  const input = new EventEmitter();
  let launches = 0, front = 0, navigations = 0, activeSession;
  class Socket extends EventEmitter {
    static OPEN = 1;
    readyState = 1;
    constructor() { super(); sockets.push(this); }
    send() {}
  }
  class Session {
    status = "live";
    constructor(){activeSession=this;}
    async stop(){}
    async waitForLive(){}
  }
  const tab = () => {
    let url = "about:blank";
    return {
      isClosed: () => false, url: () => url,
      context: () => ({newCDPSession: async () => ({send:async()=>{}})}),
      goto: async s => { url=s; navigations++; }, bringToFront: async () => {front++;},
    };
  };
  const chromium = {launchPersistentContext: async () => {
    launches++; const page=tab(); pages.push(page);return {pages:()=>[page],close:async()=>{}};
  }};
  const context = vm.createContext({ setTimeout,clearTimeout,setInterval,clearInterval,performance,
    process:{stdin:input,stdout:{write:s=>logs.push(s.trim())},cwd:()=>"/tmp",env:{}} });
  const modules = {
    "./room-snapshot.mjs":{acceptRoomSnapshot,captureWindowAction}, "node:crypto":{randomUUID:()=>"boot"},
    "node:path":{join:(...parts)=>parts.join("/")}, "./sender.mjs":{senderStatus:async()=>"waiting_room",submit:()=>assert.fail()},
    "./clock-sync.mjs":{estimateClock:()=>{},captureTiming:()=>{}}, "node:readline":{createInterface:()=>input},
    ws:{default:Socket}, "playwright-core":{chromium}, "./dist/collector/liveSession.js":{LiveSession:Session},
    "./dist/pipeline/dedupe.js":{EventDeduplicator:class{reset(){}}}, "./dist/pipeline/normalizer.js":{normalize:()=>{}},
    "./display-user.mjs":{displayUser:()=>{},publicChatText:()=>{},userAvatar:()=>{}},
    "./participant-identities.mjs":{observeParticipants:()=>({senderStatus(){}})},
  };
  const source = new vm.SourceTextModule(await readFile(new URL("./capture.mjs",import.meta.url),"utf8"),{context});
  await source.link(name=>{
    const exports=modules[name];
    return new vm.SyntheticModule(Object.keys(exports),function(){
      for(const [key,value] of Object.entries(exports))this.setExport(key,value);
    },{context});
  });
  await source.evaluate();
  const flush = () => new Promise(resolve=>setImmediate(resolve));
  const sync="00000000-0000-4000-8000-000000000001", a="00000000-0000-4000-8000-000000000002";
  const snap=async (run) => {sockets.at(-1).emit("message",JSON.stringify({sync,roomId:"71",run}));await flush();};
  const reconnect=async()=>{sockets.at(-1).emit("close",1006);t.mock.timers.tick(2100);await flush();};
  input.emit("line","resume 71 "+"a".repeat(64));
  sockets.at(-1).emit("message",JSON.stringify({sync,roomId:"71",run:null,awaitingVersion:true}));
  await flush(); assert.ok(!logs.includes("workbench-online"));
  await snap(a); assert.equal(launches,0); assert.ok(logs.includes("workbench-online")); assert.ok(logs.includes("window-paused"));
  input.emit("line","retry");await flush();assert.equal(launches,1);
  t.mock.timers.tick(1000);await flush();
  input.emit("line","retry");await flush();assert.equal(front,1);
  await reconnect();await snap(a);assert.equal(launches,1);
  activeSession.status="closed";t.mock.timers.tick(800);await flush();assert.ok(logs.includes("closed"));
  t.mock.timers.tick(180000);await flush();await snap(a);await reconnect();await snap(a);
  assert.equal(launches,1);assert.equal(navigations,1);
  await snap(null);await snap(a);await snap(a);assert.equal(launches,2);
  activeSession.status="error";t.mock.timers.tick(181000);await flush();assert.equal(launches,2);
  input.emit("line","retry");input.emit("line","retry");await flush();assert.equal(launches,3);assert.equal(navigations,3);
});

test("playback checks stop on an ended room without navigating the page",async t=>{
  t.mock.timers.enable({apis:["setTimeout"]});
  const context=vm.createContext({setTimeout,clearTimeout,Date});
  const path=new URL("../../vendor/dyhub/collector/liveSession.ts",import.meta.url);
  const src=new vm.SourceTextModule(stripTypeScriptTypes(await readFile(path,"utf8"),{mode:"transform"}),{context});
  await src.link(spec=>{
    const entry=spec.includes("roomMeta")?["parseRoomStatus",()=>4]:["decodeFrame",()=>{}];
    return new vm.SyntheticModule([entry[0]],function(){this.setExport(...entry);},{context});
  });
  await src.evaluate();
  let reads=0,reloads=0;
  const page=Object.assign(new EventEmitter(),{content:async()=>{reads++;return "";},evaluate:async()=>false,reload:async()=>{reloads++;}});
  const session=new src.namespace.LiveSession("71",page,new EventEmitter(),{});
  await session.waitForLive(0);
  for(let i=0;i<90;i++){t.mock.timers.tick(4000);await new Promise(r=>setImmediate(r));}
  assert.equal(session.status,"closed");assert.equal(reads,3);assert.equal(reloads,0);
});
