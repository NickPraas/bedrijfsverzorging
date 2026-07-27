# Implementatieplan: van AFAS-plaatsing naar terugschrijven in AFAS

Status: sectie 0 (hieronder) is **gebouwd als beperkte demo**. De rest van dit document
(secties 1 t/m 7) is het **oorspronkelijke, bredere plan** en beschrijft de volledige
inrichting die later kan volgen — dat is nog niet gebouwd. Verwar de demo dus niet met een
afgeronde implementatie van het volledige plan.

## 0. Wat er nu staat: beperkte demo (`/plaatsing-demo`)

Doel van deze demo: **aan de klant laten zien hoe de flow zou kunnen werken** — geen
productie-implementatie, geen finetuning. De demo bouwt zelf niets van de comparison-engine of
de review-workflow om; die blijven ongewijzigd (zie sectie 2).

**Wel gebouwd:**
1. Een plaatsing ophalen uit AFAS (via `AFAS_PLACEMENT_GETCONNECTOR`) en tonen — inclusief de
   volledige ruwe rij, met een "best gok"-herkenning van medewerker/klant/data-velden op basis
   van kolomnaam-patronen (geen harde veldnaam-koppeling, want die is niet bevestigd).
2. Een bedrag berekenen — bewust een **fictieve, deterministische demo-waarde** afgeleid van het
   plaatsing-id (géén cao-berekening, géén aanroep van de comparison-engine). In de UI en in de
   code staat dit steeds expliciet als "DEMO-waarde" gemarkeerd.
3. Terugschrijven naar AFAS via `AFAS_PLACEMENT_UPDATECONNECTOR`, naar het ene vaste veld
   `AFAS_PLACEMENT_AMOUNT_FIELD`.
4. Dry-run altijd eerst: exacte payload, doel-URL, connectornaam en afgeleide omgeving worden
   getoond zonder te versturen. Versturen is een aparte, expliciete actie (checkbox + knop) en
   is hard geblokkeerd zolang de omgeving die uit `AFAS_BASE_URL` wordt afgeleid niet
   overduidelijk "test" is (`resttest.afas.online`).

**Bewust NIET gebouwd in de demo** (dit is geen "vergeten", maar expliciet buiten scope — zie
de bredere fasering in secties 1-7 voor waar dit wél thuishoort):
- **Klant→cao/itemset-matching (fase 2 hieronder).** Het profiel/bedrag is in de demo vast of
  handmatig; er is geen koppeling tussen de AFAS-klant en een Inlenersbeloning-profiel.
- **De volledige accordeer-workflow met snapshots (fase 4 hieronder).** Er is geen vastlegging
  van "wat lag ten grondslag aan dit besluit" — de demo gaat direct van berekenen naar dry-run.
- **Een idempotentie-store.** Er is geen sleutel en geen bijhouden van "is dit al verzonden";
  je kan in de demo dezelfde mutatie meerdere keren versturen. Voor iets verder dan een demo is
  dit een harde eis (zie sectie 4) — hier bewust weggelaten voor eenvoud.
- **Correcties/intrekkingen en mutaties in de tijd.** Er is geen manier om een eerder verstuurde
  waarde terug te draaien of te corrigeren.
- **Echte gebruikersidentiteit en rechten.** `/plaatsing-demo` heeft geen permissiecontrole
  (anders dan de rest van de tool, die wel achter `accessContext.hasPermission` zit) en logt
  geen "wie" — alleen "wat, wanneer, welke uitkomst".
- **De veldmapping is bevestigd tegen de echte testomgeving.** De GetConnector
  `BVZ_plaatsingscontracten` geeft leesbare, gealiaste kolomnamen terug (geen AFAS-veldcodes).
  Bevestigde koppeling naar de UpdateConnector-payload (`PtPlacementContract`):
  `Plaatsing`&rarr;`@PcCo`, `Begindatum`&rarr;`DaBe`, `Medewerker`&rarr;`EmId`,
  `Klantovereenkomst`&rarr;`PrId`, `FunctieCode`&rarr;`FuId`, `Werkgever`&rarr;`ErId` (dit
  laatste veld is op verzoek aan de GetConnector toegevoegd). Deze mapping is specifiek voor
  déze GetConnector-configuratie (een "view" met eigen kolomnamen) — bij een andere connector
  moet dit opnieuw gecontroleerd worden.
