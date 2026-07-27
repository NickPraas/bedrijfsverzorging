# Een cao-profiel invullen

Elk JSON-bestand in deze map is één ingebouwd profiel. Ze worden automatisch geladen — een
nieuw, geldig JSON-bestand hier neerzetten is genoeg om het in de catalogus te laten
verschijnen; er is geen codewijziging voor nodig.

Gebruik `bedrijfsverzorging-2026.json` in deze map als volledig ingevuld voorbeeld. Onder elk
veld hieronder staat waar je dat in dat voorbeeld kunt terugvinden.

## Basisgegevens

- `id` — unieke, stabiele sleutel (bv. `cao-hoveniersbedrijf-2026`). Verander deze niet meer
  zodra je hem hebt vastgelegd: eerdere broncontroles en accorderingen zijn hieraan gekoppeld.
- `sourceType` — laat op `"builtin-cao"` staan.
- `title` — titel van de cao/regeling, zoals je die zou citeren (voorbeeld:
  `"Cao Bedrijfsverzorgingsdiensten 2025-2027"`).
- `companyName` — naam waaronder het profiel in de keuzelijst verschijnt.
- `caoName` — korte cao-naam; bepaalt de groepering in de keuzelijst. Twee profielen met
  dezelfde `caoName` komen in één groep.
- `validFrom` / `validTo` — geldigheidsperiode van deze versie, `yyyy-mm-dd`.

## `source`

Waar de cijfers vandaan komen — dit is wat "handmatig vastgelegd" onderbouwt met een citeerbare
bron. Zonder een echte `url`/`label` blijft het profiel feitelijk niet-verifieerbaar, ook als
alle overige velden zijn ingevuld.

- `label` — bv. `"Cao X 2025-2027, versie 30-03-2026"`.
- `publishedAt` — publicatie- of versiedatum van de brontekst, `yyyy-mm-dd`.
- `url` — link naar de brontekst (cao-pdf, vakbondssite, pensioenfonds, etc.).
- `salaryTablePages` — paginanummers van de loontabel in die brontekst, als lijst getallen.

## Arbeidstijd en vaste percentages

- `workingHoursPerWeek` — voltijd uren per week (voorbeeld: `37.5`).
- `normalHoursPerDay` — normale uren per dag (voorbeeld: `7.5`).
- `overtimeAfterHoursPerDay` — vanaf hoeveel uur per dag overwerk begint (voorbeeld: `10`).
- `holidayAllowancePercent` — vakantiebijslagpercentage (voorbeeld: `8.25`).
- `vacationHoursPerYear` — vakantie-uren per jaar bij voltijd (voorbeeld: `195`).
- `holidayCountPerYear` — aantal doorbetaalde feestdagen per jaar (voorbeeld: `7`).
- `paidBreaks` — `true` als pauzes worden doorbetaald, anders `false`.

## `pension`

- `hasPension` — `true`/`false`.
- `name` — naam van het pensioenfonds/de regeling.
- `employerPercent` — werkgeverspremiepercentage.
- `franchise` — franchisebedrag per jaar.
- `maximumPensionableSalary` — maximum pensioengevend loon per jaar (`0` als er geen maximum is).
- `correctionFactor` — correctiefactor voor de vergelijking (bedrijfsverzorging gebruikt
  `0.853`; vraag dit na bij het fonds als je een ander getal nodig hebt).
- `pensionableEarnings` — lijst met codes van looncomponenten die pensioengevend zijn (zie de
  codes die `comparison-engine.mjs` herkent: `CAOWageTable`, `CAOAllowances`, `CAOHoliday`,
  `CAOHolidayAllowance`, `CAOPayments` — gebruik dezelfde codes, geen vrije tekst).
- `sourceUrl` — link naar de bron van deze pensioengegevens.

## `sickPay`

Lijst van `{ "period": "...", "percentage": ..., "condition": "..." (optioneel), "maximumPercentage": ... (optioneel) }`.
Eén item per loondoorbetalingsperiode. Zie de drie periodes in het voorbeeldbestand.

## `conditionalLeaveRules`

Lijst van leeftijds- of diensttijdgebonden verlofuren:
`{ "id": ..., "label": ..., "hours": ..., "ageFrom": ..., "ageTo": ... (optioneel), "serviceYearsFrom": ... (optioneel), "conditions": ["..."] }`.
Alleen invullen als de cao dit kent; laat de lijst anders leeg.

## `entitlements`

Overige aanspraken die niet als vast jaarbedrag worden meegerekend, maar wel getoond worden
(bijzonder verlof, ziekte, vergoedingen, scholing, verzekeringen). Elk item:
`{ "id": ..., "category": ..., "label": ..., "summary": ..., "mode": "conditional", "conditions": ["..."] }`.
Toegestane `category`-waarden: `personal-leave`, `special-leave`, `sick-pay`, `reimbursements`,
`other`, `sustainable`, `insurance`.

## `sourceCoverage`

**Zet elk onderdeel pas op `true` zodra je het daadwerkelijk hebt ingevuld en tegen de brontekst
hebt gecontroleerd.** Dit stuurt aan of de vergelijking dat onderdeel als "berekend" of als
"ontbreekt/controle nodig" toont. Op `false` laten terwijl het veld al gevuld is, is altijd
veiliger dan te vroeg op `true` zetten.

## `functions`, `salaryGroups`, `allowances`

Dit is de kern van de loontabel — vul dit als laatste, met de echte cao-tekst erbij:

- `functions`: `{ "id": ..., "title": ..., "groupId": ... }` per functie; `groupId` moet
  overeenkomen met een `id` in `salaryGroups`.
- `salaryGroups`: `{ "id": ..., "label": ..., "steps": [{ "id": ..., "label": ..., "hourlyWage": ... }, ...] }`
  per loonschaal.
- `allowances`: toeslagregels. Zie de voorbeelden voor nacht-, avond-, weekend- en
  overwerktoeslagen. Elk item heeft minimaal `id`, `typeCode`, `label`, `percentage` (of
  `amount`), en de toepassingsvoorwaarden (`weekdays`/`timeFrom`/`timeTo`, of
  `afterHoursPerDay` voor `typeCode: "Overtime"`, of `typeCode: "Holiday"` /
  `"FirstChristmasDay"`).

## `reviewItems`

Losse aandachtspunten die niet in een percentage of bedrag te vangen zijn.

**Zet `"level": "review"` expliciet op elk item dat een echte blokkade moet zijn** (moet
gecontroleerd worden voordat de vergelijking als onderbouwing mag gelden). Vul je geen `level`
in, dan wordt een item bij dit soort profielen (`sourceType: "builtin-cao"`) stilzwijgend
behandeld als `"note"` (een aanname, geen blokkade) — dat is meestal niet wat je wilt bij een
nog niet volledig gecontroleerd profiel. Gebruik `"note"` alleen voor bewuste, niet-blokkerende
toelichtingen (zoals de cumulatie-opmerking in het voorbeeldbestand).

## Klaar met invullen?

Zodra alle inhoudelijke velden echte waarden hebben, `sourceCoverage` naar waarheid op `true`
staat, en `reviewItems` alleen nog bewuste `"note"`-items bevat (geen open `"review"`-items
meer): open de tool, kies dit profiel aan beide zijden en controleer of de berekening klopt
met een handmatige rekensom.
