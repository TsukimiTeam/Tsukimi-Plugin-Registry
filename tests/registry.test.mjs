import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir, writeFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { collect, coordinate, signingDomain, encode, signFile, validate, checkSourceHistory } from "../scripts/lib.mjs";
import { lifetime, publicHex, sha256, verifyArtifact, verifySigningKey } from "../scripts/artifacts.mjs";
import { checkSuccessor, prepareManifest } from "../scripts/history.mjs";
import { editHeader, writeChange } from "../scripts/maintenance.mjs";
import { renderSite, writeSite } from "../scripts/site.mjs";

const header = { registryId: "isolated-test", sequence: 17, generatedAt: 1770000000, expiresAt: 1770010000, keyId: "test-only" };
const plugin = { id: "fixture", name: "Isolated fixture", url: "https://github.com/Example/Fixture", javascript: false, description: "Not a real review.", categories: ["test"] };
const fixture = () => ({ schemaVersion: 1, ...header, plugins: [plugin], records: [], revocations: [] });
const root = fileURLToPath(new URL("../", import.meta.url));

async function trial(context) {
  const parent = await realpath(tmpdir());
  const temporary = await mkdtemp(join(parent, "tsukimi-registry-trial-"));
  context.after(async () => { const actual = await realpath(temporary); assert.equal(dirname(actual), parent); assert.equal(actual, temporary); await rm(temporary, { recursive: true }); });
  for (const name of ["plugins/git", "plugins/javascript", "reviews", "revocations", "advisories", "withdrawals"]) await mkdir(join(temporary, name), { recursive: true });
  return temporary;
}

function signers(now) {
  const { privateKey } = generateKeyPairSync("ed25519");
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const policy = { registryId: header.registryId, url: "https://registry.example.invalid/registry.json", keys: [
    { id: header.keyId, publicKey: publicHex(privateKey), notBefore: now - 100, notAfter: now + 4 * lifetime },
  ] };
  return { pem, policy };
}

test("v3 sources, per-source grants and multi-target advisories retain independent identities", () => {
  const source = { id: "gitee", url: "https://gitee.com/Example/Fixture", repositoryId: "15", ownerId: "25" };
  const entry = { ...plugin, sources: [source] };
  const advisory = { id: "multi", plugin: plugin.id, at: header.generatedAt, by: "test", reason: "inert", evidence: "fixture",
    scope: { targets: [{ sourceId: "primary", evidence: "first", scope: { commit: "a".repeat(40) } }, { sourceId: "gitee", evidence: "second", scope: { repositoryId: "15", ownerId: "25" } }] } };
  const manifest = { ...fixture(), schemaVersion: 3, plugins: [entry], advisories: [advisory], withdrawals: [] };
  validate(manifest);
  assert.throws(() => validate({ ...manifest, schemaVersion: 2 }));
  assert.throws(() => validate({ ...manifest, plugins: [{ ...entry, sources: [source, { ...source, id: "another" }] }] }));
  assert.throws(() => validate({ ...manifest, advisories: [{ ...advisory, scope: { targets: [{ sourceId: "unknown", evidence: "fixture", scope: { commit: "a".repeat(40) } }] } }] }));
  checkSourceHistory(entry, entry);
  checkSourceHistory(entry, { ...entry, sources: [{ ...source, repositoryId: null, ownerId: null }] });
  assert.throws(() => checkSourceHistory({ ...entry, sources: [{ ...source, url: "https://gitcode.com/Example/Fixture", aliases: [source.url] }] }, entry));
  assert.throws(() => checkSourceHistory({ ...entry, sources: [] }, entry));
  assert.throws(() => checkSourceHistory({ ...entry, sources: [{ ...source, ownerId: "26" }] }, entry));
  assert.notDeepEqual(signingDomain(3), signingDomain(2));
});

test("empty template build is deterministic and test-key signed bytes verify", async (context) => {
  const temporary = await trial(context);
  const manifest = await collect(temporary, header);
  assert.deepEqual(manifest.plugins, []);
  const file = join(temporary, "registry.json");
  const bytes = encode(manifest);
  const keys = generateKeyPairSync("ed25519");
  await writeFile(file, bytes);
  await signFile(file, keys.privateKey.export({ type: "pkcs8", format: "pem" }));
  const signature = Buffer.from((await readFile(`${file}.sig`, "utf8")).trim(), "hex");
  const domain = signingDomain(manifest.schemaVersion);
  assert(verify(null, Buffer.concat([domain, bytes]), keys.publicKey, signature));
  assert(!verify(null, Buffer.concat([domain, bytes, Buffer.from(" ")]), keys.publicKey, signature));
  assert.deepEqual(bytes, encode({ ...manifest, ...header }));
});

