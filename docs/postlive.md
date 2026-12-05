# 全程录音、问答关联与播后复盘

本模块接在现有 Tide Copilot 工作台和潮汐采集助手中。弹幕仍走现有助手、配对和场次链路，观众端播放声音或本机输入设备由同一工作台采集；不增加第二套弹幕采集服务。旧场次、原复盘、播前策划仍可用。

## 使用顺序

1. 在「直播间管理」创建或连接本场。已有采集助手负责弹幕，它自动打开的浏览器窗口默认静音。在工作台所在的电脑和同一个浏览器中另开直播间，有数字房间号的真实场次可点「打开直播间播放」。确认直播正在有声播放。录音不使用主播账号，也不会通过房间号自动拉取音频。
2. 工作台「全程录音」默认选择「直播标签页声音」。点击「开始全程录音」，选择正在播放的直播标签页并勾选共享标签页音频。若直播在桌面客户端播放，可选「电脑系统声音」，在支持的环境中选择整个屏幕并勾选共享系统音频。系统声音会包含通知和其他应用。需要录本机输入设备时，选择麦克风、声卡或混合输入。首次授权后可选择具体设备。
3. 工作台内部切页继续录音。结束场次时自动保存末段并补传。关页、休眠、断网或设备中断可能造成缺口。不要关闭还有待上传块的页面。
4. 进入「最近一场复盘」，默认寻找弹幕后 0–60 秒的口播，范围可设 0–300 秒。选择「用豆包生成 AI 复盘」或「转写与规则复盘」。两个入口都会转写音频，未变化的文字稿会复用。只有主动选择豆包才发起项目账号计费的模型请求。
5. 「全程文字稿」支持全场搜索、分页、逐段回听和校对。「弹幕与回答」支持核对状态及选择最多六段口播。一段口播可回应多条问题，一条问题也可关联多段。
6. 修改文字或原音频补齐后，旧报告显示过期；重新生成会复用未变化的 ASR 结果。下一场策划带上来源场次及报告 ID。

浏览器共享需要 HTTPS 或 localhost 以及用户每次主动选择和授权。选择器必须请求视频轨，拿到流后立即停止视频轨，工作台只处理音频。选择的共享范围不符、没有音轨或取消时不会改录麦克风。关闭直播标签页或停止共享后会保存末段。连续 8 秒没有信号会显示提示。直播标签页不应静音，系统声音可用性取决于系统和浏览器。

两种观众端播放来源均使用既有 mixed 类型。直播播放可能经过缓冲，还有音乐或连麦者的声音，因此录音时间代表本机听到的时间。复盘中请回听确认，不能将播放延迟归为主播反应时间。

录音控件属于页面顶层，不能随直播页切换卸载。旧的短句录入仍保留，不把它或 AI 建议当作真实主播回答。模拟场次的报告明确标注为模拟。

## 时间口径与规则

所有绝对时间使用 UTC 毫秒或带时区 ISO 时间；界面日期按 Asia/Shanghai。音频、转写和问题的相对时间为本场开始后的毫秒，数据库 bigint 事件序号以字符串传输。

- 采集助手保留平台时间及精度，并每 30 秒校准采集端单调时钟；新增可选 timing 字段。旧客户端可以继续接入，但没有可靠的采集端到达时间时降级到服务器接收时刻，回答延迟留空。
- 浏览器用三次往返测量选择较低 RTT 的校准。音频由 AudioWorklet 以 16 kHz、单声道、PCM16 连续样本计时，10 秒一块；不使用上传到达时间或定时器次数作为音频时间。
- 每分钟检查时钟漂移；明显漂移或设备暂停时保存已有片段并结束该段，重新开始会创建新录音段。对时失败期间增加不确定度。
- 不删除时间轴上的静音，不把断录两侧拼成连续原时间。音频覆盖率按原时间区间并集计算。
- 规则匹配只产生「可能回应／相关讲解」。附近出现相同话题不能证明回答了该观众。
- 生成式匹配必须给出本批真实转写 ID 和原文子串，后端再检查时间范围。模糊音轨及多人混音降级；人工校对后的文字不沿用原词级精度。
- 回答延迟只统计直接回应、词级起点可定位且两端时钟不确定度在限制内的样本。词级边界来自 ASR 估计，不承诺毫秒精度。未满足条件时 latencyMs 为 null。
- 观察窗跨下播、录音缺口或音质不足时，不作为确定未回应。人工「已答」操作与实际口播关联分别统计。
- 总结同时读取整场口播与问题关联，分批整理，保留章节和证据。不得把相关性写成成交因果，不补造销量、核销或经营事实。

