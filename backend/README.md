# 直播事件适配服务

Node.js 24.12.0，使用内置 HTTP、WebSocket、TypeScript 支持，先在 backend 执行 pnpm install --frozen-lockfile。仓库根目录执行 `node --test backend/pipeline.test.ts`。测试启动 `node backend/server.ts` 时绑定 127.0.0.1 自动分配的空闲端口；正式预览由 systemd 传入 Unix 套接字。前端构建在 web 中执行 `TIDE_PREVIEW=1 pnpm build`，网关将 /tide-copilot/api/ 下的精确路径去掉此前缀再转发，事件流关闭代理缓冲。

## 上游和隔离

- 仅使用 [DyHub](https://github.com/ymstar/dyhub) 0.3.1 的 MIT 事件协议、事件总线和滑动去重器。保留 vendor/dyhub/LICENSE。原始 Git blob 如下，eventBus 的相对导入后缀改为 .ts 以供 Node 直接执行。
  - src/types/events.ts · 6e0dbdbe39278d779f101052db8d4cb522604ed3
  - src/pipeline/eventBus.ts · 093b6dd0a54376ce7b336926decc5d5b39fec3ab
  - src/pipeline/dedupe.ts · 520dfa1e477481f4a45dda5405bf7f29864ff906
- 回放入口只生成固定模拟场次，每连接独立回放。后台复用 DyHub 的事件发布与过滤。未打包 DyHub UI、账号管理、浏览器采集、签名或 third_party。回放与管理场次独立。
- 私有接入点为 pipeline.ts 的 subscribe(scope, port, sink, state)。仅供受信后端消费独立且已授权的本机 DyHub 分发实例。使用其 /ws 并按类型筛选，省略 roomId 参数避免触发自动开房；在入口按已授权的房间过滤，实例须仅包含该调用方有权读取的房间。每场使用独立订阅，结束调用返回的停止函数。连接状态与开播状态独立。最多连续重连 5 次，不能补回上游未保留的断线数据。
- 接入真实商家前须取得平台、房间授权，完成商家鉴权、会话归属和私有存储，再把私有 sink 接到受保护的业务流。公共回放始终使用样例。回复由规则匹配，未接模型、未发送至平台。回放已答标记暂存当前页面，刷新后重置。复盘仍使用同场预设样例。

## HTTP 接口

以下回放与探针公开只读，无请求正文、凭据、模型调用、异步生成或文件下载。GET /tide-copilot/api/demo/events 返回 text/event-stream。可选 Last-Event-ID 是 0 至 12 的整数，默认 0。每 4 秒一组，初次立即发送。最后一组后发送 complete 事件并结束。标准 EventSource 自动携带上次 ID，客户端收到 complete 后关闭。非法游标 400，未知内部路径或附加查询 404，非 GET 405。GET /tide-copilot/api/livez 存活正常 204，GET /tide-copilot/api/readyz 通过 12 条事件自检返回 204，数量异常 503。独立健康采集另行配置。

```sh
curl -N -H 'Last-Event-ID: 10' https://himice.net/tide-copilot/api/demo/events
```

事件包含 merchant_id、session_id、roomId、event_id、timestamp、received_at、source、simulated、type。时间为 ISO 8601 UTC。回放中的 timestamp 是样例时间，received_at 是适配器生成批次的时间。chat 返回 nickname、content、intent、reply；room 返回 online（取自 data.total，不推算曝光和成交）。私有适配器另接收 roomStatus。

## PostgreSQL 工作区

部署时由管理员创建专用系统用户和无特权同名角色 tide_copilot，创建独立空库 tide_copilot，撤销 PUBLIC 连接权限并授予该角色 CONNECT。管理员在空库执行 schema.sql，应用通过本机 Unix 套接字 peer 登录。TIDE_DB 可覆盖库名，TIDE_ORIGIN 指定 HTTPS 来源。测试仅在独立 tide_copilot_test 库执行同样的初始化后以服务用户运行 TIDE_DB=tide_copilot_test node workspace.test.mjs。使用 pg（MIT）。

网关按路径转发 GET /dbready、POST /workspace，后者保留 Origin、Cookie、X-Tide、Content-Type，禁止缓存和请求正文日志。示例在项目同源浏览器执行。

```js
const call = body => fetch('/tide-copilot/api/workspace', {
  method:'POST', headers:{'Content-Type':'application/json','X-Tide':'1'},
  body: JSON.stringify(body)
})
const snapshot = await (await call({action:'open'})).json()
const check = await (await call({action:'probe', room:'123456'})).json()
if (snapshot.items[0]?.mime) {
  const res = await call({action:'file',id:snapshot.items[0].id})
  if (res.ok) console.log((await res.blob()).size)
}
```

- open 返回快照，凭证保存在当前浏览器 30 天。read 可传 view 场次 UUID。快照含 workspace、sessions（最近 100 场）、events（所选场最近 500 条，时间正序）、items、view、configured。probe 返回 room 和 authorized，仅查当前工作区映射。
- 写操作均带唯一 request UUID，重试复用相同值，成功返回快照。start 传 room、title、mode。manual 支持手填和用户核对后的 OCR，demo 支持 step 推送 6 组样例。dyhub 仅供管理员预先授权的私有实例，当前公网服务处于网络隔离状态。
- note、step、answer、stage、end 均需 session。note 至少提供 content 或 online 字符串之一，ocr 可标明窗口识别。answer 传 event 和 answered，stage 传 0 至 5，end 归档。
- save 传 category、name、detail，更新时传 id。可选 price（整数部分最多 8 位，小数最多两位），价格和优惠需 expiry。可附 file（纯 Base64，原文件 JPEG/PNG/PDF/MP4 至多 5 MiB），removeFile 可清除附件。remove、file 按 id 操作。下载同步返回附件。每工作区 100 项、25 MiB。
- 参数、归属、凭证错误 400，数据库失败 503，均返回 error。来源或头错误 403，方法错误 405，网关可能返回 413。接口同步执行，无模型任务。详见 openapi.yaml。
