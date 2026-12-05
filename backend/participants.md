# 公屏发言身份

已授权工作台读到的实际公屏发言使用原始事件 ID 去重。时间线按 occurred 和 seq 排序。主播和副播发言的 kind 为 staff_chat，payload.participantRole 分别为 host 和 assistant。显示使用 payload.nickname 和 payload.content。实际收到只有表情的消息也会保留。旧客户端上传空字符串时，保留该事件及空正文。

Web 可从 w.events 或 w.data.events 读取这两类发言。w.messages、场次 chats、分组人数和咨询队列读取观众 chat。快照分开保留最近 500 条原有事件和最近 250 条工作人员发言，再按 seq 合并。历史翻页可直接使用原表及下述函数。room.online 是平台给出的房间总人数，缺少逐人在线名单。

## 时间线接口

向同源 POST /tide-copilot/api/workspace 发送 JSON，沿用工作区 Cookie、Content-Type application/json 和 X-Tide 为 1 的请求头。已有的 web/lib/workspace.ts 的 api 帮助函数会补齐这些请求头。一次查询一个有权访问的场次，支持 1 至 500 个事件 ID，每个最多 160 个字符。

```js
const response = await api("participantRoles", {
  session,
  eventIds: ["message-a", "message-b", "message-c"]
});
const { roles } = await response.json();
```

示例返回值为 `{"roles":{"message-a":"host","message-b":"assistant","message-c":"unknown"}}`。新纳入观众处理的弹幕为 viewer，旧消息缺少可证实身份时为 unknown，已记录的主播口播 speech 为 host。无关事件也可返回 unknown，场内未找到的 ID 不出现在映射中。无权访问的场次返回 403。

已持有事件的 TypeScript 调用方可以同步调用 backend/participants.ts 的 participantRole(event)。需要旧证据时，批量调用 participantRoles(c, owner, session, eventIds)。SQL 调用方先验证该场次属于当前商家，再按 session_id 和 event_id 关联 tide_legacy_staff(session_uuid)。它返回旧 chat 的 event_id 和 participant_role。原生 staff_chat 直接读 payload.participantRole。已按观众处理的消息后来取得同场账号佐证时，批量查询及快照可纠正角色。采集时已明确排除的角色保留该次核验结果。

## 设置与兼容性

商家在左下角齿轮中打开「公屏发言身份」。工作台用 participantSettings 读取本商家已绑定房间的 workspace、room、hostNickname、assistantNickname、revision。saveParticipantSettings 原样带回 workspace、room 和 revision，并提交两个完整昵称和唯一 request。首次 revision 为 null。名称各限 64 个字符，两者应不同，留空关闭对应回退。并发修改后需重新读取。工作区和房间由服务端登录状态与已批准绑定确定。

- 优先采用已核对的本房主播、已登录发送账号或绑定平台 UID。两者均指向同一作者时标为主播。账号证据覆盖昵称。
- 同一场次已确认匿名账号时，用匿名标识认出改名后的同一人。此角色的昵称回退停止。其他同名账号和无法比对的新标识按普通公屏处理，直到有新的可靠身份依据。仅凭昵称命中的发言不会建立账号绑定。
- 缺少身份依据时，仅使用该商家、该房间显式配置的完整昵称，去除首尾空白后区分大小写逐字比较。同名风险由设置界面提示。OCR、手工补录和演示数据各走原有路径。
- 服务端直接接收含平台数字 UID 的采集源时，绑定行可选填 hostUserId、assistantUserId，单房配置也可用 TIDE_HOST_USER_ID、TIDE_ASSISTANT_USER_ID。同一命名空间用十进制字符串比较。这些值属于服务端配置。房间号、抖音展示号、粉丝团所属主播和文字徽章均不能证明发言人身份。
- 1.3 传显示昵称和可选的单次运行匿名标识。发送回执的 submitted 表示编辑器已提交，回执不含已登录账号或平台消息 ID。1.4.1 能力帧标记 clientVersion 为 1.4.1，接收器兼容 1.3.0 和支持房间同步的 1.4.0。1.4.1 在当前专用房间页本地核对身份后，可在 event.user 上提供严格布尔值 isAnchor 和 isSender。true 表示匹配，false 表示已比对且不同，字段缺失表示未知。发送账号还需通过本窗口近期登录状态检查。平台 ID、页面原始资料及登录凭据不随事件传出。
- 历史只读归类优先使用已有明确角色，或同场唯一、已确认工作人员的匿名标识。旧副播回显的佐证须同时满足同一场次、已提交的发送任务、读查询时该房间明确配置的副播昵称、全文相等、原事件和回显不同。事件发生及接收时间都须在提交回执前 3 秒至后 5 秒内，且任务和回显一一对应。这条佐证仅用于那一条回显。相同文案、模糊昵称和不确定回执不足以认定身份。

backend/participants.sql 依赖 schema.sql 和 desktop-replies.sql。先由维护者应用本功能 SQL，再启用引用该函数的服务代码。迁移只建立设置表、索引和只读函数。
