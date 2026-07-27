// ============================================================================
// DEMO-MODULE — beperkte scope, geen productie-implementatie.
// Toont alleen de flow: AFAS-plaatsing ophalen -> fictief demo-bedrag berekenen ->
// dry-run tonen -> na expliciete bevestiging terugschrijven naar ÉÉN vast, configureerbaar
// veld via een UpdateConnector -> uitkomst tonen (inclusief "onbekend" bij netwerkfouten).
// Bewust WEGGELATEN (zie PLAN.md, sectie "Demo-scope"): klant->cao-matching, de volledige
// accordeer-workflow met snapshots, een idempotentie-store, correcties/intrekkingen en
// echte gebruikersidentiteit/rechten.
// ============================================================================

import fs from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveProjectPath } from "../../../lib/runtime-config.mjs";
import { fetchAfasGetConnector, postAfasUpdateConnector, afasConnectionInfo } from "../afas-client.mjs";
import { deriveAfasEnvironment, assertSendAllowed } from "../afas-write-guard.mjs";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const FRONTEND_DIR = join(MODULE_DIR, "frontend");
const DEMO_LOG_PATH = resolveProjectPath(join("data", "uitzendadministratie", "afas-plaatsing-demo", "afas-plaatsing-demo-log.jsonl"));
const DEFAULT_TAKE = 25;
const JSON_BODY_MAX_BYTES = 16 * 1024;

let frontendCache = null;
let logWriteQueue = Promise.resolve();

function clean(value) {
  return String(value ?? "").trim();
}

function demoConfig() {
  return {
    getConnector: clean(process.env.AFAS_PLACEMENT_GETCONNECTOR),
    updateConnector: clean(process.env.AFAS_PLACEMENT_UPDATECONNECTOR),
    amountField: clean(process.env.AFAS_PLACEMENT_AMOUNT_FIELD)
  };
}

function requireConfig(config) {
  const missing = Object.entries({
    AFAS_PLACEMENT_GETCONNECTOR: config.getConnector,
    AFAS_PLACEMENT_UPDATECONNECTOR: config.updateConnector,
    AFAS_PLACEMENT_AMOUNT_FIELD: config.amountField
  }).filter(([, value]) => !value).map(([name]) => name);
  if (missing.length) {
    const error = new Error(`DEMO niet geconfigureerd: vul ${missing.join(", ")} in .env in.`);
    error.statusCode = 503;
    throw error;
  }
}

// -- Logging: één regel per actie, append-only, nooit het token. ------------------------------

function queueLogWrite(task) {
  const next = logWriteQueue.then(task, task);
  logWriteQueue = next.catch(() => {});
  return next;
}

function logDemoAction(event) {
  return queueLogWrite(() => {
    const dir = dirname(DEMO_LOG_PATH);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const line = `${JSON.stringify({ timestamp: new Date().toISOString(), ...event })}\n`;
    fs.appendFileSync(DEMO_LOG_PATH, line, "utf8");
  });
}

// -- Plaatsingen: ruwe rijen uit de GetConnector "BVZ_plaatsingscontracten". --------------------
// Deze connector geeft leesbare, gealiaste kolomnamen terug (geen AFAS-veldcodes) — bevestigd
// tegen de echte testomgeving. "Plaatsing" is het sleutelveld en daarom ook het plaatsing-id
// dat de rest van deze module gebruikt. Deze kolomnamen zijn specifiek voor déze GetConnector
// (een "view"); bij een andere/nieuwe connector moet deze mapping opnieuw gecontroleerd worden.

function extractId(raw) {
  return clean(raw?.Plaatsing);
}

function extractHighlights(raw) {
  return {
    employeeName: clean(raw?.Naam),
    clientName: clean(raw?.Klant),
    startDate: clean(raw?.Begindatum),
    endDate: clean(raw?.Einddatum)
  };
}

function extractRows(rawData) {
  if (Array.isArray(rawData?.rows)) return rawData.rows;
  if (Array.isArray(rawData)) return rawData;
  return [];
}

async function loadPlacements({ skip, take }) {
  const config = demoConfig();
  requireConfig(config);
  const result = await fetchAfasGetConnector({ connector: config.getConnector, skip, take });
  const rows = extractRows(result.data);
  return {
    connector: result.connector,
    skip: result.skip,
    take: result.take,
    plaatsingen: rows.map((raw) => ({
      id: extractId(raw),
      highlights: extractHighlights(raw),
      fields: raw
    }))
  };
}

