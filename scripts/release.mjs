import { execFileSync } from "node:child_process";
import { appendFile, mkdir, readdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { loadPolicy, manifestLimit, seconds, sha256, verifyArtifact, verifyBytes, verifySigningKey } from "./artifacts.mjs";
import { checkSuccessor, prepareManifest } from "./history.mjs";
import { encode, readBounded, requireValue, signFile } from "./lib.mjs";
import { writeSite } from "./site.mjs";

const repository = "TsukimiTeam/Tsukimi-Plugin-Registry";
const endpoint = "https://tsukimiteam.github.io/Tsukimi-Plugin-Registry/registry.json";
const policyFile = "registry.policy.json";
const tagPattern = /^registry-v3-([1-9]\d*)$/;
const shaPattern = /^[a-f0-9]{40}$/;
const signed = ["registry.json", "registry.json.sig", "registry.json.sha256"];
const attachments = [...signed, policyFile, "registry.schema.json", "plugin.schema.json", "LICENSE", "RELEASE_NOTES.md", "release.json"];
const allAssets = [...attachments, "SHA256SUMS"];
const limit = (name) => name === "registry.json" ? manifestLimit : 192 * 1024;
const sha = process.env.GITHUB_SHA;
const context = () => requireValue(process.env.GITHUB_REPOSITORY === repository && process.env.GITHUB_REF === "refs/heads/main"
  && shaPattern.test(sha ?? "") && execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim() === sha,
"发行只能从官方仓库 main 的当前提交运行");
const gh = (args) => execFileSync("gh", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 16 * 1024 * 1024 });
const api = (path) => JSON.parse(gh(["api", `repos/${repository}${path}`]));
const pages = (path) => JSON.parse(gh(["api", "--paginate", "--slurp", `repos/${repository}${path}`])).flat();
const readJson = async (file) => JSON.parse(await readBounded(file, manifestLimit));
const save = (file, bytes) => writeFile(file, bytes, { flag: "wx" });
const saveJson = (file, value) => save(file, `${JSON.stringify(value, null, 2)}\n`);
async function createOutput(directory) {
  await mkdir(dirname(directory), { recursive: true });
  await mkdir(directory);
}
const output = async (key, value) => {
  requireValue(process.env.GITHUB_OUTPUT && !/[\r\n]/.test(String(value)), "缺少安全的 workflow 输出");
  await appendFile(process.env.GITHUB_OUTPUT, `${key}=${value}\n`);
};

function assertCi() {
  const runs = api(`/actions/workflows/validate.yml/runs?head_sha=${sha}&status=success&per_page=100`).workflow_runs;
  requireValue(runs.some((run) => run.head_sha === sha && run.head_branch === "main" && run.conclusion === "success" && run.head_repository?.full_name === repository),
    "当前 main 提交尚未通过 Registry CI");
}

function latestRelease() {
  const tagged = pages("/releases?per_page=100").filter((release) => release.tag_name.startsWith("registry-"));
  requireValue(tagged.every((release) => tagPattern.test(release.tag_name) && !release.draft && !release.prerelease),
    "存在未完成草稿或无法识别的 Registry 发行，请先核对历史");
  const releases = tagged.map((release) => ({ ...release, sequence: Number(tagPattern.exec(release.tag_name)[1]) }))
    .sort((left, right) => left.sequence - right.sequence);
  requireValue(releases.every((release, index) => release.sequence === index + 1), "Registry 发行历史缺失或重复");
  const tags = pages("/tags?per_page=100").filter((tag) => tag.name.startsWith("registry-"));
  requireValue(tags.length === releases.length && tags.every((tag) => releases.some((release) => release.tag_name === tag.name)), "Registry 标签与已发布历史不一致");
  return releases.at(-1);
}

const download = (release, dir) => gh(["release", "download", release.tag_name, "--repo", repository, "--dir", dir,
  ...allAssets.flatMap((name) => ["--pattern", name])]);
const checksumFile = async (directory) => {
  const lines = [];
  for (const name of attachments) lines.push(`${sha256(await readBounded(join(directory, name), limit(name)))}  ${name}`);
  return `${lines.join("\n")}\n`;
};

