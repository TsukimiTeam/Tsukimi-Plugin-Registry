import { randomUUID } from "node:crypto";
import { link, open, realpath, rename, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { collect, encode, requireValue } from "./lib.mjs";

export function editHeader(generatedAt) {
  return { registryId: "validation", sequence: 1, generatedAt, expiresAt: generatedAt + 86400, keyId: "validation" };
}

export async function writeChange(root, header, before, relative, previous, next) {
  root = await realpath(root);
  const target = resolve(root, relative);
  requireValue(target.startsWith(`${root}${process.platform === "win32" ? "\\" : "/"}`) && await realpath(dirname(target)) === dirname(target), "记录路径超出仓库或经过重定向");
  const lockPath = join(root, ".registry-edit.lock");
  const lock = await open(lockPath, "wx");
  const temporary = join(dirname(target), `.${randomUUID()}.tmp`);
  let ownedTemporary = false;
  try {
    const current = await collect(root, header);
    requireValue(encode(current).equals(encode(before)), "审阅期间目录已改变，请重新运行并复核");
    const file = await open(temporary, "wx");
    ownedTemporary = true;
    try {
      await file.writeFile(`${JSON.stringify(next, null, 2)}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
    if (previous) await rename(temporary, target);
    else await link(temporary, target);
  } finally {
    try {
      if (ownedTemporary) await unlink(temporary).catch((error) => { if (error.code !== "ENOENT") throw error; });
    } finally {
      await lock.close();
      await unlink(lockPath);
    }
  }
}
