# 同一商家的采集与公屏回复

采集电脑使用 Windows x64、Google Chrome 和潮汐采集助手 1.2。主工作台在「直播间管理」获取配对码，五分钟内在采集电脑输入一次。同一 Windows 用户以后直接启动助手即可接入，工作台打开时会同步本场。关闭、重开 Web 不会新建场次。主动结束本场后，同一次客户端运行不会再次自动开场；可以从工作台显式连接下一场。

其他电脑在「直播间管理」输入主工作台生成的工作台加入码，每个码限用一次、五分钟有效。加入后有同一商家的操作权限。浏览器凭证有效期 30 天。清除浏览器网站数据后需要重新加入。采集设备配对码与浏览器加入码用途不同。

## 发送

在助手点击「登录副播账号」，在专用 Chrome 窗口登录非开播账号并保持在目标房间。登录身份由操作者核对。普通采集窗口仍可单独使用。采集电脑用当前 Windows 用户的 DPAPI 保存设备凭证；副播账号登录态保存在该电脑的独立 Chrome 配置目录。服务器持有设备凭证摘要。

选中一条真实弹幕，在「AI 回复建议」编辑单行文字，点击「确认发送」。本场自动模式默认关闭。开启后，只处理新收到的单一门店地址或营业时间咨询。必须命中商家启用资料中的唯一有效条目，使用其原文，并在交给采集电脑前复核资料。可改写的模型草稿供手动确认。价格、投诉、房态、预约、复合问题和缺少依据的问题交给主播。关掉开关后撤销尚未交给采集电脑的自动回复。

「已提交」表示采集电脑在对应房间提交后输入框已清空。直播平台是否展示请在公屏核实。提交时断线、没有回执或无法判断结果时显示「待核实」，系统不重发。已知未提交的回复可由操作员重新确认。不同浏览器同时发送同一条弹幕只生成一个任务。任务排队超过 45 秒过期，已提交或不确定的两次发送间隔至少 8 秒。

## 接口与部署

`POST /tide-copilot/api/workspace` 使用 JSON、`X-Tide: 1` 和浏览器已有的 HttpOnly 凭证。各端在同一来源调用。以下为请求体示例。

```json
{"action":"inviteWorkspace"}
{"action":"joinWorkspace","code":"<一次性24位十六进制加入码>"}
{"action":"setAutoReplies","request":"<请求UUID>","session":"<场次UUID>","enabled":true}
{"action":"sendReply","request":"<请求UUID>","session":"<场次UUID>","event":"<本场弹幕ID>","text":"门店位于荣山寮村。"}
{"action":"read"}
```

邀请响应含 code，加入响应为 joined=true 和新的工作台 Cookie。其余操作返回快照。read 返回 senderReady、sessions[].auto_replies、events[].delivery 和 delivery_mode。delivery 可为 queued、inflight、submitted、unknown、failed、expired、cancelled，未发过时为空。非法参数、越权、过期邀请码返回 400；来源校验失败 403，数据库或网关不可用可能返回 503。

先备份 PostgreSQL，在原有迁移之后执行 backend/desktop-replies.sql；保留旧客户端和原静态资源。升级 API、采集网关及其 systemd 单元，在工作台提供新客户端。数据库迁移为增量，回退先恢复原应用、原网关单元和静态资源，可以保留新增表与列。不要将备份、配对码、设备凭据、Chrome 用户目录或真实公屏内容提交到 Git。

## 验收范围

161 上的隔离 PostgreSQL 与真实 WebSocket 网关测试覆盖采集端配对、网关重启后免配对、自动开场、两端共享、未加入端隔离、并发手动去重、自动发送、资料变更撤销、敏感问题跳过及结束场次。Chromium 拦截直播页的测试覆盖编辑器登录态、保留人工草稿、回车后清空、回执不明和错房间。真实抖音登录、平台展示与长期在线稳定性需要现场联调。

运行 backend/desktop.integration.test.mjs 需要项目表结构和后缀为 _test 的独立数据库。backend/studio/windows/sender.browser.test.mjs 使用 TIDE_TEST_PLAYWRIGHT 指向测试工具的 package.json。浏览器样例会拦截所有网页请求。
