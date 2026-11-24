// Sökmotor för Databanken. Ingen extern databas.
//
// Data ligger i ett kompakt format som byggs i förväg (buildCompact):
//   text.bin   all sidtext som UTF-8 (läses som en Buffer, utanför JavaScript-heapen)
//   index.bin  inverterat index som täta tal-arrayer (nyckel -> sidor + antal förekomster)
//   meta.json  dokumentlista, sidgränser och indexnycklar
// Det håller minnet litet (ca 60–80 MB) och gör att servern startar på ett ögonblick och
// förblir snabb även när datorn har ont om minne och har swappat ut processen.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import path from "node:path";
import { redactPage } from "./redact.js";

const INDEX_MAGIC = 0x44424e4b; // "DBNK"
const INDEX_VERSION = 1;
// Max antal sidor som poängsätts i detalj; övriga sorteras bort med en snabb förrankning.
const MAX_DETAILED = 1500;

const TOKEN_RE = /[\p{L}\p{N}]+/gu;

/** Vanlig gemen form (för "exakt stavning"). */
export function foldExact(word) {
  return word.normalize("NFC").toLowerCase();
}

const fuzzyCache = new Map();
/**
 * Fonetisk nyckel som slår ihop äldre svenska stavningsvarianter, t.ex.
 * Pehr/Per/Pär/Peer, Erich/Erik/Ärik, Mattz/Mats/Matts, Oluf/Olof/Oloff/Olov,
 * Jöns/Jons, Bängdt/Bengt, Kierstin/Kerstin, Brijta/Brita, Wästberg/Västberg.
 */
export function foldFuzzy(word) {
  const hit = fuzzyCache.get(word);
  if (hit !== undefined) return hit;
  if (fuzzyCache.size > 100000) fuzzyCache.clear(); // håll minnet i schack
  let s = word.normalize("NFC").toLowerCase();
  if (/^\d+$/.test(s)) {
    fuzzyCache.set(word, s);
    return s;
  }
  s = s
    .replace(/iö/g, "jö")
    .replace(/å/g, "o")
    .replace(/[äæ]/g, "e")
    .replace(/[öø]/g, "o")
    .replace(/ü/g, "y")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ph/g, "f")
    .replace(/w/g, "v")
    .replace(/q/g, "k")
    .replace(/x/g, "ks")
    .replace(/ch/g, "k")
    .replace(/ck/g, "k")
    .replace(/c/g, "k")
    .replace(/tz/g, "ts")
    .replace(/z/g, "s")
    .replace(/dt/g, "t")
    .replace(/ij/g, "i")
    .replace(/y/g, "i")
    .replace(/ie/g, "e");
  // Tyst h (Pehr, Johan, Thomas, Erich) – behåll h i början av ordet.
  if (s.length > 1) s = s[0] + s.slice(1).replace(/h/g, "");
  s = s.replace(/f/g, "v").replace(/u/g, "o");
  s = s.replace(/(.)\1+/g, "$1"); // dubbelteckning: Mattz -> mats, Persson -> person
  fuzzyCache.set(word, s);
  return s;
}

export function tokenize(text) {
  const out = [];
  TOKEN_RE.lastIndex = 0;
  let m;
  while ((m = TOKEN_RE.exec(text)) !== null) {
    out.push({ raw: m[0], start: m.index, end: m.index + m[0].length });
  }
  return out;
}

/** Tolkar en sökfråga: ord, "fraser inom citattecken" och prefix* */
export function parseQuery(q) {
  const terms = [];
  const re = /"([^"]+)"|(\S+)/g;
  let m;
  while ((m = re.exec(q)) !== null) {
    if (m[1]) {
      const words = tokenize(m[1]).map((t) => t.raw);
      if (words.length === 1) terms.push({ words, prefix: false, phrase: false });
      else if (words.length > 1) terms.push({ words, prefix: false, phrase: true });
    } else {
      const prefix = m[2].endsWith("*");
      const words = tokenize(m[2]).map((t) => t.raw);
      // "1.11" eller "Västberg-1" ger flera ord -> behandla som fras
      if (words.length === 1) terms.push({ words, prefix, phrase: false });
      else if (words.length > 1) terms.push({ words, prefix: false, phrase: true });
    }
  }
  return terms;
}

