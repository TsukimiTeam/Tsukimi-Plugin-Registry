import { createHash, createPrivateKey, sign } from "node:crypto";
import { lstat, open, readFile, readdir, realpath, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import Ajv from "ajv";

export const signingDomain = (version) => Buffer.from(`Tsukimi plugin registry v${version}\n`);
const pluginSchema = JSON.parse(await readFile(new URL("../schemas/plugin.schema.json", import.meta.url)));
const registrySchema = JSON.parse(await readFile(new URL("../schemas/registry.schema.json", import.meta.url)));
const ajv = new Ajv({ allErrors: true, strictRequired: false, ownProperties: true });
ajv.addSchema(pluginSchema);
const schema = ajv.compile(registrySchema);

export function requireValue(condition, message) {
  if (!condition) throw new Error(message);
}

export async function readBounded(file, limit) {
  const before = await lstat(file);
  requireValue(before.isFile() && before.size <= limit, `需要大小受限的普通文件：${file}`);
  const handle = await open(file, "r");
  try {
    const opened = await handle.stat();
    requireValue(opened.isFile() && opened.dev === before.dev && opened.ino === before.ino && opened.size <= limit, `文件读取前发生变化：${file}`);
    const buffer = Buffer.alloc(limit + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    requireValue(offset <= limit && offset === opened.size, `文件超过限制或读取时发生变化：${file}`);
    return buffer.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

const component = /^[a-z0-9_][a-z0-9_.-]{0,127}$/i;
const hosts = new Set(["github.com", "gitee.com", "gitcode.com"]);
const allowedText = (text) => !/[\u0000-\u001f\u007f-\u009f]/u.test(text);

function https(value) {
  const url = new URL(value);
  requireValue(url.protocol === "https:" && !url.username && !url.password && !url.port && !url.search, "需要无认证信息、查询参数或自定义端口的 HTTPS URL");
  return url;
}

function pathOf(parts) {
  const decoded = parts.map((part) => decodeURIComponent(part));
  requireValue(decoded.length && decoded.every((part) => {
    const stem = part.split(".")[0].trimEnd();
    return part && Buffer.byteLength(part) <= 240 && !/^[. ]|[. ]$|[/\\:<>"|?*%]/u.test(part) && allowedText(part)
      && !/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])$/iu.test(stem);
  }), "JS 路径包含不支持的文件名");
  const path = decoded.join("/");
  requireValue(Buffer.byteLength(path) <= 1024 && /\.js$/i.test(path), "必须提供明确的 .js 源码文件路径");
  return path;
}

export function coordinate(value, javascript) {
  const url = https(value);
  const hostname = url.hostname === "raw.githubusercontent.com" ? "github.com" : url.hostname;
  if (javascript && !hosts.has(hostname)) {
    requireValue(hostname.includes(".") && !hostname.endsWith(".") && !/^\d+\.\d+\.\d+\.\d+$/.test(hostname) && !url.hash, "仅支持明确的公开 HTTPS 源码 URL");
    return [url.href, null, pathOf([url.pathname.split("/").at(-1)])];
  }
  requireValue(hosts.has(hostname), "未支持的 Git 托管平台");
  const [owner, rawName, ...tail] = url.pathname.replace(/^\/|\/$/g, "").split("/");
  const name = rawName?.replace(/\.git$/, "");
  requireValue(component.test(owner) && name && component.test(name) && !owner.endsWith(".") && !name.endsWith("."), "无效仓库路径");
  const absolute = `https://${hostname}/${owner}/${name}`;
  const origin = hostname === "github.com" ? absolute.toLowerCase() : absolute;
  if (!javascript && tail.length === 0) return [origin, null, null];
  if (url.hostname !== "raw.githubusercontent.com") {
    if (tail[0] === "-") tail.shift();
    requireValue((javascript ? ["blob", "raw"] : ["tree"]).includes(tail.shift()), "不是支持的文件或分支链接");
  }
  if (tail[0] === "refs" && tail[1] === "heads") tail.splice(0, 2);
  const reference = tail.shift();
  requireValue(reference && component.test(reference) && !reference.endsWith("."), "不明确的仓库引用");
  requireValue(javascript || tail.length === 0, "Git 目录链接不能作为完整插件来源");
  return [origin, reference, javascript ? pathOf(tail) : null];
}

function gitRef(value) {
  return value !== "@" && !value.startsWith("-") && !/[\s~^:?*\[\\]/u.test(value) && !value.includes("@{") && !value.includes("..")
    && value.split("/").every((part) => part && !part.startsWith(".") && !part.endsWith(".") && !part.endsWith(".lock"));
}

export function validate(manifest) {
  requireValue(schema(manifest), ajv.errorsText(schema.errors, { separator: "\n" }));
  requireValue(manifest.expiresAt > manifest.generatedAt && manifest.expiresAt - manifest.generatedAt <= 31 * 86400, "索引有效期应在 31 天以内");
  const identities = new Set(), aliases = new Set(), plugins = new Map(), allIds = new Set();
  for (const plugin of manifest.plugins) {
    const target = coordinate(plugin.url, plugin.javascript);
    const identity = JSON.stringify(target);
    requireValue(!plugins.has(plugin.id) && !identities.has(identity), `重复插件：${plugin.id}`);
    requireValue(plugin.name.trim() && [plugin.name, plugin.description, plugin.installNotes ?? "", ...plugin.categories, ...(plugin.risks ?? []), ...(plugin.compatibility ?? [])].every(allowedText), `不支持的文本：${plugin.id}`);
    for (const author of plugin.authors ?? []) if (author.url) https(author.url);
    if (plugin.metadata?.icon) https(plugin.metadata.icon);
    for (const reference of [plugin.metadata?.defaultBranch, plugin.metadata?.tag].filter(Boolean)) requireValue(gitRef(reference), `无效引用：${plugin.id}`);
    for (const report of plugin.tests ?? []) requireValue(report.date <= manifest.generatedAt && report.reviewer.trim() && allowedText(report.reviewer), `无效独立测试记录：${plugin.id}`);
    identities.add(identity);
    plugins.set(plugin.id, target);
    for (const link of [...(plugin.aliases ?? []), ...(plugin.mirrors ?? [])]) {
      const alternative = coordinate(link, plugin.javascript);
      const key = JSON.stringify(alternative);
      requireValue(alternative[2] === target[2] && !aliases.has(key), `别名或镜像冲突：${plugin.id}`);
      aliases.add(key);
    }
  }
  for (const alias of aliases) requireValue(!identities.has(alias), `镜像与原始身份冲突：${alias}`);
  const occupied = new Set([...identities, ...aliases]);
  for (const plugin of manifest.plugins) {
    requireValue(manifest.schemaVersion >= 3 || !plugin.sources?.length, "多个来源需要 Registry v3");
    const ids = new Set(["primary"]);
    for (const source of plugin.sources ?? []) {
      requireValue(!ids.has(source.id), `重复来源 ID ${source.id}`);
      ids.add(source.id);
      const origin = coordinate(source.url, plugin.javascript);
      requireValue(hosts.has(new URL(origin[0]).hostname), `来源平台不可用 ${source.id}`);
      requireValue(Boolean(source.repositoryId) === Boolean(source.ownerId), `来源身份需要仓库和所有者 ID ${source.id}`);
      for (const url of [source.url, ...(source.aliases ?? []), ...(source.mirrors ?? [])]) {
        const target = coordinate(url, plugin.javascript);
        const identity = JSON.stringify(target);
        requireValue(target[2] === origin[2] && !occupied.has(identity), `来源身份冲突 ${source.id}`);
        occupied.add(identity);
      }
    }
  }
  for (const record of [...manifest.records, ...manifest.revocations]) {
    requireValue((record.grantedBy ?? record.by).trim() && record.reason.trim() && allowedText(record.grantedBy ?? record.by) && allowedText(record.reason), `记录缺少可信授予者/原因：${record.id}`);
    requireValue(plugins.has(record.plugin) && !allIds.has(record.id) && (record.grantedAt ?? record.at) <= manifest.generatedAt, `无效信任/撤销记录：${record.id}`);
    allIds.add(record.id);
    requireValue(manifest.schemaVersion >= 3 || record.sourceId === undefined, "逐源记录需要 Registry v3");
    const plugin = manifest.plugins.find((item) => item.id === record.plugin);
    const selected = pluginSource(plugin, record.sourceId);
    const recordCoordinate = coordinate(selected.url, plugin.javascript);
    if (!record.scope) {
      requireValue(!record.branch || gitRef(record.branch), `无效撤销分支：${record.id}`);
      if (record.path) requireValue(pathOf(record.path.split("/")) === record.path, `无效撤销路径：${record.id}`);
      continue;
    }
    const { scope } = record;
    const branches = scope.branches ?? [], anchors = scope.anchors ?? {}, commits = scope.commits ?? [];
    requireValue((scope.path ?? null) === recordCoordinate[2] && (!record.expiresAt || record.expiresAt > record.grantedAt), `信任路径或期限无效：${record.id}`);
    requireValue([...branches, ...Object.keys(anchors), ...(scope.excludedBranches ?? [])].every(gitRef), `无效 Git 引用：${record.id}`);
    for (const path of scope.excludedFiles ?? []) requireValue(pathOf(path.split("/")) === path, `无效排除路径：${record.id}`);
    const continuous = scope.future || scope.existing || commits.length;
    const noContinuous = !scope.future && !scope.existing && !scope.allBranches && !scope.tags && !branches.length && !Object.keys(anchors).length;
    const scopes = {
      repository: continuous && !scope.sha256 && (scope.allBranches || scope.tags || branches.length),
      branch: continuous && !scope.sha256 && !scope.allBranches && !scope.tags && branches.every((branch) => Object.hasOwn(anchors, branch)),
      commit: noContinuous && !scope.sha256,
      file_hash: noContinuous && !commits.length,
    };
    requireValue(scopes[record.mode], `信任范围或证据不完整：${record.id}`);
    for (const id of record.restores ?? []) requireValue(manifest.revocations.some((old) => old.id === id && old.plugin === record.plugin && (old.sourceId ?? "primary") === (record.sourceId ?? "primary") && old.at < record.grantedAt), `未知或时间不一致的撤销记录：${id}`);
    for (const id of record.supersedes ?? []) requireValue(manifest.records.some((old) => old.id === id && old.plugin === record.plugin && (old.sourceId ?? "primary") === (record.sourceId ?? "primary") && old.grantedAt < record.grantedAt), `未知或时间不一致的替代记录：${id}`);
    for (const review of record.tests ?? []) requireValue(review.date <= manifest.generatedAt && review.reviewer.trim(), `无效测试日期或审核者：${record.id}`);
  }
  const withdrawn = new Set();
  for (const item of [...(manifest.advisories ?? []), ...(manifest.withdrawals ?? [])]) {
    requireValue(!allIds.has(item.id) && item.at <= manifest.generatedAt, `通报标识或时间无效：${item.id}`);
    allIds.add(item.id);
    for (const value of [item.by, item.reason, ...(item.scope ? [item.evidence] : [])]) {
      requireValue(value.trim() && allowedText(value), `通报文本无效：${item.id}`);
    }
    if (item.scope) {
      const target = plugins.get(item.plugin);
      requireValue(target && (!item.scope.sha256 || target[2]) && (!item.scope.repositoryId || target[0].startsWith("https://github.com/")), `通报范围与来源不符：${item.id}`);
      if (item.scope.targets) {
        requireValue(manifest.schemaVersion === 3, "多目标通报需要 Registry v3");
        const plugin = manifest.plugins.find((entry) => entry.id === item.plugin);
        for (const affected of item.scope.targets) {
          pluginSource(plugin, affected.sourceId);
          requireValue(affected.evidence.trim() && allowedText(affected.evidence), "逐源证据不能为空");
          requireValue(!affected.scope.sha256 || plugin.javascript, "文件摘要通报需要 JS 来源");
        }
      }
    } else {
      const advisory = manifest.advisories.find((a) => a.id === item.advisory);
      requireValue(advisory && advisory.at <= item.at && !withdrawn.has(item.advisory), `撤回必须指向唯一的既有通报：${item.id}`);
      withdrawn.add(item.advisory);
    }
  }
  return manifest;
}

async function documents(root, directory) {
  const path = resolve(root, directory);
  requireValue(await realpath(path) === path, `记录目录不得重定向：${directory}`);
  const entries = (await readdir(path, { withFileTypes: true })).filter((entry) => entry.name.endsWith(".json"));
  requireValue(entries.length <= 4096, `记录数量超出限制：${directory}`);
  const values = [];
  for (const entry of entries.sort((left, right) => left.name < right.name ? -1 : 1)) {
    requireValue(entry.isFile(), `不是普通 JSON 文件：${entry.name}`);
    const bytes = await readBounded(join(path, entry.name), 128 * 1024);
    const value = JSON.parse(bytes);
    requireValue(value && typeof value === "object" && entry.name === `${value.id}.json`, `文件名须匹配 id：${entry.name}`);
    values.push(value);
  }
  return values;
}

export async function collect(root, header) {
  root = await realpath(root);
  const [git, javascript, records, revocations] = await Promise.all([documents(root,"plugins/git"), documents(root,"plugins/javascript"), documents(root,"reviews"), documents(root,"revocations")]);
  requireValue(git.every((plugin) => !plugin.javascript) && javascript.every((plugin) => plugin.javascript), "插件类型必须与目录匹配");
  const [advisories, withdrawals] = await Promise.all([documents(root, "advisories"), documents(root, "withdrawals")]);
  return validate({ ...header, schemaVersion: 3, plugins: [...git, ...javascript], records, revocations, advisories, withdrawals });
}

export function pluginSource(plugin, id = "primary") {
  const source = id === "primary" ? { ...plugin, id } : plugin.sources?.find((entry) => entry.id === id);
  requireValue(source, `未知来源 ${id}`);
  return source;
}

export function checkSourceHistory(current, old) {
  requireValue(new URL(coordinate(current.url, current.javascript)[0]).host === new URL(coordinate(old.url, old.javascript)[0]).host, "跨平台迁移需要新的独立来源 ID");
  for (const source of old.sources ?? []) {
    const next = pluginSource(current, source.id);
    requireValue((source.repositoryId == null || next.repositoryId === source.repositoryId) && (source.ownerId == null || next.ownerId === source.ownerId) && new URL(coordinate(next.url, current.javascript)[0]).host === new URL(coordinate(source.url, old.javascript)[0]).host, `来源身份不可替换 ${source.id}`);
    requireValue((source.aliases ?? []).every((url) => next.aliases?.includes(url)), `来源历史不可删除 ${source.id}`);
    requireValue(JSON.stringify(coordinate(next.url, current.javascript)) === JSON.stringify(coordinate(source.url, old.javascript)) || next.aliases?.includes(source.url), `来源迁移需要保留旧地址 ${source.id}`);
  }
}

export function header(env = process.env) {
  const generatedAt = Number(env.REGISTRY_GENERATED_AT);
  return { registryId: env.REGISTRY_ID, sequence: Number(env.REGISTRY_SEQUENCE), generatedAt, expiresAt: generatedAt + Number(env.REGISTRY_VALID_SECONDS), keyId: env.REGISTRY_KEY_ID };
}

export function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  return value;
}

export function encode(manifest) {
  const bytes = Buffer.from(`${JSON.stringify(stable(validate(manifest)), null, 2)}\n`);
  requireValue(bytes.length <= 1024 * 1024, "清单超出 1 MiB 上限");
  return bytes;
}

export async function signFile(path, secret) {
  const key = createPrivateKey(secret);
  requireValue(key.asymmetricKeyType === "ed25519", "必须使用 Registry 专用 Ed25519 私钥");
  const bytes = await readBounded(path, 1024 * 1024);
  const canonical = encode(JSON.parse(bytes));
  requireValue(bytes.equals(canonical), "只能为已校验并确定性构建的清单签名");
  const signature = sign(null, Buffer.concat([signingDomain(JSON.parse(bytes).schemaVersion), bytes]), key).toString("hex");
  await writeFile(`${path}.sig`, `${signature}\n`, { flag: "wx" });
  await writeFile(`${path}.sha256`, `${createHash("sha256").update(bytes).digest("hex")}  registry.json\n`, { flag: "wx" });
}
