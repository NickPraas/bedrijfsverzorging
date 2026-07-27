import fs from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { resolveProjectPath } from "../../lib/runtime-config.mjs";
import {
  compareProfiles,
  defaultScenario,
  normalizeInlenersRemuneration,
  prepareBuiltinProfile
} from "./gelijkwaardig-belonen/comparison-engine.mjs";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const FEATURE_DIR = join(MODULE_DIR, "gelijkwaardig-belonen");
const FRONTEND_DIR = join(FEATURE_DIR, "frontend");
const BUILTIN_PROFILES_DIR = join(FEATURE_DIR, "builtin-profiles");
const DEFAULT_BUILTIN_PROFILE_ID = "cao-bedrijfsverzorgingsdiensten-2026";
const SOURCE_COVERAGE_LABELS = {
  workingTime: "Arbeidstijd en pauzes",
  allowances: "Toeslagen",
  vacation: "Vakantie-uren en feestdagen",
  specialLeave: "Bijzonder verlof",
  sickPay: "Loondoorbetaling bij ziekte",
  reimbursements: "Vergoedingen",
  sustainable: "Duurzame inzetbaarheid",
  insurance: "Verzekeringen",
  other: "Overige voorwaarden",
  pension: "Pensioen"
};
const API_TIMEOUT_MS = 15_000;
const CATALOG_CACHE_MS = 5 * 60 * 1000;
const PROFILE_CACHE_MS = 15 * 60 * 1000;
const JSON_BODY_MAX_BYTES = 256 * 1024;
const CATALOG_PROFILE_CONCURRENCY = 6;
const REVIEW_DECISION_DATA_ROOT = resolveProjectPath(
  process.env.APP_GELIJKWAARDIG_BELONEN_DATA_ROOT,
  join("data", "uitzendadministratie", "gelijkwaardig-belonen")
);
const REVIEW_DECISIONS_PATH = join(REVIEW_DECISION_DATA_ROOT, "review-decisions.json");
const REVIEW_AUDIT_PATH = join(REVIEW_DECISION_DATA_ROOT, "review-decision-audit.jsonl");
const REVIEW_NOTE_MAX_LENGTH = 1_000;

let frontendCache = null;
let builtinProfilesCache = null;
let catalogCache = null;
const profileCache = new Map();
let reviewStoreWriteQueue = Promise.resolve();

function clean(value) {
  return String(value ?? "").trim();
}

function asArray(value) {
  if (Array.isArray(value)) return value;
  return value === null || value === undefined ? [] : [value];
}

function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

function ensureReviewDataDir() {
  if (!fs.existsSync(REVIEW_DECISION_DATA_ROOT)) fs.mkdirSync(REVIEW_DECISION_DATA_ROOT, { recursive: true });
}

function readReviewDecisions() {
  try {
    if (!fs.existsSync(REVIEW_DECISIONS_PATH)) return { version: 1, decisions: {} };
    const parsed = JSON.parse(fs.readFileSync(REVIEW_DECISIONS_PATH, "utf8"));
    return parsed && typeof parsed === "object" ? { version: 1, decisions: parsed.decisions || {} } : { version: 1, decisions: {} };
  } catch {
    return { version: 1, decisions: {} };
  }
}

function queueReviewStoreWrite(task) {
  const next = reviewStoreWriteQueue.then(task, task);
  reviewStoreWriteQueue = next.catch(() => {});
  return next;
}

function writeReviewDecisions(store) {
  ensureReviewDataDir();
  fs.writeFileSync(REVIEW_DECISIONS_PATH, JSON.stringify(store, null, 2), "utf8");
}

function appendReviewAudit(event) {
  ensureReviewDataDir();
  fs.appendFileSync(REVIEW_AUDIT_PATH, `${JSON.stringify(event)}\n`, "utf8");
}

function sourceRevision(profile) {
  const source = profile?.source || {};
  return clean(source.publishedAt || source.label || profile?.validFrom || "onbekend");
}

function reviewKey(profile, item) {
  return sha256([profile?.id, sourceRevision(profile), item?.category, item?.text].map(clean).join("\u001f"));
}

function reviewItemFromProfile(profile, key) {
  return asArray(profile?.reviewItems).map((item) => {
    const text = clean(item?.text ?? item);
    const level = clean(item?.level || (profile.sourceType === "builtin-cao" ? "note" : "review"));
    const category = clean(item?.category || (profile.sourceType === "builtin-cao" ? "Aanname" : "Broncontrole"));
    return { ...(typeof item === "object" && item ? item : {}), text, level, category, reviewKey: reviewKey(profile, { text, category }) };
  }).find((item) => item.text && item.reviewKey === clean(key)) || null;
}

