// DEMO-module: bepaalt of een AFAS-schrijfactie (UpdateConnector) mag worden verstuurd.
// Regel: de werkelijke omgeving wordt afgeleid uit het domein in AFAS_BASE_URL, nooit uit een
// los env-vlaggetje. Versturen mag alleen als die omgeving overduidelijk "test" is. Bij
// "production" of een onherkend domein wordt verzenden hard geblokkeerd; dry-run mag altijd.

function clean(value) {
  return String(value ?? "").trim();
}

export function deriveAfasEnvironment(baseUrl) {
  let hostname = "";
  try {
    hostname = new URL(clean(baseUrl)).hostname.toLowerCase();
  } catch {
    return "unknown";
  }
  if (!hostname) return "unknown";
  if (/(^|\.)resttest\.afas\.online$/.test(hostname)) return "test";
  if (/(^|\.)rest\.afas\.online$/.test(hostname)) return "production";
  return "unknown";
}

export function assertSendAllowed(baseUrl) {
  const environment = deriveAfasEnvironment(baseUrl);
  if (environment !== "test") {
    const error = new Error(
      environment === "production"
        ? "DEMO: versturen naar de AFAS-productieomgeving is hard geblokkeerd in deze demo. Alleen dry-run is mogelijk."
        : "DEMO: de omgeving van AFAS_BASE_URL kon niet met zekerheid als testomgeving worden herkend. Versturen is geblokkeerd; controleer AFAS_BASE_URL."
    );
    error.statusCode = 403;
    error.environment = environment;
    throw error;
  }
  return environment;
}
