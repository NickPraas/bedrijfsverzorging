import http from "node:http";
import { createGelijkwaardigBelonenService } from "../modules/uitzendadministratie/gelijkwaardig-belonen-service.mjs";

const APP_HOST = String(process.env.APP_HOST || "127.0.0.1").trim() || "127.0.0.1";
const APP_PORT = Number(process.env.APP_PORT || 3045) || 3045;

function sendJson(response, statusCode, payload, headers = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...headers
  });
  response.end(body);
}

function sendHtml(response, html, headers = {}) {
  response.writeHead(200, {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Length": Buffer.byteLength(html),
    "Cache-Control": "no-store",
    ...headers
  });
  response.end(html);
}

function sendBinary(response, statusCode, bytes, contentType, headers = {}) {
  response.writeHead(statusCode, {
    "Content-Type": contentType,
    "Content-Length": bytes.length,
    ...headers
  });
  response.end(bytes);
}

const accessContext = {
  principal: {
    username: "standalone",
    displayName: "Standalone gebruiker"
  },
  hasPermission(permission) {
    return permission === "gelijkwaardig_belonen.view" || permission === "gelijkwaardig_belonen.manage";
  }
};

const service = createGelijkwaardigBelonenService({
  sendJson,
  sendHtml,
  sendBinary,
  embedAllowedOrigins: ["'self'"]
});

const server = http.createServer(async (request, response) => {
  const url = new URL(request.url || "/", `http://${request.headers.host || `${APP_HOST}:${APP_PORT}`}`);
  if (url.pathname === "/") {
    response.writeHead(302, { Location: "/gelijkwaardig-belonen" });
    response.end();
    return;
  }

  const handled = await service.handle(request, response, url, accessContext);
  if (!handled) {
    sendJson(response, 404, { ok: false, message: "Niet gevonden." });
  }
});

server.listen(APP_PORT, APP_HOST, () => {
  console.log(`Gelijkwaardig Belonen standalone draait op http://${APP_HOST}:${APP_PORT}/gelijkwaardig-belonen`);
  console.log(`Inlenersbeloning API: ${process.env.INLENERS_API_TOKEN ? "geconfigureerd" : "niet geconfigureerd; alleen voorbeeld-CAO beschikbaar"}`);
});
