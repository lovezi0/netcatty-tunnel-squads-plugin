import { cp, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceRoot = path.resolve(process.env.NETCATTY_SOURCE || path.join(root, "..", "Netcatty"));
const sourcePackages = path.join(sourceRoot, "packages");
const targetPackages = path.join(root, "vendor", "netcatty", "packages");
const packages = ["plugin-contract", "plugin-sdk", "plugin-cli"];

async function exists(target) {
  try { await stat(target); return true; } catch { return false; }
}

if (!(await exists(path.join(sourcePackages, "plugin-sdk", "package.json")))) {
  console.error(`未找到 Netcatty 插件包：${sourcePackages}`);
  console.error("请将 NETCATTY_SOURCE 指向 Netcatty 源码检出目录。");
  process.exit(1);
}

await rm(targetPackages, { recursive: true, force: true });
for (const name of packages) {
  const source = path.join(sourcePackages, name);
  const target = path.join(targetPackages, name);
  await cp(source, target, {
    recursive: true,
    filter: (entry) => {
      const relative = path.relative(source, entry);
      if (!relative) return true;
      const parts = relative.split(path.sep);
      if (parts.includes("node_modules") || parts.includes("dist")) return false;
      if (/\.test\.(ts|tsx|cjs|mjs)$/.test(entry)) return false;
      return true;
    },
  });
}
console.log(`已从 ${sourceRoot} 准备插件运行时包到 ${targetPackages}`);
