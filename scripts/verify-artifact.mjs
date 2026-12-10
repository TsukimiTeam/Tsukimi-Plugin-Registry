import { loadPolicy, verifyArtifact } from "./artifacts.mjs";
import { requireValue } from "./lib.mjs";

try {
  const [manifest, policy, ...extra] = process.argv.slice(2);
  requireValue(manifest && policy && extra.length === 0, "用法：pnpm registry:verify-artifact <registry.json> <registry.policy.json>");
  const result = await verifyArtifact(manifest, await loadPolicy(policy));
  console.log(`验签成功：${result.manifest.registryId}，序号 ${result.manifest.sequence}，SHA-256 ${result.sha256}`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
