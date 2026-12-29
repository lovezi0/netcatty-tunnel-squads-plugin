import { build } from "esbuild";
import { fileURLToPath } from "node:url";

const result = await build({
  entryPoints: [fileURLToPath(new URL("./src/index.ts", import.meta.url))],
  outfile: fileURLToPath(new URL("./dist/index.js", import.meta.url)),
  bundle: true,
  metafile: true,
  format: "esm",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  minify: true,
  charset: "utf8",
  logLevel: "info",
});

const forbiddenInput = Object.keys(result.metafile.inputs).find((input) =>
  /(^|[\\/])(react-dom|@remote-dom)([\\/]|$)/.test(input),
);
if (forbiddenInput) {
  throw new Error(`Unexpected browser DOM dependency in QuickJS bundle: ${forbiddenInput}`);
}
