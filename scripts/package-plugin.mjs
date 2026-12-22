import { cp, mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { packPlugin, validateTarget } from "@netcatty/plugin-cli";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const mode = process.argv[2] ?? "validate";
if (mode !== "validate" && mode !== "pack") {
  throw new Error(`Unknown mode: ${mode}`);
}

async function exists(target) {
  try { await stat(target); return true; } catch { return false; }
}

await import(pathToFileURL(path.join(root, "build.mjs")).href);

const manifest = JSON.parse(await readFile(path.join(root, "netcatty.plugin.json"), "utf8"));
const staging = path.join(root, ".pack-staging");
await rm(staging, { recursive: true, force: true });
await mkdir(staging, { recursive: true });
try {
  const files = [
    "netcatty.plugin.json",
    "LICENSE",
    "README.md",
    "dist/index.js",
    "assets/icon-light.png",
    "assets/icon-dark.png",
  ];
  for (const file of files) {
    const source = path.join(root, file);
    if (!(await exists(source))) {
      if (file === "README.md") continue;
      throw new Error(`Missing package file: ${file}`);
    }
    const target = path.join(staging, file);
    await mkdir(path.dirname(target), { recursive: true });
    await cp(source, target);
  }

  if (mode === "validate") {
    const result = await validateTarget(staging);
    console.log(`Valid directory: ${result.manifest.id}@${result.manifest.version}`);
  } else {
    const output = path.join(root, "dist", `${manifest.id}-${manifest.version}.ncpkg`);
    const result = await packPlugin(staging, output);
    console.log(`Packed ${result.fileCount} files to ${output}`);
    console.log(`SHA-256 ${result.sha256}`);
    const verification = await validateTarget(output);
    console.log(`Valid package: ${verification.manifest.id}@${verification.manifest.version}`);
  }
} finally {
  await rm(staging, { recursive: true, force: true });
}
