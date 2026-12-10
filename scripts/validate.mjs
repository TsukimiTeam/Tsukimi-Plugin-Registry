import { collect, encode } from "./lib.mjs";

const generatedAt = Math.floor(Date.now() / 1000);
const data = await collect(process.cwd(), { registryId: "validation", sequence: 1, generatedAt, expiresAt: generatedAt + 86400, keyId: "validation" });
encode(data);
console.log(`校验通过：${data.plugins.length} 条收录，${data.records.length} 条信任，${data.revocations.length} 条信任撤销，${data.advisories?.length ?? 0} 条恶意通报，${data.withdrawals?.length ?? 0} 条通报撤回。`);
