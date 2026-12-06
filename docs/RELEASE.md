# 「聊一寮」源码交接 · 2026-12-06

[项目介绍](../README.md) · [开发环境与迁移顺序](GETTING_STARTED.md) · [团队约定](../AGENTS.md)

## 版本范围

本次从默认分支 `978d5bb` 建立独立发布分支。按实际启用的服务逐项核对源码，各服务的发布标识用于追溯来源。部署目录中的短标识可能只在部署环境内有效。

| 组件 | 发布标识 | 本次纳入的内容 |
| --- | --- | --- |
| 网页工作台 | `58db412` | 播前策划、直播、知识库、录音、复盘、品牌和天气素材 |
| 主接口与实时副播 | `5b2d24a` | 工作区、场次时间轴、助手模式、消息派发、数据库脚本和实时语音 |
| 播后任务 | `120e6f5` | 复盘 worker、模型适配器、时间轴分章、问答证据与测试。HTTP 入口沿用主接口版本 |
| 登录与提词 | `c4a7d00`、`bd2eb31c` | 独立入口、登录撤销迁移、服务和代理模板 |
| 天气采集 | `3384dc8` | 当前定时任务使用的预报脚本 |
| 采集与接收 | `b0f16aa`、`fce7fe0` | 私有接收端、Windows 聊一寮 Agent 助手 1.4.3、同步协议及配套采集模块 |

这里汇集源文件、锁文件、第三方声明、测试和配置样例。服务器运行时分开挂载的模块在仓库中共用项目路径。正式发布仍按组件核对依赖、权限、存储位置和网关配置。

## 本次验证

环境为 Ubuntu 24.04、Node.js 24.12.0、PostgreSQL 16、Nginx、FFmpeg 和 Chromium Headless Shell。使用锁文件一致的隔离依赖、临时数据库和模拟事件。以下结果对应本次源码。

| 验证内容 | 结果 |
| --- | --- |
| 网页类型检查和静态导出 | 通过。检查了入口、OCR、语音包与录音脚本 |
| 网页逻辑、登录、资料、采集、复盘等基础测试 | 80 项通过 |
| 直播回复模式与语音队列 | 21 项与 1 项通过 |
| 桌面协议集成 | 通过。覆盖设备绑定、跨浏览器隔离、房间自动启动和手动去重 |
| 数据库与录音回放 | 11 个 SQL 脚本在隔离空库顺序执行成功。6 项音频测试通过，包括浏览器上传、分段读取、拖动和 282.736 秒合成录音末尾检查 |
| 模拟流和探针 | `/livez`、`/readyz` 均返回 204。模拟流输出 12 条事件并正常结束 |

测试环境同步了两个前置条件。回复测试建库时加载复盘归档表。录音测试从 Nginx 样例继承 Range 请求头，避免同一个头被重复转发。

## 复现命令

先按运行指南安装依赖。各代码块从仓库根目录执行。登录用例从 `backend/` 启动，`PYTHONPATH` 指向安装 captcha 的隔离目录。

```bash
cd web
export NEXT_TELEMETRY_DISABLED=1
node_modules/.bin/tsc --noEmit
TIDE_PREVIEW=1 node_modules/.bin/next build --webpack
TIDE_PREVIEW=1 node scripts/ocr.mjs
TIDE_PREVIEW=1 node scripts/speech.mjs
```

完整语音包需预设 `TIDE_SPEECH_MODEL`。以下测试复用接收端的编解码依赖。

```bash
cd backend
export TIDE_CAPTURE_TEST_MODULES="$PWD/studio/node_modules"
export TIDE_DB=tide_release_test
node --experimental-vm-modules --test {pipeline,agent,library-drafts,library-qa,closing-lines,participants,live-cues,login}.test.ts {report,avatars}.test.mjs postlive/{domain,model,review-model,timeline-review,volc-live}.test.ts postlive/recorder.test.mjs studio/{room-sync,receiver}.test.mjs studio/windows/{clock-sync,capture-window}.test.mjs ../web/lib/*.test.mjs
bash tests/run-reply-tests.sh modes
bash tests/run-reply-tests.sh voice
bash tests/run-reply-tests.sh desktop
```

音频测试需要独立 PostgreSQL 实例。套接字私有目录权限为 0700，数据目录为其下的 `data`，端口为 5432，仅监听该目录的 Unix 套接字。使用测试库名、临时账号和运行指南中的迁移顺序，测试身份须可创建测试数据。设置 `TIDE_AUDIO_TEST_SOCKET` 为该目录，`TIDE_TEST_CHROME` 为隔离 Chromium 可执行文件，`TIDE_PLAYWRIGHT_IMPORT` 为 Playwright 模块入口，然后在 `backend/` 执行 `node --test postlive/audio.test.mjs`。

## 验收边界与回退

真实抖音登录、公屏发送、真实商家数据、付费模型输出质量和 Windows 原生安装包均需单独验收。本次验证覆盖模拟输入、接口处理和浏览器合成音频。

本次交付为 GitHub 源码分支。合并前可关闭合并请求，合并后可通过回退提交撤销源码变更。生产环境发布与数据库恢复按[团队发布流程](../AGENTS.md)单独管理。
