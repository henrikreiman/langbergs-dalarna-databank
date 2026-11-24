// Bygger det kompakta sökformatet (text.bin, index.bin, meta.json) från data/databank.json.gz.
//   node scripts/build-index.mjs [källfil] [utmapp]
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCompact } from "../src/search.js";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = process.argv[2] || path.join(root, "data", "databank.json.gz");
const out = process.argv[3] || path.join(root, "data");
const t0 = Date.now();
const r = buildCompact(src, out, { reportPath: path.join(root, "granskning", "maskeringsrapport.md") });
console.log(
  `Index byggt på ${Date.now() - t0} ms: ${r.docs} dokument, ${r.pages} sidor, ${r.keys} sökord, ` +
    `${r.postings} poster, ${(r.textBytes / 1e6).toFixed(1)} MB text -> ${out}\n` +
    `Maskeringar: ${r.redactions}, överhoppade dubbletter: ${r.skipped} (se granskning/maskeringsrapport.md)`,
);