async function verifyBundle(directory, policy, options) {
  requireValue(JSON.stringify((await readdir(directory)).sort()) === JSON.stringify([...allAssets].sort()), "发行附件不完整或存在额外文件");
  const sums = (await readBounded(join(directory, "SHA256SUMS"), 4096)).toString("utf8");
  requireValue(sums === await checksumFile(directory), "发行附件摘要不匹配");
  const result = await verifyArtifact(join(directory, "registry.json"), policy, options);
  const receipt = await readJson(join(directory, "release.json"));
  requireValue(receipt.repository === repository && shaPattern.test(receipt.sourceCommit ?? "") && shaPattern.test(receipt.catalogCommit ?? "")
    && receipt.sequence === result.manifest.sequence && receipt.manifestSha256 === result.sha256, "发行回执与签名清单不一致");
  const archivedPolicy = await loadPolicy(join(directory, policyFile));
  requireValue(archivedPolicy.url === endpoint, "发行回执使用了非官方同步地址");
  await verifyArtifact(join(directory, "registry.json"), archivedPolicy, options);
  return { ...result, receipt };
}

async function readPrior(policy, directory, options) {
  const previous = latestRelease();
  if (!previous) return null;
  await createOutput(directory);
  download(previous, directory);
  const verified = await verifyBundle(directory, policy, options);
  requireValue(verified.manifest.sequence === previous.sequence, "上一份清单不匹配其发行标签");
  return verified;
}

const predecessor = (prior) => prior ? { sequence: prior.manifest.sequence, sha256: prior.sha256 } : null;
const samePredecessor = (prior, recorded) => JSON.stringify(predecessor(prior)) === JSON.stringify(recorded);

async function prepare(operation, directory, policy) {
  requireValue(["publish", "renew"].includes(operation), "未知签名操作");
  const repo = api("");
  requireValue(repo.full_name === repository && repo.private === false && repo.has_pages, "须先公开已审阅的 Registry 仓库并启用 Pages");
  if (operation === "publish") assertCi();
  await createOutput(directory);
  const prior = await readPrior(policy, join(directory, "prior"), { historical: true });
  const manifest = await prepareManifest({ operation, root: process.cwd(), prior: prior?.manifest, now: seconds(), policy,
    keyId: process.env.REGISTRY_KEY_ID || policy.keys.at(-1).id });
  const bytes = encode(manifest);
  const receipt = { repository, sourceCommit: sha, catalogCommit: operation === "renew" ? prior.receipt.catalogCommit : sha,
    operation, sequence: manifest.sequence, manifestSha256: sha256(bytes), previous: predecessor(prior) };
  await save(join(directory, "registry.json"), bytes);
  await saveJson(join(directory, "release.json"), receipt);
  await output("sequence", receipt.sequence);
  await output("digest", receipt.manifestSha256);
  console.log(JSON.stringify(receipt));
}

async function signPrepared(directory, out, expectedDigest, operation, policy) {
  const receipt = await readJson(join(directory, "release.json"));
  const bytes = await readBounded(join(directory, "registry.json"), manifestLimit);
  const manifest = JSON.parse(bytes);
  requireValue(receipt.repository === repository && receipt.sourceCommit === sha && receipt.sequence === manifest.sequence
    && receipt.operation === operation && ["publish", "renew"].includes(operation) && sha256(bytes) === receipt.manifestSha256 && receipt.manifestSha256 === expectedDigest
    && bytes.equals(encode(manifest)), "签名候选与审批摘要不一致");
  const prior = receipt.previous === null ? null : await verifyBundle(join(directory, "prior"), policy, { historical: true });
  requireValue(samePredecessor(prior, receipt.previous), "签名前的历史摘要不一致");
  const expected = await prepareManifest({ operation: receipt.operation, root: process.cwd(), prior: prior?.manifest,
    now: manifest.generatedAt, policy, keyId: manifest.keyId });
  requireValue(encode(expected).equals(bytes) && receipt.catalogCommit === (receipt.operation === "renew" ? prior.receipt.catalogCommit : sha), "候选未按准许的目录或续签规则构建");
  verifySigningKey(process.env.REGISTRY_SIGNING_KEY_PEM, policy, manifest);
  await createOutput(out);
  const path = join(out, "registry.json");
  await save(path, bytes);
  await signFile(path, process.env.REGISTRY_SIGNING_KEY_PEM);
  await saveJson(join(out, "release.json"), receipt);
  await save(join(out, policyFile), await readBounded(policyFile, 16 * 1024));
  for (const name of ["registry.schema.json", "plugin.schema.json"]) {
    await save(join(out, name), await readBounded(join("schemas", name), limit(name)));
  }
  await save(join(out, "LICENSE"), await readBounded("LICENSE", limit("LICENSE")));
  const notes = `# Registry v3 · ${manifest.sequence}\n\n${receipt.operation === "renew" ? "上一份已验签目录续期，收录与信任记录保持不变。" : "已审批的目录更新。收录不等于授信。"}\n\n- 目录提交：\`${receipt.catalogCommit}\`\n- 清单摘要：\`${receipt.manifestSha256}\`\n- 有效至：${new Date(manifest.expiresAt * 1000).toISOString()}\n- [在线目录](https://tsukimiteam.github.io/Tsukimi-Plugin-Registry/)\n\n此发行只包含索引、签名和说明材料。\n`;
  await save(join(out, "RELEASE_NOTES.md"), notes);
  await save(join(out, "SHA256SUMS"), await checksumFile(out));
  await verifyBundle(out, policy);
}

