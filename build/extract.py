#!/usr/bin/env python3
"""
Förbehandlar Databanken (PDF-filer) till en komprimerad textfil som MCP-servern läser.

Användning:
    python3 build/extract.py <sökväg till databankens rotmapp> [utfil]
    DATABANK_PDF_DIR=<rotmapp> python3 build/extract.py   (om sökvägen utelämnas)

Standard-utfil: data/databank.json.gz

Förbehandlingen är helt deterministisk (ingen AI). Den:
  * extraherar texten sida för sida med positionssortering, så att tabellrader
    (t.ex. mantalsspecifikationer "1628:  Per Jonsson  2 – 2") hamnar på samma rad,
  * normaliserar Unicode (NFC) så att å/ä/ö fungerar i sökning,
  * ersätter långa mellanrum (tabellkolumner) med " | ",
  * tar bort tomma rader och onödiga blanksteg,
  * lägger till metadata per fil: sökväg, rubrik och "brödsmulor" (socken/by/...).
Själva uppgifterna i texten ändras aldrig.
"""
import gzip
import json
import os
import re
import sys
import time
import unicodedata

import fitz  # PyMuPDF

SKIP_DIRS = {"databank-mcp", "langbergs-dalarna-databank", ".git", "node_modules", "__pycache__"}

MULTISPACE = re.compile(r"[ \t ]{3,}")
SPACES = re.compile(r"[ \t ]{2}")


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def clean_page(text: str) -> str:
    out = []
    for line in nfc(text).splitlines():
        line = line.strip()
        if not line:
            continue
        line = MULTISPACE.sub(" | ", line)
        line = SPACES.sub(" ", line)
        out.append(line)
    return "\n".join(out)


def strip_number_prefix(part: str) -> str:
    # "2 Leksands kommun" -> "Leksands kommun", "2. Åsbygge fjärding" -> "Åsbygge fjärding"
    return re.sub(r"^\d+\.?\s+", "", part)


def main():
    root_arg = sys.argv[1] if len(sys.argv) > 1 else os.environ.get("DATABANK_PDF_DIR", "").strip()
    if not root_arg:
        print(__doc__)
        sys.exit(1)
    root = os.path.abspath(os.path.expanduser(root_arg))
    here = os.path.dirname(os.path.abspath(__file__))
    out_path = sys.argv[2] if len(sys.argv) > 2 else os.path.join(here, "..", "data", "databank.json.gz")

    files = []
    for dp, dn, fn in os.walk(root):
        dn[:] = sorted(d for d in dn if d not in SKIP_DIRS and not d.startswith("."))
        for f in sorted(fn):
            if f.lower().endswith(".pdf"):
                files.append(os.path.join(dp, f))
    files.sort(key=lambda p: nfc(os.path.relpath(p, root)).lower())

    t0 = time.time()
    docs = []
    errors = []
    for i, p in enumerate(files):
        rel = nfc(os.path.relpath(p, root)).replace(os.sep, "/")
        try:
            d = fitz.open(p)
            pages = [clean_page(pg.get_text("text", sort=True)) for pg in d]
            d.close()
        except Exception as e:  # noqa: BLE001
            errors.append(f"{rel}: {e}")
            continue
        parts = rel.split("/")
        title = re.sub(r"\.pdf$", "", parts[-1], flags=re.I)
        crumbs = [strip_number_prefix(x) for x in parts[:-1]]
        docs.append({
            "id": f"d{i + 1}",  # löpnummer; ersätts av permanent id (stableId) i buildCompact
            "path": rel,
            "title": title,
            "crumbs": crumbs,
            "pages": pages,
        })
        if (i + 1) % 1000 == 0:
            print(f"  {i + 1}/{len(files)} filer ...", flush=True)

    total_chars = sum(len(pg) for d in docs for pg in d["pages"])
    bundle = {
        "name": "Databank Dalarna (John Långberg / Riksarkivet)",
        "license": "CC0",
        "built": time.strftime("%Y-%m-%d"),
        "doc_count": len(docs),
        "docs": docs,
    }
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with gzip.open(out_path, "wt", encoding="utf-8", compresslevel=9) as fo:
        json.dump(bundle, fo, ensure_ascii=False, separators=(",", ":"))

    print(f"Klar: {len(docs)} filer, {sum(len(d['pages']) for d in docs)} sidor, "
          f"{total_chars:,} tecken på {time.time() - t0:.0f} s -> {out_path} "
          f"({os.path.getsize(out_path) / 1e6:.1f} MB)")
    if errors:
        # Avbryt med fel, så att ett bygge med saknade dokument inte går vidare till paketet.
        print(f"\nFEL: {len(errors)} PDF-filer kunde inte läsas och saknas i {out_path}:", file=sys.stderr)
        for e in errors:
            print("  ", e, file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
