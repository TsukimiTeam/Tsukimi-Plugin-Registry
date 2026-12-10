import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { collect, encode, header } from "./lib.mjs";

const directory = process.argv[2] ?? "dist";
const bytes = encode(await collect(process.cwd(), header()));
await mkdir(directory, { recursive: true });
await writeFile(join(directory, "registry.json"), bytes, { flag: "wx" });
console.log(`已构建 ${bytes.length} 字节；可在独立签名步骤签名。`);