function applyStoredReviewOverrides(profile, store = readReviewDecisions()) {
  const effective = structuredClone(profile);
  const allowanceById = new Map(asArray(effective.allowances).map((rule) => [clean(rule.id), rule]));
  for (const rawItem of asArray(effective.reviewItems)) {
    const item = {
      ...(typeof rawItem === "object" && rawItem ? rawItem : {}),
      text: clean(rawItem?.text ?? rawItem),
      category: clean(rawItem?.category || (effective.sourceType === "builtin-cao" ? "Aanname" : "Broncontrole"))
    };
    const key = reviewKey(effective, item);
    const decision = store.decisions?.[`${effective.id}::${key}`];
    if (decision?.status !== "acknowledged" || decision.sourceRevision !== sourceRevision(effective)) continue;
    for (const override of asArray(decision.override?.rules)) {
      const rule = allowanceById.get(clean(override?.ruleId));
      if (!rule) continue;
      rule.percentage = Number(override.percentage);
      rule.reviewOverride = {
        decisionId: key,
        decidedAt: decision.decidedAt,
        decidedBy: decision.decidedBy
      };
    }
  }
  return effective;
}

function sourceFreshness(profile, now = new Date()) {
  const publishedAt = clean(profile?.source?.publishedAt);
  const parsed = publishedAt ? new Date(publishedAt) : null;
  const validDate = parsed && Number.isFinite(parsed.getTime());
  const ageDays = validDate ? Math.max(0, Math.floor((now.getTime() - parsed.getTime()) / 86_400_000)) : null;
  return {
    profileId: clean(profile?.id),
    profileTitle: clean(profile?.title),
    companyName: clean(profile?.companyName),
    publishedAt,
    validFrom: clean(profile?.validFrom),
    validTo: clean(profile?.validTo),
    ageDays,
    status: !validDate ? "unknown" : ageDays > 365 ? "stale" : "current"
  };
}

function apiConfig() {
  const configuredBase = clean(process.env.INLENERS_API_BASE_URL || "https://mijn.inlenersbeloning.com").replace(/\/+$/, "");
  return {
    baseUrl: /\/api\/v\d+$/i.test(configuredBase) ? configuredBase : `${configuredBase}/api/v8`,
    token: clean(process.env.INLENERS_API_TOKEN || "")
  };
}

// Laadt elk *.json-bestand in builtin-profiles/ als een los ingebouwd profiel — een nieuw
// bestand daar neerzetten is genoeg om het in de catalogus te laten verschijnen, zonder dat
// hier iets aan de code hoeft te wijzigen. Zie builtin-profiles/INVULINSTRUCTIE.md.
function loadBuiltinProfiles() {
  if (builtinProfilesCache) return builtinProfilesCache;
  const map = new Map();
  const files = fs.existsSync(BUILTIN_PROFILES_DIR)
    ? fs.readdirSync(BUILTIN_PROFILES_DIR).filter((name) => name.toLowerCase().endsWith(".json")).sort()
    : [];
  for (const file of files) {
    const parsed = JSON.parse(fs.readFileSync(join(BUILTIN_PROFILES_DIR, file), "utf8"));
    const profile = prepareBuiltinProfile(parsed);
    if (!clean(profile.id)) continue;
    map.set(clean(profile.id), profile);
  }
  builtinProfilesCache = map;
  return builtinProfilesCache;
}

function listBuiltinProfiles() {
  return [...loadBuiltinProfiles().values()];
}

function getBuiltinProfile(id) {
  return loadBuiltinProfiles().get(clean(id)) || null;
}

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

async function apiRequest(pathname) {
  const config = apiConfig();
  if (!config.token) {
    const error = new Error("INLENERS_API_TOKEN is niet geconfigureerd voor de webserver.");
    error.statusCode = 503;
    throw error;
  }
  const response = await fetch(`${config.baseUrl}${pathname}`, {
    headers: {
      Authorization: `Bearer ${config.token}`,
      Accept: "application/json"
    },
    signal: AbortSignal.timeout(API_TIMEOUT_MS)
  });
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const error = new Error(clean(payload?.detail || payload?.title || `Inlenersbeloning API gaf HTTP ${response.status}.`));
    error.statusCode = response.status === 401 || response.status === 403 ? 502 : response.status;
    throw error;
  }
  return response.json();
}

