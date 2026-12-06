# 直播事件适配服务

当前版本的空库建表顺序、同源网关和服务分工见[运行指南](../docs/GETTING_STARTED.md)。下文各阶段的增量迁移说明适用于对应历史版本。

Node.js 24.12.0，使用内置 HTTP、WebSocket、TypeScript 支持，先在 backend 执行 pnpm install --frozen-lockfile。仓库根目录执行 `node --test backend/pipeline.test.ts`。测试启动 `node backend/server.ts` 时绑定 127.0.0.1 自动分配的空闲端口；正式预览由 systemd 传入 Unix 套接字。前端构建在 web 中执行 `TIDE_PREVIEW=1 pnpm build`，网关将 /tide-copilot/api/ 下的精确路径去掉此前缀再转发，事件流关闭代理缓冲。

## 上游和隔离

- 使用 [DyHub](https://github.com/ymstar/dyhub) 0.3.1 的 MIT 事件协议、事件总线和滑动去重器。保留 vendor/dyhub/LICENSE。原始 Git blob 如下，eventBus 的相对导入后缀改为 .ts 以供 Node 直接执行。
  - src/types/events.ts · 6e0dbdbe39278d779f101052db8d4cb522604ed3
  - src/pipeline/eventBus.ts · 093b6dd0a54376ce7b336926decc5d5b39fec3ab
  - src/pipeline/dedupe.ts · 520dfa1e477481f4a45dda5405bf7f29864ff906
- 回放入口只生成固定模拟场次，每连接独立回放。后台复用 DyHub 的事件发布与过滤。未打包 DyHub UI、账号管理、浏览器采集、签名或 third_party。回放与管理场次独立。
- 被动订阅兼容接入点为 pipeline.ts 的 subscribe(scope, port, sink, state)。仅供受信后端消费独立且已授权的本机 DyHub 分发实例。使用其 /ws 并按类型筛选，省略 roomId 参数避免触发自动开房；在入口按已授权的房间过滤，实例须仅包含该调用方有权读取的房间。每场使用独立订阅，结束调用返回的停止函数。连接状态与开播状态独立。最多连续重连 5 次，不能补回上游未保留的断线数据。
- 接入真实商家前须取得平台、房间授权，完成商家鉴权、会话归属和私有存储，再把私有 sink 接到受保护的业务流。公共回放始终使用样例。回复由规则匹配，未接模型、未发送至平台。回放已答标记暂存当前页面，刷新后重置。复盘仍使用同场预设样例。

## HTTP 接口

以下回放与探针公开只读，无请求正文、凭据、模型调用、异步生成或文件下载。GET /tide-copilot/api/demo/events 返回 text/event-stream。可选 Last-Event-ID 是 0 至 12 的整数，默认 0。每 4 秒一组，初次立即发送。最后一组后发送 complete 事件并结束。标准 EventSource 自动携带上次 ID，客户端收到 complete 后关闭。非法游标 400，未知内部路径或附加查询 404，非 GET 405。GET /tide-copilot/api/livez 存活正常 204，GET /tide-copilot/api/readyz 通过 12 条事件自检返回 204，数量异常 503。独立健康采集另行配置。

```sh
curl -N -H 'Last-Event-ID: 10' https://himice.net/tide-copilot/api/demo/events
```

事件包含 merchant_id、session_id、roomId、event_id、timestamp、received_at、source、simulated、type。时间为 ISO 8601 UTC。回放中的 timestamp 是样例时间，received_at 是适配器生成批次的时间。chat 返回 nickname、content、intent、reply；room 返回 online（取自 data.total，不推算曝光和成交）。私有适配器另接收 roomStatus。

## PostgreSQL 工作区

部署时由管理员创建专用系统用户和无特权同名角色 tide_copilot，创建独立空库 tide_copilot，撤销 PUBLIC 连接权限并授予该角色 CONNECT。管理员在空库执行 schema.sql 和 review_archives.sql，应用通过本机 Unix 套接字 peer 登录。TIDE_DB 可覆盖库名，TIDE_ORIGIN 指定 HTTPS 来源。测试仅在独立 tide_copilot_test 库执行同样的初始化后以服务用户运行 TIDE_DB=tide_copilot_test node workspace.test.mjs。使用 pg（MIT）。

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
- 写操作均带唯一 request UUID，重试复用相同值，成功返回快照。start 传 room、title、mode。manual 沿用原有协议兼容历史记录，工作台仅提供用户核对后的窗口 OCR，demo 支持 step 推送 6 组样例。dyhub 仅供管理员预先授权的私有实例，当前公网服务处于网络隔离状态。
- note、step、answer、stage、end 均需 session。note 至少提供 content 或 online 字符串之一，DyHub 场次仅允许经核对的窗口补录，传 ocr=true 和 content，省略 online。补录的来源为 ocr，客户端声明的来源仅供标记。answer 传 event 和 answered，stage 传 0 至 5，end 归档。
- save 传 category、name、detail，更新时传 id。可选 price（整数部分最多 8 位，小数最多两位），价格和优惠需 expiry。可附 file（纯 Base64，原文件 JPEG/PNG/PDF/MP4 至多 5 MiB），removeFile 可清除附件。remove、file 按 id 操作。下载同步返回附件。每工作区 100 项、25 MiB。
- 参数、归属、凭证错误 400，数据库失败 503，均返回 error。来源或头错误 403，方法错误 405，网关可能返回 413。工作区同步返回知识库建议，已启用的模型由独立进程异步更新。详见 openapi.yaml。

## 采集端房间管理

根据 ymstar/dyhub dc887cc 的 collector/collector.ts、dispatch/wsServer.ts、api/server.ts、pipeline/normalizer.ts 拆分职责。Tide 的场次决定订阅生命周期，collector.ts 处理传输和连接进度，pipeline.ts 过滤、去重、分类，workspace.ts 负责工作区归属、持久化和恢复。商家只使用潮汐网页。采集内核由服务器端获准的专用 DyHub 兼容服务提供。仓库没有捆绑上游浏览器、账号、签名、第三方 AGPL 组件或控制台。

- 默认保留内嵌分发模式。使用独占式采集服务时，配置 TIDE_COLLECTOR_SOCKET 为该服务的私有 Unix HTTP/WS 套接字路径，须与 TIDE_HUB_SOCKET 不同。此时由外部服务处理采集，内嵌分发器不启动。不要同时设置 TIDE_DYHUB_PORT。
- 也可在同一隔离网络内设置 TIDE_DYHUB_PORT（本机回环端口 1–65535）及 TIDE_DYHUB_MANAGED=1。只设端口仍走旧的被动订阅。生产单元默认使用隔离网络，主机回环地址与服务回环地址不同。不要对外公开采集管理接口。
- 两种托管配置均要求服务独占房间和经过许可的工作区映射。使用下文 TIDE_HUB_BINDINGS 或旧单店配置。按该版本 DyHub 的 WS 协议，托管模式 room 和 roomId 必须同为网页房间号字符串。工作台只将合法直播链接转换为数字，服务端再次核验。probe 只检查绑定，start 才创建场次。网页不能指定上游主机、端口或路径。
- 服务启动和定时核对时只订阅已授权且尚未归档的场次。房间级订阅由 DyHub 自动发起连接。__connecting、__connected、__error 只更新连接状态，握手成功、房间上线和实际弹幕分别展示。上游明确拒绝后停止重试。网络异常最多连续重连五次，握手超时 10 秒，托管房间初始响应超时 45 秒。历史缺口取决于上游是否补投。
- 归档关闭订阅，托管模式额外请求该房间 disconnect，每次最多 3 秒，最多三次，失败记录脱敏日志。若服务在归档和释放之间意外退出，运维需要检查专用采集端残留房间。切回旧模式前先结束活动场次并确认释放，恢复原环境配置后重启项目单元。无数据库迁移。
- 隔离测试运行 node backend/collector.test.mjs，验证房间进度、重连去重、错误停止以及释放重试。另用原版 WS 分发器和模拟采集端验证网页、PG 和归档，未实测真实抖音采集。

## 内嵌 DyHub 后端

在同一 Node 服务中启动独立的 Unix 套接字。使用 ymstar/dyhub 提交 dc887cc3daaf48c5324a22b7b1a79849015e5df9 的 src/dispatch/wsServer.ts（MIT，声明见 vendor/dyhub/LICENSE），适配 .ts 导入、订阅授权、结束释放、消息和背压上限。ws 8.21.3 为 MIT。采用上游事件总线、分发、过滤和去重。前端仅使用潮汐工作台。上游浏览器、直连、第三方签名和账号模块均未部署。

systemd 设置 RuntimeDirectory 和 0700 权限，TIDE_HUB_SOCKET 指向其下专用 socket。管理员仅在获得平台许可、配置可信事件生产端后设置 TIDE_OWNER（直播间管理底部工作区 UUID）、TIDE_ROOM（展示房间号）、TIDE_DYHUB_ROOM（上游事件 roomId，保持字符串）。单店沿用以上配置。默认没有绑定。已有外部授权 WS 可单独设置 TIDE_DYHUB_PORT 替代内嵌通道，仅限可访问授权实例的隔离环境。

多店使用同一私有 socket。管理员在服务环境文件中设置 TIDE_HUB_BINDINGS，值为 JSON 数组，例如以下占位格式。不要与旧的三个单店变量或被动端口模式混用。

```dotenv
TIDE_HUB_BINDINGS='[{"owner":"<工作区UUID>","room":"<展示房间号>","roomId":"<授权上游房间ID>"}]'
```

每个工作区、展示房间号和上游房间 ID 各自唯一，两种房间号均为 1–24 位非全零数字字符串。重复或格式错误会阻止启动。变更前备份原配置，重启服务生效。每三秒核对活跃场次，以工作区和展示房间号匹配，按上游 ID 分发，归档后停止该房间订阅。readyz 中 subscribed 表示至少一个房间已订阅。商家只打开潮汐副播网页。内嵌分发模式需可信采集服务将平台允许的事件写入私有接口。

本机服务账号在专用 socket 上 GET /readyz 返回 configured、subscribed 布尔值，仅表示映射和订阅状态。POST /events 仅接收可信生产端的 application/json 单事件（最多 65536 字节），仅限已绑定房间。WebSocket 地址 /ws 按 roomId 过滤。禁止将这三个路径转发到公网。公网页面仍通过已有 /workspace 读取。事件结构详见 vendor/dyhub/types/events.ts。例如以下合成样本，ts 用当前毫秒时间戳替换。

```json
{"platform":"douyin","roomId":"123456","type":"chat","ts":1796300000000,"id":"test-1","data":{"content":"双人套餐多少钱"}}
```

type 为 chat、room 或 roomStatus。房间人数为 data.total 非负整数，状态为 data.status（live、connecting、closed、error、stopped）。202 仅表示已提交分发，事务结果以工作区为准。400 格式或房间错误，409 尚无订阅，413 超出限制，415 类型错误，503 未配置。生产端应保留稳定事件 ID，断连时自行缓存并按场次补传。服务端会忽略开播前旧消息，订阅断线至多重试五次。

在隔离库运行 TIDE_DB=tide_copilot_test node hub.test.mjs。合成数据覆盖真实分发器、工作区授权、跨房拒绝、重复事件、零在线、知识库命中和归档停止。平台评论采集需独立授权验证。

## 归档复盘与计划

新库在 schema.sql 后执行 next_plans.sql，已有库先做 pg_dump 备份，用管理员角色在目标库执行 next_plans.sql。旧版本回退保留新增表。集成测试先在独立库执行上述脚本，随后执行 TIDE_DB=tide_copilot_test node workspace.test.mjs 和 node --test report.test.mjs。

沿用同源 /workspace 与上方 call 函数。report 传本工作区已归档的 session UUID。返回 session、comments 弹幕数、questions 咨询数（排除普通互动）、answered 已答咨询、samples 在线采样总数、series 曲线、peak 与 low 数组索引（缺失为 -1）、pending 前 20 条未答、intents 分类计数、matches 前 5 个知识库匹配项和 stages 已标记环节统计。按发生时间和事件序号遍历整场，曲线等间隔抽样并保留峰谷和最后一点，最多 183 点。at 为毫秒时间戳，comment 为前后 60 秒内最近一条弹幕。阶段以主播标记为准，平均在线取样本算术均值。关联度提示采用规则，数据缺失显示空值。

savePlan 传唯一 request、参考场次 source、title（1–80 字符）、opening、test、check（各 1–400 字符）。首次省略 revision，更新必须使用已加载版本的 revision。工作区快照的 plan 为 null 或含上述四个文本字段、参考场次摘要 source 和版本 revision 的对象。重复提交复用 request。归属、场次状态或编辑冲突返回 400，刷新后核对再编辑。

```js
const state = await (await call({action:'open'})).json()
const archive = state.sessions.find(s=>s.ended)
if (archive) {
  const report = await (await call({action:'report',session:archive.id})).json()
  console.log(report.samples, report.questions)
}
```

## 天气、主播讲解和实时提醒

- 开发环境先按顺序执行 schema.sql、next_plans.sql、forecast_plans.sql。已有 next_plans 的库在备份后只需执行 forecast_plans.sql，让第一场策划允许空的参考场次。服务端从登录工作区取 owner。归档来源仍验证场次归属。旧版回退时保留新增数据及可空列。
- 直播间 POST /workspace，action=speech，带 request、session、method（manual 或 vosk）、content（1–1000 字）和可选 at（Unix 毫秒，默认服务端记录时刻，须在开播到当前时间范围内，容差五秒）。返回标准快照。浏览器采集的片段以开始时刻为准，录音最长 60 秒。默认在页面内核对，确认后发送文本，录音留在本机。手动记录使用保存时间。归档后拒绝修改。report 增加 host（segments、prompts、repeats、latest 最近五条）和 series[].speech（采样点前 90 秒最近一次已保存讲解）。
- 首场天气计划 savePlan 指定 source 为 null，另传 room、slot（北京时间 YYYY-MM-DDTHH:mm:00+08:00）、basis（1–100 字），其他字段沿用版本规则。plan.source.mode 为 forecast，started 表示建议开播时间。若已有关联场次则继续传该场次 UUID。
- 近五分钟最后三个在线样本连续升降且总变动至少 15% 时提示观察。近两分钟两条以上同类待答优先提示。基于工作区最近 500 个事件。近两分钟讲解与待答共享业务关键词时提示主播核对，已答状态由主播操作。分类与建议采用规则。正在直播的场次重新匹配有效资料，归档保留当时的回答。
- 静态 GET /tide-copilot/weather.json 返回 Open-Meteo 两日预报与 updated 抓取时间（UTC），无参数、无身份信息，未初始化返回 404。forecast.py 限定荣山寮附近 20.02°N、110.15°E，时区 Asia/Shanghai。日落前 30 分钟作为开场建议，已过则计算次日。云量 25–70%、降雨概率不超过 20%、能见度至少 10 km 时给中等置信提示，其余低置信。降雨概率达到 50%、能见度低于 5 km 或云量超过 85% 时建议室内。缺字段或超过三小时不生成天气方案。来源 [Open-Meteo](https://open-meteo.com/)（CC BY 4.0），非商业参赛测试使用免费接口，商业服务需按[使用条款](https://open-meteo.com/en/terms)配置相应服务。
- 单独运行 python3 forecast.py 目标文件，目录须存在。独立定时器按 45 分钟刷新，网络失败保留前次有效文件。Nginx 只映射 weather.json，模型与静态页面按同版本发布。验证命令 node --test backend/pipeline.test.ts backend/report.test.mjs web/lib/operations.test.mjs。使用独立 PostgreSQL 测试库复测 workspace.test.mjs、hub.test.mjs。

```js
// 同上文的 call，当前场次为当前工作区所有
const current = (await (await call({action:'read'})).json()).sessions.find(s=>!s.ended)
if (current) {
  const saved = await call({action:'speech',request:crypto.randomUUID(),session:current.id,method:'manual',content:'现在展示门店入口'})
  console.log(saved.status)
}
```

## 实时副播

升级已有库前先备份，依次确认 schema.sql、next_plans.sql、forecast_plans.sql 已应用，再执行可重入的 agent.sql。部署前先回归 node --test agent.test.ts pipeline.test.ts report.test.mjs 和独立库的 workspace.test.mjs、hub.test.mjs。原版服务可以直接使用新增列后的数据库。回退时先停止新 worker，再恢复原主服务、采集服务和静态版本，保留已写入的场次。

主服务维持 Unix 套接字隔离。主服务和 worker 通过 TIDE_FORECAST 读取相同的本地预报文件，约定见 local-guide.ts。校验坐标、北京时间日期、更新时刻及 3 小时有效窗口。worker 独立使用 systemd 环境文件配置 ARK_API_KEY、TIDE_AGENT_MODEL，可选 TIDE_INPUT_PER_MILLION 和 TIDE_OUTPUT_PER_MILLION（元/百万 token），未配置单价时费用为空。仅绑定工作区可在商家知识库启用豆包。新问题会发送截短的弹幕、规则建议与可用资料标题，连续七位以上数字被遮盖。启用后模拟验收也会消耗额度。自动重试次数为零，超时和未知结果保留规则建议，主播可手动重新生成。

POST /workspace 的 configure 同时传 common、merchant、ai 布尔值。save 支持 link、aliases、people、flavor 字符串，私有导入的暂定报价允许沿用至人工更新。ignore 传 session、event、ignored，retry 传 session、event，answer 可传 together 标记当前未答组。所有写操作附带独立 request UUID。state 为 rules、queued、running、ready 或 failed。people 为空表示身份不足，count 为当前窗口内同组次数。个人上下文按工作区、场次和匿名标识关联。每次在近 10 分钟有效窗口内检索最近 6 条未忽略的咨询，人数、预算和口味以最新明确条件为准。已答仍可追问，切场或换话题后停止引用。回放事件用于复盘，临时上下文在读取时生成。只有昵称时，近两分钟内的单一人数仅用于反问核对。组内保留每条事件，按 seq 处理，两个后台任务并行，共用 30 秒内相同问题的模型结果。归档按事件记录复盘，已回答表示主播操作，采纳程度未知。

### 连续追问验收

已有库可再次执行 agent.sql 增加观众检索索引。在「模拟验收」选择观众 A 输入人数和预算，切换观众 B 询问另一款，再切回 A 追问饭量。展开依据查看同场提问时间和内容。追问版采集助手传递匿名标识，旧版及窗口识别无法确认身份时不继承个人商品。切换时间、商品、资料版本时重新检索，豆包仅接收结构化条件摘要。

## 全程录音与播后复盘

新增模块说明见 [播后复盘](../docs/postlive.md)，接口见 [Postlive OpenAPI](postlive/openapi.yaml)。沿用现有工作区与采集助手；需新增 SQL、私有音频目录及独立 CPU worker 后启用。
