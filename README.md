# Gelijkwaardig Belonen standalone

Dit pakket bevat alleen de standalone demo van de module Gelijkwaardig Belonen.
Er zitten geen echte API-sleutels of lokale reviewbeslissingen in.

## Starten

Vereist: Node.js 20 of nieuwer.

```powershell
npm start
```

Open daarna:

```text
http://127.0.0.1:3045/gelijkwaardig-belonen
```

## Met eigen Inlenersbeloning API-token

```powershell
Copy-Item .env.example .env
```

Vul daarna in `.env` de waarde `INLENERS_API_TOKEN` in en start met:

```powershell
npm run start:env
```

Zonder token draait de app ook, maar dan is alleen de ingebouwde voorbeeld-CAO beschikbaar.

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
