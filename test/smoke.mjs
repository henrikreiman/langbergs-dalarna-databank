// Röktest: startar servern som en MCP-klient skulle göra och anropar alla verktyg.
// Kör: node test/smoke.mjs  (från projektmappen, efter npm install). Testa paketet: node test/smoke.mjs dist/bundle/server/index.js
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const entry = process.argv[2] || "src/index.js";
const transport = new StdioClientTransport({ command: "node", args: [entry], stderr: "inherit" });
const client = new Client({ name: "smoke", version: "1" });
await client.connect(transport);
const tools = await client.listTools();
console.log("Verktyg:", tools.tools.map((t) => t.name).join(", "));
console.log("Prompter:", (await client.listPrompts()).prompts.map((p) => p.name).join(", "));
const call = async (name, args) => {
  const t = Date.now();
  const r = await client.callTool({ name, arguments: args });
  const s = r.content[0].text;
  console.log(`\n===== ${name} ${JSON.stringify(args)} (${Date.now() - t} ms, ${s.length} tecken)\n` + s.slice(0, 900));
  return s;
};
let failed = 0;
const expect = (cond, msg) => { if (!cond) { failed++; console.log("FEL:", msg); } };
expect((await call("sok", { fraga: "Pehr Jonsson Västberg", antal: 3 })).includes("Västberg L 1"), "sök hittar Västberg L 1");
expect((await call("sok", { fraga: "Hielte", omrade: "Gagnefs kompani", antal: 2 })).includes("Hjelte"), "sök med område");
expect((await call("hitta_dokument", { namn: "Tällberg", antal: 5 })).includes("Tällberg"), "hitta_dokument");
expect((await call("las_dokument", { dokument: "Västberg L 1" })).includes("Mantalsspecifikation"), "las_dokument via titel");
const hjelte = (await call("hitta_dokument", { namn: "Hjelte", antal: 1 })).match(/id: (d[0-9a-f]{8})/);
expect(!!hjelte, "hitta_dokument ger permanent id (d + 8 hex)");
const multi = await call("las_dokument", { dokument: ["Västberg L 1:1", `${hjelte?.[1]}:2`, "finns-inte"] });
expect(multi.includes("# Västberg L 1") && multi.includes("# 111 Hjelte G") && multi.includes("--- Sida 2 av 3 ---"), "las_dokument med lista och sidintervall");
expect(!multi.includes("--- Sida 2 av 8 ---"), "las_dokument respekterar ':1'");
expect(multi.includes("Hittade inget dokument"), "las_dokument rapporterar okänt dokument");
const many = await call("las_dokument", { dokument: Array.from({ length: 10 }, (_, i) => `Västberg L ${i + 1}`) });
expect(many.includes("Fick inte plats") || many.includes("fortsätter"), "las_dokument begränsar total mängd text");
const full = await call("sok", { fraga: "Pehr Jonsson Västberg", antal: 3, hela_sidor: 1 });
expect(full.includes("--- Hela sidan 1 av 8 ---") && full.includes("Mantalsspecifikation"), "sok med hela_sidor");
expect((await call("bladdra", {})).includes("Dalarna"), "bladdra toppnivå");
const om = await call("om_databanken", {});
expect(om.includes("Originaldokument om Databanken") && om.includes("Datafil byggd"), "om_databanken ger guide och datafilens uppgifter");
await call("oppna_original", { dokument: "Västberg L 1" });
await client.close();
console.log(failed ? `\n${failed} test misslyckades` : "\nAlla test OK");
process.exit(failed ? 1 : 0);
