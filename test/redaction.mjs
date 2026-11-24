// Kontrollerar att den paketerade texten inte innehåller moderna personuppgifter.
// Kör: node test/redaction.mjs [datamapp]   (standard: data/, byggs med npm run index)
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Databank } from "../src/search.js";
import { REMOVED_PERSON, CUTOFF } from "../src/redact.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const db = new Databank(process.argv[2] || path.join(root, "data"));

// Även "född 6 oktober 1940", "född 12.3.1934" och radbrutna datum: första årtalet inom 30 tecken efter ordet.
const BIRTH = /(?<!\p{L})(?:f\.|född|föddes)[\s\S]{0,30}?\b(1[6-9]\d\d|20\d\d)\b/gu;
const PNR = /\b(?:19|20)?\d{6}[-+]\d{4}\b/g;
const PHONE = /(?<![\d])0\d{1,3}[ \t]?[-–][ \t]?\d{2,3}(?:[ \t]?\d{2,3}){1,3}(?!\d)/g;
const WHITELIST = /John Långberg|Ragnar Boman/g;

const problems = [];
let markers = 0;
for (let pi = 0; pi < db.pageCount; pi++) {
  const raw = db.pageText(pi);
  markers += raw.split(REMOVED_PERSON).length - 1;
  const text = raw.split(REMOVED_PERSON).join("[X]");
  const where = () => `${db.docOfPage(pi).title} (${db.docOfPage(pi).id}), sida ${pi - db.docOfPage(pi).firstPage + 1}`;
  for (const m of text.matchAll(BIRTH)) {
    if (Number(m[1]) < CUTOFF) continue;
    // Undantag bara för upphovsmännens egna uppgifter: namnet högst 40 tecken före, utan meningsgräns
    const before = text.slice(Math.max(0, m.index - 120), m.index);
    const author = [...before.matchAll(WHITELIST)].pop();
    if (author) {
      const between = before.slice(author.index + author[0].length);
      if (between.length <= 40 && !/[.;!?]\s|\n/.test(between)) continue;
    }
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

// Personer: förkortade födelseuppgifter, undantaget för upphovsmännen och namn i första meningen.
// [indata, text som ska finnas kvar, text som ska vara borta]
const personCases = [
  ["Son: Erik Persson, f. 1931 i Leksand, gift 1958.", null, "Erik Persson"],
  ["Dotter: Anna, född 12.3.1934 i Gagnef.", null, "Anna"],
  ["Son: Olof, f 1927, bonde.", null, "Olof"],
  ["John Långberg, Leksand, född 1928, sammanställde Databanken.", "John Långberg, Leksand, född 1928", null],
  ["John Långberg, född 1928. Hans dotter Karin Exempel född 1955 bor i Falun.", "John Långberg, född 1928", "Karin Exempel"],
  ["Per Olsson, född 1890, bonde; son Erik Exempel född 1925, gift 1952 med Karin Svensson.", "Per Olsson, född 1890", "Erik Exempel"],
  ["Per Olsson, född 1890, bonde; son Erik Exempel född 1925, gift 1952 med Karin Svensson.", null, "Karin Svensson"],
  ["Son: Lars, f. 1692, soldat.", "Lars, f. 1692", null],
];
for (const [input, keep, gone] of personCases) {
  const out = redactPage(input).text;
  if ((keep && !out.includes(keep)) || (gone && out.includes(gone))) {
    console.log(`FEL: personmaskering för ${JSON.stringify(input)} gav ${JSON.stringify(out)}`);
    process.exit(1);
  }
}
console.log(`Persontest OK: ${personCases.length} fall`);

// Radbrytningar mellan meningar ska finnas kvar när en mening tas bort
const nl = redactPage("Per Olsson, född 1890, bonde.\nHan flyttade 1912 till Tibble.\nDottern Anna Exempel född 1931 bor i Falun.").text;
if (nl !== `Per Olsson, född 1890, bonde.\nHan flyttade 1912 till Tibble.\n${REMOVED_PERSON}`) {
  console.log(`FEL: radbrytningar försvann vid meningsmaskering: ${JSON.stringify(nl)}`);
  process.exit(1);
}
console.log("Radbrytningstest OK");
