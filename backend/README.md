# 直播事件适配服务

Node.js 24.12.0，使用内置 HTTP、WebSocket、TypeScript 支持，运行无需安装第三方包。仓库根目录执行 `node --test backend/pipeline.test.ts`。测试启动 `node backend/server.ts` 时绑定 127.0.0.1 自动分配的空闲端口；正式预览由 systemd 传入 Unix 套接字。前端构建在 web 中执行 `TIDE_PREVIEW=1 pnpm build`，网关将 /tide-copilot/api/ 下的三个精确路径去掉此前缀再转发，事件流关闭代理缓冲。

## 上游和隔离

- 仅使用 [DyHub](https://github.com/ymstar/dyhub) 0.3.1 的 MIT 事件协议、事件总线和滑动去重器。保留 vendor/dyhub/LICENSE。原始 Git blob 如下，eventBus 的相对导入后缀改为 .ts 以供 Node 直接执行。
  - src/types/events.ts · 6e0dbdbe39278d779f101052db8d4cb522604ed3
  - src/pipeline/eventBus.ts · 093b6dd0a54376ce7b336926decc5d5b39fec3ab
  - src/pipeline/dedupe.ts · 520dfa1e477481f4a45dda5405bf7f29864ff906
- 公共入口只生成固定模拟场次，每连接独立回放。后台复用 DyHub 的事件发布与过滤。未打包 DyHub UI、账号管理、浏览器采集、签名或 third_party。主站不接受房间参数。
- 私有接入点为 pipeline.ts 的 subscribe(scope, port, sink, state)。仅供受信后端消费独立且已授权的本机 DyHub 分发实例。使用其 /ws 并按类型筛选，省略 roomId 参数避免触发自动开房；在入口按已授权的房间过滤，实例须仅包含该调用方有权读取的房间。每场使用独立订阅，结束调用返回的停止函数。连接状态与开播状态独立。最多连续重连 5 次，不能补回上游未保留的断线数据。
- 接入真实商家前须取得平台、房间授权，完成商家鉴权、会话归属和私有存储，再把私有 sink 接到受保护的业务流。公共回放始终使用样例。回复由规则匹配，未接模型、未发送至平台。已答标记暂存当前页面，刷新后重置。复盘仍使用同场预设样例。

## HTTP 接口

公开只读，无请求正文、凭据、模型调用、异步生成或文件下载。GET /tide-copilot/api/demo/events 返回 text/event-stream。可选 Last-Event-ID 是 0 至 12 的整数，默认 0。每 4 秒一组，初次立即发送。最后一组后发送 complete 事件并结束。标准 EventSource 自动携带上次 ID，客户端收到 complete 后关闭。非法游标 400，未知内部路径或附加查询 404，非 GET 405。GET /tide-copilot/api/livez 存活正常 204，GET /tide-copilot/api/readyz 通过 12 条事件自检返回 204，数量异常 503。独立健康采集另行配置。

```sh
curl -N -H 'Last-Event-ID: 10' https://himice.net/tide-copilot/api/demo/events
```

事件包含 merchant_id、session_id、roomId、event_id、timestamp、received_at、source、simulated、type。时间为 ISO 8601 UTC。回放中的 timestamp 是样例时间，received_at 是适配器生成批次的时间。chat 返回 nickname、content、intent、reply；room 返回 online（取自 data.total，不推算曝光和成交）。私有适配器另接收 roomStatus。
