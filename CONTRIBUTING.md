# 维护者手册

## 授权范围

- 仓库级：核对平台原始 URL、Repository ID、Owner ID。明确勾选未来提交才允许未来继承；可限制分支、Tag、列出排除或只允许举证的锚点、固定提交。不需要逐一填写未来 Commit。
- 分支级：为每个分支登记实际锚点，只有可证明连续历史的当前引用才继承。分支删除、引用改写后无法证明连续性时，拒绝继承。跨平台复制不是身份证明。
- 固定 Commit：填写 40 位小写 Commit，不用活动分支或可移动 Tag 代替。
- 单 JS：同一仓库和路径可登记仓库/分支信任；不能证明仓库文件身份时，选 `file_hash`，填写确切路径和真实下载字节 SHA-256。内容变化需要新记录。
- 单条记录可设到期；清单始终有签名有效期。撤销和排除优先。恢复须追加记录，列出明确恢复的撤销 ID；收窄权限或替代排除规则须引用 `supersedes`，旧记录保留。实际测试可登记六个检查及 `pass/fail/partial/not_run/not_applicable`，不要把持续信任填成逐提交审查。Fork 或所有权更改不能继承旧授权。

## 发布与接入

1. `main` 保护 Windows 和 Ubuntu 的 `Validate Registry` 检查。允许 `main` 使用 `registry-production`（必需审核者）与 `registry-signing`；后者承载唯一的 GitHub Secret `REGISTRY_SIGNING_KEY_PEM`。Pages 选择 GitHub Actions，公开端点为 `https://tsukimiteam.github.io/Tsukimi-Plugin-Registry/registry.json`。PR 与签名前的预检均无私钥。
2. 私钥为 Registry 专用 Ed25519。项目所有者离线保管加密备份；公开策略仅存 Registry ID、正式端点和公钥，使用 32 字节小写十六进制及 UTC 秒有效期。私钥不得写入仓库、日志或发行。`REGISTRY_KEY_ID` 仓库变量可显式选择已审批公钥，未配置时使用公开策略中最后一把。
3. 手动从 `main` 运行发布工作流的 `publish`。先检查同一提交的 CI，再下载并验签上一份已发布索引，核对历史、序号与候选摘要。`registry-production` 审批后才签名。上传后读回附件并校验；随后发布 Release、部署同一份字节到 Pages，最后匿名验证索引与签名。
4. 每周一北京时间 11:23 运行 `renew`。它仅从上一份已签发的 Release 取目录、信任与通报数据，更换序号和时间，以原签名公钥续签 21 天。不读取最新的目录工作树。手动 `renew` 可补救漏跑；密钥剩余不足 21 天时先审批轮换。轮换先分发包含新旧钥的策略，再用 `publish` 切换公钥；不要移除用于验证上一份发行的历史公钥。
5. Pages 部署失败时运行 `redeploy`：只部署最新发行的已验签附件，保持原序号和摘要。上传失败留下的草稿须先核查，不能用重跑覆写已有制品。禁止删除既有签名发行、复用序号或部署更低水位。GitHub Release 下载的重定向不作为月见同步地址；Pages 短暂不一致时，客户端应保留先前已验签缓存。
6. 本地试签从固定 header 生成新输出目录。设置 `REGISTRY_ID`、`REGISTRY_KEY_ID`、`REGISTRY_SEQUENCE`、`REGISTRY_GENERATED_AT`、`REGISTRY_VALID_SECONDS`（UTC 秒，有效期不超过 31 天）。签名覆盖 `Tsukimi plugin registry v<版本>`、换行及完整原始字节。`registry:verify-artifact` 独立读取策略、签名和摘要；生产必须通过已配置的工作流。月见只在显式本机策略下接受官方索引。

未经许可不转载上游索引或第三方制品。测试只使用临时密钥。维护命令在审阅后用仓库锁复核最新目录；如果锁因中断遗留，确认没有运行中的写入后再清理它。涉及信任的记录按来源追加，修订使用关联的新记录。

## 恶意插件通报

使用 `pnpm registry:alert <插件 ID>` 登记原因、审核人和证据，再逐个选择受影响来源及完整提交、单 JS 的 SHA-256 或平台稳定仓库与所有者 ID。每个目标填写独立证据。仅在明确确认恶意行为时发布。更正时使用 `pnpm registry:withdraw <插件 ID>` 引用原通报，两份记录永久保留。撤销普通信任使用原有 revoke 命令。

## 多来源与 v3

`pnpm registry:source:add <插件 ID>` 将来源添加到同一插件的 `sources`。既有主地址对应 `primary`，新增来源 ID 在该插件内唯一。来源各自保存历史地址、镜像和平台身份。已发布的来源记录保留，迁移地址时保存原 URL 为历史地址，所有权发生变化时使用新的来源身份并重新审核。

verify 与 revoke 命令明确选择来源。仓库级、分支级及固定提交的信任需要接收端核验平台身份和提交归属。当前管理器通过 GitHub 官方接口核验此证据，Gitee/GitCode 缺少同等证据时展示未知状态。单 JS 的固定摘要范围可以独立校验字节。

v3 的签名域为 `Tsukimi plugin registry v3` 加换行。新构建使用 v3，校验器保留 v1/v2 的签名域和 Schema。部署前先升级接收端，连续清单保留所有历史授权、撤销、通报及撤回。测试用临时签名密钥只用于本地互操作验证。
