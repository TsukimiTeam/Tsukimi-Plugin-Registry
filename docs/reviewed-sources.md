# 首批来源复核

2026-12-10。以月见本体审核目录的固定历史版本为起点，通过 GitHub 官方 API 核对公开仓库、提交、Git 树、许可文件 blob 与当次 package 版本。这里仅发布自写摘要与事实性元数据，没有拷贝插件源码、许可证原文、素材、依赖或归档；下表不是再发行批准。

| 条目 | 固定上游版本 | Git 树 | 许可证据 | 兼容范围 |
| --- | --- | --- | --- | --- |
| Guoba-Plugin | [1.4.2 · eab9cb2](https://github.com/guoba-yunzai/guoba-plugin/tree/eab9cb27c0a4af105307568a84fee33ba6413b95) | `899eb355c58a5f5ed2704cd339d88d9fb8bb4219` | 根许可 blob `f288702d2fa16d3cdf0035b15a9fcbc552cd88e7`；当次 package 声明 `GPL-3.0-or-later` | 本体已审 Miao 版本；不推断其他框架。 |
| planet-plugin | [1.0.0 · 1889eaf](https://github.com/wq154/planet-plugin/tree/1889eaf3c96cb886fb91c064a2d663e6ac528135) | `da2e8a24bf8cd43075b2b443456fb829b71e8c54` | MIT；许可 blob `1da8973334bba30f6628205ae1eefa12728d07b7` | 本体目录覆盖 Miao、TRSS。上游同步命令未在本次复核执行。 |
| miao-plugin | [2.3.3 · 7eb1392](https://github.com/yoimiya-kokomi/miao-plugin/tree/7eb13927ec6cc9b3d55516a61adfcd5de353656f) | `37a8bc7f23e37629d3f41db1447d29fccec2b928` | MIT；许可 blob `2865ef67da4dcd9352145dc759a22cc8be6f24fa` | Miao 随装组件；体积超出本体市场当次审核范围，只保留引用。 |

`planet-plugin` 另一个已审树 `cbc89caf859843489a5fe988c1fdec60cd809890` 也与上游一致，首发条目显示 `1889eaf`。首发不追加授信、撤销或安全通报，执行与安装权限仍由本机用户单独审阅。