test("real catalog has the reviewed listings, no implicit trust, and reproducible build bytes", async (context) => {
  const temporary = await trial(context);
  const env = { ...process.env, REGISTRY_ID: header.registryId, REGISTRY_KEY_ID: header.keyId, REGISTRY_SEQUENCE: "17",
    REGISTRY_GENERATED_AT: "1770000000", REGISTRY_VALID_SECONDS: "86400" };
  for (const name of ["once", "again"]) {
    const result = spawnSync(process.execPath, [join(root, "scripts/build.mjs"), join(temporary, name)], { cwd: root, env, encoding: "utf8", windowsHide: true });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  }
  const first = await readFile(join(temporary, "once/registry.json"));
  assert.deepEqual(first, await readFile(join(temporary, "again/registry.json")));
  const manifest = JSON.parse(first);
  assert.deepEqual(manifest.plugins.map(({ id, listed }) => [id, listed]), [["guoba-plugin", true], ["miao-plugin", false], ["planet-plugin", true]]);
  assert.deepEqual(manifest.records, []);
  const search = spawnSync(process.execPath, [join(root, "scripts/list.mjs"), "--search", "GUOBA", "--json"], { cwd: root, encoding: "utf8", windowsHide: true });
  assert.equal(search.status, 0, search.stderr);
  assert.deepEqual(JSON.parse(search.stdout).map(({ id }) => id), ["guoba-plugin"]);
});

test("v1, v2 and v3 artifact verification rejects changed bytes, bad keys and expired manifests", async (context) => {
  const temporary = await trial(context);
  const now = header.generatedAt;
  const { pem, policy } = signers(now);
  const wrong = signers(now).policy;
  for (const schemaVersion of [1, 2, 3]) {
    const path = join(temporary, `v${schemaVersion}.json`);
    const manifest = { ...fixture(), schemaVersion, ...(schemaVersion >= 2 ? { advisories: [], withdrawals: [] } : {}) };
    const bytes = encode(manifest);
    await writeFile(path, bytes);
    await signFile(path, pem);
    assert.equal((await verifyArtifact(path, policy, { now })).manifest.schemaVersion, schemaVersion);
    await assert.rejects(verifyArtifact(path, wrong, { now }), /签名校验失败/);
    await assert.rejects(verifyArtifact(path, policy, { now: manifest.expiresAt }), /过期/);
    await assert.rejects(verifyArtifact(path, policy, { now: now - 1 }), /晚于当前时间/);
    await assert.rejects(verifyArtifact(path, { ...policy, keys: [{ ...policy.keys[0], id: "another" }] }, { now }), /未知/);
    await verifyArtifact(path, policy, { now: manifest.expiresAt, historical: true });
    const changed = Buffer.concat([bytes, Buffer.from(" ")]);
    await writeFile(path, changed);
    await assert.rejects(verifyArtifact(path, policy, { now }), /摘要不匹配/);
    await writeFile(`${path}.sha256`, `${sha256(changed)}  registry.json\n`);
    await assert.rejects(verifyArtifact(path, policy, { now }), /签名校验失败/);
  }
});

test("renewal keeps approved data even when the workspace catalog differs, and preserves history", async (context) => {
  const temporary = await trial(context);
  const now = header.generatedAt;
  const { pem, policy } = signers(now);
  const entry = { ...plugin, listed: true };
  const advisory = { id: "alert", plugin: plugin.id, at: now, by: "reviewer", reason: "inert", evidence: "fixture", scope: { commit: "a".repeat(40) } };
  const prior = { ...fixture(), schemaVersion: 3, plugins: [entry], advisories: [advisory], withdrawals: [] };
  await writeFile(join(temporary, "plugins/git/fixture.json"), JSON.stringify({ ...entry, name: "Not approved for renewal" }));
  const next = await prepareManifest({ operation: "renew", root: temporary, policy, prior, now: now + 100 });
  assert.equal(next.sequence, prior.sequence + 1);
  assert.equal(next.expiresAt - next.generatedAt, lifetime);
  assert.deepEqual(next.plugins, prior.plugins);
  assert.deepEqual(next.advisories, prior.advisories);
  assert.throws(() => checkSuccessor(prior, prior), /回退/);
  assert.throws(() => checkSuccessor(prior, { ...next, advisories: [] }), /不得删除/);
  const narrow = { ...policy, keys: [{ ...policy.keys[0], notAfter: now + lifetime }] };
  await assert.rejects(prepareManifest({ operation: "renew", root: temporary, policy: narrow, prior, now: now + 100 }), /不足 21 天/);
  assert.doesNotThrow(() => verifySigningKey(pem, policy, next, now + 100));
  assert.throws(() => verifySigningKey(signers(now).pem, policy, next, now + 100), /不匹配/);
});