/**
 * Permanent dokument-id, räknat ur filens sökväg (t.ex. "d3f9a2c1b"). Samma fil får alltid samma id,
 * även när andra filer läggs till eller tas bort i en ny version av Databanken. Byter en fil namn
 * eller mapp får den ett nytt id.
 */
export function stableId(docPath) {
  return "d" + createHash("sha1").update(docPath.normalize("NFC")).digest("hex").slice(0, 8);
}

/** Fogar ihop ord som avstavats vid radslut ("full-\nmakt" -> "fullmakt"). */
function joinHyphenated(text) {
  return text.replace(/(\p{Ll}{2,})-\n(\p{Ll}{2,})/gu, "$1$2");
}

/**
 * Bygger det kompakta formatet (text.bin, index.bin, meta.json) från databank.json.gz
 * (utdata från build/extract.py). Körs av scripts/pack.mjs och `npm run index`.
 * På vägen: avstavade ord fogas ihop, identiska dubblettfiler hoppas över och moderna
 * personuppgifter maskeras (src/redact.js). Om reportPath anges skrivs en granskningsrapport.
 */
export function buildCompact(srcGz, outDir, { reportPath } = {}) {
  const bundle = JSON.parse(gunzipSync(readFileSync(srcGz)).toString("utf8"));
  const docs = [];
  const pageStart = [0];
  const pageDoc = [];
  const chunks = [];
  const post = new Map(); // nyckel -> [sida, antal, sida, antal, ...]
  const seenText = new Map();
  const skipped = [];
  const redactions = [];
  const ids = new Map();
  let offset = 0;
  let pi = 0;
  for (const d of bundle.docs) {
    const raw = d.pages.map(joinHyphenated);
    const hash = createHash("sha1").update(raw.join("\f").replace(/\s+/g, " ")).digest("hex");
    if (raw.join("").trim().length >= 50 && seenText.has(hash)) {
      skipped.push({ path: d.path, sameAs: seenText.get(hash) });
      continue;
    }
    seenText.set(hash, d.path);
    const id = stableId(d.path);
    if (ids.has(id)) throw new Error(`Id-krock: ${id} för ${d.path} och ${ids.get(id)}. Öka längden i stableId().`);
    ids.set(id, d.path);
    const pagesText = raw.map((t, p) => {
      const r = redactPage(t);
      for (const e of r.events) redactions.push({ path: d.path, title: d.title, id, page: p + 1, ...e });
      return r.text;
    });
    const di = docs.length;
    docs.push({ id, path: d.path, title: d.title, crumbs: d.crumbs, firstPage: pi, pageCount: pagesText.length });
    for (const text of pagesText) {
      const b = Buffer.from(text, "utf8");
      chunks.push(b);
      offset += b.length;
      pageStart.push(offset);
      pageDoc.push(di);
      const tf = new Map();
      TOKEN_RE.lastIndex = 0;
      let m;
      while ((m = TOKEN_RE.exec(text)) !== null) {
        const k = foldFuzzy(m[0]);
        tf.set(k, (tf.get(k) || 0) + 1);
      }
      for (const [k, c] of tf) {
        let a = post.get(k);
        if (!a) post.set(k, (a = []));
        a.push(pi, Math.min(c, 65535));
      }
      pi++;
    }
  }
  if (reportPath) writeReport(reportPath, { built: bundle.built, redactions, skipped });
  const keys = [...post.keys()].sort();
  let total = 0;
  for (const k of keys) total += post.get(k).length / 2;
  const offsets = new Int32Array(keys.length + 1);
  const pages = new Int32Array(total);
  const tfs = new Uint16Array(total + (total % 2)); // jämn längd för 4-byte-justering
  let j = 0;
  keys.forEach((k, ki) => {
    offsets[ki] = j;
    const a = post.get(k);
    for (let x = 0; x < a.length; x += 2) {
      pages[j] = a[x];
      tfs[j] = a[x + 1];
      j++;
    }
  });
  offsets[keys.length] = j;
  const header = new Int32Array([INDEX_MAGIC, INDEX_VERSION, keys.length, total]);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(path.join(outDir, "text.bin"), Buffer.concat(chunks));
  writeFileSync(
    path.join(outDir, "index.bin"),
    Buffer.concat([header, offsets, pages, tfs].map((t) => Buffer.from(t.buffer, t.byteOffset, t.byteLength))),
  );
  writeFileSync(
    path.join(outDir, "meta.json"),
    JSON.stringify({ name: bundle.name, built: bundle.built, license: bundle.license, docs, pageStart, pageDoc, keys }),
  );
  return { docs: docs.length, pages: pi, keys: keys.length, postings: total, textBytes: offset, redactions: redactions.length, skipped: skipped.length };
}

