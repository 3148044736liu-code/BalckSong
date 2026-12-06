# 在独立工作区运行「聊一寮」

[返回项目首页](../README.md) · [源码版本和验证范围](RELEASE.md)

网页、主接口、采集接收端和后台任务分别运行。查看演示事件只需主接口。需要保存场次、操作知识库或回听原声时，再接相应的依赖。

## 1. 准备源码和依赖

在分配的 Ubuntu 工作区使用个人检出目录。下列命令从本次发布分支开始，合并后可改用默认分支。

```bash
git clone --branch codex/tide-release-20261206 https://github.com/3148044736liu-code/BalckSong.git
cd BalckSong
node --version
pnpm --version
pnpm --dir backend install --frozen-lockfile
pnpm --dir web install --frozen-lockfile
npm --prefix backend/studio ci --ignore-scripts --no-audit --no-fund
```

服务端验证环境为 Ubuntu 24.04、Node.js 24.12.0、pnpm 12、PostgreSQL 16。Windows 助手有独立的运行时和锁文件。浏览器录音需要 HTTPS 或受信任的本机回环地址。

## 2. 先跑模拟事件

从仓库根目录执行下列命令。使用独立目录，清空开发会话里可能指向正式采集的配置。

```bash
cd backend
node --test pipeline.test.ts postlive/domain.test.ts postlive/timeline-review.test.ts
env -i PATH="$PATH" TIDE_DB=tide_demo_test node server.ts
```

服务会输出临时端口。使用 [README 中的请求](../README.md#快速验证)检查 `/readyz` 和 `/demo/events`。前者只验证模拟处理链，`/dbready` 才会检查数据库结构。验证结束可在当前终端按 Ctrl+C。

## 3. 初始化独立数据库

主接口通过本机 PostgreSQL 套接字以 `tide_copilot` 角色连接，库名读取 `TIDE_DB`。请管理员预先分配**空测试库**、应用角色和具备建表权限的迁移账号。以下顺序只用于新库，从仓库根目录在 Bash 中运行。已运行的库先核对迁移记录与备份。

```bash
cd backend
read -rp '独立空测试库名（以 _test 结尾） ' TIDE_DB
export TIDE_DB
(
  set -e
  [[ "$TIDE_DB" == *_test ]] || exit 1
  for migration in schema.sql next_plans.sql forecast_plans.sql agent.sql \
    desktop-replies.sql participants.sql reply-modes.sql postlive/schema.sql \
    postlive/live-asr.sql review_archives.sql logout.sql
  do
    psql -X -v ON_ERROR_STOP=1 -d "$TIDE_DB" -f "$migration"
  done
)
```

启动主接口的终端也要设置同一个 `TIDE_DB`。在授权应用身份下执行 `node server.ts`，检查 `/dbready` 返回 204。工作台读取场次时需要归档表，漏掉 `review_archives.sql` 会影响工作区请求。正式复盘列表按服务端起止时间筛选，当前门槛为 5 分钟。

## 4. 构建网页

从仓库根目录运行。开发预览可先使用已安装的前端依赖生成静态页面。

```bash
cd web
pnpm typecheck
TIDE_PREVIEW=1 pnpm build
```

输出在 `web/out/`，默认挂在 `/tide-copilot/`。如需浏览器离线语音包，构建前让 `TIDE_SPEECH_MODEL` 指向已核验的中文归档。脚本会把语音包复制到 `out/speech/`。采集助手的下载 ZIP 需由维护者另行放到静态站点根目录。构建参数见 [Next.js 配置](../web/next.config.ts)和[资产清单](../web/ASSETS.md)。

网关为网页和接口提供同一个来源。把 `/tide-copilot/api/workspace` 转至主接口 `/workspace`，把 `/tide-copilot/api/postlive/` 转至 `/postlive/`，并将 `TIDE_ORIGIN` 设为页面实际来源。登录、提词及设备长连接各有独立路由。核对站点前缀、身份凭证、Origin、音频分段请求头和 WebSocket 升级配置。

## 5. 按场景接入后台服务

| 场景 | 入口与依赖 |
| --- | --- |
| 商户登录 | [登录服务](../backend/merchant-login.ts)通过 systemd 套接字接收请求，私有状态目录保存 SQLite 数据。验证码使用系统 Python 3、Pillow 和 captcha 0.7.1。将 captcha 安装到隔离依赖目录，按[服务模板](../backend/hai-tide-copilot-login.service)挂载并设置 PYTHONPATH。 |
| 直播与房间同步 | 按[接收端说明](../backend/studio/README.md)配置设备配对、房间归属和私有套接字。真实采集、助手账号、公屏发送分别核对授权。用[回复模式](../backend/reply-modes.md)设置场次行为。 |
| 资料、问答与口播 | API 与复盘 worker 指向同一个私有 `TIDE_POSTLIVE_DATA` 目录。豆包处理资料整理及知识问答。实时建议由 [agent worker](../backend/agent-worker.ts)处理，冷场话题由[提词服务](../backend/live-cues.ts)提供。 |
| 录音与复盘 | 使用[录音配置样例](../services/postlive-worker/env.example)和[语音依赖说明](../services/postlive-worker/THIRD_PARTY.md)。先验证规则复盘，再按授权为 API 和 worker 开启 `TIDE_POSTLIVE_ALLOW_MODEL`。整场 AI 复盘使用独立的 [DeepSeek 适配器](../backend/postlive/review-model.ts)。 |
| 天气与选题 | [预报脚本](../backend/forecast.py)按海口本地时区生成天气文件，定时任务更新，工作台读取最新结果。预报时间、日落时间和晚霞估算分别呈现。 |

运行凭据由维护者通过受限配置注入。仓库仅收录模板和源码，私有资料、浏览器会话、设备配对信息、录音、数据库、模型权重和安装包由部署环境管理。模拟端点可独立验收。启用真实采集、发送和计费推理前需取得相应授权。

## 6. 检查一场直播

1. 在测试工作区确认显示的账号和房间，选择模拟数据或获准的测试来源。核对连接状态与首条弹幕。
2. 依次发出一个人数问题和一个追问。查看前文是否保留、工作人员发言是否单独标记。
3. 授权测试音轨，确认有输入电平和上传进度。结束时等待最后一段上传完成。
4. 打开满足归档条件的场次，点开在线采样、搜索弹幕、回听对应片段，再把一条改进建议带入下场。

## 常见问题

| 现象 | 优先检查 |
| --- | --- |
| 网页能打开，工作台读取失败 | 检查同源代理、登录路由、工作区归属和 `/dbready`。按接口返回码判断是鉴权还是缺少迁移。 |
| 助手已连接，暂无弹幕 | 核对设备绑定、房间状态、首条事件时间及当前场次。模拟流与真实采集分开验收。 |
| 能看到弹幕，缺少原声 | 检查授权音轨、标签页声音、最后一段上传和录音缺口。场次时长与可播时长分别计算。 |
| 生成按钮不可用 | 检查工作区权限、音频或文字稿、任务状态和 worker 配置。查询已有任务后再决定是否重试。 |
