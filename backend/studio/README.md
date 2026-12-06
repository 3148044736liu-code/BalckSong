# 潮汐副播采集端

## 运行范围

当前采用单个商家工作区、一个房间和一个专属来源。Windows 测试机运行 DyHub 0.3.1 访客浏览器后端和 agent.mjs，Ubuntu 单独运行 relay.mjs，主工作台保留网络隔离。网页用户只使用潮汐副播。采集机休眠会断开连接，访客无法看到的内容仍然不可用。绑定代表项目内的路由配置。平台授权范围需另行核实。

从工作台输入网页房间号，点「检查接入」和「连接直播间」。开播端可在不同机器上。只有绑定的浏览器工作区能启动此房间。收到第一条真实评论才可验收弹幕，在线人数取决于上游 room 事件。完成后点「结束记录」。

## 组件与部署

- Node.js 24，使用 npm ci --omit=dev --ignore-scripts，运行 node receiver.test.mjs。依赖按 package-lock.json 固定。复用 ../vendor/dyhub 的事件总线及其 MIT 声明。独立运行模块来自 DyHub dc887cc，提供方保留 LICENSE。ws 使用 MIT，pako 使用 MIT 和 Zlib，protobufjs 使用 BSD-3-Clause，long、playwright-core 使用 Apache-2.0。测试机本地后端有独立的运行目录和版本，使用自己的隔离浏览器。仓库中的 agent.mjs 消费其回环服务。
- 161 上 /opt/hai-apps/tide-copilot/studio/current 指向独立发布目录，保留 backend/studio 和 backend/vendor 布局。systemd 启用 hai-tide-copilot-studio.socket 与同名 service，Nginx 在项目已有域名中加载 studio.nginx.conf。网络隔离的接收器仅能使用 Unix 套接字。私有工作区接口使用 /run/hai-tide-copilot-studio/collector.sock。健康检查 GET /readyz 的 configured、sourceOnline、subscribed、active 分别表示配置存在、采集端在线、工作台订阅、活动房间数。示例命令 curl --unix-socket /run/hai-tide-copilot-studio/collector.sock http://localhost/readyz。
- 工作台 hub.env 配置 TIDE_COLLECTOR_SOCKET 和一条 TIDE_HUB_BINDINGS，两个房间标识必须与专属采集端一致。接收器 studio.env 使用 TIDE_STUDIO_ROOM 和 TIDE_STUDIO_DIGEST，后者为采集端 32 字节随机令牌经小写十六进制编码后对字符串计算的 SHA-256。采集机仅把 TIDE_STUDIO_TOKEN 和 TIDE_STUDIO_ROOM 注入 agent.mjs 的进程环境。部署时将 display-user.mjs 与 agent.mjs 放在同一目录，接收器同样需要该模块。重启测试机后使用本地 Start-Tide.ps1 恢复连接。专用凭据由当前 Windows 用户加密存放，服务端只保留校验值。
- main.mjs 是待验收的独立服务器浏览器入口，要求独立提供同版本受控的 DyHub dist、带沙箱的 Chromium 和私有 systemd 套接字。当前部署入口是 relay.mjs。切换之前先结束活动场次、确认浏览器和权限，暂停原接收端，确保同一房间只运行一个采集端。

## 接口与测试

GET /tide-copilot/api/studio 只处理 WebSocket 升级。专用客户端以 Authorization Bearer 发送 64 个小写十六进制字符，禁止携带浏览器 Origin。未认证的升级返回 403，常规 HTTP 返回 404。心跳每 15 秒一次。服务端仅下发 run（空值表示停止，UUID 表示当前任务）。采集机接受固定房间的任务，端点与房间均由本地配置决定。每帧最多 8192 字节。无效任务、其他房间、二进制和不支持的消息均忽略。连接失败连续重试最多 8 次，每次最多等 30 秒。再失败需重新启动采集端。

帧示例（示意值，测试用当前 Unix 毫秒时刻）：

~~~json
{"run":"00000000-0000-4000-8000-000000000001","status":"live"}
{"run":"00000000-0000-4000-8000-000000000001","event":{"id":"sample","roomId":"123456","ts":1700000000000,"type":"chat","user":{"nickname":"小岛"},"data":{"content":"套餐多少钱"}}}
~~~

status 可选 connecting、live、closed、error、stopped。event.id 最长 160 字符，event.data.content 最长 500 字符，评论可附带 event.user.nickname，去除首尾空白后限 1–64 个 UTF-16 代码单元，缺失或无效时工作台显示“观众”。沿用平台脱敏结果。event.data.total 为非负安全整数。追问版对可用的数字用户标识在采集端使用进程随机盐、当前 run 生成 64 位十六进制 HMAC，作为可选的 event.user.viewer。重启或切换 run 后失效。接收端仅透传格式正确的匿名值，工作台按场次再次散列，不将其返回浏览器。旧版缺此字段时不按昵称串联。服务端转发弹幕正文、显示昵称、场次匿名值、在线人数及状态到既有分发链路，工作台按场次去重并存入 PostgreSQL。HTTP OpenAPI 见同目录 openapi.yaml。