/** Granskningsrapport över maskeringar. Innehåller var något tagits bort, inte själva uppgifterna. */
function writeReport(file, { built, redactions, skipped }) {
  const coll = new Intl.Collator("sv", { numeric: true });
  const byType = new Map();
  for (const r of redactions) byType.set(r.type, (byType.get(r.type) || 0) + 1);
  const group = (filter) => {
    const m = new Map();
    for (const r of redactions.filter(filter)) {
      const g = m.get(r.path) || { title: r.title, id: r.id, path: r.path, pages: new Set(), types: new Map() };
      g.pages.add(r.page);
      g.types.set(r.type, (g.types.get(r.type) || 0) + 1);
      m.set(r.path, g);
    }
    return [...m.values()].sort((a, b) => coll.compare(a.path, b.path));
  };
  const row = (g) =>
    `| ${g.title} | ${g.id} | ${[...g.pages].sort((a, b) => a - b).join(", ")} | ${[...g.types].map(([t, n]) => `${t} ×${n}`).join(", ")} | ${g.path.split("/").slice(0, -1).join(" / ")} |`;
  const contact = group((r) => !r.type.startsWith("person") && !r.type.startsWith("hushåll"));
  const persons = group((r) => r.type.startsWith("person") || r.type.startsWith("hushåll"));
  const head = "| Dokument | Id | Sida | Vad som togs bort | Mapp |\n|---|---|---|---|---|";
  // Sammanfattningen (bara antal) committas. Detaljerna pekar ut exakt var moderna
  // personuppgifter finns i originalen och skrivs därför till en lokal fil som står i .gitignore.
  const detailsFile = file.replace(/\.md$/, "") + "-detaljer.md";
  const detailsName = path.basename(detailsFile);
  const summary = [
    "# Granskningsrapport: maskerade personuppgifter",
    "",
    `Genererad automatiskt av \`buildCompact\` (data från ${built}). Rapporten visar bara *hur mycket* som har tagits bort.`,
    `Var i dokumenten något togs bort står i \`granskning/${detailsName}\`, som bara skrivs lokalt och aldrig publiceras, eftersom den pekar ut var moderna personuppgifter finns i originalen.`,
    "Kör om `npm run index` för att återskapa båda filerna.",
    "",
    "Regler (se `src/redact.js`): personer födda 1920 eller senare tas bort, telefonnummer, personnummer, postnummer och moderna gatuadresser maskeras.",
    "Undantag: upphovsmännen John Långberg och Ragnar Boman.",
    "",
    "## Sammanfattning",
    "",
    ...[...byType].map(([t, n]) => `- ${t}: ${n}`),
    `- dokument med kontaktuppgifter: ${contact.length}`,
    `- dokument med personer födda 1920 eller senare: ${persons.length}`,
    `- överhoppade dubbletter: ${skipped.length}`,
    "",
    `## Överhoppade dubbletter (${skipped.length})`,
    "",
    ...skipped.map((s) => `- ${s.path} (identisk med ${s.sameAs})`),
    "",
  ];
  const details = [
    "# Granskningsrapport, detaljer: var personuppgifter har maskerats",
    "",
    "**Lokal fil, publiceras inte** (står i `.gitignore`). Den visar *var* uppgifter har tagits bort, inte själva uppgifterna,",
    "men pekar ut exakt var i Riksarkivets original moderna personuppgifter finns. Dela den inte.",
    `Genererad automatiskt av \`buildCompact\` (data från ${built}).`,
    "",
    `## Telefonnummer, personnummer och adresser (${contact.length} dokument)`,
    "",
    head,
    ...contact.map(row),
    "",
    `## Personer födda 1920 eller senare (${persons.length} dokument)`,
    "",
    head,
    ...persons.map(row),
    "",
  ];
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, summary.join("\n"));
  writeFileSync(detailsFile, details.join("\n"));
}

