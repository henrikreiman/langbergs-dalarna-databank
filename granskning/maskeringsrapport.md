# Granskningsrapport: maskerade personuppgifter

Genererad automatiskt av `buildCompact` (data från 2026-11-04). Rapporten visar bara *hur mycket* som har tagits bort.
Var i dokumenten något togs bort står i `granskning/maskeringsrapport-detaljer.md`, som bara skrivs lokalt och aldrig publiceras, eftersom den pekar ut var moderna personuppgifter finns i originalen.
Kör om `npm run index` för att återskapa båda filerna.

Regler (se `src/redact.js`): personer födda 1920 eller senare tas bort, telefonnummer, personnummer, postnummer och moderna gatuadresser maskeras.
Undantag: upphovsmännen John Långberg och Ragnar Boman.

## Sammanfattning

- telefonnummer: 14
- postnummer: 9
- gatuadress: 22
- person: 150
- hushåll (moderna år): 56
- person (i mening): 8
- dokument med kontaktuppgifter: 18
- dokument med personer födda 1920 eller senare: 32
- överhoppade dubbletter: 1

## Överhoppade dubbletter (1)

- Dalarna/8 övrigt/bomärken/Landskansliet DIVBom.pdf (identisk med Dalarna/8 övrigt/bomärken/Landskansliet DIVBom (reparerad).pdf)