// -- DEMO-berekening: bewust fictief, alleen om de flow te tonen. ------------------------------
// Deterministisch afgeleid uit het plaatsing-id (geen echte cao-logica, geen echte comparison-
// engine-aanroep) zodat dezelfde plaatsing steeds hetzelfde demo-bedrag laat zien.

function calculateDemoAmount(placementId) {
  const digest = createHash("sha256").update(clean(placementId)).digest();
  const seed = digest.readUInt32BE(0);
  const raw = 0.5 + (seed % 30000) / 10000; // fictieve toeslag tussen 0,50 en 3,50 per uur
  return Math.round(raw * 10000) / 10000; // 4 decimalen, zodat afronding zichtbaar is
}

// Nooit naar beneden afronden: een tekortbetaling mag nooit ontstaan door afronding.
function roundUpToTwoDecimals(value) {
  return Math.ceil(Number(value) * 100) / 100;
}

function buildDemoAmount(placementId) {
  const raw = calculateDemoAmount(placementId);
  return { raw, rounded: roundUpToTwoDecimals(raw) };
}

// -- Verplichte velden op de plaatsing: bevestigde AFAS-veldcodes voor de UpdateConnector
// PtPlacementContract (vast, niet per omgeving verschillend — in tegenstelling tot het vrije
// toeslagveld, dat wel via env geconfigureerd wordt). Moeten allemaal meegestuurd worden, ook
// als alleen het toeslagveld wijzigt, anders dreigt een PUT bestaande gegevens te overschrijven.
// De koppeling naar de kolomnamen van de GetConnector is hieronder in extractRequiredFields
// bevestigd: Plaatsing/Begindatum/Medewerker/Klantovereenkomst/FunctieCode/Werkgever. --------

const REQUIRED_FIELD_CODES = ["PcCo", "DaBe", "EmId", "PrId", "FuId", "ErId"];

// AFAS-schermen tonen dd-mm-yyyy; de UpdateConnector-payload verwacht ISO (yyyy-mm-dd). Deze
// functie accepteert beide vormen (en een ISO-datumtijd) en normaliseert naar yyyy-mm-dd.
export function toIsoDate(value) {
  const raw = clean(value);
  if (!raw) return "";
  const isoMatch = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const dutchMatch = raw.match(/^(\d{2})-(\d{2})-(\d{4})/);
  if (dutchMatch) return `${dutchMatch[3]}-${dutchMatch[2]}-${dutchMatch[1]}`;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? "" : parsed.toISOString().slice(0, 10);
}

function extractRequiredFields(raw) {
  const values = {
    PcCo: clean(raw?.Plaatsing),
    DaBe: toIsoDate(raw?.Begindatum),
    EmId: clean(raw?.Medewerker),
    PrId: clean(raw?.Klantovereenkomst),
    FuId: clean(raw?.FunctieCode),
    ErId: clean(raw?.Werkgever)
  };
  const missing = REQUIRED_FIELD_CODES.filter((code) => !values[code]);
  return { values, missing };
}

// GET-voor-PUT: haalt de actuele plaatsing opnieuw en specifiek op (filter op de kolom
// "Plaatsing"), in plaats van waarden te verzinnen of oudere, mogelijk verlopen lijstgegevens
// te hergebruiken. Wordt zowel voor dry-run als (opnieuw, vers) voor send aangeroepen.
async function fetchPlacementRecord(config, placementId) {
  const result = await fetchAfasGetConnector({
    connector: config.getConnector,
    filterFieldId: "Plaatsing",
    filterValue: placementId,
    take: 1
  });
  const raw = extractRows(result.data)[0];
  if (!raw) {
    const error = new Error(`Plaatsing "${placementId}" is niet (meer) gevonden via de GetConnector.`);
    error.statusCode = 404;
    throw error;
  }
  return raw;
}

// -- Terugschrijven: payload-opbouw wordt door dry-run én send gebruikt, zodat "wat je ziet is
// wat verstuurd wordt" gegarandeerd is. --------------------------------------------------------

function buildUpdatePayload(config, requiredFieldValues, roundedAmount) {
  return {
    [config.updateConnector]: {
      Element: {
        "@PcCo": requiredFieldValues.PcCo,
        Fields: {
          DaBe: requiredFieldValues.DaBe,
          EmId: requiredFieldValues.EmId,
          PrId: requiredFieldValues.PrId,
          FuId: requiredFieldValues.FuId,
          ErId: requiredFieldValues.ErId,
          [config.amountField]: roundedAmount
        }
      }
    }
  };
}

