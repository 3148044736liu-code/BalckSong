# 语音处理依赖

本目录为项目原创适配代码，沿用仓库 Apache-2.0。依赖通过独立虚拟环境安装，不将模型、测试音频或第三方二进制提交仓库。

| 直接依赖 | 版本 | 来源与许可 |
|---|---|---|
| Vosk Python API | 0.3.45 | [alphacep/vosk-api](https://github.com/alphacep/vosk-api)，Apache-2.0 |
| 中文小模型 | vosk-model-small-cn-0.22 | [官方模型列表](https://alphacephei.com/vosk/models)，Apache-2.0；沿用项目已有模型，归档摘要见 vosk-model-lock.json |
| faster-whisper | 1.2.1 | [SYSTRAN/faster-whisper](https://github.com/SYSTRAN/faster-whisper)，MIT；本轮实际模型不可达，作为可选适配 |
| Playwright（独立测试工具） | 1.62.1 | [microsoft/playwright](https://github.com/microsoft/playwright)，Apache-2.0；没有新增到业务运行依赖 |
| Prettier（独立格式工具） | 见工具安装锁 | [prettier/prettier](https://github.com/prettier/prettier)，MIT；不属于业务依赖 |

Python 传递依赖的实际版本锁定在 requirements.lock，安装包自带许可声明应随运行环境保留。这里不重新分发上游模型权重。重新选择 Whisper 权重、分发客户端或调整商业使用前，按具体模型、运行时和供应商条件复核许可与成本。

语音在本地 CPU 处理，不触发语音供应商调用费用。生成式文本模型遵循现有项目的供应商及额度配置，默认关闭。