export class Databank {
  /** @param dir mapp med text.bin, index.bin och meta.json */
  constructor(dir) {
    const t0 = Date.now();
    const meta = JSON.parse(readFileSync(path.join(dir, "meta.json"), "utf8"));
    this.meta = { name: meta.name, built: meta.built, license: meta.license };
    this.text = readFileSync(path.join(dir, "text.bin"));
    this.pageStart = Int32Array.from(meta.pageStart);
    this.pageDoc = Int32Array.from(meta.pageDoc);
    this.pageCount = this.pageDoc.length;

    const buf = readFileSync(path.join(dir, "index.bin"));
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength); // 4-byte-justerad kopia
    const header = new Int32Array(ab, 0, 4);
    if (header[0] !== INDEX_MAGIC || header[1] !== INDEX_VERSION) throw new Error("index.bin har fel format eller version");
    const nKeys = header[2];
    const total = header[3];
    let o = 16;
    this.offsets = new Int32Array(ab, o, nKeys + 1);
    o += (nKeys + 1) * 4;
    this.postPages = new Int32Array(ab, o, total);
    o += total * 4;
    this.postTf = new Uint16Array(ab, o, total);
    this.keys = meta.keys;
    this.keyIndex = new Map(meta.keys.map((k, i) => [k, i]));