- **GET-voor-PUT is geïmplementeerd en getest.** Vlak vóór zowel de dry-run als de send haalt
  de demo de plaatsing opnieuw en specifiek op (filter op `Plaatsing`) en blokkeert de send
  volledig — zonder iets te versturen — als een van de verplichte velden ontbreekt.
- **Datumconversie:** `Begindatum` komt uit de GetConnector in ISO (met tijdcomponent) en wordt
  expliciet genormaliseerd naar `yyyy-mm-dd`; dd-mm-jjjj wordt ook herkend voor de zekerheid.
  Getest met o.a. `2026-01-01T00:00:00`, `2026-01-01` en `01-06-2026`.

**Wat blijft hetzelfde als de rest van de eisen uit sectie 4/5 hieronder:**
- Afronding altijd naar boven op 2 decimalen (nooit naar beneden); onafgerond én afgerond bedrag
  zichtbaar in de UI.
- Netwerkfout/time-out bij versturen → uitkomst "onbekend", nooit "mislukt"; duidelijke melding
  dat handmatige controle in AFAS nodig is.
- Omgevingsbeveiliging op basis van het domein in `AFAS_BASE_URL`; versturen naar productie is
  hard geblokkeerd, dry-run mag altijd.
- Het token wordt nooit gelogd of teruggegeven in foutmeldingen.
- Eén append-only logregel per actie (dry-run getoond, send geprobeerd, uitkomst) in
  `data/uitzendadministratie/afas-plaatsing-demo/afas-plaatsing-demo-log.jsonl` — verder geen
  store.

**Nieuwe/gewijzigde bestanden voor de demo:**
- `src/modules/afas/afas-write-guard.mjs` (nieuw) — leidt de omgeving af uit `AFAS_BASE_URL`.
- `src/modules/afas/afas-client.mjs` (gewijzigd) — `postAfasUpdateConnector` en
  `afasConnectionInfo` toegevoegd; bestaande functies ongewijzigd.
- `src/modules/afas/plaatsing-demo/plaatsing-demo-service.mjs` (nieuw) — routes, DEMO-berekening,
  afronding, logging.
- `src/modules/afas/plaatsing-demo/frontend/{index.html,app.js,styles.css}` (nieuw) — eigen,
  losstaande pagina op `/plaatsing-demo`.
- `src/app/server.mjs` (gewijzigd) — nieuwe service ingeplugd.
- `.env.example` (gewijzigd) — `AFAS_PLACEMENT_GETCONNECTOR`, `AFAS_PLACEMENT_UPDATECONNECTOR`,
  `AFAS_PLACEMENT_AMOUNT_FIELD` toegevoegd.

---

## Oorspronkelijk, breder plan (nog niet gebouwd)

Status: **concept.** Secties met **Open vraag** blokkeren de bouw van die fase.

## 1. Eindbeeld in één zin

Vanuit een geselecteerde AFAS-plaatsing rekent de tool — met de bestaande comparison-engine —
een vergelijkbaar bruto uurloon uit tussen de schaal bij Bedrijfsverzorging en de schaal bij de
klant, laat de gebruiker dat expliciet accorderen inclusief alle aannames, en schrijft na die
accordering (nooit automatisch) een toeslag of een vinkje terug naar AFAS via een
UpdateConnector — met dry-run, idempotentie, volledige audit-logging en een harde
test/productie-beveiliging.

## 2. Wat er al bestaat en hergebruikt wordt

