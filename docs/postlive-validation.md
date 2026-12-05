# 播后复盘首版验收记录

日期：2026-12-05。开发分支：codex/postlive-summary。最初基线：ed6df4d；发布前已合入线上 e40723b 连续追问及 c0393e3 语音建议版本，保留原功能。

开发、依赖安装、数据库迁移、构建和测试都在 Ubuntu 24.04 的个人隔离工作区进行。Node 24.12.0、Next 16.5.0、React 19.3.1、Python 独立虚拟环境；PostgreSQL 使用专属 test/dev 库。开发阶段使用隔离环境；负责人随后授权合并上线，正式发布记录见下方。本轮未执行付费模型调用。

## 自动测试

下列路径以仓库根目录为当前目录。用运行用户执行，并显式设置私有测试库与数据目录。

~~~sh
TIDE_DB=tide_postlive_test \
TIDE_POSTLIVE_DATA=/absolute/private/postlive-test \
node --test --test-concurrency=1 \
  backend/pipeline.test.ts backend/collector.test.mjs backend/hub.test.mjs \
  backend/studio/receiver.test.mjs backend/studio/windows/clock-sync.test.mjs \
  backend/agent.test.ts backend/workspace.test.mjs backend/report.test.mjs \
  web/lib/operations.test.mjs \
  backend/postlive/domain.test.ts backend/postlive/model.test.ts \
  backend/postlive/integration.test.mjs backend/postlive/worker.test.mjs

node --test backend/postlive/recorder.test.mjs
~~~

结果：第一组 25 项通过；AudioWorklet 2 项通过，共 27 项。原采集端、工作区、报告与计划回归通过。新增覆盖：

- 650 条弹幕全场读取；未受工作台最近 500 条限制。
- 上传摘要冲突、字节长度、重复投递、缺块后补齐、末序号不可改、Range。
- 两个工作区的场次、任务、音频、校对权限隔离。
- 转写校对冲突、旧报告过期、改窗口复用 ASR、人工证据保留、来源报告写入下一场计划。
- 原流量图表读取最新完整转写证据，返回可回听的 transcriptId。
- 不完整观察窗、话题接近、提问前已有讲解、混音／不清音轨、引用不存在／原文不符、词级起点及未知延迟。
- 任务租约恢复、过期取消、超时、异常 ASR 边界、模型结果未知不自动重发。
- 模型传输和输出结构用 mock 验证；验证总结输入同时包含观众问题及完整口播。模型失败保留确定性摘录与统计，不伪称 AI 总结成功。
- 录音静音保留、PCM16 裁剪、立体声右声道、10 秒块及不足 10 秒的末段、断录后保留原时间。
- 采集助手校准协议、旧客户端兼容、字段白名单和本地系统时钟跳变。

类型与构建：

~~~sh
cd backend
../web/node_modules/.bin/tsc --noEmit --target ES2022 --module nodenext \
  --moduleResolution nodenext --allowImportingTsExtensions --skipLibCheck \
  --esModuleInterop postlive/http.ts postlive/worker.ts

cd ../web
pnpm typecheck
TIDE_PREVIEW=1 pnpm build
~~~

结果：通过。修复了既有 collector.ts 中异步闭包丢失 socketPath 字符串收窄的类型问题，采集回归同步通过。Node 读取已有 web/lib TypeScript 文件时的 MODULE_TYPELESS_PACKAGE_JSON 提示仍存在；未为消除提示修改全局模块制式。

## 真实 ASR 与浏览器链路

