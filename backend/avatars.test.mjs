import assert from "node:assert/strict";
import test from "node:test";
import { displayUser, safeAvatarUrl, userAvatar } from "./studio/display-user.mjs";
import { avatarDecoder, fixtureAvatar } from "./tests/avatar-frames.mjs";

const thumb = fixtureAvatar("thumb"), medium = fixtureAvatar("medium"), large = fixtureAvatar("large");
const foreign = "https://avatars.invalid/untrusted";
const binding = { hostUserId: "79002", assistantUserId: "79003" };

test("the signed URL survives verbatim; only bounded HTTPS platform image hosts pass", () => {
  for (const url of [thumb, "https://p3.douyinpic.com/a.png", "https://p9-sign.douyincdn.com:443/t.webp",
    "https://p26-webcast.byteimg.com/img/t", "https://p1.byteacctimg.com/a", "https://P3.DOUYINPIC.COM/图.webp?q=%2f"]) {
    assert.equal(safeAvatarUrl(url), url);
  }
  const base = "https://p3.douyinpic.com/";
  const exact = base + "a".repeat(2048 - base.length);
  assert.equal(safeAvatarUrl(exact), exact);
  for (const url of [null, {}, "", foreign, "http://p3.douyinpic.com/a", "data:image/png,xx", "//p3.douyinpic.com/a",
    "https://p3.douyinpic.com.example.org/a", "https://other.byteimg.com/a", "https://example.org@p3.douyinpic.com/a",
    "https://p3.douyinpic.com@other.test/a", "https://p3.douyinpic.com:8443/a", "https://127.0.0.1/a",
    base, base + "?only=query", base + "a#fragment", base + "a\\b", base + "a\nb", base + "x y",
    base + "a\0b", exact + "b", base + "图".repeat(690)]) {
    assert.equal(safeAvatarUrl(url), undefined);
  }
});

test("wire message uses the author's Image.urlList in size order for ordinary and emoji chat", async t => {
  const decode = await avatarDecoder(t);
  const richText = {pieces: [{mention: {user: {name: "引用", thumb: {urls: [large]}}}},
    {illustration: {image: {urls: [medium]}}}]};
  const images = {thumb: {urls: [foreign, thumb]}, medium: {urls: [medium]}, large: {urls: [large]}};
  for (const [id, emoji, expected] of [["79001", false, [false, false]],
    ["79002", true, [true, false]], ["79003", false, [false, true]]]) {
    const event = decode({ author: {id, name: "合成作者", privateId: "synthetic-only", badges: [{urls:[large]}], ...images}, emoji, richText });
    assert.equal(event.type, "chat");
    assert.equal(event.user.avatar, thumb);
    const user = displayUser(event, "fixture-run", binding);
    assert.deepEqual(Object.keys(user).sort(), ["avatarUrl","isAnchor","isSender","nickname","viewer"]);
    assert.match(user.viewer, /^[a-f0-9]{64}$/);
    assert.deepEqual([user.isAnchor, user.isSender], expected);
    assert.deepEqual(displayUser({type:"chat", user}), user);
    assert.equal(user.avatarUrl, thumb);
  }
  for (const [author, expected] of [
    [{thumb:{urls:[foreign]}, medium:{urls:[medium]}, large:{urls:[large]}}, medium],
    [{thumb:{uri:thumb}, medium:{urls:[foreign]}, large:{urls:[large]}}, large],
    [{thumb:{urls:[thumb]}}, thumb],
    [{badges:[{urls:[large]}]}, undefined],
  ]) {
    const event = decode({author, emoji:true, richText});
    assert.equal(displayUser(event, "fixture-run")?.avatarUrl, expected);
  }
  assert.equal(userAvatar({avatarUrl:foreign, avatar:thumb}),thumb);
  assert.equal(userAvatar({avatarUrl:foreign, avatarThumb:{urlList:[thumb]}}),thumb);
  assert.equal(displayUser({type:"room",user:{avatarUrl:thumb}}),undefined);
});