| Bouwsteen | Bestand | Wat het doet | Rol in dit plan |
|---|---|---|---|
| Comparison-engine | `src/modules/uitzendadministratie/gelijkwaardig-belonen/comparison-engine.mjs` | `compareProfiles(left, right, {leftSelection, rightSelection, scenario, personContext})` rekent twee arbeidsvoorwaardenprofielen door tot `advice.hourly/annual`, `status` (`equivalent`/`shortfall`/`review`) en `reviewItems`/`coverage`. | **Ongewijzigd hergebruikt.** Fase 3 voedt deze functie alleen met AFAS-afkomstige input; er verandert niets aan de rekenlogica zelf. |
| Review/accordeer-workflow (bronvoorwaarden) | `gelijkwaardig-belonen-service.mjs` (`saveReviewDecision`, `applyReviewDecisions`, `applyStoredReviewOverrides`) + `data/.../review-decisions.json` + `review-decision-audit.jsonl` | Legt per profiel+reviewitem (sha256-key) vast dat een broncontrole is geaccordeerd/afgeweken, met revisie-check op de bron. | **Patroon hergebruikt, niet het bestand.** Fase 4 introduceert een *nieuwe* store met exact dezelfde stijl (JSON-status + JSONL-audit, seriële schrijfqueue), maar voor een ander soort besluit: het accorderen van de *uitkomst per plaatsing*, niet van een broninterpretatie. |
| AFAS GetConnector-client | `src/modules/afas/afas-client.mjs` | `fetchAfasGetConnector({connector, skip, take})`: GET met token-auth, timeouts, nette foutcodes. Alleen lezen. | Hergebruikt en uitgebreid (filterparameters) in fase 1/6. Er komt een *nieuwe* functie naast voor UpdateConnectors (fase 5) — dat bestaat nu nog niet. |
| AFAS-testroute | `src/modules/afas/afas-test-service.mjs` | `/afas-test`: losse testroute, los van de gelijkwaardig-belonen-vergelijking. | Blijft ongewijzigd staan als losse smoke-test; de nieuwe plaatsing-flow krijgt eigen routes/services. |
| Conventies | project-breed | Geen externe npm-packages, native `fetch`, `.mjs`, config via env-vars, Nederlandse gebruikersteksten, `sendJson`/`sendHtml` helpers in `server.mjs`, `resolveProjectPath` voor dataroots. | Wordt onverkort doorgezet in alle nieuwe modules. |

**Belangrijk gevolg:** fase 1, 2, 5 en 6 zijn grotendeels *nieuwe* code (er bestaat nog geen
schrijf-pad naar AFAS en geen koppeling klant→cao). Fase 3 en het rekenhart van fase 4 zijn
vrijwel 100% hergebruik van wat er al staat.

## 3. Fasering

### Fase 1 — Plaatsing ophalen en selecteren (alleen lezen)

**Functioneel:** een nieuw scherm/tabblad waarin de gebruiker een AFAS-plaatsing zoekt (op
medewerker- of klantnaam) en de kerngegevens ziet: medewerkernaam, begindatum, einddatum,
leeftijd, klant (naam + AFAS-id), en — indien beschikbaar — de eigen functie/schaal/trede bij
Bedrijfsverzorging.

**Nieuwe/gewijzigde bestanden**
- **Nieuw** `src/modules/afas/afas-placements-service.mjs` — haalt plaatsingen op via
  GetConnector(s) en normaliseert naar een plat model:
  `{ placementId, employeeId, employeeName, startDate, endDate, birthDate, age, clientId,
  clientName, ownFunctionId?, ownScaleId?, ownStepId? }`.
- **Wijzig** `src/modules/afas/afas-client.mjs` — uitbreiden met filterparameters
  (`filterfieldids`/`filtervalues`/`operatortypes`) zodat gezocht kan worden op klant/medewerker
  in plaats van alleen paginate-en door de hele connector. Blijft GET-only.
- **Wijzig** `src/app/server.mjs` — nieuwe service inpluggen, zelfde patroon als
  `afasTestService`/`service`.
- **Nieuw** frontend-onderdeel in `gelijkwaardig-belonen/frontend/` (tab of subpagina) met
  zoekveld, resultatenlijst en detailkaart.

**Databehoefte:** AFAS GetConnector(s) die plaatsingen leveren, met de exacte veldnamen voor
medewerker, klant, begin/einddatum en (indien aanwezig) leeftijd/geboortedatum en eigen
schaalindeling.

**Open vragen**
- Welke GetConnector(s) leveren plaatsingen? Is dit één connector, of moet dit worden
  samengevoegd uit een plaatsing-connector + een medewerker-connector + een klant-connector?