function profileKey(companyId, partnerId, remunerationId) {
  return [companyId, partnerId, remunerationId].map(clean).join("::");
}

function parseProfileKey(value) {
  const parts = clean(value).split("::");
  if (parts.length !== 3 || parts.some((part) => !part)) return null;
  return { companyId: parts[0], partnerId: parts[1], remunerationId: parts[2] };
}

async function mapWithConcurrency(items, concurrency, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

async function fetchApiProfile(item) {
  const cached = profileCache.get(clean(item?.id));
  if (cached && Date.now() - cached.loadedAt < PROFILE_CACHE_MS) return cached.profile;
  const parsed = parseProfileKey(item?.id);
  if (!parsed) {
    const error = new Error("Ongeldige profielverwijzing in de Inlenersbeloning-catalogus.");
    error.statusCode = 502;
    throw error;
  }
  const query = item.intermediaryId ? `?intermediaryID=${encodeURIComponent(item.intermediaryId)}` : "";
  const raw = await apiRequest(
    `/remuneration/${encodeURIComponent(parsed.companyId)}/${encodeURIComponent(parsed.partnerId)}/${encodeURIComponent(parsed.remunerationId)}${query}`
  );
  const profile = normalizeInlenersRemuneration(raw, item);
  profileCache.set(clean(item.id), { loadedAt: Date.now(), profile });
  return profile;
}

function builtinCatalogEntry(builtin) {
  return {
    id: builtin.id,
    sourceType: builtin.sourceType,
    title: builtin.title,
    companyName: builtin.companyName,
    caoName: builtin.caoName,
    validFrom: builtin.validFrom,
    validTo: builtin.validTo
  };
}

async function fetchCatalog({ force = false } = {}) {
  const now = Date.now();
  if (!force && catalogCache && now - catalogCache.loadedAt < CATALOG_CACHE_MS) return catalogCache.payload;

  const builtins = listBuiltinProfiles();
  if (!apiConfig().token) {
    const payload = {
      ok: true,
      apiConfigured: false,
      loadedAt: new Date().toISOString(),
      profiles: builtins.map(builtinCatalogEntry),
      companies: [],
      warnings: ["Inlenersbeloning API is niet geconfigureerd; alleen de ingebouwde cao-profielen zijn beschikbaar."]
    };
    catalogCache = { loadedAt: now, payload };
    return payload;
  }

  const companies = asArray(await apiRequest("/company"));
  const companyResults = await Promise.all(companies.map(async (company) => {
    try {
      const partners = asArray(await apiRequest(`/partner/${encodeURIComponent(clean(company.id))}`));
      return { company, partners, error: "" };
    } catch (error) {
      return { company, partners: [], error: error.message };
    }
  }));

  const apiProfiles = [];
  for (const result of companyResults) {
    for (const partner of result.partners) {
      for (const remuneration of asArray(partner?.remunerations)) {
        if (!clean(remuneration?.id)) continue;
        apiProfiles.push({
          id: profileKey(result.company.id, partner.id, remuneration.id),
          sourceType: "inlenersbeloning-api",
          title: clean(remuneration.title || `Inlenersbeloning van ${partner.businessName}`),
          companyName: clean(partner.businessName),
          commerceNumber: clean(partner.commerceNumber),
          ownerCompanyName: clean(result.company.businessName),
          companyId: clean(result.company.id),
          partnerId: clean(partner.id),
          remunerationId: clean(remuneration.id),
          intermediaryId: clean(remuneration.intermediaryID)
        });
      }
    }
  }

  apiProfiles.sort((left, right) => left.companyName.localeCompare(right.companyName, "nl"));
  const profileWarnings = [];
  await mapWithConcurrency(apiProfiles, CATALOG_PROFILE_CONCURRENCY, async (item) => {
    try {
      const profile = await fetchApiProfile(item);
      item.caoName = clean(profile.caoName);
      item.validFrom = clean(profile.validFrom);
      item.validTo = clean(profile.validTo);
      item.workingHoursPerWeek = Number(profile.workingHoursPerWeek) || 0;
      item.functionCount = asArray(profile.functions).length;
    } catch (error) {
      item.caoName = "";
      profileWarnings.push(`${item.companyName}: cao-indeling kon niet worden opgehaald (${error.message}).`);
    }
  });
  const payload = {
    ok: true,
    apiConfigured: Boolean(apiConfig().token),
    loadedAt: new Date().toISOString(),
    profiles: [...builtins.map(builtinCatalogEntry), ...apiProfiles],
    companies: companyResults.map(({ company, partners, error }) => ({
      id: clean(company.id),
      name: clean(company.businessName),
      type: clean(company.type),
      partnerCount: partners.length,
      error
    })),
    warnings: [
      ...companyResults.filter((item) => item.error).map((item) => `${clean(item.company.businessName)}: ${item.error}`),
      ...profileWarnings
    ]
  };
  catalogCache = { loadedAt: now, payload };
  return payload;
}

async function loadProfile(id) {
  const builtin = getBuiltinProfile(id);
  if (builtin) return builtin;

  const cached = profileCache.get(clean(id));
  if (cached && Date.now() - cached.loadedAt < PROFILE_CACHE_MS) return cached.profile;

  const parsed = parseProfileKey(id);
  if (!parsed) {
    const error = new Error("Onbekend arbeidsvoorwaardenprofiel.");
    error.statusCode = 404;
    throw error;
  }
  const catalog = await fetchCatalog();
  const item = catalog.profiles.find((profile) => profile.id === id);
  if (!item) {
    const error = new Error("Het gekozen bedrijf staat niet in de beschikbare API-profielen.");
    error.statusCode = 404;
    throw error;
  }

  return fetchApiProfile(item);
}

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

// Een handmatig vastgelegd profiel (sourceType "builtin-cao") is nooit tegen een live externe
// bron gecontroleerd, ook niet als sourceCoverage overal op true staat. Dit is een permanent,
// altijd getoond kenmerk — in tegenstelling tot comparison.status, dat alleen "review" wordt
// zolang er daadwerkelijk gegevens ontbreken (zie coverage.blockingCount in comparison-engine).
// Zie de uitleg bij deze wijziging voor de afweging die hierin is gemaakt.
function manualSourceWarnings(profiles) {
  return asArray(profiles).filter((profile) => profile?.sourceType === "builtin-cao").map((profile) => {
    const coverage = profile.sourceCoverage || {};
    const missingCoverageAreas = Object.entries(SOURCE_COVERAGE_LABELS)
      .filter(([key]) => coverage[key] !== true)
      .map(([, label]) => label);
    return {
      profileId: profile.id,
      profileTitle: profile.title,
      companyName: profile.companyName,
      missingCoverageAreas
    };
  });
}

function applyReviewDecisions(comparison, profiles) {
  const store = readReviewDecisions();
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));
  const activeReviewItems = [];
  const acknowledgedReviewItems = [];
  for (const item of asArray(comparison.reviewItems)) {
    const profile = profileById.get(item.profileId);
    const key = profile ? reviewKey(profile, item) : "";
    const decision = key ? store.decisions?.[`${item.profileId}::${key}`] : null;
    const enriched = { ...item, reviewKey: key };
    if (item.level === "review" && decision?.status === "acknowledged" && decision.sourceRevision === sourceRevision(profile)) {
      acknowledgedReviewItems.push({ ...enriched, decision });
    } else {
      activeReviewItems.push(enriched);
    }
  }
  const blockingReviewItems = activeReviewItems.filter((item) => item.level === "review");
  comparison.reviewItems = activeReviewItems;
  comparison.acknowledgedReviewItems = acknowledgedReviewItems;
  comparison.comparedAt = new Date().toISOString();
  comparison.sourceFreshness = profiles.map((profile) => sourceFreshness(profile));
  comparison.status = comparison.advice.annual <= 0.01
    ? blockingReviewItems.length || comparison.coverage?.blockingCount ? "review" : "equivalent"
    : blockingReviewItems.length || comparison.coverage?.blockingCount ? "review" : "shortfall";
  comparison.checks = asArray(comparison.checks).map((check) => check.id !== "conditions" ? check : {
    ...check,
    status: blockingReviewItems.length || comparison.coverage?.blockingCount ? "review" : "pass",
    detail: blockingReviewItems.length || comparison.coverage?.blockingCount
      ? `${blockingReviewItems.length} bronpunt(en) en ${comparison.coverage?.blockingCount || 0} ${comparison.coverage?.blockingCount === 1 ? "dekkingsonderdeel" : "dekkingsonderdelen"} vragen controle.`
      : "Alle gebruikte voorwaarden zijn automatisch gewaardeerd of aantoonbaar geaccordeerd."
  });
  comparison.manualSourceWarnings = manualSourceWarnings(profiles);
  return comparison;
}

