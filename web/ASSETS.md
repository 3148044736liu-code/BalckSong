# PC Web 资产索引

新增 UI 前按功能搜索下表和源码。更新组件时同步维护使用位置、来源、变体和替代路径。

| 资产 | 位置 | 使用范围 |
| --- | --- | --- |
| BoardUI 头像 | components/base/avatar/avatar.tsx | 商家工作台右上角的账号首字母头像，使用蓝色 md 变体；点击展开 BoardUI Dropdown 的退出登录项。[官方组件](https://www.boardui.com/zh-hans/components/avatar) |
| BoardUI 按钮 | components/base/buttons/button.tsx | 三个页面的主次操作，直接传入 variant、size、leadingIcon 或 trailingIcon |
| 天气与晚霞卡片 | components/tide/forecast.tsx、sunset-outlook.tsx、hourly-weather-chart.tsx、styles/workspace.css | 天气示意图、日落渐变和晚霞观察区间合用一条主轨。今日昼夜显示查询地当地时间。开播时间与自动滚动的话题词云共用左栏。opening-words.tsx 在旋转的三维球面上排布当前镜头方向和延展话题，字随深度缩放，可暂停；减少动态效果时静态展示。右栏展示查询地点今天的天气图和日落时间轴，图样随当地当前天气变化，重点高亮今日晚霞观察区间，结束后淡化。自动模式按当地时间更新天气、词云和镜头建议，点击小时会锁定预览，可返回自动。选中小时同步更新镜头建议、天气和关键词，延展话题关联当前工作区有效且未过期的知识库条目。词云沿用 Noto Sans SC 品牌字重。风速与阵风显示 m/s。 |
| 三亚湾晚霞照片 | public/weather/sanya-bay-sunset.jpg | 960 × 720 JPEG，播前天气卡片内随前端提供。使用 Wikimedia Commons 缩略图，按容器裁切。作者 Kitabc12345，于三亚湾拍摄，图内标注为示意图。[原作《三亞灣日落4》](https://commons.wikimedia.org/wiki/File:三亞灣日落4.jpg) · [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) |
| 海岸天气示意照片 | public/weather/coast-rain-11121564.webp（960×640）、coast-cloud-6510279.webp（960×640）、coast-night-10810434.webp（650×720） | 雨云为 [Alexey Demidov](https://www.pexels.com/photo/dark-rain-clouds-over-the-sea-11121564/)，阴云为 [Lachlan Ross](https://www.pexels.com/photo/stormy-sea-with-foamy-waves-against-cloudy-sky-6510279/)，入夜为 [Ronalds](https://www.pexels.com/photo/sky-over-the-sea-at-dusk-10810434/)。按 [Pexels 许可](https://www.pexels.com/license/) 作天气界面示意，照片适用其独立许可。 |
| BoardUI 分段控件 | components/base/segmented-control/segmented-control.tsx | 直播弹幕的全部、待回答与已回答筛选 |
| 主题、排版、方向 | styles/globals.css、styles/theme.css、styles/typography.css、utils/、components/foundations/ | BoardUI 基础依赖，全站入口在 app/layout.tsx |
| 海蓝视觉变量 | styles/tide.css | 品牌色、文本、间距、内容宽度、面板、流程与断点 |
| 图标、字体 | @remixicon/react、@fontsource-variable/inter | 以组件名引入图标；Inter 本地加载，中文使用系统字体 |
| 词云汉字可变字体 | styles/fonts/noto-sans-sc-keywords.woff2 | 只包含词云标题、镜头方向和关键词使用的汉字。由 [Google Fonts Noto Sans SC](https://fonts.google.com/noto/specimen/Noto+Sans+SC) 提供，采用 [SIL OFL 1.1](styles/fonts/noto-sans-sc.OFL.txt)。其他字符沿用系统中文字体。 |
| 在线趋势 | components/tide/audience-chart.tsx | 直播与复盘共用 Recharts，传入 minute、onPick 启用复盘时间选择 |
| 弹幕、诊断与复盘 | components/tide/live.tsx、components/tide/review.tsx | 两个业务视图，共用 lib/demo.ts 模拟时间轴 |
| 全局导航与助手 | app/page.tsx、components/tide/assistant.tsx | 三页共用，右侧抽屉用原生 dialog，Esc 关闭。当前根据样例上下文匹配演示问答 |
| 可折叠卡片 | components/tide/live.tsx 中的 Card | 直播页流量、诊断、流程、画面。按 expanded 传默认值，收起时卸载内容 |
| 直播窗口预览 | components/tide/preview.tsx | 浏览器主动选择窗口，本地无声预览，收起、切页或停止时释放视频轨道。已淘汰静态营地照片 |
| 弹幕回放订阅 | lib/use-danmaku.ts | 全局助手与AI直播助手共享消息、规则建议、连接状态、趋势窗口。使用原生 EventSource，SSE 支持游标续接 |

## 来源和维护

按 [BoardUI 安装指南](https://www.boardui.com/zh-hans/installation) 从官方 Free registry 取用 button、segmented-control 及其依赖 cx、direction、directional-icon、globals、theme、typography，文件随仓库版本固定。保留 [MIT 声明](BoardUI.LICENSE)。新增先检查官方组件页的免费标记，使用经核验的 CLI 版本按需添加，审查依赖与样式差异。组件升级保留现有改动。

依赖版本以 pnpm-lock.yaml 为准。服务器可使用 pnpm licenses list 查看清单。Next.js、React、Tailwind 与 Recharts 等采用 MIT，React Aria 采用 Apache-2.0，Inter 采用 OFL-1.1，Remix Icon 按 Remix Icon License 1.0 使用。构建依赖涉及 lightningcss（MPL-2.0）、caniuse-lite（CC-BY-4.0）和 sharp 的 libvips 二进制（LGPL-3.0-or-later）。交付可执行包时保留所分发依赖的许可和署名，另核实对应分发义务。

## 窗口文字识别

components/tide/screen-reader.tsx 统一管理用户选窗、框选、中文 OCR 和停止共享。scripts/ocr.mjs 在预览构建中从锁定依赖复制浏览器 worker、WASM 和简体中文模型。Tesseract.js-data 的 chi_sim 包为 MIT，Tesseract.js、Core 及上游 tessdata 的授权见上游 Apache-2.0 许可及随包声明。禁止提交二进制副本或上传屏幕帧。pnpm 显式关闭 Tesseract.js 的捐赠提示安装脚本。

归档复盘与下一场策划复用 components/tide/archive.tsx、AudienceChart、BoardUI Button 和既有工作台布局。图表按样本序号定位同秒内的多个事件，时间使用北京时间。历史数据和默认回放样例各有来源标识。

荣山寮门店复盘样例由 `lib/review-demo.ts` 提供，`components/tide/review.tsx` 将口播、弹幕和操作排在同一时间轴。归档与模拟样例共用在线趋势、峰值标记和 `styles/review.css` 的复盘样式；模拟策划预览只保存在页面内。

## 本机语音与菜单

- components/tide/speech.tsx 与 scripts/host.js 使用 AudioWorklet 采集单声道 PCM，浏览器加载 vosk-browser 0.0.8，中文模型 [vosk-model-small-cn-0.22](https://alphacephei.com/vosk/models/vosk-model-small-cn-0.22.zip) 来自 Alpha Cephei。引擎和模型 Apache-2.0，uuid 9.0.0 为 MIT，发布时复制许可。首次使用约 48 MB。scripts/speech.mjs 只复制构建资源，模型存放在独立工作区。下载 zip 的实测 SHA-256 为 3af8b0e7e0f835ae9d414ce5df580237a3cfb08d586c9fbbb0f7ff29ad5b14ba。
- 解压后执行 tar -czf model.tar.gz --transform='s,^vosk-model-small-cn-0.22,model,' vosk-model-small-cn-0.22。将 TIDE_SPEECH_MODEL 指向该压缩包并带 TIDE_PREVIEW=1 构建。部署 out/speech 及 out/ocr。没有语音资源时仍可手动记讲解。
- lib/ocr.ts 为菜单和弹幕共用中文引擎。menu-reader.tsx 支持 JPG 和 PNG，从选中行提取名称和明确标注的金额，必须逐项校正后保存。forecast.tsx 共享播前计划表单，lib/weather.ts 和 lib/diagnose.ts 为可测试的估算和提示规则。

### 播后复盘录音

`public/postlive/recorder.js`：本项目原创 AudioWorklet 源码，沿用仓库 Apache-2.0。16 kHz 单声道 PCM16 采集与音量反馈；由全程录音控件加载，不含第三方音频素材。中文验收音频不提交仓库，模型说明见 `services/postlive-worker/vosk-model-lock.json`。

## 聊一寮品牌

- 中文字标、工作区入口、外观选择器见 components/tide/brand.tsx。折叠导航显示图标并保留品牌可访问名称。副标题为「AI直播助手」。
- styles/brand.css 定义鱼鳍蓝、草帽黄、功能色及浅暗表面。BoardUI 沿用 html.dark，按钮与输入框优先使用语义变量。Recharts 继续共用 --ocean、--line。
- public/brand/yuduoduo.webp 为产品方提供的荣山寮 IP 参考经 ImageGen 生成的挥手姿势，透明 WebP。用于入口问候。商业使用范围由产品方与权利方确认。
- lib/app-path.ts 从 NEXT_PUBLIC_TIDE_BASE_PATH 解析前端资源与接口路径。默认 /tide-copilot，独立路径的构建和代理需保持一致。浏览器工作区继续由原有 Cookie 接口管理。

- 工作台入场与换页动效见 lib/use-workspace-motion.ts 和 styles/brand.css。只在页面索引变化时播放，消息更新、录音和主题切换沿用原组件。系统减少动态效果时直接显示。

- 当前 Logo 使用产品方提供的草帽直播图形和手写字标。public/brand/liao-symbol.svg 保留原图图形，liao-lettering.svg 提供字形蒙版。ProductLogo 统一渲染入口及导航，右侧两行文字由主题控制，窄屏只保留图形。
- 入口和工作台复用 AppearancePicker。BoardUI Button 的 iconOnly 变体配 Remix 月亮／太阳图标。单击切换主题，右键恢复跟随系统；圆形遮罩从按钮中心扩展，减少动态效果时即时切换。
AI直播助手以商家工作区和场次数据为准。主导航按播前策划、助播引导、AI直播助手、播后复盘、知识库排列。播前策划的内容区独立滚动，页面顶栏固定，录音状态可在AI直播助手麦克风和录音设置中查看。主导航入口首次出现时依次淡入；桌面展开时依次滑开文字，收起时文字淡出，减少动态效果时直接显示。左下角依次为主题、设置、收起或展开三个图标，导航展开时横排，收起时从上到下竖排，图标按实际位置平滑移动，支持中途反向和减少动态效果，主题从视口左下角圆形展开。WorkspaceSettings 向上打开直播间设置和独立演示；示例直播、复盘和策划仅在演示视图内导航。

设备状态统一使用 `components/tide/connection-strip.tsx` 和工作台主题样式。绿点表示当前可用，橙点附原因及处理步骤，未启用的麦克风和转写使用灰点。鼠标悬停及键盘聚焦可读取说明。

### 知识库

工作台的页面名称由顶栏的一级标题统一展示，正文标题用于场次或业务模块。知识库使用 BoardUI Button 与 SegmentedControl 切换资料库和口播单位，复用 Remix Icon、主题变量及原生 dialog。业务组件在 components/tide/library*.tsx，专用样式在 styles/library.css，无新增第三方素材。

- 展开侧栏时，鱼多多趴在左下角工具条上方。沿用产品方原图生成的 340 × 285 透明 PNG（public/brand/yuduoduo-perch-rest.png、yuduoduo-perch-alert.png）。两帧共用手鳍落点，直播中有待处理的负面反馈时切换提醒姿势。侧栏位置与主题透明度见 styles/workspace-shell.css。
- 助播引导与AI直播助手共用 live-status-row.tsx 的单行设备状态，状态栏与内容区左边缘对齐。默认AI直播助手在未开播时显示 LiveStandby；与正在直播和演示页面共用回复卡、助手入口、字号按钮及弹幕筛选。未接入时流量指标以空值显示，「助播引导」常显房间输入、采集状态和连接操作，历史列表和场次记录在右栏独立滚动。窄屏可切换两个面板。回复卡的助手图标可打开鱼多多，AI直播助手头像左侧的麦克风可就地展开录音设置，与「直播间设置」共用 ContinuousRecorder，关闭面板或切页时继续采集。

- AI直播助手使用 styles/live-viewport.css 约束视口。左栏弹幕独立滚动，中栏口播按可用高度横向分页，回复详情沿用弹窗；天气完整显示，右栏依次为本场采样图、荣山寮七日天气日历。窄屏使用面板切换。live-weather.tsx 和播前页面共享区域预报读取、weather-strip.tsx 及 SunsetSchedule；工作台使用 compactDay 展示所选日期的日落时刻、晚霞观察参考和观赏条件，天气更新时间在卡片右上角；采集后台 forecast.py 每次原子更新七日预报和 168 个逐小时样本。所选日期按北京时间联动各项指标，只有前三天显示相对日标签。

直播公屏使用 `components/tide/live-chat-feed.tsx` 及其样式，按发言角色和公屏事件处理方向与入场动画。`components/tide/session-transcript.tsx` 提供带北京时间的复盘记录；`components/tide/full-session-audio.tsx` 将场次时刻映射到整场播放器。客户端版本及下载路径统一从 `lib/capture-client.ts` 获取。

直播结束话术由 lib/closing-lines.ts 提供十条内置口播，知识库与 components/tide/closing-cue.tsx 共用。沿用 BoardUI Button、Remix Icon、原生 dialog 及主题变量，按场次选取，收尾和归档前使用同一条。

房间同步使用现有 BoardUI Button 和 @remixicon/react 的 RiRefreshLine、RiCheckboxCircleLine，无新增外部资源。

直播页的三档回复配置复用 BoardUI SegmentedControl。公屏和选中问题使用同一个 ChatAvatar，底层复用 BoardUI Avatar。问题类别、回复状态点和工作人员身份分别渲染。

知识库问答使用 components/tide/library-qa.tsx 和 styles/library-qa.css，复用 BoardUI Button、Remix Icon、原生 dialog 和现有主题。支持查询范围、示例问题、引用展开、键盘提交及取消，没有新增外部素材。

直播页使用 styles/live-desk.css 组合海蓝深浅主题、已有海岸照片、品牌标志和鱼多多助手入口。左栏按本场观众昵称、问题分类及回答状态筛选，新到弹幕由主播点开。中栏切换简短回复、完整口播及真实话题提词，右栏保留实时采样和七日天气。接口只公开昵称，同名发言显示在同一筛选项内。

五个业务页面共用 styles/workspace-shell.css 的顶栏、海蓝深浅主题和导航选中态。页头标题与主导航共用名称；场次操作仅在对应页面展示。

左下角设置中的演示模式复用 lib/review-demo.ts 的餐饮场次、时间轴与在线采样。lib/use-danmaku.ts 将同一份数据按演示进度送到 AI直播助手；components/tide/review-demo.tsx 展示完整复盘。演示中的回答操作与下一场策划预览只在浏览器内生效。

商家登录页由 styles/merchant-login.css 排版，复用 ProductLogo、yuduoduo.webp、BoardUI Button 与 Remix Icon，海面与灯塔由 CSS 绘制。记住密码使用浏览器密码管理器，页面仅持久化用户的勾选偏好。