async function publish(directory, readback, approvedDigest, policy) {
  const current = await verifyBundle(directory, policy);
  const { receipt, manifest } = current;
  requireValue(receipt.sourceCommit === sha && current.sha256 === approvedDigest, "待上传的发行不匹配已批准制品");
  const prior = await readPrior(policy, `${readback}-prior`, { historical: true });
  requireValue(samePredecessor(prior, receipt.previous) && manifest.sequence === (prior?.manifest.sequence ?? 0) + 1, "签名期间发行水位发生变化");
  if (prior) checkSuccessor(prior.manifest, manifest);
  const tag = `registry-v3-${manifest.sequence}`;
  gh(["release", "create", tag, "--repo", repository, "--target", sha, "--draft", "--title", tag, "--notes-file", join(directory, "RELEASE_NOTES.md")]);
  gh(["release", "upload", tag, "--repo", repository, ...allAssets.map((name) => join(directory, name))]);
  await createOutput(readback);
  download({ tag_name: tag }, readback);
  const verified = await verifyBundle(readback, policy);
  requireValue(verified.sha256 === current.sha256 && (await checksumFile(readback)) === (await checksumFile(directory)), "上传后的发行字节不匹配");
  gh(["release", "edit", tag, "--repo", repository, "--draft=false", "--latest"]);
  await output("tag", tag);
  console.log(`已发布 ${tag}，SHA-256 ${verified.sha256}`);
}

async function prepareSite(assets, site, policy, expectedTag) {
  const verified = await readPrior(policy, assets);
  requireValue(verified && (!expectedTag || expectedTag === `registry-v3-${verified.manifest.sequence}`), "Pages 必须部署最新已签名发行");
  await writeSite(assets, site);
  await output("digest", verified.sha256);
}

async function fetchBounded(url, max) {
  const response = await fetch(url, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(10000) });
  requireValue(response.status === 200 && response.body, `公开端点没有返回 HTTP 200：${url}`);
  let bytes = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    bytes += chunk.length;
    requireValue(bytes <= max, "公开附件超出大小限制");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function verifyLive(expectedDigest, policy) {
  for (let attempt = 0; ; attempt++) {
    try {
      const [bytes, signature, checksum, publicPolicy] = await Promise.all([
        fetchBounded(endpoint, manifestLimit), fetchBounded(`${endpoint}.sig`, 2048), fetchBounded(`${endpoint}.sha256`, 128),
        fetchBounded(new URL(policyFile, endpoint), 16 * 1024),
      ]);
      const deployedPolicy = JSON.parse(publicPolicy);
      const result = verifyBytes(bytes, signature.toString("utf8"), checksum.toString("utf8"), policy);
      verifyBytes(bytes, signature.toString("utf8"), checksum.toString("utf8"), deployedPolicy);
      requireValue(deployedPolicy.url === endpoint && result.sha256 === expectedDigest, "Pages 未提供此次部署的已验签版本");
      console.log(`匿名 HTTPS 同步验收：序号 ${result.manifest.sequence}，SHA-256 ${result.sha256}`);
      return;
    } catch (error) {
      if (attempt === 7) throw error;
      await new Promise((retry) => setTimeout(retry, 10000));
    }
  }
}

try {
  context();
  const policy = await loadPolicy(policyFile);
  requireValue(policy.url === endpoint && policy.registryId === "tsukimi-plugin-registry", "发布信任策略与官方地址不匹配");
  const [command, ...args] = process.argv.slice(2);
  if (command === "prepare" && args.length === 2) await prepare(args[0], resolve(args[1]), policy);
  else if (command === "sign" && args.length === 4) await signPrepared(resolve(args[0]), resolve(args[1]), args[2], args[3], policy);
  else if (command === "publish" && args.length === 3) await publish(resolve(args[0]), resolve(args[1]), args[2], policy);
  else if (command === "site" && args.length === 3) await prepareSite(resolve(args[0]), resolve(args[1]), policy, args[2]);
  else if (command === "live" && args.length === 1) await verifyLive(args[0], policy);
  else throw new Error("无效工作流阶段或参数");
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
