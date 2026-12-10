import { readFile } from "node:fs/promises";
import { requireValue, signFile } from "./lib.mjs";

const secretPath = process.env.REGISTRY_PRIVATE_KEY_FILE;
const secretEnv = process.env.REGISTRY_SIGNING_KEY_PEM;
requireValue(Boolean(secretPath) !== Boolean(secretEnv), "请配置一个受保护的私钥文件或 CI secret");
await signFile(process.argv[2] ?? "dist/registry.json", secretPath ? await readFile(secretPath) : secretEnv);
console.log("已生成分离式 Ed25519 签名与 SHA-256。");
