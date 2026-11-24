#!/usr/bin/env node
// MCP-server för John Långbergs Databank över Dalarna.
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { Databank } from "./search.js";
import { INSTRUCTIONS, GUIDE } from "./guide.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// Mapp med text.bin, index.bin och meta.json (byggs med `npm run index`)
const DATA_FILE = process.env.DATABANK_DATA || path.join(here, "..", "data");
// Tom eller oersatt mall ("${user_config...}") = inte inställd
const PDF_DIR = /^\$\{/.test(process.env.DATABANK_PDF_DIR || "") ? "" : (process.env.DATABANK_PDF_DIR || "").trim();
const VERSION = "1.0.0";

// Data läses in direkt vid start så att första anropet går snabbt.
let db = null;
let dbError = null;
const ready = new Promise((resolve) => {
  setImmediate(() => {
    try {
      db = new Databank(DATA_FILE);
      console.error(`[databank] ${db.docs.length} dokument, ${db.pageCount} sidor indexerade på ${db.buildMs} ms`);
    } catch (e) {
      dbError = e;
      console.error("[databank] kunde inte läsa data:", e);
    }
    resolve();
  });
});

async function getDb() {
  await ready;
  if (dbError) throw new Error(`Databanken kunde inte läsas (${DATA_FILE}): ${dbError.message}`);
  return db;
}

const text = (s) => ({ content: [{ type: "text", text: s }] });
const crumbs = (d) => d.crumbs.join(" › ");
const docLine = (d) => `${d.title}  (id: ${d.id}, ${d.pageCount} ${d.pageCount === 1 ? "sida" : "sidor"})\n   Plats: ${crumbs(d)}`;

const server = new McpServer(
  { name: "dalarna-databank", title: "Långbergs Dalarna Databank", version: VERSION },
  // Hela guiden skickas med direkt, så att AI:n inte behöver ett extra anrop för att tolka förkortningar.
  { instructions: `${INSTRUCTIONS}\n\n${GUIDE}` },
);

// Logga hur lång tid varje verktygsanrop tar (syns i Claude Desktops logg, main.log)
const registerTool = server.registerTool.bind(server);
server.registerTool = (name, config, handler) =>
  registerTool(name, config, async (args, extra) => {
    const t0 = Date.now();
    try {
      return await handler(args, extra);
    } finally {
      console.error(`[databank] ${name} ${JSON.stringify(args)} ${Date.now() - t0} ms`);
    }
  });

// ---------------------------------------------------------------- sok
const MAX_SEARCH_FULL = 20000; // tecken med hela träffsidor per sökning
const EMPTY_PAGE = "(sidan saknar text, t.ex. en bild eller ett bomärke)";
server.registerTool(
  "sok",
  {
    title: "Sök i Databanken",
    description:
      "Fritextsökning i hela Databanken (gårdar, släkter, soldater, register). Alla ord måste finnas på samma sida " +
      "eller i dokumentets namn. Gamla stavningsvarianter slås ihop automatiskt (Pehr=Per=Pär, Erich=Erik, Mattz=Mats, " +
      "Oluf=Olof, W=V). Använd \"citattecken\" för fraser, t.ex. \"Lars Persson\", och * för ordbörjan, t.ex. Hjort*. " +
      "Ange gärna område för att begränsa (t.ex. 'Gagnef', 'Leksand', 'Rättvik', 'Dalregementet', 'Gagnefs kompani', 'Tällberg'). " +
      "Resultatet är korta utdrag. Sätt hela_sidor (1–5) för att direkt få hela texten på träffsidan för de bästa " +
      "träffarna. Det sparar ett las_dokument-anrop när du vet vad du letar efter.",
    inputSchema: {
      fraga: z.string().describe("Sökord, t.ex. 'Per Jonsson Västberg 1691' eller '\"Marit Larsdotter\" Hjortnäs'"),
      omrade: z.string().optional().describe("Begränsa till dokument vars sökväg innehåller detta, t.ex. 'Leksand', 'Mockfjärd', 'Dalregementet', 'Rättviks kompani', 'Ål'"),
      exakt_stavning: z.boolean().optional().describe("true = matcha bara exakt stavning (standard: false, varianter slås ihop)"),
      antal: z.number().int().min(1).max(50).optional().describe("Antal dokument att visa (standard 10)"),
      hoppa_over: z.number().int().min(0).optional().describe("För sidvisning av resultat: hoppa över så här många dokument"),
      hela_sidor: z.number().int().min(0).max(5).optional().describe("Visa hela träffsidan (i stället för utdrag) för så här många av de bästa träffarna (standard 0)"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ fraga, omrade, exakt_stavning, antal, hoppa_over, hela_sidor }) => {
    const db = await getDb();
    const limit = antal ?? 10;
    const offset = hoppa_over ?? 0;
    const r = db.search({ query: fraga, area: omrade, exact: !!exakt_stavning, limit, offset });
    if (r.error) return text(r.error);
    if (!r.totalDocs) {
      return text(
        `Inga träffar för "${fraga}"${omrade ? ` inom "${omrade}"` : ""}.\n` +
          "Tips: prova färre ord, ett prefix (Hjort*), utan område, eller sök på bynamnet med hitta_dokument.",
      );
    }
    const lines = [];
    if (r.partial) lines.push("OBS: Ingen sida innehöll alla sökorden. Visar sidor med flest av orden.\n");
    const head =
      `${r.approximate ? "Ca " : ""}${r.totalDocs} dokument (${r.totalPages} sidor) matchar "${fraga}"${omrade ? ` inom "${omrade}"` : ""}. ` +
      (r.approximate ? `Många träffar: bara de ${r.availableDocs} mest relevanta dokumenten kan visas. Lägg gärna till fler ord eller ett område. ` : "");
    if (!r.results.length) {
      return text(head + `Inga fler träffar att visa efter hoppa_over=${offset}.`);
    }
    lines.push(head + `Visar ${offset + 1}–${offset + r.results.length}.\n`);
    const fullCount = hela_sidor ?? 0;
    let fullUsed = 0;
    r.results.forEach((x, i) => {
      const other = x.otherPages.length ? ` (även träff på sida ${x.otherPages.slice(0, 10).join(", ")}${x.otherPages.length > 10 ? " …" : ""})` : "";
      lines.push(`[${offset + i + 1}] ${x.doc.title}  (id: ${x.doc.id}, sida ${x.pageNo} av ${x.doc.pageCount})${other}`);
      lines.push(`    Plats: ${crumbs(x.doc)}`);
      const page = i < fullCount ? db.docPage(x.doc, x.pageNo) : null;
      if (page !== null && (fullUsed === 0 || fullUsed + page.length <= MAX_SEARCH_FULL)) {
        fullUsed += page.length;
        lines.push(`--- Hela sidan ${x.pageNo} av ${x.doc.pageCount} ---`, page || EMPTY_PAGE, `--- Slut på sidan ${x.pageNo} ---`);
      } else {
        lines.push("    " + x.snippet.replace(/\n/g, "\n    "));
      }
      lines.push("");
    });
    if (offset + limit < r.availableDocs) lines.push(`Fler träffar finns: anropa igen med hoppa_over=${offset + limit}.`);
    return text(lines.join("\n"));
  },
);

// ---------------------------------------------------------------- hitta_dokument
server.registerTool(
  "hitta_dokument",
  {
    title: "Hitta dokument via namn",
    description:
      "Hittar dokument via namnet på by, gård, rote, kompani eller mapp (inte innehållet i texten). " +
      "T.ex. 'Tällberg' ger alla gårdar i Tällberg, 'Västberg L 1' en viss gård, 'Hjelte' en rote, 'Rättviks kompani befäl'.",
    inputSchema: {
      namn: z.string().describe("Namn eller del av namn, t.ex. 'Hjortnäs', 'Gräv G 12', 'Gagnefs kompani rotar'"),
      antal: z.number().int().min(1).max(200).optional().describe("Max antal (standard 50)"),
      hoppa_over: z.number().int().min(0).optional(),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ namn, antal, hoppa_over }) => {
    const db = await getDb();
    const limit = antal ?? 50;
    const offset = hoppa_over ?? 0;
    const r = db.findDocs({ query: namn, limit, offset });
    if (r.error) return text(r.error);
    if (!r.total) return text(`Inga dokument heter något med "${namn}". Prova sok för att söka i texten.`);
    const lines = [`${r.total} dokument matchar "${namn}". Visar ${offset + 1}–${Math.min(offset + limit, r.total)}:\n`];
    r.results.forEach((d) => lines.push("- " + docLine(d)));
    if (offset + limit < r.total) lines.push(`\nFler finns: anropa igen med hoppa_over=${offset + limit}.`);
    return text(lines.join("\n"));
  },
);

// ---------------------------------------------------------------- las_dokument
const MAX_PER_DOC = 24000; // tecken per dokument och anrop
const MAX_TOTAL = 40000; // tecken totalt per anrop (flera dokument)

/** "Västberg L 1", "Västberg L 1:3" eller "d3f9a2c1b:2-4" -> { ref, from, to } */
function parseDocRef(s) {
  const m = s.trim().match(/^(.*?)\s*:\s*(\d+)(?:\s*-\s*(\d+))?$/);
  if (!m) return { ref: s.trim() };
  return { ref: m[1], from: Number(m[2]), to: Number(m[3] ?? m[2]) };
}

server.registerTool(
  "las_dokument",
  {
    title: "Läs dokument",
    description:
      "Läser den fullständiga texten i ett eller flera dokument (t.ex. gårdar eller rotar), sida för sida. " +
      "Ange dokumentets namn ('Västberg L 1') eller id från sok/hitta_dokument. " +
      "Läs gärna flera dokument på en gång med en lista, t.ex. ['Västberg L 1', 'Västberg L 5:3', '111 Hjelte G:1-2'] " +
      "(':3' = bara sida 3, ':1-2' = sidorna 1–2). Det sparar tid jämfört med ett anrop per dokument. " +
      "Långa dokument delas upp: texten talar om hur du läser vidare.",
    inputSchema: {
      dokument: z
        .union([z.string(), z.array(z.string()).min(1).max(10)])
        .describe("Ett dokumentnamn eller id, eller en lista med upp till 10. Valfritt sidintervall efter kolon: 'Västberg L 1:2-3'"),
      sida_fran: z.number().int().min(1).optional().describe("Första sidan (för dokument utan eget sidintervall, standard 1)"),
      sida_till: z.number().int().min(1).optional().describe("Sista sidan (för dokument utan eget sidintervall, standard: så många som får plats)"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ dokument, sida_fran, sida_till }) => {
    const db = await getDb();
    const items = (Array.isArray(dokument) ? dokument : [dokument]).map(parseDocRef);
    const out = [];
    let total = 0;
    const skipped = [];
    for (const it of items) {
      const r = db.resolve(it.ref);
      if (r.error) {
        out.push(`# ${it.ref}`, r.error, "");
        continue;
      }
      if (r.ambiguous) {
        out.push(`# ${it.ref}`, `Flera dokument heter "${it.ref}". Ange id:`, ...r.ambiguous.map((d) => "- " + docLine(d)), "");
        continue;
      }
      const d = r.doc;
      const n = d.pageCount;
      const from = Math.max(1, Math.min(it.from ?? sida_fran ?? 1, n));
      const to = Math.max(from, Math.min(it.to ?? sida_till ?? n, n));
      if (total > 0 && total >= MAX_TOTAL) {
        skipped.push(`${d.title}${from > 1 || to < n ? `:${from}-${to}` : ""}`);
        continue;
      }
      out.push(`# ${d.title}`, `id: ${d.id} | ${n} ${n === 1 ? "sida" : "sidor"} | Plats: ${crumbs(d)}`, `Fil: ${d.path}`, "");
      let used = 0;
      let last = from - 1;
      for (let p = from; p <= to; p++) {
        const t = db.docPage(d, p);
        if (used > 0 && (used + t.length > MAX_PER_DOC || total + t.length > MAX_TOTAL)) break;
        out.push(`--- Sida ${p} av ${n} ---`, t || EMPTY_PAGE, "");
        used += t.length;
        total += t.length;
        last = p;
      }
      if (last < to) out.push(`[${d.title} fortsätter. Läs vidare med dokument '${d.title}:${last + 1}-${to}'.]`, "");
    }
    if (skipped.length) {
      out.push(`[Fick inte plats i detta anrop: ${skipped.map((s) => `'${s}'`).join(", ")}. Läs dem i ett nytt anrop.]`);
    }
    return text(out.join("\n"));
  },
);

// ---------------------------------------------------------------- bladdra
server.registerTool(
  "bladdra",
  {
    title: "Bläddra i mappstrukturen",
    description:
      "Visar Databankens mappar och dokument, t.ex. socknar → fjärdingar → byar → gårdar, eller kompanier → rotar. " +
      "Utan sökväg visas toppnivån. Ange sökvägen som visas i resultatet för att gå djupare.",
    inputSchema: {
      sokvag: z.string().optional().describe("Mappens sökväg, t.ex. 'Dalarna/2 Leksands kommun/Leksands socken'"),
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ sokvag }) => {
    const db = await getDb();
    const r = db.listFolder(sokvag);
    if (!r.exists) return text(`Mappen "${sokvag}" finns inte. Börja från toppen genom att anropa bladdra utan sökväg.`);
    const lines = [`Mapp: ${r.folder || "(toppnivå)"}`];
    if (r.folders.length) {
      lines.push("\nUndermappar (antal dokument):");
      r.folders.forEach((f) => lines.push(`- ${f.path}  (${f.count})`));
    }
    if (r.files.length) {
      lines.push(`\nDokument (${r.files.length}):`);
      r.files.slice(0, 300).forEach((d) => lines.push(`- ${d.title}  (id: ${d.id}, ${d.pageCount} s.)`));
      if (r.files.length > 300) lines.push(`… och ${r.files.length - 300} till. Använd hitta_dokument för att söka bland dem.`);
    }
    return text(lines.join("\n"));
  },
);

// ---------------------------------------------------------------- om_databanken
server.registerTool(
  "om_databanken",
  {
    title: "Om Databanken: guide och förkortningar",
    description:
      "Förklarar Databankens innehåll, mappstruktur, numreringssystem (arbetsnummer, generationer 1.1.1), " +
      "förkortningar (HL, RB, DPH, VK), mantalsspecifikationer och registerkoder (PJs, KeAd). Anropa vid osäkerhet om hur texten ska tolkas.",
    inputSchema: {},
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async () => {
    const db = await getDb();
    const ref = (title) => {
      const d = db.docs.find((x) => x.title === title);
      return d ? `- ${d.title}: id ${d.id}` : null;
    };
    const refs = ["Förord", "Innehåll", "Historik", "Källförteckning", "Digitaliseringstabell", "Uppdatering", "Mantalslängderna", "Inledning wreg", "rotetabell RB", "händelseförloppet"]
      .map(ref)
      .filter(Boolean);
    return text(
      `${GUIDE}\n\n## Originaldokument om Databanken (läs med las_dokument)\n${refs.join("\n")}\n\n` +
        `Datafil byggd ${db.meta.built}: ${db.docs.length} dokument, ${db.pageCount} sidor.`,
    );
  },
);

// ---------------------------------------------------------------- oppna_original
server.registerTool(
  "oppna_original",
  {
    title: "Öppna original-PDF",
    description:
      "Öppnar originalfilen (PDF) för ett dokument i datorns PDF-läsare, så att användaren kan se originalet med layout och bilder (t.ex. bomärken). " +
      "Fungerar bara om användaren har angett mappen med den nedladdade Databanken i anslutningens inställningar.",
    inputSchema: {
      dokument: z.string().describe("Dokumentets namn (t.ex. 'Västberg L 1'), id eller sökväg"),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
  },
  async ({ dokument }) => {
    const db = await getDb();
    const r = db.resolve(dokument);
    if (r.error) return text(r.error);
    if (r.ambiguous) return text(`Flera dokument heter "${dokument}". Ange id:\n` + r.ambiguous.map((d) => "- " + docLine(d)).join("\n"));
    const d = r.doc;
    if (!PDF_DIR) {
      return text(
        `Originalmappen är inte inställd. Filen heter "${d.path}" i den nedladdade Databanken från Riksarkivet. ` +
          "Användaren kan ange mappen under Inställningar → Anslutningar → Långbergs Dalarna Databank för att kunna öppna PDF:er direkt. Zip-filen med original-PDF:erna laddas ner från https://sok.riksarkivet.se/data-api/nedladdningsbara-datamangder/transkriberat-arkivmaterial-for-slaktforskning-i-dalarna",
      );
    }
    const full = path.join(PDF_DIR, ...d.path.split("/"));
    const nfd = path.join(PDF_DIR, ...d.path.normalize("NFD").split("/"));
    const file = existsSync(full) ? full : existsSync(nfd) ? nfd : null;
    if (!file) return text(`Hittade inte filen ${full}. Kontrollera att mappen i inställningarna är Databankens rotmapp (den som innehåller "Dalarna" och "Innehåll.pdf").`);
    const [cmd, args] =
      process.platform === "darwin" ? ["open", [file]] : process.platform === "win32" ? ["explorer.exe", [file]] : ["xdg-open", [file]];
    try {
      const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
      child.on("error", () => {});
      child.unref();
    } catch (e) {
      return text(`Kunde inte öppna filen: ${e.message}. Sökväg: ${file}`);
    }
    return text(`Öppnade ${d.title} (${file}).`);
  },
);

// ---------------------------------------------------------------- prompter (mallar i Claude-menyn)
server.registerPrompt(
  "undersok_person",
  {
    title: "Undersök en person",
    description: "Sök upp allt Databanken har om en person och sammanställ en levnadsbeskrivning med källor.",
    argsSchema: {
      namn: z.string().describe("Personens namn, t.ex. 'Lars Persson'"),
      plats_eller_tid: z.string().optional().describe("By, socken eller ungefärliga år, t.ex. 'Västberg, Leksand, född 1629'"),
    },
  },
  ({ namn, plats_eller_tid }) => ({
    messages: [{
      role: "user",
      content: {
        type: "text",
        text:
          `Undersök ${namn}${plats_eller_tid ? ` (${plats_eller_tid})` : ""} i Databanken. Sök med flera stavningsvarianter, ` +
          "läs de relevanta dokumenten i sin helhet och sammanställ: födelse, giftermål, barn, föräldrar, gårdar/hushåll, " +
          "flyttningar, militärtjänst och död. Ange källa (dokumentnamn och sida, t.ex. 'Västberg L 1, s. 3') för varje uppgift och markera tydligt osäkra identifieringar. " +
          "Avsluta med förslag på originalkällor att kontrollera.",
      },
    }],
  }),
);

server.registerPrompt(
  "gardens_historia",
  {
    title: "Tidslinje för en gård",
    description: "Läs alla dokument för en gård och gör en tidslinje över ägare, hushåll och generationer.",
    argsSchema: {
      gard: z.string().describe("Gård eller by, t.ex. 'Västberg L 1' eller 'Tällberg'"),
    },
  },
  ({ gard }) => ({
    messages: [{
      role: "user",
      content: {
        type: "text",
        text:
          `Gör en tidslinje för ${gard}. Hitta dokumenten med hitta_dokument, läs dem helt med las_dokument och ` +
          "beskriv i årtalsordning vilka som bodde och brukade gården, hur den gick i arv (generationsnumren 1 → 1.1 → 1.11), " +
          "giftermål, in- och utflyttningar och andra händelser. Avsluta med ett släktträd i textform. Ange källa (dokumentnamn och sida, t.ex. 'Västberg L 1, s. 3') för varje uppgift.",
      },
    }],
  }),
);

server.registerPrompt(
  "soldat",
  {
    title: "Soldat eller rote vid Dalregementet",
    description: "Ta fram en rotes eller soldats historia vid Dalregementet.",
    argsSchema: {
      namn_eller_rote: z.string().describe("Soldatnamn eller rote, t.ex. 'Hielte', 'rote 82 Skamper', 'Erich Olufsson'"),
    },
  },
  ({ namn_eller_rote }) => ({
    messages: [{
      role: "user",
      content: {
        type: "text",
        text:
          `Ta fram historien om ${namn_eller_rote} vid Dalregementet. Sök i Databanken, läs rotens och soldatens dokument, ` +
          "och redovisa soldaterna i roten i tidsordning, rotebönderna, mönstringar, fälttåg (t.ex. 1700–1709), fångenskap och död. " +
          "Koppla gärna till de gårdar soldaterna kom från. Ange källa (dokumentnamn och sida, t.ex. 'Västberg L 1, s. 3') för varje uppgift.",
      },
    }],
  }),
);

// ---------------------------------------------------------------- start
const transport = new StdioServerTransport();
await server.connect(transport);
console.error(`[databank] MCP-server v${VERSION} startad (data: ${DATA_FILE})`);
