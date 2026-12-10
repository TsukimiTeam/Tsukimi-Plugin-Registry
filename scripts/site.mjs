import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadPolicy, verifyArtifact } from "./artifacts.mjs";
import { readBounded } from "./lib.mjs";

const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
const date = (seconds) => new Date(seconds * 1000).toISOString().slice(0, 10);

export function renderSite(manifest) {
  const items = manifest.plugins.map((entry) => {
    const commit = entry.metadata?.commit;
    return `<article><small>${entry.listed === false ? "仅保留记录" : "目录收录"}</small><h2>${escapeHtml(entry.name)}</h2><p>${escapeHtml(entry.description)}</p>
    ${commit ? `<p>复核提交 <code>${escapeHtml(commit)}</code></p>` : ""}
    ${(entry.compatibility ?? []).map((note) => `<p>${escapeHtml(note)}</p>`).join("")}
    ${entry.installNotes ? `<p>${escapeHtml(entry.installNotes)}</p>` : ""}
    ${(entry.risks ?? []).map((note) => `<p>${escapeHtml(note)}</p>`).join("")}
    <a href="${escapeHtml(entry.url)}" rel="noreferrer">上游来源</a></article>`;
  }).join("\n");
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>月见插件库</title>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<style>:root{color-scheme:light dark}body{font:1rem/1.6 system-ui,sans-serif;max-width:62rem;margin:0 auto;padding:clamp(1rem,4vw,3rem)} h1,h2{line-height:1.2}nav{display:flex;gap:1rem;flex-wrap:wrap}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(22rem,100%),1fr));gap:1rem;margin:1.5rem 0}article{border:1px solid GrayText;border-radius:.5rem;padding:1rem;min-width:0}code{overflow-wrap:anywhere}a:focus-visible{outline:2px solid;outline-offset:4px}</style></head>
<body><header><h1>月见插件库</h1><p>Registry v${manifest.schemaVersion} · 序号 ${manifest.sequence} · ${date(manifest.generatedAt)} UTC 发布，${date(manifest.expiresAt)} UTC 到期</p><p>目录展示已登记的来源。收录与维护者授权分别记录，安装前请查看月见提供的版本和权限说明。</p>
<nav aria-label="索引附件"><a href="registry.json">插件索引</a><a href="registry.json.sig">分离签名</a><a href="registry.json.sha256">校验值</a><a href="registry.policy.json">信任策略</a></nav></header>
<main><section aria-label="插件目录">${items || "<p>当前目录没有收录记录。</p>"}</section></main>
<footer><a href="https://github.com/TsukimiTeam/Tsukimi-Plugin-Registry">维护说明和源码</a></footer></body></html>\n`;
}

export async function writeSite(assets, output) {
  const policyPath = join(assets, "registry.policy.json");
  const policy = await loadPolicy(policyPath);
  const { manifest, bytes } = await verifyArtifact(join(assets, "registry.json"), policy);
  await mkdir(output);
  await writeFile(join(output, "index.html"), renderSite(manifest), { flag: "wx" });
  await writeFile(join(output, ".nojekyll"), "", { flag: "wx" });
  await writeFile(join(output, "registry.json"), bytes, { flag: "wx" });
  for (const name of ["registry.json.sig", "registry.json.sha256", "registry.policy.json"]) {
    await writeFile(join(output, name), await readBounded(join(assets, name), 16 * 1024), { flag: "wx" });
  }
  await verifyArtifact(join(output, "registry.json"), policy);
}