    this.docs = meta.docs;
    this.byId = new Map();
    for (const [i, d] of this.docs.entries()) {
      d.index = i;
      d.pathTokens = tokenize(d.path.replace(/\.pdf$/i, "")).map((t) => foldFuzzy(t.raw));
      d.titleKeys = new Set(tokenize(d.title).map((t) => foldFuzzy(t.raw)));
      d.pathKeys = new Set(d.pathTokens);
      this.byId.set(d.id, d);
    }
    // Dokumentnamn/sökväg -> dokument
    this.docIndex = new Map();
    for (const d of this.docs) {
      for (const k of d.pathKeys) {
        let arr = this.docIndex.get(k);
        if (!arr) this.docIndex.set(k, (arr = []));
        arr.push(d.index);
      }
    }
    this.buildMs = Date.now() - t0;
  }

  /** Text för sida pi (globalt sidindex). */
  pageText(pi) {
    return this.text.toString("utf8", this.pageStart[pi], this.pageStart[pi + 1]);
  }

  /** Text för sida p (1-baserad) i dokumentet d. */
  docPage(d, p) {
    return this.pageText(d.firstPage + p - 1);
  }

  docOfPage(pi) {
    return this.docs[this.pageDoc[pi]];
  }

  /** Sidor och antal förekomster för en indexnyckel. */
  postings(key) {
    const ki = this.keyIndex.get(key);
    if (ki === undefined) return null;
    const a = this.offsets[ki];
    const b = this.offsets[ki + 1];
    return { pages: this.postPages.subarray(a, b), tf: this.postTf.subarray(a, b) };
  }

  /** Hittar dokument via id, exakt sökväg eller exakt titel. */
  resolve(ref) {
    if (!ref) return { error: "Inget dokument angivet." };
    const r = ref.trim().normalize("NFC");
    if (this.byId.has(r)) return { doc: this.byId.get(r) };
    const low = r.toLowerCase().replace(/\.pdf$/i, "");
    const byPath = this.docs.find((d) => d.path.toLowerCase().replace(/\.pdf$/i, "") === low);
    if (byPath) return { doc: byPath };
    const byTitle = this.docs.filter((d) => d.title.toLowerCase() === low);
    if (byTitle.length === 1) return { doc: byTitle[0] };
    if (byTitle.length > 1) return { ambiguous: byTitle };
    return { error: `Hittade inget dokument som heter "${ref}". Använd hitta_dokument eller sok först för att få ett id.` };
  }

  /**
   * Områdesfilter: orden måste förekomma i följd i dokumentets sökväg. Ord med minst 4 tecken
   * får matcha början av ett ord ("Leksand" → "Leksands kommun"), kortare måste matcha exakt ("Ål").
   */
  areaMatcher(area) {
    const want = area ? tokenize(area).map((t) => foldFuzzy(t.raw)) : [];
    if (!want.length) return null;
    const eq = (w, tok) => (w.length >= 4 ? tok.startsWith(w) : tok === w);
    return (doc) => {
      const toks = doc.pathTokens;
      for (let i = 0; i + want.length <= toks.length; i++) {
        let ok = true;
        for (let j = 0; j < want.length && ok; j++) ok = eq(want[j], toks[i + j]);
        if (ok) return true;
      }
      return false;
    };
  }

  keysForTerm(word, prefix) {
    const k = foldFuzzy(word);
    if (!prefix) return [k];
    // Nycklarna är sorterade: binärsök första nyckeln som börjar med k
    let lo = 0;
    let hi = this.keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.keys[mid] < k) lo = mid + 1;
      else hi = mid;
    }
    const out = [];
    for (let i = lo; i < this.keys.length && this.keys[i].startsWith(k); i++) out.push(this.keys[i]);
    return out;
  }

  /** Map sida -> antal förekomster för ett ord (union över nycklar vid prefix). */
  pagesForWord(word, prefix) {
    const m = new Map();
    for (const k of this.keysForTerm(word, prefix)) {
      const p = this.postings(k);
      if (!p) continue;
      for (let i = 0; i < p.pages.length; i++) m.set(p.pages[i], (m.get(p.pages[i]) || 0) + p.tf[i]);
    }
    return m;
  }

  /**
   * Fritextsökning. Returnerar dokument rankade efter relevans, med bästa sida och utdrag.
   */
  search({ query, area, exact = false, limit = 10, offset = 0 }) {
    const terms = parseQuery(query || "");
    if (!terms.length) return { error: "Tom sökfråga." };
    const N = this.pageCount;

    // Kandidatsidor per term: Map sida -> antal förekomster
    // (union av nycklar för prefix, snitt av ord för fras; för fraser används minsta antalet)
    const termPages = terms.map((t) => {
      if (!t.phrase) return this.pagesForWord(t.words[0], t.prefix);
      let acc = null;
      for (const w of t.words) {
        const m = this.pagesForWord(w, false);
        if (!acc) acc = m;
        else {
          const next = new Map();
          for (const [p, c] of acc) if (m.has(p)) next.set(p, Math.min(c, m.get(p)));
          acc = next;
        }
      }
      return acc || new Map();
    });
    terms.forEach((t, i) => (t.idf = Math.log(1 + N / (1 + termPages[i].size))));

    const areaMatch = this.areaMatcher(area);
    const inArea = (pi) => !areaMatch || areaMatch(this.docOfPage(pi));

    // Alla termer måste finnas (OCH). Termer som matchar dokumentets namn räknas också.
    const order = terms.map((_, i) => i).sort((a, b) => termPages[a].size - termPages[b].size);
    let candidates = null;
    for (const i of order) {
      const t = terms[i];
      const titleDocs = !t.phrase ? new Set(this.docIndex.get(foldFuzzy(t.words[0])) || []) : new Set();
      const next = new Set();
      if (candidates) {
        for (const pi of candidates) if (termPages[i].has(pi) || titleDocs.has(this.pageDoc[pi])) next.add(pi);
      } else {
        for (const pi of termPages[i].keys()) next.add(pi);
        for (const di of titleDocs) {
          const d = this.docs[di];
          for (let p = 0; p < d.pageCount; p++) next.add(d.firstPage + p);
        }
      }
      candidates = next;
      if (!candidates.size) break;
    }
    let partial = false;
    let cand = [...(candidates || [])].filter(inArea);
    if (!cand.length && terms.length > 1) {
      // Inget dokument innehöll alla ord – visa sidor med flest av orden.
      partial = true;
      const u = new Set();
      termPages.forEach((m) => m.forEach((_, pi) => u.add(pi)));
      cand = [...u].filter(inArea);
    }

    // Många kandidater (vanliga ord): förrangordna med indexets räknare och
    // poängsätt bara de bästa i detalj (närhet, utdrag).
    const candidateCount = cand.length;
    const candidateDocs = new Set(cand.map((pi) => this.pageDoc[pi])).size;
    let capped = false;
    if (cand.length > MAX_DETAILED) {
      capped = true;
      const quick = new Float64Array(this.pageCount);
      for (const pi of cand) {
        const d = this.docOfPage(pi);
        let s = 0;
        terms.forEach((t, ti) => {
          const c = termPages[ti].get(pi);
          if (c) s += (1 + Math.log(c)) * t.idf;
          if (!t.phrase && d.titleKeys.has(foldFuzzy(t.words[0]))) s += t.idf * 2;
        });
        quick[pi] = s;
      }
      cand.sort((a, b) => quick[b] - quick[a] || a - b);
      cand = cand.slice(0, MAX_DETAILED);
    }

    const scored = [];
    for (const pi of cand) {
      const r = this.scorePage(pi, terms, exact, partial);
      if (r) scored.push(r);
    }
    // Gruppera per dokument
    const byDoc = new Map();
    for (const r of scored) {
      const d = this.docOfPage(r.pi);
      const g = byDoc.get(d.index);
      if (!g) byDoc.set(d.index, { doc: d, best: r, pages: [r.pageNo], score: r.score });
      else {
        g.pages.push(r.pageNo);
        g.score += r.score * 0.15;
        if (r.score > g.best.score) {
          g.score += r.score - g.best.score;
          g.best = r;
        }
      }
    }
    const groups = [...byDoc.values()].sort((a, b) => b.score - a.score || a.doc.index - b.doc.index);
    return {
      terms,
      partial,
      approximate: capped,
      totalDocs: capped ? candidateDocs : groups.length,
      totalPages: capped ? candidateCount : scored.length,
      // Så många dokument som faktiskt går att bläddra till (färre än totalDocs när träffarna har kapats)
      availableDocs: groups.length,
      results: groups.slice(offset, offset + limit).map((g) => ({
        doc: g.doc,
        pageNo: g.best.pageNo,
        otherPages: g.pages.filter((p) => p !== g.best.pageNo).sort((a, b) => a - b),
        snippet: g.best.snippet,
      })),
    };
  }

  scorePage(pi, terms, exact, partial) {
    const doc = this.docOfPage(pi);
    const page = { doc, pageNo: pi - doc.firstPage + 1, text: this.pageText(pi) };
    const toks = tokenize(page.text);
    const folded = toks.map((t) => foldFuzzy(t.raw));
    const positions = terms.map(() => []);
    let exactHits = 0;
    terms.forEach((t, ti) => {
      const w0 = foldFuzzy(t.words[0]);
      const e0 = foldExact(t.words[0]);
      for (let i = 0; i < toks.length; i++) {
        let ok = t.prefix ? folded[i].startsWith(w0) : folded[i] === w0;
        if (!ok) continue;
        let len = 1;
        if (t.phrase) {
          for (let j = 1; j < t.words.length; j++) {
            if (folded[i + j] !== foldFuzzy(t.words[j])) { ok = false; break; }
          }
          len = t.words.length;
          if (!ok) continue;
        }
        let isExact = true;
        for (let j = 0; j < len; j++) {
          const qe = j === 0 ? e0 : foldExact(t.words[j]);
          const te = foldExact(toks[i + j].raw);
          if (t.prefix ? !te.startsWith(qe) : te !== qe) isExact = false;
        }
        if (exact && !isExact) continue;
        if (isExact) exactHits++;
        positions[ti].push({ i, len });
      }
    });
    const titleMatch = terms.map((t) => !t.phrase && page.doc.titleKeys.has(foldFuzzy(t.words[0])));
    const pathMatch = terms.map((t) => !t.phrase && page.doc.pathKeys.has(foldFuzzy(t.words[0])));
    const present = terms.map((_, ti) => positions[ti].length > 0 || pathMatch[ti]);
    if (!partial && present.some((p) => !p)) return null;
    if (!present.some(Boolean)) return null;

    let score = 0;
    terms.forEach((t, ti) => {
      const tf = positions[ti].length;
      if (tf) score += (1 + Math.log(tf)) * t.idf;
      if (titleMatch[ti]) score += t.idf * 2;
      else if (pathMatch[ti]) score += t.idf * 0.8;
    });
    if (partial) score *= present.filter(Boolean).length / terms.length;
    score += Math.min(exactHits, 5) * 0.05;

    // Närhet: minsta fönster som innehåller en träff för varje term som finns i texten
    const active = positions.map((p, ti) => ({ p, ti })).filter((x) => x.p.length);
    let win = null;
    if (active.length) {
      const events = [];
      active.forEach((x, ai) => x.p.forEach((pos) => events.push({ ...pos, ai })));
      events.sort((a, b) => a.i - b.i);
      const need = active.length;
      const cnt = new Array(need).fill(0);
      let have = 0, lo = 0;
      for (let hi = 0; hi < events.length; hi++) {
        if (cnt[events[hi].ai]++ === 0) have++;
        while (have === need) {
          const span = events[hi].i + events[hi].len - events[lo].i;
          if (!win || span < win.span) win = { span, from: events[lo].i, to: events[hi].i + events[hi].len - 1 };
          if (--cnt[events[lo].ai] === 0) have--;
          lo++;
        }
      }
      if (need > 1 && win) {
        const sumIdf = active.reduce((s, x) => s + terms[x.ti].idf, 0);
        const slack = Math.max(0, win.span - need);
        score += sumIdf * 2 * (3 / (slack + 3));
      }
    }

    // Utdrag kring bästa fönstret (eller sidans början om bara namnet matchade)
    let snippet;
    const marks = new Set();
    positions.forEach((ps) => ps.forEach(({ i, len }) => { for (let j = 0; j < len; j++) marks.add(i + j); }));
    const excerpt = (from, to, pad) => {
      let a = Math.max(0, toks[from].start - pad);
      let b = Math.min(page.text.length, toks[to].end + pad);
      const nlA = page.text.lastIndexOf("\n", toks[from].start);
      if (nlA >= 0 && nlA >= a - 80 && nlA < toks[from].start) a = nlA + 1;
      const nlB = page.text.indexOf("\n", toks[to].end);
      if (nlB >= 0 && nlB <= b + 80) b = nlB;
      return [a, b];
    };
    const render = ([a, b]) => {
      let out = "";
      let cur = a;
      for (let i = 0; i < toks.length; i++) {
        const t = toks[i];
        if (t.start < a || t.end > b || !marks.has(i)) continue;
        out += page.text.slice(cur, t.start) + "**" + t.raw + "**";
        cur = t.end;
      }
      out += page.text.slice(cur, b);
      return (a > 0 ? "… " : "") + out.trim() + (b < page.text.length ? " …" : "");
    };
    if (win && toks[win.to].end - toks[win.from].start <= 450) {
      snippet = render(excerpt(win.from, win.to, 220));
    } else if (win) {
      // Träffarna ligger långt isär: ett kort utdrag per term
      const starts = active
        .map((x) => x.p.find((pos) => pos.i >= win.from && pos.i <= win.to) || x.p[0])
        .sort((p, q) => p.i - q.i);
      const ranges = [];
      for (const pos of starts) {
        const r = excerpt(pos.i, pos.i + pos.len - 1, 120);
        const last = ranges[ranges.length - 1];
        if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
        else ranges.push(r);
      }
      snippet = ranges.map(render).join("\n");
    } else {
      snippet = page.text.slice(0, 400) + (page.text.length > 400 ? " …" : "");
    }
    return { pi, pageNo: page.pageNo, score, snippet };
  }

  /** Söker bland dokumentnamn och mappnamn (by, gård, rote, kompani). */
  findDocs({ query, limit = 50, offset = 0 }) {
    const terms = parseQuery(query || "").flatMap((t) => t.words.map((w, i) => ({ w, prefix: t.prefix && i === 0 })));
    if (!terms.length) return { error: "Tom sökfråga." };
    let cand = null;
    for (const t of terms) {
      const k = foldFuzzy(t.w);
      const set = new Set();
      if (t.prefix) {
        for (const [key, arr] of this.docIndex) if (key.startsWith(k)) arr.forEach((d) => set.add(d));
      } else (this.docIndex.get(k) || []).forEach((d) => set.add(d));
      cand = cand ? new Set([...cand].filter((d) => set.has(d))) : set;
    }
    const keys = terms.map((t) => foldFuzzy(t.w));
    const docs = [...cand].map((di) => this.docs[di]).map((d) => {
      const inTitle = keys.filter((k, i) => (terms[i].prefix ? [...d.titleKeys].some((x) => x.startsWith(k)) : d.titleKeys.has(k))).length;
      return { d, inTitle };
    });
    docs.sort((a, b) => b.inTitle - a.inTitle || a.d.path.localeCompare(b.d.path, "sv", { numeric: true }));
    return { total: docs.length, results: docs.slice(offset, offset + limit).map((x) => x.d) };
  }

  /** Mappstruktur för bläddring. */
  listFolder(folder) {
    const f = (folder || "").normalize("NFC").replace(/^\/+|\/+$/g, "");
    const prefix = f ? f + "/" : "";
    const lowPrefix = prefix.toLowerCase();
    const sub = new Map();
    const files = [];
    for (const d of this.docs) {
      if (!d.path.toLowerCase().startsWith(lowPrefix)) continue;
      const rest = d.path.slice(prefix.length);
      const slash = rest.indexOf("/");
      if (slash === -1) files.push(d);
      else {
        const name = rest.slice(0, slash);
        sub.set(name, (sub.get(name) || 0) + 1);
      }
    }
    const coll = new Intl.Collator("sv", { numeric: true });
    return {
      folder: f,
      exists: files.length > 0 || sub.size > 0,
      folders: [...sub.entries()].sort((a, b) => coll.compare(a[0], b[0])).map(([name, count]) => ({ name, count, path: prefix + name })),
      files: files.sort((a, b) => coll.compare(a.title, b.title)),
    };
  }
}
