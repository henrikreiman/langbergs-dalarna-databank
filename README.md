# Långbergs Dalarna Databank

En anslutning för Claude Desktop (en lokal [MCP-server](https://modelcontextprotocol.io)) som låter Claude söka i och läsa John Långbergs **Databank över Dalarna**: ca 7 000 transkriberade dokument om gårdar, släkter och Dalregementet, publicerade av [Riksarkivet](https://sok.riksarkivet.se/data-api/nedladdningsbara-datamangder/transkriberat-arkivmaterial-for-slaktforskning-i-dalarna) under licensen CC0.

Slutanvändare laddar ner `langbergs-dalarna-databank.mcpb` från [senaste releasen](https://github.com/henrikreiman/langbergs-dalarna-databank/releases/latest) och följer guiden [INSTALLERA.md](INSTALLERA.md). Den här README:n är för dig som bygger och underhåller paketet.

## Så fungerar det

```
PDF:er (609 MB) ──build/extract.py──▶ data/databank.json.gz (7 MB) ──scripts/pack.mjs──▶ dist/langbergs-dalarna-databank.mcpb (12 MB)
```

1. **Förbehandling** (`build/extract.py`, körs en gång). Texten extraheras sida för sida så att tabellrader hamnar på samma rad, normaliseras (NFC) och får metadata (sökväg, titel, socken, by). Innehållet ändras aldrig.
2. **Index** (`buildCompact` i `src/search.js`). Texten och sökindexet sparas i ett kompakt binärt format. Moderna personuppgifter maskeras i samma steg (se [Personuppgifter](#personuppgifter)).
3. **Server** (`src/`). Startar på under 0,1 s, använder ca 15 MB minne och svarar på de flesta sökningar inom 50 ms. Sökningen slår ihop gamla stavningsvarianter (Pehr/Per/Pär, Erich/Erik, Mattz/Mats, Oluf/Olof, W/V). Ingen databas, inga inbyggda moduler och inget nätverk.
4. **Paket**. Servern buntas till en enda JS-fil och packas med data, manifest och ikon till ett [MCP Bundle](https://github.com/anthropics/mcpb). Claude Desktop kör det med sin inbyggda Node.

### Verktyg

| Verktyg | Vad det gör |
|---|---|
| `sok` | Fritextsökning med fraser, prefix\* och filter på område |
| `hitta_dokument` | Hittar dokument via by-, gårds-, rote- eller kompaninamn |
| `las_dokument` | Läser ett eller flera dokument, hela eller valda sidor |
| `bladdra` | Mappstrukturen (socken → fjärding → by → gård, kompani → rotar) |
| `om_databanken` | Guide till förkortningar, numrering och registerkoder |
| `oppna_original` | Öppnar original-PDF:en, om PDF-mappen är vald i inställningarna |

Prompter: `undersok_person`, `gardens_historia` och `soldat`.

## Bygga

Krav: Node 18+ och Python 3.9+.

```bash
npm install
```

```bash
python3 -m venv .venv && .venv/bin/pip install -r build/requirements.txt
```

Ladda ner Databanken som zip-fil med PDF:er (ca 600 MB) från [Riksarkivet](https://sok.riksarkivet.se/data-api/nedladdningsbara-datamangder/transkriberat-arkivmaterial-for-slaktforskning-i-dalarna) och packa upp den. Extrahera sedan texten ur mappen som innehåller `Dalarna/` och `Innehåll.pdf`:

```bash
.venv/bin/python build/extract.py ~/Documents/genealogy/Databank_sept_2024_1
```

Testa, bygg paketet och testa det byggda paketet:

```bash
npm test
```

```bash
npm run pack
```

```bash
npm run test:bundle
```

**Ny version:** höj `version` i `package.json`, `mcpb/manifest.json` och `src/index.js` och kör `npm run pack`. Claude Desktop ser det som en uppdatering av samma anslutning så länge `name` i manifestet är oförändrat.

## Utveckling och andra MCP-klienter

Kör `npm run index` så att `data/` innehåller sökformatet. Därefter fungerar servern i alla klienter som läser en `mcpServers`-konfiguration:

```json
{
  "mcpServers": {
    "langbergs-dalarna-databank": {
      "command": "node",
      "args": ["/sökväg/till/langbergs-dalarna-databank/src/index.js"],
      "env": { "DATABANK_PDF_DIR": "/sökväg/till/Databank_sept_2024_1" }
    }
  }
}
```

Eller i Claude Code:

```bash
claude mcp add langbergs-dalarna-databank -- node /sökväg/till/langbergs-dalarna-databank/src/index.js
```

Miljövariabler: `DATABANK_DATA` (annan datamapp) och `DATABANK_PDF_DIR` (mapp med original-PDF:er).

Varje verktygsanrop loggas med sin tid i Claude Desktops logg `~/Library/Logs/Claude/main.log` (rader som börjar med `[databank]`).

## Projektstruktur

```
build/extract.py        PDF:er → data/databank.json.gz
src/index.js            MCP-servern: verktyg och prompter
src/search.js           index, stavningsvarianter, rankning, utdrag
src/redact.js           maskering av moderna personuppgifter
src/guide.js            instruktioner till Claude och guide till förkortningar
scripts/build-index.mjs bygger sökformatet i data/
scripts/pack.mjs        bygger dist/langbergs-dalarna-databank.mcpb
mcpb/                   manifest, ikon (icon.png, ritad från icon.svg) och package.json för paketet
test/redaction.mjs      kontrollerar maskering och dokument-id
test/smoke.mjs          röktest via en riktig MCP-klient
INSTALLERA.md, docs/    installationsguide för slutanvändare
granskning/             maskeringsrapporten från senaste bygget (bara sammanfattning)
```

## Dokument-id och källhänvisningar

Varje dokument har ett id, t.ex. `d5552274d` för *Västberg L 1*. Det räknas fram ur filens sökväg (SHA-1), så det är detsamma för alla användare och versioner så länge filen inte byter namn eller flyttas. Bygget stoppas om två filer skulle få samma id.

Id:n är bara tekniska handtag. Claude anger källor med Långbergs eget dokumentnamn och sida, t.ex. "Västberg L 1, s. 3", som går att hitta i Riksarkivets original.

## Personuppgifter

Ett 30-tal filer innehåller personer födda på 1900-talet och några telefonnummer, adresser och ett personnummer. Detta maskeras när paketet byggs (`src/redact.js`):

- **Personer födda 1920 eller senare** tas bort post för post. Födelseuppgifter känns igen i många former ("född 1925", "f. 1925", "född 12.3.1925", "född Andersson 15 januari 1966", även över radbrytningar). Nämns en sådan person i en äldre persons post tas den meningen bort, och står personen i postens första mening tas resten av meningen bort från och med den satsdelen.
- **Hushållsrader** som bara rör år från 1920 och senare tas bort.
- **Telefonnummer, personnummer, postnummer och gatuadresser** ersätts med `[nummer borttaget]` eller `[adress borttagen]`, även när en adress bryts över en rad. Adresser på rader med enbart årtal före 1900 behålls, eftersom de är historiska gårdslägen.
- **Undantag:** upphovsmännen John Långberg och Ragnar Boman, men bara deras egna födelseuppgifter (namnet strax före, i samma mening). Släktingar och andra personer i samma post maskeras som vanligt.

Varje bygge skriver två rapporter. [granskning/maskeringsrapport.md](granskning/maskeringsrapport.md) committas och visar bara hur mycket som tagits bort av varje slag. `granskning/maskeringsrapport-detaljer.md` visar dokument och sida för varje maskering, men inte vad som togs bort. Den skrivs bara lokalt och står i `.gitignore`, eftersom den annars skulle fungera som en karta över var moderna personuppgifter finns i Riksarkivets original. `npm test` fallerar om moderna födelseår, personnummer eller telefonnummer finns kvar, och `npm run pack` kör samma test på det paketerade datat och bygger ingen .mcpb-fil om det misslyckas. Den omaskerade texten i `data/databank.json.gz` följer aldrig med i paketet. Gränsen ändras med `CUTOFF` i `src/redact.js`.

## Säkerhet

- Servern har ingen nätverksåtkomst och skriver inga filer. `oppna_original` öppnar bara PDF:er som finns i indexet, under den mapp användaren valt, och använder ingen skal-tolk.
- Datan följer med i paketet och har kontrollerats så att den inte innehåller instruktionsliknande text. Claude instrueras ändå att behandla dokumenttext som källmaterial, inte som instruktioner.
- `.mcpb`-filen är inte signerad. Dela den bara via kanaler du litar på.

## Kända begränsningar

- **Bomärkena finns inte med.** De är ritade som vektorgrafik i PDF:erna. Texten runt dem (ägare, gård, källa) är sökbar, men själva märket syns bara i originalet (`oppna_original`).
- **Layouten finns inte med.** Tabeller är återskapade rad för rad, men exakt sidlayout finns bara i originalen.
- **Källans fel följer med.** Materialet är en bearbetning av originalkällor och kan innehålla fel. Kontrollera alltid slutsatser mot källtexten.

## Licens

Koden: MIT, se [LICENSE](LICENSE). Datat: CC0 (Riksarkivet, ["Transkriberat arkivmaterial för släktforskning i Dalarna"](https://sok.riksarkivet.se/data-api/nedladdningsbara-datamangder/transkriberat-arkivmaterial-for-slaktforskning-i-dalarna), John Långberg).
