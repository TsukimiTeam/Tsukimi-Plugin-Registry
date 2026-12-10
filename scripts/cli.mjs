import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import { collect, coordinate, pluginSource, readBounded, requireValue } from "./lib.mjs";
import { checkSuccessor } from "./history.mjs";
import { editHeader, writeChange } from "./maintenance.mjs";

const terminal = createInterface({ input: process.stdin, output: process.stdout });
const answers = terminal[Symbol.asyncIterator]();
const ask = async (prompt, fallback = "") => {
  process.stdout.write(`${prompt}${fallback ? ` [${fallback}]` : ""}: `);
  const answer = await answers.next();
  requireValue(!answer.done, "输入结束，未执行变更");
  return answer.value.trim() || fallback;
};
const yes = async (prompt) => /^y(es)?$/i.test(await ask(`${prompt} (y/N)`));
const split = (value) => value.split(",").map((item) => item.trim()).filter(Boolean);
const generatedAt = Math.floor(Date.now() / 1000);
const freshId = (prefix) => `${prefix}-${randomUUID()}`;
const location = (plugin) => join("plugins", plugin.javascript ? "javascript" : "git", `${plugin.id}.json`);

async function pluginDetails(old = {}) {
  const url = await ask("原始仓库或单 JS HTTPS 地址", old.url);
  const javascript = old.id ? old.javascript : await yes("是独立 JS 文件？");
  coordinate(url, javascript);
  return {
    ...old,
    id: old.id ?? await ask("稳定维护 ID（小写英数字/连字符）"),
    url, javascript,
    name: await ask("显示名称", old.name),
    authors: split(await ask("作者，以逗号分隔；用 名字=https://… 附加主页，输入 - 清空", old.authors?.map(({ text, url }) => url ? `${text}=${url}` : text).join(","))).filter((name) => name !== "-").map((name) => {
      const [text, ...urlParts] = name.split("=");
      return { text, url: urlParts.join("=") };
    }),
    description: await ask("描述", old.description),
    categories: split(await ask("分类，以逗号分隔", old.categories?.join(","))),
    compatibility: split(await ask("已声明兼容性及来源（未知可留空）", old.compatibility?.join(","))),
    risks: split(await ask("已知风险，以逗号分隔", old.risks?.join(","))),
    mirrors: split(await ask("有明确依据的候选镜像，以逗号分隔，输入 - 清空", old.mirrors?.join(","))).filter((name) => name !== "-"),
    aliases: split(await ask("已确认同所有者、同仓库 ID 的历史地址，以逗号分隔", old.aliases?.join(","))),
    installNotes: await ask("安装注意事项（纯文本）", old.installNotes),
    metadata: { ...old.metadata, defaultBranch: await ask("声明默认分支（可留空，安装仍需确认远程引用）", old.metadata?.defaultBranch) || null },
    listed: !/^y(es)?$/i.test(await ask("仅保留为历史/撤销锚点？ (y/N)", old.listed === false ? "y" : "n")),
  };
}

async function grant(plugin, path) {
  const sourceId = await ask("来源 ID", "primary");
  const source = pluginSource(plugin, sourceId);
  path = coordinate(source.url, plugin.javascript)[2];
  const modes = ["repository", "branch", "commit", "file_hash"];
  const mode = await ask(`模式（${modes.join(" / ")}）`);
  requireValue(modes.includes(mode), "未选择有效模式");
  const scope = { path };
  if (mode !== "file_hash") {
    scope.repositoryId = await ask("可信平台记录中的稳定 Repository ID");
    scope.ownerId = await ask("可信平台记录中的稳定 Owner ID");
  }
  if (["repository", "branch"].includes(mode)) {
    scope.future = await yes("明确授权符合范围的未来提交？");
    scope.existing = await yes("允许已由签名锚点证明的既有版本？");
    if (mode === "repository") {
      scope.allBranches = await yes("所有分支？");
      scope.tags = await yes("合法 Tag 指向的提交？");
    }
    if (!scope.allBranches) scope.branches = split(await ask("信任分支（逗号分隔）"));
    scope.anchors = {};
    if (mode === "branch" || scope.existing) for (const branch of scope.branches ?? []) scope.anchors[branch] = await ask(`${branch} 已核实的锚点 Commit`);
  }
  if (mode === "commit" || (mode !== "file_hash" && !scope.future && !scope.existing)) scope.commits = split(await ask("完整 Commit（逗号分隔）"));
  if (mode === "file_hash") scope.sha256 = await ask("源文件 SHA-256");
  scope.excludedBranches = split(await ask("排除分支"));
  scope.excludedCommits = split(await ask("排除 Commit"));
  scope.excludedFiles = split(await ask("排除文件"));
  const expiresAt = await ask("到期时间（UTC Unix 秒，留空为无记录级到期）");
  const reportPath = await ask("独立测试报告 JSON 数组路径（未执行留空）");
  return { id: freshId("grant"), plugin: plugin.id, sourceId, mode, scope, grantedAt: generatedAt, grantedBy: await ask("授权维护者"),
    expiresAt: expiresAt ? Number(expiresAt) : null, reason: await ask("信任说明，不将持续信任表述成逐提交审核"),
    restores: split(await ask("显式恢复的旧撤销记录 ID")), supersedes: split(await ask("替代的旧授权 ID")), tests: reportPath ? JSON.parse(await readBounded(reportPath, 128 * 1024)) : [] };
}

