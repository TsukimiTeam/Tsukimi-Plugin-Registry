# Tsukimi-Plugin-Registry

这是独立维护的月见插件库。首批目录包含 Guoba-Plugin 和 planet-plugin；miao-plugin 作为框架随装项保留引用。[来源与兼容性复核](docs/reviewed-sources.md)。收录与维护者信任分开，只有独立签发的记录能授予信任。

在线入口：[目录](https://tsukimiteam.github.io/Tsukimi-Plugin-Registry/) · [索引](https://tsukimiteam.github.io/Tsukimi-Plugin-Registry/registry.json) · [GitHub 发行](https://github.com/TsukimiTeam/Tsukimi-Plugin-Registry/releases)。安装或更新插件前仍须核对月见展示的实际版本、权限和风险。

月见 `0.0.1` 使用本仓库 [registry.policy.json](registry.policy.json) 接入。先从可信维护者渠道核对公钥，再把该文件保存到本机受当前用户控制的目录，以进程环境变量 `TSUKIMI_PLUGIN_REGISTRY_POLICY` 指向绝对路径，重新启动负责该数据目录的后台服务，然后在「插件市场 → 来源」同步「维护者」来源。只在现有服务退出后启动新服务；测试优先使用隔离数据目录。不要将取得未知索引时顺带下载的策略直接当成信任来源。

## 独立维护

在本仓库根目录使用 Node `24.6.0`、pnpm `11.25.0` 和 `pnpm install --frozen-lockfile --ignore-scripts`。维护工具的版本为 `0.1.0`，签名索引用独立的 `registry-v3-<序号>` 标记。

| 命令 | 用途 |
| --- | --- |
| `pnpm registry:add` | 输入原始 HTTPS Git 或单 JS URL、名称、分类、作者、兼容性、风险和候选镜像；默认仅收录。社区未收录的不需要另外修改社区索引。 |
| `pnpm registry:edit <id>` | 补充维护信息；不要修改稳定 ID。取消收录选「仅保留为历史/撤销锚点」。仓库迁移保留已确认的历史地址。 |
| `pnpm registry:source:add <id>` | 为同一插件添加 GitHub、Gitee 或 GitCode 来源，填写独立来源 ID、原始地址、历史地址、镜像及可核验的平台身份。 |
| `pnpm registry:verify <id>` | 追加 `repository`、`branch`、`commit` 或 `file_hash` 记录。对于社区已收录插件，先以相同原始地址添加元数据，再授予信任。 |
| `pnpm registry:revoke <id>` | 追加撤销；所有限定留空表示全部版本。填写原因；禁止删除旧授权或旧撤销文件。 |
| `pnpm registry:alert <id>` | 为已确认的恶意插件登记受影响的 Git 提交、单文件 SHA-256 或 GitHub 仓库与所有者 ID，填写审核人、原因和证据。 |
| `pnpm registry:withdraw <id>` | 引用该插件的原通报并记录撤回原因。用户更新到新的签名清单后可审阅恢复。 |
| `pnpm registry:validate`、`pnpm test` | 严格 Schema 与语义校验，并运行隔离的签名测试。 |
| `pnpm registry:list --search guoba --json` | 只读搜索，查看原始目录元数据；不确定是许可还是信任时请以原始证据或签名记录为准。 |
| `pnpm registry:verify-artifact <目录>/registry.json registry.policy.json` | 核对原始清单、同路径 `.sig`、`.sha256`、已授权公钥和有效期。 |
| `pnpm registry:build <新输出目录>`、`pnpm registry:sign <目录>/registry.json` | 使用固定 header 构建确定性字节；输出分离 `.sig` 和 `.sha256`。不覆盖现有产物。 |

发行 Schema 位于 `schemas/`。`plugins/git`、`plugins/javascript`、`reviews`、`revocations`、`advisories` 与 `withdrawals` 各自保存对应记录，每个对象使用独立 JSON 文件。签名及发布流程见[维护说明](CONTRIBUTING.md)。

当前构建输出 Registry v3。验证和撤销命令会选择来源，恶意通报支持多个来源及各自证据。既有主地址的来源 ID 为 `primary`，历史 v1/v2 清单仍可校验。来源的验证记录按各自身份生效。

写入命令都会先显示变更，再确认；加 `--dry-run` 只预览。Registry 自有工具、文档与目录元数据按 [GPL-3.0-only](LICENSE) 提供。第三方插件另遵上游许可，本仓库不分发其源码、素材、依赖或安装归档。