function validateReviewOverride(review, override) {
  if (review.kind !== "allowance-interpretation") {
    const error = new Error("Alleen een toeslaginterpretatie kan met percentages worden aangepast.");
    error.statusCode = 400;
    throw error;
  }
  const proposedIds = new Set(asArray(review.proposedRules).map((rule) => clean(rule.ruleId)));
  const rules = asArray(override?.rules).map((rule) => ({
    ruleId: clean(rule?.ruleId),
    percentage: Number(rule?.percentage)
  }));
  if (!rules.length || rules.some((rule) => !proposedIds.has(rule.ruleId) || !Number.isFinite(rule.percentage) || rule.percentage < 0 || rule.percentage > 500)) {
    const error = new Error("Vul voor iedere aangepaste toeslag een percentage tussen 0 en 500 in.");
    error.statusCode = 400;
    throw error;
  }
  return { rules };
}

async function saveReviewDecision({ profile, review, action, note, override, actor }) {
  const normalizedAction = clean(action);
  const normalizedNote = clean(note);
  if (!["acknowledge", "override", "deviation", "reopen"].includes(normalizedAction)) {
    const error = new Error("Onbekende actie voor broncontrole.");
    error.statusCode = 400;
    throw error;
  }
  if (normalizedAction === "acknowledge" && ["missing-value", "allowance-unresolved", "unvalued-condition"].includes(review.kind)) {
    throw new Error("Dit controlepunt kan niet alleen worden geaccordeerd; vul de bron of rekenregel aan.");
  }
  if (["override", "deviation"].includes(normalizedAction) && !normalizedNote) {
    const error = new Error("Geef een reden voor de aangepaste bronwaarde.");
    error.statusCode = 400;
    throw error;
  }
  if (normalizedNote.length > REVIEW_NOTE_MAX_LENGTH) {
    const error = new Error(`De toelichting mag maximaal ${REVIEW_NOTE_MAX_LENGTH} tekens bevatten.`);
    error.statusCode = 400;
    throw error;
  }
  const storeKey = `${profile.id}::${review.reviewKey}`;
  const timestamp = new Date().toISOString();
  const principal = actor?.principal || {};
  const actorName = clean(principal.displayName || principal.username || "Onbekend");
  const normalizedOverride = normalizedAction === "override" ? validateReviewOverride(review, override) : null;
  return queueReviewStoreWrite(() => {
    const store = readReviewDecisions();
    if (normalizedAction === "reopen") {
      delete store.decisions[storeKey];
    } else {
      store.decisions[storeKey] = {
        status: "acknowledged",
        decisionType: normalizedAction === "override" ? "override" : normalizedAction === "deviation" ? "deviation" : "acknowledgement",
        profileId: profile.id,
        reviewKey: review.reviewKey,
        reviewText: review.text,
        sourceRevision: sourceRevision(profile),
        note: normalizedNote,
        override: normalizedOverride,
        decidedAt: timestamp,
        decidedBy: actorName
      };
    }
    writeReviewDecisions(store);
    appendReviewAudit({
      timestamp,
      action: normalizedAction,
      profileId: profile.id,
      reviewKey: review.reviewKey,
      sourceRevision: sourceRevision(profile),
      reviewText: review.text,
      note: normalizedNote,
      override: normalizedOverride,
      actor: actorName
    });
    return store.decisions[storeKey] || null;
  });
}

