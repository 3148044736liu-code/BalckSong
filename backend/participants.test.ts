import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { parse } from "./pipeline.ts";
import { participantRole } from "./participants.ts";
import { displayUser, participantFlags, publicChatText } from "./studio/display-user.mjs";
import { observeParticipants } from "./studio/windows/participant-identities.mjs";

test("explicit room/account comparisons outrank names and omit raw identifiers", () => {
  const author = { id: "88881", nickname: "同名", secUid: "private", badges: ["主播"], fansClub: {anchorId: "88881"} };
  assert.deepEqual(participantFlags(author), {});
  assert.deepEqual(participantFlags({...author, isAnchor: "true", isSender: 1}), {});
  const ids = {hostUserId: "88882", assistantUserId: "88881"};
  assert.deepEqual(participantFlags({...author,isAnchor:true},ids), {isAnchor:false,isSender:true});
  assert.equal(publicChatText({data:{sticker:true}}),"[表情]");
  assert.equal(publicChatText({data:{parts:[{type:"mention",text:"@样例"},{type:"emote",name:"[笑]"}]}}),"@样例[笑]");
  assert.deepEqual(displayUser({type:"chat",user:{viewer:"a".repeat(64)}}),{viewer:"a".repeat(64)});
  const frame = displayUser({type:"chat",user:author},"capture",ids);
  assert.deepEqual(Object.keys(frame).sort(), ["isAnchor","isSender","nickname","viewer"]);
  assert.match(frame.viewer, /^[a-f0-9]{64}$/);
  assert.deepEqual(displayUser({type:"chat",user:frame}),frame);
  const scope = {roomId:"123456",session_id:"s",merchant_id:"w",simulated:false};
  const raw = {type:"chat",platform:"douyin",id:"m",roomId:scope.roomId,ts:Date.now(),user:author,data:{content:"[比心]"}};
  const event = parse(raw,scope,ids)!;
  assert.equal(event.isAnchor,false);
  assert.equal(event.isSender,true);
  assert.equal(event.content,"[比心]");
  assert.equal(JSON.stringify(event).includes(author.id),false);
  assert.equal(parse({...raw,roomId:"654321"},scope,ids),undefined);
});

test("1.4 observes only same-room owner and explicit self evidence, invalidating stale responses", async () => {
  const page = Object.assign(new EventEmitter(), {url:()=> "https://live.douyin.com/123456",mainFrame:()=>1});
  const observer = observeParticipants(page, "123456");
  const ids = observer.idsFor;
  const e = {type:"chat",id:"987654",user:{id:"77771"}};
  function request(url:string, method="GET", frame=1) {
    const req = {url:()=>url,method:()=>method,frame:()=>frame};
    page.emit("request",req);
    return req;
  }
  async function respond(req:object, body:unknown) {
    page.emit("response",{request:()=>req,status:()=>200,json:async()=>body});
    await Promise.resolve();
  }
  const room = "https://live.douyin.com/webcast/room/web/enter/?web_rid=";
  const self = "https://www.douyin.com/aweme/v1/web/user/profile/self/";
  const owner = {status_code:0,data:{data:[{id_str:"66666",owner:{id_str:"77772"}}]}};
  await respond(request(room+"654321"),owner);
  await respond(request(self,"GET",2),{status_code:0,user:{uid:"77771"}});
  await respond(request(self.replace("/self/","/other/")),{status_code:0,user:{uid:"77771"}});
  assert.deepEqual(participantFlags(e.user,ids(e)),{});
  await respond(request(room+"123456"),owner);
  await respond(request(self),{status_code:0,user:{uid:"77771"}});
  assert.deepEqual(participantFlags(e.user,ids(e)),{isAnchor:false});
  observer.senderStatus("ready");
  assert.deepEqual(participantFlags(e.user,ids(e)),{isAnchor:false,isSender:true});
  assert.deepEqual(participantFlags({id:"77773"},ids(e)),{isAnchor:false,isSender:false});
  const stale = request(self);
  page.emit("framenavigated",1);
  await respond(stale,{status_code:0,user:{uid:"77771"}});
  assert.deepEqual(participantFlags(e.user,ids(e)),{});
  await respond(request(self),{status_code:0,user:{uid:Number.MAX_SAFE_INTEGER+1}});
  assert.deepEqual(participantFlags(e.user,ids(e)),{});
  observer.senderStatus("ready");
  ids(e);
  await respond(request("https://live.douyin.com/webcast/room/chat/","POST"),{
    status_code:0,data:{msg_id_str:e.id}});
  assert.deepEqual(participantFlags(e.user,ids(e)),{isSender:true});
  request("https://www.douyin.com/passport/web/logout/","POST");
  assert.deepEqual(participantFlags(e.user,ids(e)),{});
});

test("synchronous timeline roles distinguish unclassified historical rows", () => {
  assert.equal(participantRole({kind:"staff_chat",payload:{participantRole:"assistant"}}),"assistant");
  assert.equal(participantRole({kind:"chat",payload:{participantRole:"viewer"}}),"viewer");
  assert.equal(participantRole({kind:"chat"}),"unknown");
  assert.equal(participantRole({kind:"room",payload:{participantRole:"host"}}),"unknown");
  assert.equal(participantRole({kind:"speech"}),"host");
});
