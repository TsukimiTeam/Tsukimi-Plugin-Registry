import { lifetime, selectKey } from "./artifacts.mjs";
import { checkSourceHistory, collect, coordinate, requireValue, stable, validate } from "./lib.mjs";

const same = (left, right) => JSON.stringify(stable(left)) === JSON.stringify(stable(right));

export function checkSuccessor(prior, next) {
  validate(prior);
  validate(next);
  requireValue(next.registryId === prior.registryId && next.sequence > prior.sequence && next.generatedAt >= prior.generatedAt, "Registry 身份、时间或序号回退");
  requireValue(next.schemaVersion >= prior.schemaVersion, "Registry 格式版本回退");
  for (const collection of ["records", "revocations", "advisories", "withdrawals"]) {
    const current = new Map((next[collection] ?? []).map((entry) => [entry.id, entry]));
    for (const old of prior[collection] ?? []) requireValue(same(current.get(old.id), old), `历史记录不得删除或修改：${old.id}`);
  }
  const current = new Map(next.plugins.map((entry) => [entry.id, entry]));
  for (const old of prior.plugins) {
    const plugin = current.get(old.id);
    requireValue(plugin && (old.aliases ?? []).every((alias) => (plugin.aliases ?? []).includes(alias)), `历史身份不得删除：${old.id}`);
    checkSourceHistory(plugin, old);
    requireValue(same(coordinate(old.url, old.javascript), coordinate(plugin.url, plugin.javascript)) || (plugin.aliases ?? []).includes(old.url), `没有保留迁移来源：${old.id}`);
  }
}

export async function prepareManifest({ operation, root, policy, prior, now, keyId }) {
  requireValue(operation === "publish" || operation === "renew", "未知签名操作");
  if (operation === "renew") requireValue(prior && prior.registryId === policy.registryId && prior.schemaVersion === 3, "续签必须有已验证的 Registry v3 发行");
  const header = { registryId: policy.registryId, sequence: (prior?.sequence ?? 0) + 1, generatedAt: now, expiresAt: now + lifetime,
    keyId: operation === "renew" ? prior.keyId : keyId };
  const next = operation === "renew" ? { ...prior, ...header } : await collect(root, header);
  validate(next);
  if (prior) checkSuccessor(prior, next);
  const key = selectKey(policy, next, now);
  requireValue(next.expiresAt <= key.notAfter, "密钥剩余有效期不足 21 天，需先审批轮换");
  return next;
}