当前提问识别使用可解释规则，覆盖有限，不保证识别全部隐含问题。未启用文本模型时生成原文摘录、话题统计和规则候选，页面明确显示「规则复盘与原文摘录」。

## 组件和数据

| 位置 | 职责 |
|---|---|
| web/components/tide/continuous-recorder.tsx | 授权设备、连续录音、校准、IndexedDB 缓冲及补传 |
| web/public/postlive/recorder.js | AudioWorklet，连续样本编号和末块刷新 |
| backend/studio/windows | 沿用现有助手，新增校准及工作台录音入口 |
| backend/postlive/http.ts | 归属鉴权、PCM 上传、音频 Range、任务、校对 |
| backend/postlive/worker.ts | PostgreSQL 队列与租约，ASR、关联、整场总结 |
| services/postlive-worker/asr.py | Vosk／faster-whisper CPU 转写适配 |
| backend/postlive/domain.ts | 时间窗、覆盖、问题单位、证据校验、确定性指标 |
| web/components/tide/postlive-review.tsx | 版本、进度、全文、音频、问题与下一场草稿 |

数据库新增 post_recordings、post_chunks、post_segments、post_jobs、post_matches、post_edits。复合外键限制跨场次关联；接口逐次检查工作区。音频在私有目录按服务端验证的 UUID／块序号保存，不放 public，不返回物理路径。转写和人工修改分别保留原文及审计。旧表仅新增索引；新报告 ID 保存在现有下一场计划 JSON 中。

上传先写私有临时文件、fsync、原子重命名，再提交数据库。重复序号必须摘要、时长、偏移都相同；中断后相同内容可补偿。客户端收到确认后才删除本地块。末序号固定后不能扩大；缺块可在下播后 24 小时内补齐。单场音频最多 4 小时，最多 50 个录音段；离线浏览器缓冲最多约 10 分钟。失败不静默丢弃为「完整」。

任务提交 202，状态为 queued/running/completed/partial/failed/cancelled/timed_out/unknown，phase 表示具体步骤。同工作区只允许一个活动任务；建议单 worker。领取使用 SKIP LOCKED，90 秒租约、5 秒心跳。过期本地任务可恢复；正在调用模型时失联，状态为 unknown，不自动重发可能计费的请求。校对期间资料变化会使旧任务失效。

## 部署与配置

