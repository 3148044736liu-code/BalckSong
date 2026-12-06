# 历史记录 · 播后复盘首版交接

当前功能和实测信息见[本次版本说明](RELEASE.md)与[复盘指南](postlive.md)。

日期：2026-12-05。部署代码：100e7a4。开发分支：codex/postlive-summary。目标协作分支：codex/tide-workspace。

1. **功能**：同一工作台连续录音、断线补传、完整语音转文字、弹幕时间窗关联、原音回听与人工校对、规则摘录复盘、下一场计划衔接。原采集助手沿用，连续追问及语音建议代码已合入。
2. **修改文件**：主要为 backend/postlive/、services/postlive-worker/、web/components/tide/continuous-recorder.tsx、postlive-review.tsx、web/lib/postlive.ts、web/public/postlive/recorder.js、web/styles/postlive.css，以及现有 server、pipeline、report、workspace、studio/windows 和相关文档。完整文件列表见功能提交 8066400。
3. **分支**：codex/postlive-summary，集成现有线上 e40723b 和 c0393e3。没有直接在 main 开发。
4. **环境**：指定 Ubuntu 24.04 服务器，Node 24.12.0、Next 16.5.0、React 19.3.1、PostgreSQL、独立 Python 虚拟环境，Vosk 中文小模型 CPU。音频私有，沿用工作区鉴权。
5. **测试**：命令及详细结果见 [验收记录](postlive-validation.md)。合并后 10 项必要测试和前端构建通过；正式 HTTPS 的模拟录音、真实 CPU 转写及音频 Range 回放通过。没有重做长场与现场设备验收。
6. **接口**：新增 /postlive/ 下 clock、recordings、chunks、analyses、jobs、transcripts、matches；完整字段见 [OpenAPI](../backend/postlive/openapi.yaml)。原报告增加转写证据，下一场计划可携带 reportId。原采集接口兼容旧助手。
7. **协作事项**：下一次 Windows 原生发布包含助手 1.1 源码的工作台入口及精细校时；运维后续确定音频保留与周期备份策略。当前上线使用旧助手加工作台全程录音即可。
8. **边界**：生成式 AI 复盘总结未启用，当前为规则统计与原文摘录；真实模型调用、现场声卡、长场、口音与多人混音未验收。时间证据不充分时不提供精确回答延迟或确定漏答结论。独立长期健康采集未检测。
9. **提交**：8066400 完成功能，695e0cc 合入连续追问，100e7a4 同步语音版本并锁定 Vosk 生产依赖；后续仅补充本发布记录。部署回退到上一版 c0393e3 的脚本和已演练恢复的数据库快照保存在受限服务器备份目录。
