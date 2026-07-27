# Gelijkwaardig Belonen standalone

Dit pakket bevat alleen de standalone demo van de module Gelijkwaardig Belonen.
Er zitten geen echte API-sleutels of lokale reviewbeslissingen in.

## Starten

Vereist: Node.js 20 of nieuwer.

**`.env` is verplicht.** `npm start` leest de omgevingsvariabelen in met Node's `--env-file=.env`
(zie `package.json`) — zonder dat bestand stopt de app meteen met een foutmelding ("`.env: not
found`"). Maak het bestand aan, ook als je verder niets invult:

```powershell
Copy-Item .env.example .env
npm start
```

Open daarna:

```text
http://127.0.0.1:3045/gelijkwaardig-belonen
```

Zonder ingevulde tokens draait de app ook, maar dan is alleen de ingebouwde voorbeeld-CAO
beschikbaar en werkt de AFAS-koppeling niet.

## Met eigen Inlenersbeloning API-token of AFAS-koppeling

Vul in je `.env` de gewenste waarden in (zie `.env.example` voor alle opties, waaronder
`INLENERS_API_TOKEN` en de `AFAS_*`-variabelen) en start (opnieuw) met:

```powershell
npm start
```

## Inhoud

- `src/modules/uitzendadministratie/gelijkwaardig-belonen/bedrijfsverzorging-2026.json`
  bevat het ingebouwde voorbeeldprofiel.
- `data/examples/wijzerbelonen/`
  bevat voorbeeld-exports uit Wijzer Belonen om mee te kijken of later te converteren.
- `data/gelijkwaardig-belonen/`
  wordt lokaal aangemaakt als iemand broncontroles accordeert of wijzigt.

## Niet inbegrepen

- De rest van AB Job Service.
- Jouw echte `.env`.
- API-tokens.
- Lokale reviewbeslissingen uit jouw omgeving.