隔离验收覆盖拒绝未授权连接、过期任务、跨房消息、字段过滤、连接及释放。另用合成源在浏览器验证开场、刷新和归档。在生产验证 HTTPS、未认证升级 403、专用来源上线及工作区匹配。访客采集已验证真实评论入库。未验收粉丝限制场次、真实流量准确性、服务器独立浏览器。无新数据库表。

回退前结束场次并停测试机采集端。按 DEPLOYMENT.md 恢复原 Nginx 片段和原工作台环境文件状态，检查 nginx -t 后重载，重启工作台，停用独立接收服务与套接字。保留历史数据及备份。

### Windows 访客采集

在采集机的交互式桌面启动独立 DyHub 浏览器进程，启动前设置 PowerShell 环境变量 `$env:DYHUB_HEADED = 'true'`。保持独立 Chrome 窗口和代理在线。监听器在导航前注册。工作台电脑通过网站查看。当前采集依赖这台 Windows 机器。

联调时无头窗口能播放视频，评论初始化响应连续为空。普通访客窗口收到二进制首包和 WebSocket 推送。以新发文字评论在对应场次产生 source=dyhub、kind=chat 记录作为验收依据。心跳、在线人数和进房消息单独核对。实时采集从连接后开始，未补抓历史评论。

## 聊一寮 Agent 助手 1.4.3

Windows x64 商家端使用 windows/Capture.cs 启动内置 Node 子进程 capture.mjs。解压整个 ZIP，双击聊一寮Agent助手.exe。在已授权的工作台「直播间管理」获取配对码，粘贴到助手后点击配对连接。在工作台连接直播间，保持助手与独立 Chrome 访客窗口运行。结束记录会释放窗口。手动关闭 Chrome 后可在助手重新打开。退出助手或接收服务重启后重新配对。工作台保存的场次独立于客户端进程。

### 配对协议

在已绑定房间的同源工作区调用 `await api("pair",{room: data.configured})`，即 POST /tide-copilot/api/workspace，使用 workspace 的凭据和请求头，返回 code 和 expires。24 位小写十六进制随机码，5 分钟内单次使用，重新生成后旧码失效。未绑定房间返回 400，私有接收器不可用时返回 503。工作台仅通过受限 Unix 套接字 POST /pair/{room} 申请配对码。

桌面客户端首次握手发送 Authorization 方案 Pair 和一次性码。接收器校验后在首个加密帧下发 roomId 和 32 字节随机 token（64 位小写十六进制），随后以 run 指令控制开关。客户端仅在内存保留 token，24 小时内断线可用 Bearer 重连，最多重试 8 次。新设备配对成功即替换原连接，旧设备收到 4001 后退出。服务端仅保存摘要。失效凭据返回 403。单房间独占，断线期间可能漏收。弹幕数量为本机去重后收到的消息数，工作台会继续过滤噪声。

### 打包和测试

在 Windows x64 安装 Python 3、.NET Framework 4 系列编译器和 Node 22.15.0 x64。在仓库根目录打开 PowerShell，执行以下命令。输出保存在系统临时目录。

```powershell
cd backend/studio/windows
npm ci --ignore-scripts --no-audit --no-fund
curl.exe -fsSL https://raw.githubusercontent.com/nodejs/node/v22.15.0/LICENSE -o "$env:TEMP/tide-node-22.15.0-LICENSE"
python build.py "$env:TEMP/tide-node-22.15.0-LICENSE" "$env:TEMP/LiaoYiLiao-Agent-1.4.3-win-x64.zip"
```

默认从仓库的 `backend/vendor/dyhub` 编译接收模块。沿用 MIT 0.3.1 的消息解析、去重和标准化，访客会话增加播放状态检查、断线重试和清理逻辑，仅保留接收路径。旧构建环境仍可在许可文件参数前传入单独审核过的采集构建目录。

依赖 playwright-core、protobufjs、long、pako 和 ws。仅提取接收所需模块，随包附带开源声明。禁止打包本地配置、身份凭据或调试日志。当前包未进行代码签名。

隔离测试覆盖一次性码失效、重复使用、设备替换、重连、工作区鉴权、昵称透传、刷新回显和关闭释放。Windows 端用本地模拟服务和真实 Chrome 验证二进制消息、重复推送和重连。新包真实开播和长时间运行待商家验证。

## 1.1 播后复盘接入

现有 Windows 助手源码增加「主播录音与播后复盘」工作台入口，仍使用原配对与弹幕链路。新增 `clock-sync.mjs` 每 30 秒进行单调时钟校准；`clock: ping/pong` 控制帧在认证后可用，校准不依赖活动 run。弹幕增加可选 timing：source、precision_ms、captured_at、uncertainty_ms、calibrated。旧客户端保持兼容。

音频由同一工作台经浏览器主动授权采集，结束场次时补传末段，详情见 [模块说明](../../docs/postlive.md)。未将高体积音频塞入原 8 KiB WebSocket 协议。原打包脚本会复制校准模块，需重新构建并验收 Windows 包；旧下载包不因源码提交自动更新。


### 观众端播放录音

弹幕助手启动的独立浏览器默认使用 --mute-audio。工作台的「全程录音」可以直接录制另一个同浏览器、有声播放的直播标签页，也可以在支持的电脑上选择分享系统声音。只需用户选择播放来源，无需主播账号或升级采集助手。操作说明及延迟口径见 [播后复盘](../../docs/postlive.md)。
