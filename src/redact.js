// Maskering av moderna personuppgifter innan texten paketeras.
//
// Databanken handlar om 1600–1800-talen, men vissa filer (främst "supplement") innehåller även
// uppgifter om personer födda på 1900-talet som kan vara i livet, samt telefonnummer, adresser
// och ett personnummer. De tas bort här, deterministiskt och med en rapport över varje ändring.
//
// Regler:
//  1. En post (rad som börjar med "Son:", "Dotter:", "Hustru:", ett hushållsnummer eller ett namn,
//     plus dess fortsättningsrader) där personens EGET födelseår är >= CUTOFF tas bort helt.
//  2. I äldre personers poster tas meningar bort som nämner någon född >= CUTOFF.
//  3. Poster i samma hushåll som en borttagen post och som bara innehåller årtal >= CUTOFF
//     (t.ex. "Hushållet flyttade 1965 ... med adress ...") tas också bort.
//  4. Telefonnummer, personnummer, postnummer och gatuadresser maskeras överallt (även när adressen
//     bryts över en rad), utom adresser på rader där alla årtal är före 1900 (historiska gårdslägen).
//  Undantag: Databankens upphovsmän John Långberg och Ragnar Boman (egna publicerade uppgifter).
//  Undantaget gäller bara deras egna födelseuppgifter, inte andra personer i samma post.

export const CUTOFF = 1920;
export const REMOVED_PERSON = "[Uppgift om person född 1920 eller senare borttagen]";
export const REMOVED_NUMBER = "[nummer borttaget]";
export const REMOVED_ADDRESS = "[adress borttagen]";

// Födelseuppgift: "född 1925", "född den 3 mars 1925", "född 12.3.1925", "född 3/4 1925",
// "f. 1925", "f 1925", "föddes o. 1925", "född Andersson 15 januari (aftonen) 1966".
// Första årtalet inom 30 tecken efter ordet räknas som födelseår. Det kan ibland vara ett
// giftermåls- eller flyttår, men då tas hellre för mycket än för lite bort. Gruppen är året.
const BIRTH_RE =
  /(?<!\p{L})(?:född[a-zåäö]*|f\.|f(?=\s+(?:1[6-9]|20)\d\d\b))[\s\S]{0,30}?\b(1[6-9]\d\d|20\d\d)\b/gu;
const YEAR_RE = /\b(1[5-9]\d\d|20\d\d)\b/g;
const PNR_RE = /\b(?:19|20)?\d{6}[-+]\d{4}\b/g;
const PHONE_RE = /(?<![\d])0\d{1,3}[ \t]?[-–][ \t]?\d{2,3}(?:[ \t]?\d{2,3}){1,3}(?!\d)/g;
const CITIES =
  "Uppsala|Gävle|Leksand|Borlänge|Stockholm|Falun|Mora|Rättvik|Gagnef|Djurås|Mockfjärd|Insjön|Siljansnäs|Tällberg|Vikarbyn|Ludvika|Avesta|Hedemora|Västerås|Göteborg|Malmö|Orsa|Säter|Smedjebacken|Huddinge|Solna|Sundbyberg|Nacka|Täby|Lidingö";
// Postnummer: "754 26 UPPSALA", "75651 Uppsala" (känd ort) eller ", 75100 Uddevalla" (efter komma, dvs. i en adress)
const POSTAL_RE = new RegExp(
  `(?<!\\d)(?:\\d{3}[ \\t]\\d{2}[ \\t]+(?:[A-ZÅÄÖ]{3,}|[A-ZÅÄÖ][a-zåäö]{2,})|\\d{5}[ \\t]+(?:${CITIES}|${CITIES.toUpperCase()}))\\b|(?<=,[ \\t]*)\\d{5}[ \\t]+[A-ZÅÄÖ][a-zåäö]{2,}\\b`,
  "gu",
);
const STREET_RE = /\b\p{Lu}[\p{L}]*(?:\s\p{Lu}[\p{L}]*)?\s?(?:väg|vägen|gatan|gata|gränd|torget|torg|backe|backen|stigen|allé|plan|stråket)\s+\d+(?:\s?[A-Za-z]\b)?/gu;
const WHITELIST_RE = /John Långberg|Ragnar Boman/;
const WHITELIST_ALL_RE = /John Långberg|Ragnar Boman/g;

// En ny post börjar med: hushållsnummer "1.11 |", en roll "Son:" / "(måg):", "***", "Hushållet",
// eller ett namn följt av komma och "född".
const ENTRY_START_RE =
  /^(?:\*{3}|Hushållet\b|Mantalsspecifikation|\d[\w.*-]*\s*\|\s*|(?!Anm:)\(?[\p{L}][\p{L} ]{0,25}\)?:\s|\p{Lu}[\p{L}-]+(?:\s+[\p{Lu}][\p{L}-]+)+,\s+(?:född|f\.))/u;

function years(s) {
  return [...s.matchAll(YEAR_RE)].map((m) => Number(m[1]));
}

/**
 * Är födelseuppgiften vid `index` upphovsmannens egen? Bara om namnet står strax före
 * (högst 40 tecken, utan meningsgräns emellan), t.ex. "John Långberg, Leksand, född 1928".
 * Andra personer i samma post eller mening (barn, makar) omfattas inte av undantaget.
 */
function isAuthorBirth(s, index) {
  const before = s.slice(Math.max(0, index - 120), index);
  const last = [...before.matchAll(WHITELIST_ALL_RE)].pop();
  if (!last) return false;
  const between = before.slice(last.index + last[0].length);
  return between.length <= 40 && !/[.;!?]\s|\n/.test(between);
}

