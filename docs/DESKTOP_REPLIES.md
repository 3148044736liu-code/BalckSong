# Windows 1.3.0 桌面助手使用说明

助手用同一个专用 Chrome 收弹幕、发回复。从 1.2 升级时，会沿用 Windows DPAPI 保护的绑定信息和 Chrome 登录状态。旧版助手仍可采集弹幕，发送回复需要 1.3.0。

## 打开工作台

在已配对的助手里点「打开工作台」。换电脑首次使用时，在助手里点「复制工作台登录链接」，再到新电脑上打开。链接 5 分钟内有效，只能用一次。如果那台电脑已有该商家的凭证，就可以直接打开工作台。

单商家模式（`TIDE_SINGLE_STORE=1`）只认助手绑定的空间。没有这个空间的凭证，就看不到商家资料。

连接正常时亮绿灯，亮橙灯时，鼠标悬停或用键盘聚焦状态项可查看原因及下一步。录音或语音识别（ASR）闲置时，对应的灯显示灰色。

## 发送回复

先核对回复，需要时可修改，每条最多 80 字。确认发送后最多排队 45 秒，两次发送至少间隔 8 秒。

自动回复要手动开启。只有新收到的弹幕询问地址或营业时间，且商家资料中只有一条对应的有效原文时，助手才会按原文自动回复。其余情况由你确认。

| 发送回执 | 含义和处理 |
| --- | --- |
| 已提交 | 只确认编辑器接受了回车，输入框已清空。是否出现在公屏上，要到直播间核对。 |
| 待核实 | 结果还不确定，助手不会自动重试。先到公屏核对这条回复。 |
| 明确失败 | 可手动重试。助手会给这次重试分配新的尝试编号（`attempt_id`）。 |

## 工作台接口

同源 `POST /tide-copilot/api/workspace` 使用 `Content-Type: application/json`、`X-Tide: 1` 及浏览器的 HttpOnly Cookie。`desktopLogin` 成功后下发 30 天的浏览器凭证。未登录访问 `open` 返回 `access: locked` 和空列表。状态查询使用 `{"action":"connectionStatus"}`；`read` 同时返回本场弹幕、发送状态和原因。下列两个请求分别用于手动发送及关闭本场自动回复，示例中的标识应替换为当前场次及选中弹幕的标识。

```json
{"action":"sendReply","request":"<新的请求UUID>","session":"<场次UUID>","event":"<弹幕ID>","text":"欢迎来荣山寮。"}
```

```json
{"action":"setAutoReplies","request":"<新的请求UUID>","session":"<场次UUID>","enabled":false}
```

`connection.reason` 及事件 `delivery_reason` 可出现 `device_offline`（断开）、`login_required`（待登录）、`draft_present`（已有草稿）、`wrong_room`（房间不匹配）、`text_limited`（直播页只接收部分文字）、`receipt_missing`（回执不明）等。前端显示对应中文原因。HTTP 400 表示输入或一次性链接无效，403 表示来源不符或未取得商家访问权限，503 表示服务暂时不可用。