function renderPage(accessContext, csrfToken, embedded) {
  const bundle = loadFrontendFiles();
  if (!bundle) return null;
  const principal = accessContext?.principal || {};
  const context = {
    csrfToken: clean(csrfToken),
    displayName: clean(principal.displayName || principal.username),
    canManageReviews: Boolean(accessContext?.hasPermission?.("gelijkwaardig_belonen.manage")),
    embedded: Boolean(embedded),
    defaultProfileId: getBuiltinProfile(DEFAULT_BUILTIN_PROFILE_ID)?.id || listBuiltinProfiles()[0]?.id || ""
  };
  const contextScript = `<script>window.__GELIJKWAARDIG_CONTEXT__=${JSON.stringify(context).replace(/</g, "\\u003c")};</script>`;
  return bundle.indexHtml.replace("</head>", `${contextScript}\n</head>`);
}

export function createGelijkwaardigBelonenService({ sendJson, sendHtml, sendBinary, embedAllowedOrigins = [] }) {
  function handlePage(request, response, accessContext, url) {
    const embedded = url.searchParams.get("embedded") === "1";
    const html = renderPage(accessContext, request.authSession?.csrfToken || "", embedded);
    if (!html) {
      sendJson(response, 503, { ok: false, message: "Frontend voor Gelijkwaardig Belonen ontbreekt." });
      return;
    }
    sendHtml(response, html, {}, embedded ? { frameAncestors: embedAllowedOrigins } : {});
  }

  function handleAsset(response, url) {
    const bundle = loadFrontendFiles();
    const asset = bundle?.assets.get(url.pathname.split("/").pop());
    if (!asset) {
      sendJson(response, 404, { ok: false, message: "Asset niet gevonden." });
      return;
    }
    sendBinary(response, 200, asset.bytes, asset.contentType, { "Cache-Control": "private, max-age=300" });
  }

  async function handle(request, response, url, accessContext) {
    const method = clean(request.method).toUpperCase();
    const canView = Boolean(accessContext?.hasPermission?.("gelijkwaardig_belonen.view"));
    const canManageReviews = Boolean(accessContext?.hasPermission?.("gelijkwaardig_belonen.manage"));
    if (!canView) {
      sendJson(response, 403, { ok: false, error: "Forbidden.", requiredPermission: "gelijkwaardig_belonen.view" });
      return true;
    }

    try {
      if (method === "GET" && url.pathname === "/gelijkwaardig-belonen") {
        handlePage(request, response, accessContext, url);
        return true;
      }
      if (method === "GET" && url.pathname.startsWith("/gelijkwaardig-belonen/assets/")) {
        handleAsset(response, url);
        return true;
      }
      if (method === "GET" && url.pathname === "/api/gelijkwaardig-belonen/catalog") {
        sendJson(response, 200, await fetchCatalog({ force: url.searchParams.get("refresh") === "1" }));
        return true;
      }
      if (method === "GET" && url.pathname === "/api/gelijkwaardig-belonen/profile") {
        const profile = await loadProfile(url.searchParams.get("id"));
        sendJson(response, 200, { ok: true, profile });
        return true;
      }
      if (method === "POST" && url.pathname === "/api/gelijkwaardig-belonen/compare") {
        const body = await readJsonBody(request);
        const [storedLeftProfile, storedRightProfile] = await Promise.all([
          loadProfile(body.leftProfileId),
          loadProfile(body.rightProfileId)
        ]);
        const reviewStore = readReviewDecisions();
        const leftProfile = applyStoredReviewOverrides(storedLeftProfile, reviewStore);
        const rightProfile = applyStoredReviewOverrides(storedRightProfile, reviewStore);
        const comparison = applyReviewDecisions(compareProfiles(leftProfile, rightProfile, {
          leftSelection: body.leftSelection || {},
          rightSelection: body.rightSelection || {},
          scenario: asArray(body.scenario).length ? body.scenario : defaultScenario(),
          personContext: body.personContext || {}
        }), [leftProfile, rightProfile]);
        sendJson(response, 200, { ok: true, comparison });
        return true;
      }
      if (method === "POST" && url.pathname === "/api/gelijkwaardig-belonen/reviews/decision") {
        if (!canManageReviews) {
          sendJson(response, 403, { ok: false, message: "Geen rechten om broncontroles vast te leggen.", requiredPermission: "gelijkwaardig_belonen.manage" });
          return true;
        }
        const body = await readJsonBody(request);
        const profile = await loadProfile(body.profileId);
        const review = reviewItemFromProfile(profile, body.reviewKey);
        if (!review || review.level !== "review") {
          const error = new Error("Deze broncontrole bestaat niet meer voor de huidige profielversie.");
          error.statusCode = 409;
          throw error;
        }
        const decision = await saveReviewDecision({
          profile,
          review,
          action: body.action,
          note: body.note,
          override: body.override,
          actor: accessContext
        });
        sendJson(response, 200, { ok: true, decision });
        return true;
      }
    } catch (error) {
      const status = Number(error?.statusCode) || 500;
      sendJson(response, status, { ok: false, message: error?.message || "Gelijkwaardig Belonen kon de aanvraag niet verwerken." });
      return true;
    }
    return false;
  }

  return { handle };
}

// Alleen gebruikt door de geïsoleerde opslagtest; de webserver gebruikt uitsluitend createGelijkwaardigBelonenService.
export const reviewDecisionTestables = Object.freeze({
  applyReviewDecisions,
  applyStoredReviewOverrides,
  reviewKey,
  saveReviewDecision
});