使用公开中文测试音频作为模拟麦克风输入，来源：
[ModelScope/FunASR 示例](https://github.com/modelscope/FunASR/blob/main/examples/industrial_data_pretraining/paraformer/README.md) 中的
[中文语音样本](https://isv-data.oss-cn-hangzhou.aliyuncs.com/ics/MaaS/ASR/test_audio/asr_example_zh.wav)。
测试媒体没有提交仓库。它不是真实商家直播数据。

服务器 Chromium 的麦克风设备采样率为 48 kHz，工作台 AudioContext 输出 16 kHz。完整执行：

- 开始全程录音，切换到播前页后继续采集。
- 人为断网约 11 秒，恢复后补传成功。
- 结束场次触发末段保存，完整清单含至少三块音频。
- 真实 Vosk CPU 识别产生 4 段含词级时间的中文转写。
- 点击时间戳播放受鉴权原音频；人工校对后旧报告显示过期。
- 观众问题按场次出现在关联页；末尾观察窗不足时为「无法判断」。
- 报告生成的下一场草稿可保存，数据库计划包含对应 reportId。
- 1280×720、1440×900、1920×1080 无页面横向溢出，无浏览器未处理异常。已查看页面截图。

该短样本一轮实测：场次 23.112 秒，音频原时间覆盖 22.901 秒（99.09%），处理音频 22.968 秒，CPU ASR 含模型加载约 1.501 秒，RTF 约 0.065。数据只代表这次公开短样本，不外推到数小时直播、口音或噪声场景。小模型将专有名词识别错误的情况已观察到；保留回听及人工校对。

可复现浏览器脚本：backend/postlive/browser-smoke.mjs。使用个人工具目录安装锁定的 Playwright 1.62.1，并提供隔离预览、浏览器路径与公开 WAV：

~~~sh
TIDE_E2E_ISOLATED=1 \
TIDE_PLAYWRIGHT_IMPORT=file:///absolute/tools/node_modules/playwright/index.mjs \
TIDE_TEST_URL=http://127.0.0.1:PORT/tide-copilot/ \
TIDE_TEST_CHROME=/absolute/chromium/chrome \
TIDE_TEST_AUDIO=/absolute/public-sample.wav \
TIDE_TEST_ARTIFACTS=/absolute/private/artifacts \
node backend/postlive/browser-smoke.mjs
~~~

脚本使用隔离浏览器上下文，不读取或保存真实浏览器凭据。需先运行同工作区的 API、静态前端及 CPU worker；不得指向生产。

## 未验收与发布边界

- Windows 原生程序没有在本轮 Ubuntu 环境重新打包；新增按钮及校准逻辑已在源码中，服务端协议和 JS 已测试。不能声称现有下载 ZIP 已升级。
- 未对真实主播麦克风／声卡、多小时直播、口音、背景音乐或多人说话完成验收。
- 未建立人工标注百例独立评估集；没有高置信关联精确率、召回率或 P95 时间误差结论。
- Whisper 模型源本轮连接失败，适配器未完成真实权重验收；Vosk 为本轮实际使用引擎。
- 收费文本模型保持关闭，模型通路仅 mock 验证。未验证真实模型内容质量和供应商计费。
- 自动清理保留期尚未配置，正式数据备份／保留策略需维护者落实。
- 当前正式下载包仍为原采集助手；全程录音通过同一工作台开启，已兼容旧包时间字段。新版 Windows 按钮和客户端精细校时随下一次原生打包发布。

## 正式发布：100e7a4

负责人授权后，于 2026-12-05 发布前后端 100e7a4，已合入 e40723b 连续追问和 c0393e3 语音建议；保留原采集助手连接。发布前完成代码、配置和 PostgreSQL 备份，并在独立库实际恢复成功。新增 postlive/schema.sql 为增量表结构，原业务数据保留。

部署包含私有音频目录、Vosk CPU 独立虚拟环境、只读中文模型、异步 worker 和鉴权上传／回放路由。没有使用 GPU，复盘生成式文本模型关闭。原实时副播模型配置未变。

最小验证结果：

- 合入最后一版线上代码后，仅运行 agent、workspace 和 postlive integration 三组相关测试，共 10 项通过；前端生产构建通过。
- 正式主服务、复盘 worker、既有采集接收器 active；livez、readyz、dbready 均 204，正式 HTTPS 页面 200。
- 在正式 HTTPS 入口的新模拟工作区，以公开中文 WAV 模拟麦克风，完成开始录音、结束场次、末段上传、提交分析、全量转写及鉴权回放。任务 completed，6.675 秒录音产生 2 段真实 ASR 转写，CPU ASR 约 1.060 秒，Range 返回 206；样本不代表长场性能。
- 不完整回答观察窗返回「无法判断」，没有把这个短样本当作漏答或真实直播质量验收。
- 采集服务未重启，发布后仍有在线授权源；没有接管真实用户麦克风，也没有发送平台弹幕。

独立长期健康采集：未检测。自动音频保留清理尚未配置。正式版本与回退操作记录保存在服务器受限部署文档中，公开仓库不包含内网接入资料。

## 观众端播放声音更新

2026-12-05，分支 codex/playback-audio。Ubuntu 隔离工作区使用 TIDE_PREVIEW=1 pnpm build 构建通过。在 Xvfb 运行有窗口的 Chromium，以独立标签页循环播放上述公开中文 WAV，工作台通过浏览器真实标签页共享获取音频，未调用麦克风。关闭共享页自动保存末段，6.016 秒音频生成 2 段 Vosk 转写，任务 completed，在页面内鉴权请求 WAV Range 得到 206。录音中画面轨已停止，音频轨仍为 live。模拟没有系统音轨的选择与实际共享流去掉音轨两种情况均正确拒绝，未创建空录音。

另一次公开样本结束在 6760 ms，Vosk 末词估算到 6764 ms 导致旧版拒绝该段。已在识别适配器中把超出不足或等于 30 ms 的末帧裁到实际录音边界。同一失败样本复验，末段从 6464 到 6760 ms，保留原音频和断录校验。

未在 Windows 上验收真实整机音频、第三方桌面播放器和现场直播。麦克风选项仍保留，原麦克风验收脚本已显式指定来源。观众端两个播放来源均标记为混合音轨，不能由音频时间直接推断主播实际作答延迟。

## 2026-12-05 豆包播后复盘

开发分支 codex/postlive-ai。指定 Ubuntu 服务器在专用测试数据库运行下列命令，11 项通过。后端 tsc 检查及叠加现有天气页面的 TIDE_PREVIEW=1 pnpm build 均通过。

~~sh
TIDE_DB=tide_postlive_test TIDE_POSTLIVE_DATA=/absolute/private/postlive-test node --test --test-concurrency=1 backend/postlive/domain.test.ts backend/postlive/model.test.ts backend/postlive/integration.test.mjs backend/postlive/worker.test.mjs
~~

覆盖授权与跨工作区拒绝、任务幂等、无样本与零在线、回答原文校验、错误引用回退、分段与整场汇总、混音边界、未知计费结果不自动重试。隔离浏览器使用公开中文样本播放，点击「用豆包生成 AI 复盘」后经真实 Vosk 转写、模拟模型响应和证据校验进入整场总结，回放返回 206。该测试不使用真实模型凭据，不能用于评价真实豆包生成质量。未进行真实商家整场效果验收。


## 公屏与语音混排验收

隔离数据库测试 `backend/postlive/timeline.integration.test.mjs` 覆盖无录音有弹幕、主播与副播身份、校准与接收时钟、混合音轨、可见转写版本、同毫秒翻页、昵称搜索与跨商家访问。浏览器测试 `backend/postlive/minutes.browser.test.mjs` 从实际工作台进入复盘，使用五段两秒的合成 PCM，验证播放器连播到十秒、按讲话时间回听、搜索和文字校对。测试使用本项目独立测试库、临时目录和同源 HTTP 服务，未向抖音公屏发送内容。

### 合并房间同步后的回归

- 两秒分片复现使用合成音频。Chromium 通过 AudioWorklet 采集四片，旧单片地址显示 2 秒，全场播放器连续播放 6.320 秒。同一证据可重复定位，刷新清单保留播放进度。
- 142 片长样本可播 282.736 秒。FFmpeg 解码的 PCM 与输入逐字节相符，Chromium 经 Nginx 对中段、尾段发起 Range 请求并播放到结束。隔离网关覆盖授权 200/206、匿名 401、越权 403/404、越界 416。
- 公屏通过主导航测试观众在左、主播与 AI 助手在右、角色文字标识、待回复过滤、重复快照和回执延迟。回复测试覆盖问价、追问、投诉、天气和缺少资料；模拟模型及既有规则均经过验证。
- 1.4.1 安装包保留 1.4.0 的房间同步，1.3 的原绑定房间仍可用。平台账号识别使用隔离合成直播页验收。真实商家 Windows 设备登录、公屏身份和实际发送效果需由商家开播核对。