const MASKED_HEADERS = Object.freeze({
  "Content-Type": "application/json",
  Accept: "application/json",
  "Accept-language": "nl-nl",
  Authorization: "AfasToken ••••• (gemaskeerd, nooit getoond of gelogd)"
});

// Eén gedeelde voorbereiding voor dry-run én send: haalt de plaatsing vers op (GET voor PUT),
// controleert verplichte velden en bouwt — alleen als niets ontbreekt — de exacte payload.
async function prepareMutation(placementId) {
  const config = demoConfig();
  requireConfig(config);
  const connection = afasConnectionInfo();
  const environment = deriveAfasEnvironment(connection.baseUrl);
  const amount = buildDemoAmount(placementId);
  const raw = await fetchPlacementRecord(config, placementId);
  const required = extractRequiredFields(raw);
  const blocked = required.missing.length > 0;
  const payload = blocked ? null : buildUpdatePayload(config, required.values, amount.rounded);
  return { config, connection, environment, amount, required, blocked, payload };
}

function dryRunResponse(placementId, prepared) {
  return {
    placementId,
    amount: prepared.amount,
    connector: prepared.config.updateConnector,
    amountField: prepared.config.amountField,
    method: "PUT",
    targetUrl: prepared.connection.baseUrl ? `${prepared.connection.baseUrl}/${prepared.config.updateConnector}` : "",
    headers: MASKED_HEADERS,
    requiredFields: prepared.required.values,
    missingFields: prepared.required.missing,
    blocked: prepared.blocked,
    payload: prepared.payload,
    environment: {
      detected: prepared.environment,
      allowedToSend: prepared.environment === "test" && !prepared.blocked,
      baseUrlConfigured: prepared.connection.configured
    }
  };
}

// -- HTTP-body helper (zelfde patroon als de rest van het project). ---------------------------

async function readJsonBody(request) {
  const chunks = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > JSON_BODY_MAX_BYTES) {
      const error = new Error("Bericht is te groot.");
      error.statusCode = 413;
      throw error;
    }
    chunks.push(buffer);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    const error = new Error("Ongeldige JSON in request-body.");
    error.statusCode = 400;
    throw error;
  }
}

// -- Frontend-bundel (statisch, geen context-injectie: deze demo heeft geen echte identiteit). --

function loadFrontendFiles() {
  if (frontendCache) return frontendCache;
  const indexPath = join(FRONTEND_DIR, "index.html");
  if (!fs.existsSync(indexPath)) return null;
  frontendCache = {
    indexHtml: fs.readFileSync(indexPath, "utf8"),
    assets: new Map([
      ["app.js", { contentType: "text/javascript; charset=utf-8", bytes: fs.readFileSync(join(FRONTEND_DIR, "app.js")) }],
      ["styles.css", { contentType: "text/css; charset=utf-8", bytes: fs.readFileSync(join(FRONTEND_DIR, "styles.css")) }]
    ])
  };
  return frontendCache;
}