try {
  const { values, positionals } = parseArgs({ options: { "dry-run": { type: "boolean" } }, allowPositionals: true });
  const [command, id] = positionals;
  requireValue(["add", "edit", "source-add", "verify", "revoke", "alert", "withdraw"].includes(command)
    && positionals.length === (command === "add" ? 1 : 2), "需要有效命令和插件 ID；可加 --dry-run 查看变更");
  const header = editHeader(generatedAt);
  const data = await collect(process.cwd(), header);
  const old = command === "add" ? null : data.plugins.find((plugin) => plugin.id === id);
  requireValue(command === "add" || old, "请在命令后指定现有稳定插件 ID");
  const apply = async (collection, target, previous, value) => {
    const next = { ...data, sequence: data.sequence + 1, [collection]: previous
      ? data[collection].map((entry) => entry === previous ? value : entry) : [...data[collection], value] };
    checkSuccessor(data, next);
    console.log(`\n变更预览：${command} → ${target}`);
    console.log(JSON.stringify({ plugin: value.plugin ?? old?.id ?? value.id, sourceId: value.sourceId ?? null, before: previous, after: value }, null, 2));
    if (values["dry-run"]) { console.log("仅预览，未写入文件。"); return; }
    if (!(await yes("确认提交这条变更？"))) { console.log("已取消，未写入文件。"); return; }
    await writeChange(process.cwd(), header, data, target, previous, value);
    console.log(`已保存 ${target}`);
  };
  if (command === "add" || command === "edit") {
    const plugin = await pluginDetails(old ?? {});
    await apply("plugins", location(plugin), old, plugin);
  } else if (command === "source-add") {
    const id = await ask("新的稳定来源 ID");
    const source = {
      id,
      url: await ask("独立来源的原始 HTTPS 地址"),
      aliases: split(await ask("同一仓库的历史地址，以逗号分隔")),
      mirrors: split(await ask("已确认内容一致的镜像，以逗号分隔")),
      repositoryId: await ask("平台仓库 ID（尚未核实可留空）") || null,
      ownerId: await ask("平台所有者 ID（尚未核实可留空）") || null,
    };
    const plugin = { ...old, sources: [...(old.sources ?? []), source] };
    await apply("plugins", location(plugin), old, plugin);
  } else if (command === "alert" || command === "withdraw") {
    const isAlert = command === "alert";
    const collection = isAlert ? "advisories" : "withdrawals";
    const record = { id: freshId(command), at: generatedAt, by: await ask("维护者"), reason: await ask("原因") };
    if (isAlert) {
      record.plugin = old.id;
      record.evidence = await ask("确认恶意行为的证据（纯文本）");
      record.scope = { targets: [] };
      do {
        const sourceId = await ask("受影响来源 ID", "primary");
        pluginSource(old, sourceId);
        const evidence = await ask("该来源的恶意行为证据");
        const mode = await ask("影响范围 commit / sha256 / repository");
        let scope;
        if (mode === "commit") scope = { commit: await ask("完整 Git Commit") };
        else if (mode === "sha256") scope = { sha256: await ask("单文件 SHA-256") };
        else if (mode === "repository") scope = { repositoryId: await ask("平台 Repository ID"), ownerId: await ask("平台 Owner ID") };
        else throw new Error("未知影响范围");
        record.scope.targets.push({ sourceId, scope, evidence });
      } while (await yes("继续添加受影响来源？"));
    } else {
      record.advisory = await ask("待撤回的通报 ID");
      requireValue(data.advisories.some((a) => a.id === record.advisory && a.plugin === old.id), "插件与通报不匹配");
    }
    await apply(collection, join(collection, `${record.id}.json`), null, record);
  } else if (command === "verify") {
    const record = await grant(old, coordinate(old.url, old.javascript)[2]);
    await apply("records", join("reviews", `${record.id}.json`), null, record);
  } else if (command === "revoke") {
    const revoke = { id: freshId("revoke"), plugin: old.id, sourceId: await ask("来源 ID", "primary"), at: generatedAt, by: await ask("授权维护者"), reason: await ask("撤销原因"),
      branch: await ask("指定分支（留空不限）") || null, commit: await ask("指定 Commit（留空不限）") || null,
      path: await ask("指定文件（留空不限）") || null };
    await apply("revocations", join("revocations", `${revoke.id}.json`), null, revoke);
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  terminal.close();
}
