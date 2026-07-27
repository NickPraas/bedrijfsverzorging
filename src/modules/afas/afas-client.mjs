const DEFAULT_TAKE = 10;
const MAX_TAKE = 100;
const REQUEST_TIMEOUT_MS = 15_000;

function clean(value) {
  return String(value ?? "").trim();
}

function afasConfig() {
  return {
    baseUrl: clean(process.env.AFAS_BASE_URL).replace(/\/+$/, ""),
    token: clean(process.env.AFAS_TOKEN),
    getConnector: clean(process.env.AFAS_GETCONNECTOR)
  };
}

function authHeader(token) {
  return `AfasToken ${Buffer.from(token, "utf8").toString("base64")}`;
}

export function isAfasConfigured() {
  const config = afasConfig();
  return Boolean(config.baseUrl && config.token);
}

// Geeft alleen niet-geheime verbindingsinfo terug (nooit het token) zodat andere modules de
// doel-URL en de afgeleide omgeving kunnen tonen, bijvoorbeeld in een dry-run.
export function afasConnectionInfo() {
  const config = afasConfig();
  return { baseUrl: config.baseUrl, configured: Boolean(config.baseUrl && config.token) };
}

export async function fetchAfasGetConnector({ connector, skip, take, filterFieldId, filterValue } = {}) {
  const config = afasConfig();
  if (!config.baseUrl) {
    const error = new Error("AFAS_BASE_URL is niet geconfigureerd.");
    error.statusCode = 503;
    throw error;
  }
  if (!config.token) {
    const error = new Error("AFAS_TOKEN is niet geconfigureerd.");
    error.statusCode = 503;
    throw error;
  }
  const connectorName = clean(connector || config.getConnector);
  if (!connectorName) {
    const error = new Error("Geen AFAS-connector opgegeven (AFAS_GETCONNECTOR of parameter 'connector').");
    error.statusCode = 400;
    throw error;
  }

  const safeTake = Math.min(Math.max(Math.trunc(Number(take)) || DEFAULT_TAKE, 1), MAX_TAKE);
  const safeSkip = Math.max(Math.trunc(Number(skip)) || 0, 0);

  const url = new URL(`${config.baseUrl}/${encodeURIComponent(connectorName)}`);
  url.searchParams.set("skip", String(safeSkip));
  url.searchParams.set("take", String(safeTake));
  const cleanFilterField = clean(filterFieldId);
  const cleanFilterValue = clean(filterValue);
  if (cleanFilterField && cleanFilterValue) {
    // AFAS REST filter-conventie: filterfieldids/filtervalues/operatortypes, operatortype "1" = gelijk aan.
    url.searchParams.set("filterfieldids", cleanFilterField);
    url.searchParams.set("filtervalues", cleanFilterValue);
    url.searchParams.set("operatortypes", "1");
  }

  let response;
  try {
    response = await fetch(url, {
      headers: {
        Authorization: authHeader(config.token),
        Accept: "application/json"
      },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch {
    const error = new Error("Kon geen verbinding maken met AFAS (netwerk of timeout).");
    error.statusCode = 502;
    throw error;
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      const error = new Error("AFAS wees het verzoek af (401/403): controleer AFAS_TOKEN en de rechten van de GetConnector in AFAS.");
      error.statusCode = 502;
      throw error;
    }
    if (response.status === 404) {
      const error = new Error(`AFAS-connector "${connectorName}" is niet gevonden (404): controleer AFAS_GETCONNECTOR of de meegegeven connectornaam.`);
      error.statusCode = 502;
      throw error;
    }
    const error = new Error(`AFAS gaf HTTP ${response.status}.`);
    error.statusCode = response.status;
    throw error;
  }

  return { connector: connectorName, skip: safeSkip, take: safeTake, data: await response.json() };
}

// Schrijft naar een AFAS UpdateConnector (PUT = wijzig een bestaand record). Gooit een fout met
// `error.network = true` wanneer de fout een netwerk/timeout-probleem is (fetch zelf faalt) in
// plaats van een HTTP-foutstatus van AFAS — de aanroeper moet dat onderscheid maken, want een
// netwerkfout betekent "onbekend of het is verwerkt", geen "mislukt".
export async function postAfasUpdateConnector({ connector, body, method = "PUT" } = {}) {
  const config = afasConfig();
  if (!config.baseUrl) {
    const error = new Error("AFAS_BASE_URL is niet geconfigureerd.");
    error.statusCode = 503;
    throw error;
  }
  if (!config.token) {
    const error = new Error("AFAS_TOKEN is niet geconfigureerd.");
    error.statusCode = 503;
    throw error;
  }
  const connectorName = clean(connector);
  if (!connectorName) {
    const error = new Error("Geen AFAS UpdateConnector opgegeven.");
    error.statusCode = 400;
    throw error;
  }

  const url = `${config.baseUrl}/${encodeURIComponent(connectorName)}`;
  let response;
  try {
    response = await fetch(url, {
      method,
      headers: {
        Authorization: authHeader(config.token),
        Accept: "application/json",
        "Accept-language": "nl-nl",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    });
  } catch {
    const error = new Error("Kon geen verbinding maken met AFAS (netwerk of timeout) — onbekend of de mutatie is verwerkt.");
    error.statusCode = 502;
    error.network = true;
    throw error;
  }

  const rawText = await response.text();
  let parsedBody = null;
  try {
    parsedBody = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsedBody = null;
  }

  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      const error = new Error("AFAS wees het verzoek af (401/403): controleer AFAS_TOKEN en de rechten van de UpdateConnector in AFAS.");
      error.statusCode = 502;
      throw error;
    }
    const error = new Error(clean(parsedBody?.externalMessage || parsedBody?.message || `AFAS gaf HTTP ${response.status} bij het terugschrijven.`));
    error.statusCode = response.status;
    throw error;
  }

  return { connector: connectorName, httpStatus: response.status, url, body: parsedBody };
}