export function createPlaatsingDemoService({ sendJson, sendHtml, sendBinary }) {
  async function handle(request, response, url) {
    const method = clean(request.method).toUpperCase();

    try {
      if (method === "GET" && url.pathname === "/plaatsing-demo") {
        const bundle = loadFrontendFiles();
        if (!bundle) {
          sendJson(response, 503, { ok: false, message: "Frontend voor de plaatsing-demo ontbreekt." });
          return true;
        }
        sendHtml(response, bundle.indexHtml);
        return true;
      }

      if (method === "GET" && url.pathname.startsWith("/plaatsing-demo/assets/")) {
        const bundle = loadFrontendFiles();
        const asset = bundle?.assets.get(url.pathname.split("/").pop());
        if (!asset) {
          sendJson(response, 404, { ok: false, message: "Asset niet gevonden." });
          return true;
        }
        sendBinary(response, 200, asset.bytes, asset.contentType, { "Cache-Control": "private, max-age=300" });
        return true;
      }

      if (method === "GET" && url.pathname === "/api/plaatsing-demo/plaatsingen") {
        const takeParam = url.searchParams.get("take");
        const skipParam = url.searchParams.get("skip");
        const result = await loadPlacements({
          take: takeParam !== null ? Number(takeParam) : DEFAULT_TAKE,
          skip: skipParam !== null ? Number(skipParam) : undefined
        });
        sendJson(response, 200, { ok: true, ...result });
        return true;
      }

      if (method === "POST" && url.pathname === "/api/plaatsing-demo/berekenen") {
        const body = await readJsonBody(request);
        const placementId = clean(body.placementId);
        if (!placementId) {
          sendJson(response, 400, { ok: false, message: "Geen plaatsing gekozen." });
          return true;
        }
        const amount = buildDemoAmount(placementId);
        sendJson(response, 200, {
          ok: true,
          placementId,
          amount,
          toelichting: "DEMO: fictieve, vereenvoudigde waarde — geen echte cao-berekening. Alleen om de flow te tonen."
        });
        return true;
      }

      if (method === "POST" && url.pathname === "/api/plaatsing-demo/dry-run") {
        const body = await readJsonBody(request);
        const placementId = clean(body.placementId);
        if (!placementId) {
          sendJson(response, 400, { ok: false, message: "Geen plaatsing gekozen." });
          return true;
        }
        const prepared = await prepareMutation(placementId);
        const dryRun = dryRunResponse(placementId, prepared);
        await logDemoAction({ action: "dry-run-getoond", placementId, environment: dryRun.environment.detected, blocked: dryRun.blocked, missingFields: dryRun.missingFields });
        sendJson(response, 200, { ok: true, ...dryRun });
        return true;
      }

      if (method === "POST" && url.pathname === "/api/plaatsing-demo/send") {
        const body = await readJsonBody(request);
        const placementId = clean(body.placementId);
        if (!placementId) {
          sendJson(response, 400, { ok: false, message: "Geen plaatsing gekozen." });
          return true;
        }
        if (body.confirm !== true) {
          sendJson(response, 400, { ok: false, message: "Verzenden vereist een expliciete bevestiging (confirm: true) na het bekijken van de dry-run." });
          return true;
        }

        // Vers opnieuw ophalen (niet de eerder getoonde dry-run hergebruiken) — de plaatsing kan
        // in de tussentijd gewijzigd zijn, en verplichte velden mogen nooit verzonnen worden.
        const prepared = await prepareMutation(placementId);

        if (prepared.blocked) {
          await logDemoAction({ action: "send-geweigerd", placementId, reason: "verplicht-veld-ontbreekt", missingFields: prepared.required.missing });
          sendJson(response, 200, {
            ok: true,
            outcome: "rejected",
            missingFields: prepared.required.missing,
            message: `Verzenden geblokkeerd: verplicht veld/velden ontbreken (${prepared.required.missing.join(", ")}). Er is niets verstuurd.`
          });
          return true;
        }

        let environment;
        try {
          environment = assertSendAllowed(prepared.connection.baseUrl);
        } catch (guardError) {
          await logDemoAction({ action: "send-geweigerd", placementId, environment: guardError.environment || "unknown", message: guardError.message });
          sendJson(response, guardError.statusCode || 403, { ok: false, outcome: "rejected", message: guardError.message });
          return true;
        }

        try {
          const result = await postAfasUpdateConnector({ connector: prepared.config.updateConnector, body: prepared.payload, method: "PUT" });
          await logDemoAction({ action: "send-geslaagd", placementId, environment, httpStatus: result.httpStatus });
          sendJson(response, 200, { ok: true, outcome: "sent", httpStatus: result.httpStatus, amount: prepared.amount });
          return true;
        } catch (sendError) {
          if (sendError.network) {
            await logDemoAction({ action: "send-onbekend", placementId, environment, message: sendError.message });
            sendJson(response, 200, {
              ok: true,
              outcome: "unknown",
              amount: prepared.amount,
              message: "Onbekend of AFAS deze mutatie heeft verwerkt door een netwerk- of time-outfout. Controleer handmatig in AFAS voordat je het opnieuw probeert."
            });
            return true;
          }
          await logDemoAction({ action: "send-mislukt", placementId, environment, statusCode: sendError.statusCode, message: sendError.message });
          sendJson(response, 200, { ok: true, outcome: "failed", amount: prepared.amount, message: sendError.message });
          return true;
        }
      }
    } catch (error) {
      const status = Number(error?.statusCode) || 500;
      sendJson(response, status, { ok: false, message: error?.message || "De plaatsing-demo kon de aanvraag niet verwerken." });
      return true;
    }

    return false;
  }

  return { handle };
}
