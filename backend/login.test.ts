import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeLogin, renderImage } from "./merchant-login.ts";

test("login challenge lifecycle, reload, restart, replay, separate clients and session",async()=>{
  const dir=mkdtempSync(join(tmpdir(),"login-test-"));
  let now=10_000,answer="",attempts=0;
  const options={file:join(dir,"state"),secret:randomBytes(32),now:()=>now,
    render:async(code:string)=>{answer=code;return renderImage(code);},
    issue:async()=>"1".repeat(64),verify:async(u:string,p:string)=>{attempts++;return u==="admin" && p==="test-only";}};
  let login=makeLogin(options);
  const go=(action:string,data:object={},ip="client1")=>login.handle(ip,{action,username:"admin",password:"test-only",...data}) as Promise<any>;
  try {
    assert.equal((await go("state")).body.captchaRequired,false);
    assert.equal((await go("login",{},"independent")).status,200);
    let r=await go("login",{password:"incorrect"});assert.equal(r.status,401);
    const first=r.body.challenge;assert.match(first.image,/^data:image\/png;base64,iVBOR/);
    assert.equal((await go("state")).body.challenge.id,first.id);
    login.close();login=makeLogin(options);
    assert.equal((await go("state")).body.challenge.id,first.id);
    const before=attempts;
    assert.equal((await go("login",{username:"other"})).status,400);
    assert.equal(attempts,before);
    const expired=(await go("state")).body.challenge.id,expiredAnswer=answer;
    now+=181_000;
    assert.equal((await go("login",{id:expired,answer:expiredAnswer})).status,400);
    const stale=(await go("state")).body.challenge.id,staleAnswer=answer;
    assert.notEqual((await go("refresh")).body.challenge.id,stale);
    assert.equal((await go("login",{id:stale,answer:staleAnswer})).status,400);
    const id=(await go("state")).body.challenge.id;
    assert.equal((await go("login",{id,answer,password:"incorrect"})).status,401);
    const next=(await go("state")).body.challenge.id;
    assert.equal((await go("login",{id:next,answer:"00000"})).status,400);
    const good=(await go("state")).body.challenge.id;
    r=await go("login",{id:good,answer});assert.equal(r.body.ok,true);
    assert.match(r.cookie,/HttpOnly; Secure; SameSite=Strict/);
    assert.equal((await go("state")).body.captchaRequired,false);
    await go("login",{password:"wrong"});
    assert.equal((await go("login",{id:good,answer})).status,400);
    console.log("First failure, reload, restart, refresh, expiry, missing/wrong code, replay, correct code, client isolation and PNG verified.");
  } finally {login.close();rmSync(dir,{recursive:true,force:true});}
});