/** Första födelseuppgiften i posten (personens egen), eller null. Upphovsmännens räknas inte. */
function ownBirthYear(entry) {
  BIRTH_RE.lastIndex = 0;
  const m = BIRTH_RE.exec(entry);
  if (!m || isAuthorBirth(entry, m.index)) return null;
  return Number(m[1]);
}

function hasModernBirth(s) {
  BIRTH_RE.lastIndex = 0; // matchAll utgår från regexens lastIndex
  for (const m of s.matchAll(BIRTH_RE)) if (Number(m[1]) >= CUTOFF && !isAuthorBirth(s, m.index)) return true;
  return false;
}

/** Delar `s` med en regex vars enda grupp är avgränsaren. Ger delarna och avgränsarna mellan dem. */
function splitKeep(s, re) {
  const all = s.split(re);
  return { parts: all.filter((_, i) => i % 2 === 0), seps: all.filter((_, i) => i % 2 === 1) };
}

/** Delar en sida i poster (grupper av rader) och poster i hushåll (avgränsade av ***). */
function splitEntries(lines) {
  const entries = [];
  let cur = null;
  let household = 0;
  for (const line of lines) {
    if (/^\*{3}/.test(line)) household++;
    if (!cur || ENTRY_START_RE.test(line)) {
      cur = { lines: [line], household };
      entries.push(cur);
    } else cur.lines.push(line);
  }
  return entries;
}

/**
 * Maskerar en sida. Returnerar ny text och en lista med händelser { type, preview }.
 */
export function redactPage(text) {
  const events = [];
  const entries = splitEntries(text.split("\n"));

  // 1–2: moderna personer
  const removedHouseholds = new Set();
  for (const e of entries) {
    const joined = e.lines.join("\n");
    if (!hasModernBirth(joined)) continue;
    const own = ownBirthYear(joined);
    if (own !== null && own >= CUTOFF) {
      events.push({ type: "person", preview: joined.slice(0, 70) });
      e.removed = true;
      removedHouseholds.add(e.household);
    } else {
      // Äldre person som nämner någon modern: ta bort just de meningarna
      // Avgränsarna (blanksteg eller radbrytning) sparas, så att raderna behåller sin form.
      const { parts: kept, seps } = splitKeep(joined, /(?<=[.!?])(\s+)(?=\p{Lu}|Anm:)/u);
      for (let i = 1; i < kept.length; i++) {
        if (hasModernBirth(kept[i])) {
          events.push({ type: "person (i mening)", preview: kept[i].slice(0, 70) });
          kept[i] = REMOVED_PERSON;
        }
      }
      // Första meningen (personens egen) nämner någon modern: behåll satsdelarna före den
      // och ta bort resten av meningen, så att även den moderna personens namn och
      // övriga uppgifter (giftermål, bostad) försvinner, inte bara födelseåret.
      if (hasModernBirth(kept[0])) {
        events.push({ type: "person (i mening)", preview: kept[0].slice(0, 70) });
        const c = splitKeep(kept[0], /(?<=[,;])(\s+)/);
        const k = Math.max(c.parts.findIndex((p) => hasModernBirth(p)), 0);
        kept[0] = c.parts.slice(0, k).map((p, i) => p + c.seps[i]).join("") + REMOVED_PERSON;
      }
      e.lines = kept.map((s, i) => s + (seps[i] ?? "")).join("").split("\n");
    }
  }
  // 3: hushållsrader som bara rör moderna år
  for (const e of entries) {
    if (e.removed || !removedHouseholds.has(e.household)) continue;
    const joined = e.lines.join("\n");
    if (/^\*{3}/.test(joined) || WHITELIST_RE.test(joined)) continue;
    const ys = years(joined);
    if (ys.length && ys.every((y) => y >= CUTOFF)) {
      events.push({ type: "hushåll (moderna år)", preview: joined.slice(0, 70) });
      e.removed = true;
    }
  }
  // Sätt ihop, slå ihop flera borttagna poster i rad till en markering
  const out = [];
  for (const e of entries) {
    if (e.removed) {
      if (out[out.length - 1] !== REMOVED_PERSON) out.push(REMOVED_PERSON);
    } else out.push(...e.lines);
  }
  let result = out.join("\n");

  // 4: nummer och adresser
  result = result.replace(PNR_RE, (m) => (events.push({ type: "personnummer", preview: m.replace(/\d/g, "#") }), REMOVED_NUMBER));
  result = result.replace(PHONE_RE, (m) => (events.push({ type: "telefonnummer", preview: m.replace(/\d/g, "#") }), REMOVED_NUMBER));
  result = result.replace(POSTAL_RE, (m) => (events.push({ type: "postnummer", preview: m.replace(/\d/g, "#") }), REMOVED_ADDRESS));
  // Hela texten på en gång, så att även adresser som bryts över en rad ("Bellmansgatan\n76") fångas.
  // Historiska gårdslägen behålls: alla årtal på de rader som adressen står på är före 1900.
  result = result.replace(STREET_RE, (m, offset, str) => {
    const start = str.lastIndexOf("\n", offset) + 1;
    const nl = str.indexOf("\n", offset + m.length);
    const ys = years(str.slice(start, nl === -1 ? str.length : nl));
    if (ys.length > 0 && ys.every((y) => y < 1900)) return m;
    events.push({ type: "gatuadress", preview: m.replace(/\d/g, "#") });
    return REMOVED_ADDRESS;
  });

  return { text: result, events };
}
