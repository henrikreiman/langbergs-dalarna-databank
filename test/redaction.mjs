// Kontrollerar att den paketerade texten inte innehåller moderna personuppgifter.
// Kör: node test/redaction.mjs [datamapp]   (standard: data/, byggs med npm run index)
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Databank } from "../src/search.js";
import { REMOVED_PERSON, CUTOFF } from "../src/redact.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const db = new Databank(process.argv[2] || path.join(root, "data"));

const BIRTH = /\b(?:f\.|född|föddes)\D{0,25}?(1[6-9]\d\d|20\d\d)\b/gu;
const PNR = /\b(?:19|20)?\d{6}[-+]\d{4}\b/g;
const PHONE = /(?<![\d])0\d{1,3}[ \t]?[-–][ \t]?\d{2,3}(?:[ \t]?\d{2,3}){1,3}(?!\d)/g;
const WHITELIST = /John Långberg|Ragnar Boman/;

const problems = [];
let markers = 0;
for (let pi = 0; pi < db.pageCount; pi++) {
  const raw = db.pageText(pi);
  markers += raw.split(REMOVED_PERSON).length - 1;
  const text = raw.split(REMOVED_PERSON).join("[X]");
  const where = () => `${db.docOfPage(pi).title} (${db.docOfPage(pi).id}), sida ${pi - db.docOfPage(pi).firstPage + 1}`;
  for (const m of text.matchAll(BIRTH)) {
    if (Number(m[1]) < CUTOFF) continue;
    const line = text.slice(text.lastIndexOf("\n", m.index) + 1, text.indexOf("\n", m.index) >>> 0);
    if (WHITELIST.test(line)) continue;
    problems.push(`modernt födelseår: ${where()}`);
  }
  for (const _ of text.matchAll(PNR)) problems.push(`personnummer: ${where()}`);
  for (const _ of text.matchAll(PHONE)) problems.push(`telefonnummer: ${where()}`);
}

console.log(`Maskeringstest: ${db.pageCount} sidor kontrollerade, ${markers} borttagna personposter.`);
if (markers === 0) problems.push("inga borttagna personposter alls: har maskeringen körts?");
if (problems.length) {
  console.log(`FEL: ${problems.length} kvarvarande personuppgifter:`);
  problems.slice(0, 30).forEach((p) => console.log("  " + p));
  process.exit(1);
}
console.log("Maskeringstest OK");

// Permanenta id:n: samma sökväg ger alltid samma id, och alla id:n är unika
import { stableId } from "../src/search.js";
const ids = new Set(db.docs.map((d) => d.id));
if (ids.size !== db.docs.length) { console.log("FEL: id-krock"); process.exit(1); }
const bad = db.docs.filter((d) => d.id !== stableId(d.path));
if (bad.length) { console.log(`FEL: ${bad.length} dokument har id som inte motsvarar sökvägen`); process.exit(1); }
const v = db.docs.find((d) => d.title === "Västberg L 1");
console.log(`Id-test OK: ${ids.size} unika permanenta id:n (t.ex. Västberg L 1 = ${v.id})`);

// Gatuadresser: maskeras även när de bryts över en rad, men historiska gårdslägen (bara årtal före 1900) behålls
import { redactPage, REMOVED_ADDRESS } from "../src/redact.js";
const addrCases = [
  ["c/o Någon, Exempelgatan\n12, Uppsala", false],
  ["c/o Någon, Exempelgatan 12, Uppsala", false],
  ["Flyttade 1965 till Exempelvägen 3", false],
  ["flyttade (HL 1701) till Vikarbyn Ovangatan\n5A. Hustru född 1638", true],
  ["Hon flyttade 1890 till Stockholm, Exempelgatan 71.", true],
];
for (const [input, keep] of addrCases) {
  const out = redactPage(input).text;
  if (keep !== !out.includes(REMOVED_ADDRESS)) {
    console.log(`FEL: adressmaskering för ${JSON.stringify(input)} gav ${JSON.stringify(out)}`);
    process.exit(1);
  }
}
console.log(`Adresstest OK: ${addrCases.length} fall`);