当前首版已按负责人授权发布 100e7a4；发布与实测结果见 [验收记录](postlive-validation.md#正式发布100e7a4)。后续更新仍先备份并验证恢复路径，按以下步骤发布。

1. 在独立测试库按 backend/README.md 建立既有 schema，再执行 backend/postlive/schema.sql。生产迁移只执行新增 SQL；不要重跑创建基础表脚本。
2. 为运行用户创建私有音频目录、Python 虚拟环境及只读模型目录。不要用 root 常驻服务。
3. Python 依赖见 services/postlive-worker/requirements.txt 和 requirements.lock；生产 Vosk 可单独使用 requirements-vosk.lock。推荐先使用已验证的 Vosk 中文小模型；Whisper 适配保留，需单独安装本地权重并验收。
4. 后端和 worker 读取相同 TIDE_DB、TIDE_POSTLIVE_DATA。worker 另需 TIDE_ASR_ENGINE、TIDE_ASR_MODEL、TIDE_ASR_PYTHON、TIDE_ASR_REVISION。
5. 网关在既有 /tide-copilot/api/ 路由转发 /postlive/，请求体限制至少 400 KiB；保留鉴权 Cookie、X-Tide、音频元数据头和 Range。只暴露业务接口，不映射原音频目录。示例精确路由见服务目录。
6. 前端按既有 TIDE_PREVIEW=1 pnpm build 构建，包含 postlive/recorder.js。服务配置模板见 services/postlive-worker/，实际路径按登记填写。
7. 采集助手源码已集成；使用原 windows/build.py 产生新包，其中包含 clock-sync.mjs。Windows 原生构建和真实声卡验收须在授权 Windows 环境执行，不能把 Linux 语法检查当作 Windows 包已验收。

### 豆包复盘

复用实时副播的模型名称与账号。工作区沿用 bindings() 授权，服务端在显示能力和提交任务时均校验。新建匿名工作区不能发起收费任务。主服务只读取能力开关和既有工作区绑定，不需要模型凭据。复盘 worker 通过受限环境文件读取项目既有豆包凭据，需要能访问方舟 HTTPS 接口。主服务和 worker 均须设置 TIDE_POSTLIVE_ALLOW_MODEL=1。Python 转写子进程只接收专用环境变量，不继承模型凭据。默认未配置时模型关闭。

模型只接收本场转写、提问、候选口播、回答状态和聚合流量信息，不发送录音、用户昵称字段或工作区凭据。文本中的连续长数字和常规邮箱会被替换，不能保证识别自由文本中所有个人信息。结果按观众需求、回答质量、待跟进、有效话术和流量观察整理，有依据的建议可带入下一场策划。流量仅包含实际同场样本的首末、峰谷和采样数量，零值保留，无样本时明确标记。问答窗口证据不足或混音无法确认说话人时不作确定性归因。

问题最多每批 8 条，按输入大小缩小批次。候选过大、模型引用失实或问答额度不足时保留该批规则结论并标记。模型报告按时间分段，每段最多 100 条，单段免去二次汇总，多段使用各段概述进行全场归纳并保留章节。超出总预算、模型不可用或核心总结未通过校验时保留规则摘录，不显示为 AI 成功。模型任务每次默认最多 80 个请求，单次输入数据最多 18000 字符、输出最多 2200 token，单次超时 45 秒，任务超时默认 2 小时。已经请求过模型的任务失去租约，转为 unknown，不自动重发。费用按当前供应商账号结算，未获得价格数据时不估算金额。

当前音频没有自动到期清理；自动保留与周期备份策略仍待团队配置，本次已保留发布前快照。删除时必须同步标记文件可用性并校验范围，不能直接删除所有数据目录。不要把示例 30 天当成已经执行的策略。

## HTTP 契约

完整新增路由见 backend/postlive/openapi.yaml，URL 前缀为 /tide-copilot/api/postlive。认证沿用 tide_space Cookie，所有写入需要 X-Tide: 1，同源检查沿用 TIDE_ORIGIN。

| 接口 | 功能 |
|---|---|
| GET /clock | 接收、发送绝对毫秒 |
| GET /sessions/{id} | 本场录音、块清单、任务版本及 capabilities.model、modelReason |
| POST /sessions/{id}/recordings | 客户端 UUID 幂等创建本场录音 |
| PUT /recordings/{id}/chunks/{seq} | 二进制 PCM 与 start-ms/samples/sha256/uncertainty-ms |
| POST /recordings/{id}/finalize | 固定 lastSeq，-1 表示无块 |
| GET /recordings/{id}/chunks/{seq}/audio | 鉴权 WAV 回听，支持单一字节 Range |
| POST /sessions/{id}/analyses | request UUID＋config，model=true 选择豆包，默认 false，返回 202 任务 ID |
| GET /jobs/{id}、DELETE /jobs/{id} | 结果／过期状态、请求取消 |
| GET /sessions/{id}/transcripts | q 全文搜索，offset 分页，每页 100 |
| GET /transcripts/{id}、PATCH /transcripts/{id} | 证据定位、带 revision 校对 |
| GET /jobs/{id}/matches | 问答关联，offset 分页，每页 50 |
| GET /matches/{id}/candidates | 同场时间附近的人工核对候选 |
| PATCH /matches/{id} | revision、status、completeness、segmentIds、reason |

config: minSeconds 默认 0，maxSeconds 默认 60（最大 300），min 必须小于 max；timeBasis 默认 collector_arrival，可选 platform；model 默认 false。平台时间和采集端到达时间不能混称为观众在屏幕上看到弹幕的时刻。

问题：eventSeq、eventId、index、text、atMs、basis、uncertaintyMs、manualAnswered。答案：status、completeness、evidence、latencyMs、method、windowComplete、basis、reason。状态 direct/possible/related/not_observed/unknown；完整度 full/partial/deferred/unknown；method 为 rules/model/human。

错误格式为 {error,code,trace}。主要 HTTP 状态：400 输入无效，401 未登录，403 来源／证据归属／模型未开通，404 对象不存在或无权查看，409 清单／版本／幂等冲突或已有任务，413 配额或体积，416 Range 无效，429 数量／调用额度限制，503 依赖不可用。相同 request 的分析重试返回原任务；改参数必须用新的 request。所有录音补传和校对均检查归属与版本。

## 测试与限制

使用独立 *_test 数据库；新增集成测试固定要求 tide_postlive_test，禁止在正式库运行。执行命令和结果见 postlive-validation.md。

已实现的是可运行的首版。ASR 小模型对地名、金额、口音及混音仍需实际场景测量；不支持自动区分多人身份。未开展真实主播设备、整场数小时、低质背景音乐及有人工标注的百例问答精确率验收。不承诺 95% 准确率或下播后固定分钟出报告。Whisper 权重源本轮不可达，只验证 Vosk 实际处理链路。真实平台场次和收费文本模型未在本次测试调用。

回退：先关闭新录音／任务入口，再停止新 worker、恢复上一应用版本；保留新增表和音频。不要通过删表回退，不影响原弹幕和旧复盘。

### 直播中的转写与自动已答

绑定工作区开通副播后，在全程录音中开始一段新录音即可启用火山双向流式 ASR。录音器每两秒提交可重传的 16 kHz 单声道 PCM，服务端以 200 毫秒为单位送入语音接口。只保存定稿分句，偏移量相对本场开播时间。普通录音仍使用原来的分块方式。

单主播音轨可自动勾记已答。豆包对照该场次最近 90 秒至多 24 条待答咨询与主播定稿原话，允许相邻两句共同构成证据。只读问题、延后处理、证据不完整时继续待答。混合音轨只转写。人工修改优先于自动标记。已回答的弹幕保留原话、分句 ID、录音 ID 和起止毫秒。完整实时转写可直接用于复盘；录音缺段或实时服务中断时，原始音频继续保存，供播后转写。

部署时先应用 backend/postlive/live-asr.sql。hai-tide-copilot-live-asr.service 单独读取受限配置 /etc/hai-apps/tide-copilot/asr.env，配置 TIDE_VOLC_ASR_RESOURCE 和 TIDE_VOLC_ASR_KEY；旧版控制台使用 TIDE_VOLC_ASR_APP_ID 与 TIDE_VOLC_ASR_ACCESS_TOKEN。语音凭据仅在服务端使用。


## 按时间阅读全程文字稿

复盘默认打开「全程文字稿」。同一场次的观众弹幕、主播公屏发言、副播公屏发言、主播讲解和转写片段按时间混排。北京时间用于阅读，相对开播毫秒用于回听。混合音轨标为「直播原声」。已保存的弹幕可在没有录音或尚未生成 AI 报告时查看。

同源 GET `/tide-copilot/api/postlive/sessions/{id}/timeline` 使用与复盘相同的商家 Cookie。可选参数 `q` 搜索正文和昵称，最多 100 字；`after` 原样使用上一页的 `next`。每页最多 100 条，末页返回 `next: null`。返回的 `atMs` 保留毫秒，`clock` 区分采集端校时、平台时间、服务端接收时间、人工记录和 ASR 音频时间。讲解使用当前转写版本。校对仅作用于具有转写片段标识的行，已存在的观众原话保持可追溯。

可在已登录的浏览器调用如下示例。把场次标识替换为当前归档场次。
```js
const base = "/tide-copilot/api/postlive/sessions/" + sessionId + "/timeline";
const first = await fetch(base, { credentials: "same-origin" }).then(r => r.json());
if (first.next) {
  const second = await fetch(base + "?" + new URLSearchParams({ after: first.next })).then(r => r.json());
}
```

## 整场录音与缺口

复盘中的「全场录音」使用一个 WAV 播放器，支持从头连播、拖动到中段或末尾以及从文字稿时间点回听。媒体进度按实收采样计算，开播后的时间包含未录时段。播放器通过清单映射这两种时间，显示缺口和缺片。旧场次的原始 PCM 可以直接回放，无需重新转写。

登录后先请求 `GET /tide-copilot/api/postlive/sessions/{id}/audio-manifest`，返回采样时长、时间映射、缺口及版本。再请求 `GET /tide-copilot/api/postlive/sessions/{id}/audio?v={version}`。支持查询长度的 HEAD、普通 200 和单范围 206。版本变更时刷新清单，非法字节范围返回 416。生产 Nginx 应向服务端转发 Range 与 If-Range 并保留商家凭证校验。
