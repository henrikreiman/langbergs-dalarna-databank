// Bygger installationsfilen dist/langbergs-dalarna-databank.mcpb
//   1. buntar servern (src/) till en enda fil utan node_modules (esbuild)
//   2. bygger det kompakta sökformatet och kopierar manifest och ikon
//   3. packar ihop med Anthropics mcpb-verktyg
import { build } from "esbuild";
import { buildCompact } from "../src/search.js";
import { cpSync, mkdirSync, rmSync, existsSync, statSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "dist", "bundle");
const dataFile = path.join(root, "data", "databank.json.gz");
if (!existsSync(dataFile)) {
  console.error("Saknar data/databank.json.gz. Kör först: python3 build/extract.py <databankens mapp>");
  process.exit(1);
}

rmSync(path.join(root, "dist"), { recursive: true, force: true });
mkdirSync(path.join(out, "server"), { recursive: true });
mkdirSync(path.join(out, "data"), { recursive: true });

await build({
  entryPoints: [path.join(root, "src", "index.js")],
  outfile: path.join(out, "server", "index.js"),
  bundle: true,
  platform: "node",
  target: "node18",
  format: "esm",
  minify: false,
  legalComments: "none",
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
});
// Säg till Node att filen är en ES-modul
cpSync(path.join(root, "mcpb", "bundle-package.json"), path.join(out, "package.json"));

const manifest = JSON.parse(readFileSync(path.join(root, "mcpb", "manifest.json"), "utf8"));
const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
const serverVersion = readFileSync(path.join(root, "src", "index.js"), "utf8").match(/^const VERSION = "([^"]+)";/m)?.[1];
if (manifest.version !== pkg.version || serverVersion !== pkg.version) {
  console.error(
    `Versionen skiljer sig: package.json ${pkg.version}, mcpb/manifest.json ${manifest.version}, src/index.js ${serverVersion ?? "(hittades inte)"}`,
  );
  process.exit(1);
}
cpSync(path.join(root, "mcpb", "manifest.json"), path.join(out, "manifest.json"));
cpSync(path.join(root, "mcpb", "icon.png"), path.join(out, "icon.png"));
const r = buildCompact(dataFile, path.join(out, "data"), { reportPath: path.join(root, "granskning", "maskeringsrapport.md") });
console.log(`Index: ${r.docs} dokument, ${r.pages} sidor, ${r.keys} sökord, ${r.redactions} maskeringar`);

// Paketera aldrig data som inte klarar maskeringstestet.
try {
  execFileSync(process.execPath, [path.join(root, "test", "redaction.mjs"), path.join(out, "data")], { stdio: "inherit" });
} catch {
  console.error("\nMaskeringstestet misslyckades. Ingen .mcpb-fil har byggts.");
  rmSync(path.join(root, "dist"), { recursive: true, force: true });
  process.exit(1);
}

const mcpbCli = path.join(root, "node_modules", "@anthropic-ai", "mcpb", "dist", "cli", "cli.js");
const target = path.join(root, "dist", "langbergs-dalarna-databank.mcpb");
execFileSync(process.execPath, [mcpbCli, "pack", out, target], { stdio: "inherit" });
console.log(`\nKlar: ${target} (${(statSync(target).size / 1e6).toFixed(1)} MB)`);
