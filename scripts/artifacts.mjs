import { createHash, createPrivateKey, createPublicKey, verify } from "node:crypto";
import { readBounded, requireValue, signingDomain, validate } from "./lib.mjs";

export const manifestLimit = 1024 * 1024;
export const lifetime = 21 * 86400;
const slug = /^[a-z0-9_][a-z0-9_-]{0,95}$/;
const positiveInteger = (value) => Number.isSafeInteger(value) && value > 0;
const exactKeys = (object, keys) => object !== null && typeof object === "object" && !Array.isArray(object)
  && Object.keys(object).length === keys.length && keys.every((key) => Object.hasOwn(object, key));

export const seconds = () => Math.floor(Date.now() / 1000);
export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const publicHex = (key) => Buffer.from(createPublicKey(key).export({ format: "jwk" }).x, "base64url").toString("hex");

export function validatePolicy(policy) {
  requireValue(exactKeys(policy, ["registryId", "url", "keys"]) && typeof policy.registryId === "string" && slug.test(policy.registryId), "无效 Registry 信任策略");
  const url = new URL(policy.url);
  requireValue(url.protocol === "https:" && !url.username && !url.password && !url.hash && !url.search && !url.port, "信任策略需要无身份信息的 HTTPS 地址");
  requireValue(Array.isArray(policy.keys) && policy.keys.length >= 1 && policy.keys.length <= 8, "需要 1 至 8 个明确授权的公钥");
  const ids = new Set();
  for (const key of policy.keys) {
    requireValue(exactKeys(key, ["id", "publicKey", "notBefore", "notAfter"]) && typeof key.id === "string" && slug.test(key.id)
      && typeof key.publicKey === "string" && /^[a-f0-9]{64}$/.test(key.publicKey)
      && positiveInteger(key.notBefore) && positiveInteger(key.notAfter) && key.notBefore < key.notAfter && !ids.has(key.id), "公钥、有效期或 ID 无效");
    ids.add(key.id);
  }
  return policy;
}

export async function loadPolicy(file) {
  return validatePolicy(JSON.parse(await readBounded(file, 16 * 1024)));
}

export function selectKey(policy, manifest, now) {
  validatePolicy(policy);
  requireValue(policy.registryId === manifest.registryId, "Registry 身份不匹配");
  requireValue(positiveInteger(now) && manifest.generatedAt <= now && now < manifest.expiresAt, "签名清单尚未生效或已过期");
  const key = policy.keys.find(({ id }) => id === manifest.keyId);
  requireValue(key, "未知的签名公钥");
  requireValue(key.notBefore <= manifest.generatedAt && now < key.notAfter, "签名公钥不在授权有效期内");
  return key;
}

export function verifyBytes(bytes, signature, checksum, policy, { now = seconds(), historical = false } = {}) {
  requireValue(bytes.length <= manifestLimit, "清单超出 1 MiB 上限");
  const manifest = validate(JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes)));
  const hash = sha256(bytes);
  requireValue(/^[a-f0-9]{64}  registry\.json(?:\r?\n)?$/.test(checksum) && checksum.slice(0, 64) === hash, "清单 SHA-256 摘要不匹配");
  requireValue(/^[a-f0-9]{128}(?:\r?\n)?$/.test(signature), "无效 Ed25519 分离签名格式");
  requireValue(manifest.generatedAt <= now, "清单时间晚于当前时间");
  const key = selectKey(policy, manifest, historical ? manifest.generatedAt : now);
  const publicKey = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(key.publicKey, "hex").toString("base64url") }, format: "jwk" });
  requireValue(verify(null, Buffer.concat([signingDomain(manifest.schemaVersion), bytes]), publicKey, Buffer.from(signature.trim(), "hex")), "Ed25519 签名校验失败");
  return { manifest, bytes, sha256: hash };
}

export async function verifyArtifact(file, policy, options) {
  const [bytes, sig, digest] = await Promise.all([readBounded(file, manifestLimit), readBounded(`${file}.sig`, 2048), readBounded(`${file}.sha256`, 128)]);
  return verifyBytes(bytes, sig.toString("utf8"), digest.toString("utf8"), policy, options);
}

export function verifySigningKey(secret, policy, manifest, now = seconds()) {
  const expected = selectKey(policy, manifest, now);
  requireValue(manifest.expiresAt <= expected.notAfter, "签名公钥的剩余有效期不足，需先审批轮换");
  let key;
  try { key = createPrivateKey(secret); } catch { throw new Error("独立 Ed25519 签名密钥未配置或格式不正确"); }
  requireValue(key.asymmetricKeyType === "ed25519" && publicHex(key) === expected.publicKey, "签名私钥与公开信任策略不匹配");
}