- Exacte veldnamen en formats (datums, leeftijd vs. geboortedatum).
- "Leeftijd" — nu, of leeftijd op een peildatum? (De builtin cao gebruikt al "leeftijd op 1
  januari" voor de vitaliteitsdagen — dat moet consistent zijn.)
- Staat de eigen schaal/trede/functie bij Bedrijfsverzorging in AFAS, of moet de gebruiker die
  net als nu handmatig kiezen uit het builtin cao-profiel?
- Moet de zichtbaarheid van plaatsingen beperkt worden per gebruiker/rol? (De huidige
  `accessContext` in `server.mjs` is een stub die iedereen alle rechten geeft — relevant zodra
  dit meer dan een standalone demo wordt.)

### Fase 2 — Klant matchen aan cao/itemset

**Functioneel:** op basis van de AFAS-klant automatisch het juiste Inlenersbeloning-profiel
bepalen (dezelfde `companyId::partnerId::remunerationId`-sleutel die nu via `rightProfileId`
handmatig uit de catalogus wordt gekozen).

**Nieuwe/gewijzigde bestanden**
- **Nieuw** `data/uitzendadministratie/gelijkwaardig-belonen/klant-cao-mapping.json` — sleutel:
  AFAS-klant-id, waarde: `{ profileId, geldigVanaf, notitie }`. Voorlopig handmatig bewerkt
  bestand (geen UI voor beheer in deze fase).
- **Nieuw** `src/modules/uitzendadministratie/gelijkwaardig-belonen/klant-matching.mjs` —
  `resolveProfileForClient(afasClientId, mapping, catalog)`.
- **Wijzig** `gelijkwaardig-belonen-service.mjs` — nieuw endpoint, bv.
  `GET /api/gelijkwaardig-belonen/klant-matching?afasKlantId=...`.

**Databehoefte:** hoe is klant→cao/itemset in de praktijk vastgelegd?

**Open vragen (dit is de kernvraag van deze fase — zonder antwoord kan fase 2 niet gebouwd
worden)**
- Staat er een veld op de AFAS-klantkaart (bv. vrij veld "cao" of "itemset") dat via een
  GetConnector uitgelezen kan worden? Of bestaat die koppeling nergens systematisch en moet AB
  Job Service die zelf bijhouden (dus het `klant-cao-mapping.json`-bestand hierboven)?
- Kan de matching automatisch via het KvK-nummer (`commerceNumber` staat al in elk
  Inlenersbeloning-profiel)? Heeft AFAS het KvK-nummer van de klant beschikbaar?
- Wat als er geen mapping gevonden wordt: hard blokkeren, of terugvallen op de huidige
  handmatige profielkeuze?
- Kan één klant, afhankelijk van functie/afdeling/vestiging, onder meerdere cao's/itemsets
  vallen?

### Fase 3 — Berekening voeden met plaatsingsdata

**Functioneel:** de plaatsing (fase 1) en het gematchte klantprofiel (fase 2) vullen automatisch
`leftProfileId` (Bedrijfsverzorging), `rightProfileId` (klant), `personContext.age` en een
scenario. Vervolgens wordt de **bestaande** `POST /api/gelijkwaardig-belonen/compare` aangeroepen
— er verandert niets aan `comparison-engine.mjs`.

**Nieuwe/gewijzigde bestanden**
- **Wijzig** frontend (`app.js`/`index.html`) — knop "Vanuit plaatsing starten" die de bestaande
  compare-state vooraf invult in plaats van handmatige profielkeuze.
- **Optioneel** comfort-endpoint `POST /api/gelijkwaardig-belonen/compare-from-placement` in
  `gelijkwaardig-belonen-service.mjs` dat placementId aanneemt, zelf fase 2 + `compareProfiles`
  aanroept, om een dubbele round-trip vanaf de frontend te vermijden. Puur orkestratie, geen
  nieuwe rekenlogica.

**Databehoefte:** zie fase 1 (eigen schaal/trede) en fase 2 (klantprofiel).

**Open vragen**
- Rooster/scenario: altijd het standaardscenario (ma–vr 08:00–16:00, zoals nu) gebruiken, of het
  werkelijke rooster van de plaatsing (indien dat via AFAS beschikbaar is)?
- Mag de gebruiker, als de klantmatch (fase 2) niets oplevert, alsnog handmatig een profiel
  kiezen voor deze specifieke plaatsing — en telt dat dan als een "afwijking" die apart
  vastgelegd moet worden?

### Fase 4 — Accorderen inclusief vastlegging van aannames

**Functioneel:** de gebruiker ziet het volledige resultaat (comparison), inclusief openstaande en
al geaccordeerde broncontroles (bestaande workflow). Zolang `comparison.status === "review"`
(er staan nog blokkerende broncontroles open) is een AFAS-schrijfactie niet toegestaan — dat is
al zichtbaar in de bestaande response en wordt hier alleen hard afgedwongen. Bij akkoord legt de
tool een **volledige momentopname** vast: welke plaatsing, welke profiel-id's + bronrevisies,
welke `leftSelection`/`rightSelection`/`personContext`/`scenario`, de volledige
`comparison`-uitkomst, en welke broncontroles op dat moment golden.

**Nieuwe/gewijzigde bestanden**
- **Nieuw** `data/uitzendadministratie/gelijkwaardig-belonen/placement-decisions.json` (actieve
  staat per plaatsing) + `placement-decision-audit.jsonl` (append-only, met de volledige
  snapshot) — zelfde stijl als de bestaande review-store, maar een eigen bestand omdat het een
  ander soort besluit is.
- **Wijzig** `gelijkwaardig-belonen-service.mjs` — nieuw endpoint
  `POST /api/gelijkwaardig-belonen/placements/:placementId/decision`, achter
  `gelijkwaardig_belonen.manage` (of een nieuw, specifieker recht — zie open vraag).

**Databehoefte:** geen AFAS-data; puur intern.

**Open vragen**
- Moet een eerder akkoord automatisch vervallen als de brondata daarna wijzigt? Voorstel:
  hergebruik dezelfde `sourceRevision`-check als bij de reviewdecisions, aangevuld met een
  revisie/wijzigingsdatum van de plaatsing zelf zodra die uit AFAS beschikbaar is.
  **Vraag:** heeft AFAS zo'n wijzigingsdatum op de plaatsing?
  Bevestigen graag.
- Recht: hergebruiken we `gelijkwaardig_belonen.manage`, of komt er een apart recht specifiek
  voor het accorderen van AFAS-terugschrijfacties (bv. `gelijkwaardig_belonen.write_afas`)?

### Fase 5 — Terugschrijven naar AFAS via UpdateConnector

**Functioneel:** na accordering (fase 4) kan de gebruiker de mutatie **eerst als dry-run** zien
(exacte payload + doel-URL + connectornaam + berekende omgeving, zonder te versturen), en
daarna — als aparte, expliciete actie — echt versturen. Bij `advice.annual > 0` (tekort t.o.v. de
klantschaal) wordt een uurtoeslag ingestuurd; bij `advice.annual <= 0` (eigen pakket al
gelijkwaardig of hoger) wordt in plaats daarvan een vinkje geactiveerd.

**Nieuwe/gewijzigde bestanden**
- **Wijzig** `src/modules/afas/afas-client.mjs` — nieuwe functie
  `postAfasUpdateConnector({connector, body, method})`, zelfde config/timeout/foutafhandeling-
  stijl als `fetchAfasGetConnector`.
- **Nieuw** `src/modules/afas/afas-write-guard.mjs` — bepaalt de daadwerkelijke omgeving uit
  `AFAS_BASE_URL` (resttest. = test, rest.afas.online = productie, iets anders = altijd
  blokkeren), vergelijkt die met de verplichte `AFAS_ENVIRONMENT`-env-var, en blokkeert een
  productie-`send` als `AFAS_ALLOW_PRODUCTION_WRITES` niet expliciet `true` is. Dry-run blijft
  altijd mogelijk, ook in productiestand, zodat je kan zien wat er zou gebeuren.
- **Nieuw** `src/modules/uitzendadministratie/gelijkwaardig-belonen/afas-write-log.mjs` —
  idempotentie-store (`afas-write-log.json`) + append-only audit (`afas-write-log.jsonl`), zie
  §4 hieronder voor het datamodel.
- **Nieuw** `src/modules/uitzendadministratie/gelijkwaardig-belonen/afas-writeback-service.mjs` —
  routes `POST .../writeback/dry-run` en `POST .../writeback/send`.
- **Wijzig** `.env.example` — nieuwe variabelen, zie §5.

**Databehoefte (kern van deze fase — hard nodig voordat er gebouwd kan worden)**
- Naam van de UpdateConnector(s): één voor de uurtoeslag-mutatie, één voor het vinkje — of is
  het dezelfde connector met verschillende velden?
- De exacte AFAS Update-envelope: welk objecttype (bv. `KnEmployee`, een specifiek
  plaatsing/dienstverband-object), welke sleutelvelden identificeren het record (medewerker-id +
  plaatsing-id?), en welke velden moeten gevuld worden voor de toeslag (bedrag? ingangsdatum?
  looncomponent-code?) en voor het vinkje (welk veld, welke waarde)?
- Is de toeslag-mutatie een **insert** van een nieuwe toeslagregel, of een **update** van een
  bestaand veld? Dat bepaalt of we PUT of INSERT-semantiek nodig hebben.

**Ontwerp — hard afgedwongen, zie ook §4/§5**
- Nooit automatisch: `send` bestaat alléén als expliciete, apart aangeklikte actie na een
  getoonde dry-run; de server accepteert een `send` alleen met `confirm: true` én de
  payload-hash die bij de dry-run werd getoond (voorkomt dat er iets anders verstuurd wordt dan
  wat de gebruiker net zag).
- Idempotentie: zie §4.
- Omgevingsbeveiliging: zie §5 (env-vars) en de guard hierboven.

### Fase 6 — Verifiëren dat de mutatie is verwerkt

**Functioneel:** na een `send` haalt de tool het AFAS-record opnieuw op (GetConnector) en
controleert dat de toeslag/het vinkje daadwerkelijk aanwezig is met de verwachte waarde. Resultaat
en tijdstip worden bij de bijbehorende write-log-entry vastgelegd en getoond in de UI.

**Nieuwe/gewijzigde bestanden**
- **Wijzig** `afas-write-log.mjs` — verificatiestatus (`confirmed`/`mismatch`/`not-found`) +
  tijdstip toevoegen aan de entry.
- **Wijzig** `afas-writeback-service.mjs` — nieuw endpoint
  `POST .../writeback/:writeId/verify`.
- Hergebruikt `fetchAfasGetConnector` (met de filter-uitbreiding uit fase 1).

**Open vragen**
- Zit er verwerkingsvertraging tussen schrijven en zichtbaar worden in de GetConnector
  (batchverwerking in AFAS)? Is polling met een wachttijd nodig, en welke termijn is realistisch?
- Wat telt precies als "geslaagd"? Alleen de waarde van het veld, of ook de ingangsdatum/
  brondatum?

## 4. Idempotentie en audit — doorsnede-ontwerp

**Idempotency-key:**
`sha256(placementId :: mutationType :: decisionSnapshotHash)`
waarbij `mutationType` = `"hourly-allowance"` of `"flag"`, en `decisionSnapshotHash` de hash is
van de in fase 4 vastgelegde momentopname. Wijzigt de invoer en wordt er opnieuw geaccordeerd,
dan ontstaat een nieuwe sleutel — een eerdere, al verzonden mutatie wordt nooit automatisch
overschreven of herverzonden.

**Store** `data/uitzendadministratie/gelijkwaardig-belonen/afas-write-log.json`
(huidige status per idempotency-key, net als `review-decisions.json`):
```json
{
  "<idempotencyKey>": {
    "placementId": "...",
    "mutationType": "hourly-allowance",
    "payloadHash": "...",
    "status": "pending | sent | confirmed | mismatch | failed",
    "sentAt": "...",
    "afasResponseSummary": { "httpStatus": 200, "recordKey": "..." },
    "verifiedAt": "...",
    "verificationStatus": "confirmed"
  }
}
```
Bewust **geen** token, geen volledige Authorization-header, geen volledige AFAS-response-body —
alleen de velden die nodig zijn om te bewijzen wat er gebeurd is.

**Audit** `afas-write-log.jsonl` (append-only, zelfde stijl als `review-decision-audit.jsonl`):
elke poging (dry-run getoond, send geprobeerd, send geslaagd/mislukt, verify geprobeerd/resultaat)
wordt met tijdstip, actor, connectornaam, placementId en uitkomst gelogd — nooit het token.

Dit is een **nieuwe** store naast de bestaande review-audit, omdat het een ander soort
gebeurtenis vastlegt (een AFAS-schrijfactie, niet een broninterpretatie).

## 5. Omgevingsbeveiliging — nieuwe env-vars (`.env.example`)

```env
# AFAS terugschrijven (UpdateConnector) — nooit automatisch, altijd dry-run + expliciete send.
AFAS_ENVIRONMENT=test               # test | production — moet overeenkomen met AFAS_BASE_URL
AFAS_ALLOW_PRODUCTION_WRITES=false  # moet letterlijk 'true' zijn voordat een productie-send echt verstuurd wordt
AFAS_PLACEMENT_GETCONNECTOR=        # GetConnector voor plaatsingen (fase 1 en 6)
AFAS_ALLOWANCE_UPDATECONNECTOR=     # UpdateConnector voor de uurtoeslag-mutatie (fase 5)
AFAS_FLAG_UPDATECONNECTOR=          # UpdateConnector voor het vinkje (fase 5) — kan gelijk zijn aan hierboven
```

`afas-write-guard.mjs` leidt de *werkelijke* omgeving af uit het domein in `AFAS_BASE_URL`
(`resttest.` → test, `rest.afas.online` → production, iets anders → altijd blokkeren) en
vergelijkt dat met `AFAS_ENVIRONMENT`. Bij een mismatch wordt elke `send` geweigerd (dry-run mag
altijd, juist om de mismatch zichtbaar te maken). Bij `AFAS_ENVIRONMENT=production` wordt een
`send` alleen uitgevoerd als `AFAS_ALLOW_PRODUCTION_WRITES=true`.

## 6. Openstaande vragen — verzameld

Bouwvolgorde-blokkerend, per fase:

1. **Fase 1:** naam/namen van de GetConnector(s) voor plaatsingen + exacte veldnamen
   (medewerker, klant, data, leeftijd/geboortedatum, eigen schaal/trede indien aanwezig).
2. **Fase 2:** hoe is klant→cao/itemset vastgelegd? Veld op de AFAS-klantkaart, KvK-matching, of
   een handmatig beheerd bestand?
3. **Fase 4:** heeft een AFAS-plaatsing een wijzigingsdatum/revisie die gebruikt kan worden om
   een oud akkoord automatisch te laten vervallen?
4. **Fase 5:** naam van de UpdateConnector(s) voor de uurtoeslag en voor het vinkje; het exacte
   veld-/objectmodel van de update-envelope; insert vs. update-semantiek.
5. **Fase 6:** is er verwerkingsvertraging in AFAS na een update, en zo ja, hoeveel?

Niet blokkerend, maar relevant voor scope:
- Rooster/scenario per plaatsing: standaardscenario of werkelijk rooster?
- Rechtenmodel: blijft alles onder `gelijkwaardig_belonen.manage`, of komt er een apart recht
  voor het accorderen/versturen van AFAS-mutaties?
- Wat als klantmatching (fase 2) niets oplevert: blokkeren of handmatige fallback toestaan?

## 7. Niet in scope van dit plan

- Beheer-UI voor `klant-cao-mapping.json` (in eerste instantie een handmatig bewerkt bestand).
- Rooster-import vanuit AFAS (tenzij fase 3 dat nodig blijkt te hebben — zie open vraag).
- Wijzigingen aan `comparison-engine.mjs` zelf.
- Alles rond `HoveniersbedrijfUurlonen.xlsx` (los bestand in de werkmap, ongerelateerd aan dit
  plan totdat je aangeeft dat het een testcase voor fase 1/2 moet worden).