test("CLI dry run and cancellation write nothing; approved listing stays separate from trust", async (context) => {
  const temporary = await trial(context);
  const answers = [plugin.url, "n", plugin.id, plugin.name, "", plugin.description, "test", "", "", "", "", "", "main", "n"];
  const add = (flags, confirmation) => spawnSync(process.execPath, [join(root, "scripts/cli.mjs"), "add", ...flags],
    { cwd: temporary, input: [...answers, ...(confirmation ? [confirmation] : []), ""].join("\n"), encoding: "utf8", windowsHide: true });
  for (const invocation of [add(["--dry-run"]), add([], "n")]) {
    assert.equal(invocation.status, 0, invocation.stderr || invocation.error?.message);
    assert.match(invocation.stdout, /变更预览/);
  }
  assert.deepEqual(await readdir(join(temporary, "plugins/git")), []);
  const applied = add([], "y");
  assert.equal(applied.status, 0, applied.stderr || applied.error?.message);
  const data = await collect(temporary, editHeader(header.generatedAt));
  assert.equal(data.plugins[0].id, plugin.id);
  assert.deepEqual(data.records, []);
  assert.deepEqual(await readdir(join(temporary, "plugins/git")), ["fixture.json"]);
  await assert.rejects(writeChange(temporary, editHeader(header.generatedAt), { ...data, plugins: [] }, "plugins/git/fixture.json", null, plugin), /目录已改变/);
  assert.deepEqual(await readdir(join(temporary, "plugins/git")), ["fixture.json"]);
});

test("Pages renders escaped metadata and keeps the published signed bytes", async (context) => {
  const temporary = await trial(context);
  const now = Math.floor(Date.now() / 1000);
  const { pem, policy } = signers(now);
  const manifest = { ...fixture(), schemaVersion: 3, generatedAt: now, expiresAt: now + lifetime,
    plugins: [{ ...plugin, name: "<inject>安全文本</inject>" }], advisories: [], withdrawals: [] };
  const path = join(temporary, "registry.json");
  const bytes = encode(manifest);
  await writeFile(path, bytes);
  await signFile(path, pem);
  await writeFile(join(temporary, "registry.policy.json"), JSON.stringify(policy));
  assert.match(renderSite(manifest), /&lt;inject&gt;/);
  assert.doesNotMatch(renderSite(manifest), /<inject>/);
  const site = join(temporary, "site");
  await writeSite(temporary, site);
  assert.deepEqual(await readFile(join(site, "registry.json")), bytes);
  assert.equal((await verifyArtifact(join(site, "registry.json"), policy)).sha256, sha256(bytes));
});

test("unsigned metadata cannot set verified, and aliases cannot collide", () => {
  assert.throws(() => validate({ ...fixture(), plugins: [{ ...plugin, verified: true }] }), /additional properties/);
  assert.throws(() => validate({ ...fixture(), plugins: [plugin, { ...plugin, id: "duplicate", url: "https://github.com/example/fixture.git" }] }), /重复插件/);
  assert.throws(() => validate({ ...fixture(), plugins: [{ ...plugin, mirrors: [plugin.url] }] }), /原始身份冲突/);
  assert.deepEqual(coordinate("https://raw.githubusercontent.com/EXAMPLE/Fixture/refs/heads/main/%E6%9C%88.js", true), ["https://github.com/example/fixture", "main", "月.js"]);
});

test("continuous trust does not require per-commit records, branch and file scopes remain strict", () => {
  const record = { id: "grant", plugin: plugin.id, mode: "repository", scope: { repositoryId: "16", ownerId: "25", future: true, allBranches: true }, grantedAt: header.generatedAt - 1, grantedBy: "test maintainer", expiresAt: null, reason: "fixture only" };
  assert.doesNotThrow(() => validate({ ...fixture(), records: [record] }));
  assert.throws(() => validate({ ...fixture(), records: [{ ...record, mode: "branch", scope: { ...record.scope, branches: ["stable"], anchors: {}, allBranches: false } }] }));
  assert.throws(() => validate({ ...fixture(), records: [{ ...record, mode: "file_hash", scope: { path: "file.js", sha256: "wrong" } }] }));
  assert.throws(() => validate({ ...fixture(), records: [{ ...record, restores: ["never-recorded"] }] }), /撤销记录/);
});

test("signed advisories use explicit scopes, unique history and a separate withdrawal", () => {
  const advisory = { id: "alert", plugin: plugin.id, at: header.generatedAt, by: "reviewer", reason: "test only", evidence: "inert fixture", scope: { commit: "a".repeat(40) } };
  const withdrawal = { id: "withdraw", advisory: advisory.id, at: header.generatedAt, by: "reviewer", reason: "corrected" };
  const v2 = { ...fixture(), schemaVersion: 2, advisories: [advisory], withdrawals: [withdrawal] };
  assert.doesNotThrow(() => validate(v2));
  assert.throws(() => validate({ ...v2, schemaVersion: 1 }));
  assert.throws(() => validate({ ...v2, advisories: [] }));
  assert.throws(() => validate({ ...v2, withdrawals: [withdrawal, { ...withdrawal, id: "again" }] }));
  assert.throws(() => validate({ ...v2, advisories: [{ ...advisory, scope: {} }] }));
  assert.throws(() => validate({ ...v2, advisories: [{ ...advisory, scope: { sha256: "f".repeat(64) } }] }));
});
