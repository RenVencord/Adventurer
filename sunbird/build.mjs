import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import manifest from "./manifest.ts";

const root = dirname(fileURLToPath(import.meta.url));
const entry = join(root, "src", "index.ts");
const outDir = join(root, "dist");
const outFile = join(outDir, "adventurer.js");

mkdirSync(outDir, { recursive: true });

const bannerLines = [
  `// @description ${manifest.description}`,
  `// @version ${manifest.version}`,
  `// @author ${manifest.author}`,
  manifest.enabled === false ? "// @enabled false" : null,
  manifest.warning ? `// @warning ${manifest.warning}` : null,
  manifest.unlisted ? "// @unlisted" : null,
  manifest.minSunbird ? `// @min-sunbird ${manifest.minSunbird}` : null,
  manifest.permissions.length > 0 ? `// @permissions ${manifest.permissions.join(" ")}` : null,
].filter(Boolean);

const vencordEsbuild = join(
  process.env.USERPROFILE || "",
  "Documents",
  "Vencord",
  "node_modules",
  ".bin",
  process.platform === "win32" ? "esbuild.cmd" : "esbuild"
);
const esbuildBin = process.env.ESBUILD || (existsSync(vencordEsbuild) ? vencordEsbuild : null);
const cmd = esbuildBin || (process.platform === "win32" ? "npx.cmd" : "npx");
const baseArgs = esbuildBin ? [] : ["esbuild"];

const result = spawnSync(
  cmd,
  [
    ...baseArgs,
    entry,
    "--bundle",
    "--format=iife",
    "--target=es2023",
    "--log-level=warning",
    `--outfile=${outFile}`,
  ],
  { cwd: root, stdio: "inherit", shell: process.platform === "win32" }
);

if (result.status !== 0) {
  process.exit(result.status ?? 1);
}

const bundled = readFileSync(outFile, "utf-8");
writeFileSync(outFile, `${bannerLines.join("\n")}\n${bundled}`, "utf-8");
console.log(`Built ${outFile}`);

if (process.argv.includes("--install")) {
  const localAppData = process.env.LOCALAPPDATA;
  if (!localAppData) {
    console.error("LOCALAPPDATA is not set; cannot install to DiscordPhoenix sunbird plugins.");
    process.exit(1);
  }
  const pluginsDir = resolve(localAppData, "DiscordPhoenix", "sunbird", "plugins");
  mkdirSync(pluginsDir, { recursive: true });
  const target = join(pluginsDir, "adventurer.js");
  copyFileSync(outFile, target);
  if (existsSync(target)) {
    console.log(`Installed ${target}`);
  }
}
