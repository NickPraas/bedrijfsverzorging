import { fetchAfasGetConnector } from "./afas-client.mjs";

function clean(value) {
  return String(value ?? "").trim();
}

export function createAfasTestService({ sendJson }) {
  async function handle(request, response, url) {
    if (clean(request.method).toUpperCase() !== "GET" || url.pathname !== "/afas-test") return false;

    try {
      const connectorParam = clean(url.searchParams.get("connector"));
      const takeParam = url.searchParams.get("take");
      const skipParam = url.searchParams.get("skip");
      const result = await fetchAfasGetConnector({
        connector: connectorParam || undefined,
        take: takeParam !== null ? Number(takeParam) : undefined,
        skip: skipParam !== null ? Number(skipParam) : undefined
      });
      sendJson(response, 200, { ok: true, ...result });
    } catch (error) {
      const status = Number(error?.statusCode) || 500;
      sendJson(response, status, { ok: false, message: error?.message || "AFAS-testroute kon de aanvraag niet verwerken." });
    }
    return true;
  }

  return { handle };
}
