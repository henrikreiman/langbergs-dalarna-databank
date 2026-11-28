# Långbergs Dalarna Databank – fråga AI:n om dina förfäder

Med den här anslutningen kan du ställa frågor på vanlig svenska om John Långbergs stora Databank över Dalarna, till exempel *"Vad vet vi om Lars Persson född 1629 i Västberg?"* Svaren kommer direkt ur de transkriberade källorna, med hänvisning till vilket dokument uppgiften står i.

Databanken omfattar ca 5 000 gårdar och släkter i Gagnef, Mockfjärd, Leksand, Siljansnäs, Djura, Ål, Rättvik, Boda och Bjursås (främst 1600–1700-talet) samt ca 1 200 rotar och befäl vid Dalregementet. Materialet har skänkts till Riksarkivet och är fritt att använda (licens CC0).

> **Du behöver inte installera databasen separat.** Hela Långbergs databank (all text och sökindexet) ligger inuti filen `langbergs-dalarna-databank.mcpb`. När du installerar anslutningen packar Claude Desktop upp den automatiskt på din dator. Du behöver inte ladda ner något från Riksarkivet, och inget behöver läggas i någon särskild mapp.
>
> Originalfilerna (PDF:erna, ca 600 MB) från Riksarkivet är **valfria**. De behövs bara om du vill att Claude ska kunna öppna originaldokumenten åt dig. Se "Valfritt" nedan.

---

## Det här behöver du

1. **Programmet Claude Desktop** för Mac eller Windows. Ladda ner det gratis från **claude.ai/download**.
2. **Ett Claude-konto.** Gratiskontot räcker. Du skapar ett när du startar programmet första gången.
3. **Filen `langbergs-dalarna-databank.mcpb`** (ca 12 MB). Ladda ner den här: **[langbergs-dalarna-databank.mcpb](https://github.com/henrikreiman/langbergs-dalarna-databank/releases/latest/download/langbergs-dalarna-databank.mcpb)**. Länken ger alltid den senaste versionen.

## Installation (ca 2 minuter)

1. Installera och starta **Claude Desktop** och logga in.
2. **Dubbelklicka på filen `langbergs-dalarna-databank.mcpb`.**
   Om inget händer: öppna Claude Desktop, gå till **Inställningar → Anslutningar** (*Settings → Connectors*) och dra filen dit.
3. Ett fönster visar "Långbergs Dalarna Databank - Släktforskning". Klicka på **Installera** (*Install*).
4. Klart! Kontrollera att anslutningen är **påslagen** under Inställningar → Anslutningar.

> **Valfritt:** Om du också har laddat ner och packat upp hela Databanken (PDF-filerna) från Riksarkivet kan du under anslutningens inställningar välja den mappen. Då kan Claude öppna originaldokumenten åt dig. Det behövs inte för att söka. Zip-filen laddar du ner från Riksarkivet: [Transkriberat arkivmaterial för släktforskning i Dalarna](https://sok.riksarkivet.se/data-api/nedladdningsbara-datamangder/transkriberat-arkivmaterial-for-slaktforskning-i-dalarna).

## Så här använder du det

Starta en ny konversation i Claude Desktop och skriv din fråga som vanligt. Claude söker själv i databanken när det behövs. Första gången frågar Claude om lov att använda anslutningen: välj **Tillåt alltid** (*Always allow*).

**Exempel på frågor:**

- *Vad finns om Pehr Jonsson i Västberg i Leksand?*
- *Gör en tidslinje över gården Tällberg L 5 med alla som bott där.*
- *Vilka soldater fanns på roten Hjelte vid Gagnefs kompani och vad hände med dem?*
- *Vilka från Rättvik blev krigsfångar efter Poltava?*
- *Min farfars farfar hette Anders Olsson och kom från Gräv i Gagnef. Kan du hitta honom?*
- *Vad betyder "HL 1672" och "21 p Trin"?*

Ju mer du berättar (namn, by, socken, ungefärliga år), desto bättre blir träffarna. Vill du ha en grundlig genomgång kan du be om det, till exempel: *Sammanställ allt om Lars Persson född 1629 i Västberg, Leksand: födelse, giftermål, barn, föräldrar, gårdar och död, med källa för varje uppgift.*

Det finns också färdiga mallar för sådana genomgångar. Klicka på **+** i skrivrutan, välj **Anslutningar** och sedan **Lägg till från Långbergs Dalarna Databank**. Där finns *Undersök en person*, *Tidslinje för en gård* och *Soldat eller rote vid Dalregementet*. Fyll i namnet, gården eller roten och skicka frågan som vanligt.

## Bra att veta

- **Kontrollera alltid viktiga uppgifter.** Claude anger vilket dokument och vilken sida uppgiften kommer från. Databanken är ett forskningsunderlag och kan innehålla fel, och AI:n kan ibland dra förhastade slutsatser, till exempel om två personer med samma namn är samma person. Be gärna Claude att *"visa exakt vad källan säger"*.
- **Stavning:** Namnen stavas på många sätt i källorna (Pehr/Per/Pär, Erich/Erik, Mattz/Mats). Sökningen hanterar det automatiskt.
- **Gårdarnas nummer** är John Långbergs egna arbetsnummer, inte dagens fastighetsbeteckningar. Fråga Claude om du undrar hur numreringen fungerar.
- **Bomärkena finns inte med.** Bomärkena är ritade figurer i original-PDF:erna och kan inte läsas som text. Därför följer de inte med i anslutningen. Texten om vem märket tillhörde och var det kommer ifrån finns med och är sökbar. Vill du se själva märket får du öppna originaldokumentet, se "Valfritt" ovan.
- **Nu levande personer är borttagna.** Databanken handlar om 1600–1800-talen, men några filer innehöll även personer födda på 1900-talet. Uppgifter om personer födda 1920 eller senare har tagits bort, liksom telefonnummer, personnummer och adresser. Där står i stället t.ex. "[Uppgift om person född 1920 eller senare borttagen]".
- **Integritet:** Själva sökningen sker på din dator, men dina frågor och de textutdrag Claude läser skickas till Claude som vanligt när du chattar.

## Om något inte fungerar

| Problem | Lösning |
|---|---|
| Claude verkar inte känna till databanken | Kontrollera att anslutningen är påslagen under Inställningar → Anslutningar, och starta en ny konversation. |
| Dubbelklick på filen gör ingenting | Dra filen till Inställningar → Anslutningar i Claude Desktop. |
| "Anslutningar" finns inte i inställningarna | Uppdatera Claude Desktop till senaste versionen. |
| Ett svar verkar fel | Be Claude visa källtexten, eller öppna originaldokumentet. |

## Källa och tack

Materialet är sammanställt av **John Långberg** (från 1966) med bidrag av militärhistorikern **Ragnar Boman**, och publicerat av **Riksarkivet** som *"Transkriberat arkivmaterial för släktforskning i Dalarna"* (2025, licens CC0): [sok.riksarkivet.se](https://sok.riksarkivet.se/data-api/nedladdningsbara-datamangder/transkriberat-arkivmaterial-for-slaktforskning-i-dalarna). Mer information: dalregementet.blogspot.com.
