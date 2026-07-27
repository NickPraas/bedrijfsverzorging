const ctx = window.__GELIJKWAARDIG_CONTEXT__ || {};
const dayLabels = { Monday: "Maandag", Tuesday: "Dinsdag", Wednesday: "Woensdag", Thursday: "Donderdag", Friday: "Vrijdag", Saturday: "Zaterdag", Sunday: "Zondag" };
const defaultWeek = () => ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map((day) => ({ day, start: "08:00", end: "16:00", breakMinutes: 30, dayType: "normal" }));
const state = { catalog: null, caoGroups: [], profiles: new Map(), left: null, right: null, scenario: defaultWeek(), compareTimer: null, requestId: 0, employeeText: "", lastResult: null };

const byId = (id) => document.getElementById(id);
const euro = new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const number = new Intl.NumberFormat("nl-NL", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
const termHelp = {
  hourlyWage: "Het kale bruto uurloon zonder vakantiebijslag, toeslagen, vergoedingen en pensioen.",
  annualBase: "Het uurloon maal de betaalde uren uit deze voorbeeldweek, doorgerekend over 52 weken.",
  annualAllowances: "De herkende toeslagen uit dit rooster, doorgerekend over 52 gelijke weken. Bekijk de uurblokken om te zien wanneer het verschil ontstaat.",
  holidayAllowance: "De geschatte vakantiebijslag over de onderdelen die volgens het profiel tot de grondslag behoren.",
  vacationValue: "De loonwaarde van betaalde vakantie-uren. Dit bedrag wordt normaal niet los uitbetaald.",
  holidayValue: "De loonwaarde van doorbetaalde feestdagen op basis van het opgegeven aantal dagen.",
  conditionalLeaveValue: "De loonwaarde van leeftijds- of diensttijdgebonden verlof dat voor deze medewerker daadwerkelijk van toepassing is.",
  otherAnnualValue: "Structurele vaste uitkeringen en percentages die rekenbaar in het profiel zijn aangeleverd.",
  pensionValue: "De geschatte werkgeverspremie over het pensioengevend loon na aftrek van de franchise. Dit is geen nettoloon voor de medewerker."
};

const coverageLabels = {
  calculated: "Berekend",
  conditional: "Voorwaardelijk toepassen",
  documented: "Vastgelegd",
  review: "Controle nodig",
  missing: "Ontbreekt"
};

function formatDate(value, options = { day: "numeric", month: "short", year: "numeric" }) {
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? new Intl.DateTimeFormat("nl-NL", options).format(parsed) : "datum ontbreekt";
}

function sourceAgeLabel(source) {
  if (!source?.publishedAt) return "JSON-datum ontbreekt";
  if (source.status === "stale") return `ouder dan een jaar (${source.ageDays} dagen)`;
  return `${source.ageDays ?? 0} dagen oud`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[character]);
}

function clean(value) {
  return String(value ?? "").trim();
}

async function requestJson(path, options = {}) {
  const response = await fetch(path, { credentials: "same-origin", ...options });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.message || payload.error || `Aanvraag mislukt (${response.status}).`);
  return payload;
}

function setOptions(select, items, selected, placeholder = "") {
  const options = placeholder ? [{ value: "", label: placeholder, disabled: true }, ...items] : items;
  select.innerHTML = options.map((item) => `<option value="${escapeHtml(item.value)}"${item.value === selected ? " selected" : ""}${item.disabled ? " disabled" : ""}>${escapeHtml(item.label)}</option>`).join("");
  if (selected && [...select.options].some((option) => option.value === selected)) select.value = selected;
}

function formatCaoLabel(value) {
  const source = clean(value);
  if (!source) return "Inlenersbeloning (zonder cao)";
  const aliases = {
    "M&T METAALBEWERKINGSBEDRIJF": "Metaal & Techniek - Metaalbewerkingsbedrijf",
    "GROENTEN EN FRUIT GROOTHANDEL IN-": "Groothandel in groenten en fruit",
    "BEROEPSGOEDERENVERVOER OVER DE WEG EN DE VERHUUR VAN MOBIELE KRANEN": "Beroepsgoederenvervoer",
    "KAASPAKHUISBEDRIJF, PARTIKULIERE": "Particuliere kaaspakhuisbedrijf"
  };
  if (aliases[source]) return aliases[source];
  if (source !== source.toUpperCase()) return source;
  const lower = source.toLocaleLowerCase("nl-NL");
  return lower.charAt(0).toLocaleUpperCase("nl-NL") + lower.slice(1);
}

function caoKey(profile) {
  if (profile.sourceType === "builtin-cao") return clean(profile.caoName || "Bedrijfsverzorgingsdiensten");
  return clean(profile.caoName) || "__inlenersbeloning__";
}

function buildCaoGroups() {
  const groups = new Map();
  for (const profile of state.catalog.profiles) {
    const key = caoKey(profile);
    if (!groups.has(key)) groups.set(key, { key, label: key === "__inlenersbeloning__" ? "Inlenersbeloning (zonder cao)" : formatCaoLabel(key), profiles: [] });
    groups.get(key).profiles.push(profile);
  }
  state.caoGroups = [...groups.values()].sort((left, right) => {
    if (left.profiles.some((item) => item.sourceType === "builtin-cao")) return -1;
    if (right.profiles.some((item) => item.sourceType === "builtin-cao")) return 1;
    if (left.key === "__inlenersbeloning__") return 1;
    if (right.key === "__inlenersbeloning__") return -1;
    return left.label.localeCompare(right.label, "nl");
  });
}

function profileLabel(item) {
  if (item.sourceType === "builtin-cao") return item.title;
  const owner = item.ownerCompanyName && item.ownerCompanyName !== item.companyName ? ` · via ${item.ownerCompanyName.replace(/Coöperatieve Agrarische Bedrijfsverzorging /, "")}` : "";
  return `${item.companyName || item.title}${owner}`;
}

function groupForProfile(profileId) {
  return state.caoGroups.find((group) => group.profiles.some((profile) => profile.id === profileId)) || state.caoGroups[0];
}

function renderProfileOptions(side, preferredProfileId = "", load = true) {
  const group = state.caoGroups.find((item) => item.key === byId(`${side}Cao`).value) || state.caoGroups[0];
  const query = clean(byId(`${side}ProfileSearch`).value).toLocaleLowerCase("nl-NL");
  const matches = (group?.profiles || []).filter((item) => !query || profileLabel(item).toLocaleLowerCase("nl-NL").includes(query));
  const current = preferredProfileId || byId(`${side}Profile`).value;
  const selected = matches.some((item) => item.id === current) ? current : matches[0]?.id || "";
  setOptions(
    byId(`${side}Profile`),
    matches.length ? matches.map((item) => ({ value: item.id, label: profileLabel(item) })) : [{ value: "", label: "Geen klant gevonden", disabled: true }],
    selected
  );
  if (load && selected) void loadProfile(side, selected);
}

function renderCatalogSelections() {
  buildCaoGroups();
  const builtinProfiles = state.catalog.profiles.filter((item) => item.sourceType === "builtin-cao");
  const builtinId = ctx.defaultProfileId || builtinProfiles[0]?.id || state.catalog.profiles[0]?.id || "";
  const apiProfile = state.catalog.profiles.find((item) => item.sourceType === "inlenersbeloning-api");
  const otherBuiltin = builtinProfiles.find((item) => item.id !== builtinId);
  // Zonder Inlenersbeloning-API is er geen "te evenaren" profiel van buiten — val dan terug op
  // een tweede ingebouwd profiel (indien aanwezig) zodat er direct twee cao's te vergelijken zijn.
  const apiId = apiProfile?.id || otherBuiltin?.id || builtinId;
  for (const [side, defaultId] of [["left", builtinId], ["right", apiId]]) {
    const currentProfileId = byId(`${side}Profile`).value || defaultId;
    const selectedGroup = groupForProfile(currentProfileId);
    setOptions(byId(`${side}Cao`), state.caoGroups.map((group) => ({ value: group.key, label: `${group.label} (${group.profiles.length})` })), selectedGroup?.key || "");
    byId(`${side}ProfileSearch`).value = "";
    renderProfileOptions(side, currentProfileId, false);
  }
}

async function loadProfile(side, id) {
  if (!id) return;
  setCalculationState("Profiel laden...");
  try {
    let profile = state.profiles.get(id);
    if (!profile) {
      const payload = await requestJson(`/api/gelijkwaardig-belonen/profile?id=${encodeURIComponent(id)}`);
      profile = payload.profile;
      state.profiles.set(id, profile);
    }
    state[side] = profile;
    renderProfileControls(side);
    scheduleComparison();
  } catch (error) {
    state[side] = null;
    setCalculationState(error.message, true);
  }
}

function renderProfileControls(side) {
  const profile = state[side];
  const functionSelect = byId(`${side}Function`);
  const groupSelect = byId(`${side}Group`);
  const previousFunction = functionSelect.value;
  const previousGroup = groupSelect.value;
  const previousStep = byId(`${side}Step`).value;
  const defaultFunction = profile.id === ctx.defaultProfileId
    ? (profile.functions || []).find((item) => item.id === "bedrijfsverzorger")?.id
    : profile.functions?.[0]?.id;
  setOptions(functionSelect, (profile.functions || []).map((item) => ({ value: item.id, label: item.title })), previousFunction || defaultFunction || "", "Geen functie gekozen");
  const functionItem = (profile.functions || []).find((item) => item.id === functionSelect.value);
  const groupId = functionItem?.groupId || previousGroup || profile.salaryGroups?.[0]?.id || "";
  setOptions(groupSelect, (profile.salaryGroups || []).map((item) => ({ value: item.id, label: item.label })), groupId, "Kies schaal");
  renderSteps(side, previousStep || (profile.id === ctx.defaultProfileId ? "0" : ""));
  const dates = [profile.validFrom, profile.validTo].filter(Boolean).join(" t/m ");
  const cao = profile.caoName ? formatCaoLabel(profile.caoName) : "Inlenersbeloning zonder cao";
  const jsonDate = profile.source?.publishedAt ? `JSON ${formatDate(profile.source.publishedAt)}` : "JSON-datum ontbreekt";
  byId(`${side}ProfileMeta`).textContent = [cao, dates, jsonDate, `${number.format(profile.workingHoursPerWeek || 0)} uur per week`].filter(Boolean).join(" · ");
  updateWage(side);
  updateDirection();
}

function profileName(profile, fallback) {
  return clean(profile?.companyName || profile?.title || fallback);
}

function updateDirection() {
  byId("directionOwn").textContent = profileName(state.left, "Eigen pakket");
  byId("directionTarget").textContent = profileName(state.right, "Te evenaren pakket");
}

function renderSteps(side, preferredStep = "") {
  const profile = state[side];
  const group = (profile?.salaryGroups || []).find((item) => item.id === byId(`${side}Group`).value);
  setOptions(byId(`${side}Step`), (group?.steps || []).map((item) => ({ value: item.id, label: `${item.label} · ${euro.format(item.hourlyWage)}` })), preferredStep || group?.steps?.[0]?.id || "", "Kies trede");
  updateWage(side);
}

function updateWage(side) {
  const profile = state[side];
  const group = (profile?.salaryGroups || []).find((item) => item.id === byId(`${side}Group`).value);
  const step = (group?.steps || []).find((item) => item.id === byId(`${side}Step`).value);
  byId(`${side}Wage`).textContent = step ? `Uurloon: ${euro.format(step.hourlyWage)}` : "Uurloon: niet beschikbaar";
}

function selection(side) {
  return { functionId: byId(`${side}Function`).value, groupId: byId(`${side}Group`).value, stepId: byId(`${side}Step`).value };
}

function personContext() {
  return {
    employeeName: clean(byId("employeeName").value),
    placementStart: byId("placementStart").value,
    placementEnd: byId("placementEnd").value,
    age: Number(byId("employeeAge").value) || 0,
    serviceYears: Number(byId("serviceYears").value) || 0
  };
}

function renderScenario() {
  byId("shiftRows").innerHTML = state.scenario.map((shift, index) => `
    <tr data-index="${index}">
      <td><select data-field="day" aria-label="Dag">${Object.entries(dayLabels).map(([value, label]) => `<option value="${value}"${value === shift.day ? " selected" : ""}>${label}</option>`).join("")}</select></td>
      <td><input data-field="start" type="time" step="900" value="${escapeHtml(shift.start)}" aria-label="Begintijd" /></td>
      <td><input data-field="end" type="time" step="900" value="${escapeHtml(shift.end)}" aria-label="Eindtijd" /></td>
      <td><input data-field="breakMinutes" type="number" min="0" max="480" step="5" value="${Number(shift.breakMinutes) || 0}" aria-label="Pauze in minuten" /></td>
      <td><select data-field="dayType" aria-label="Bijzonderheid"><option value="normal"${shift.dayType === "normal" ? " selected" : ""}>Normale werkdag</option><option value="holiday"${shift.dayType === "holiday" ? " selected" : ""}>Feestdag</option><option value="firstChristmas"${shift.dayType === "firstChristmas" ? " selected" : ""}>Eerste kerstdag</option></select></td>
      <td><button class="remove-shift" data-remove="${index}" type="button" title="Dienst verwijderen" aria-label="Dienst verwijderen">&times;</button></td>
    </tr>`).join("");
  updateWeekHours();
}

function shiftHours(shift) {
  const toMinutes = (value) => { const [hours, minutes] = String(value || "0:0").split(":").map(Number); return hours * 60 + minutes; };
  const start = toMinutes(shift.start);
  let end = toMinutes(shift.end);
  if (end <= start) end += 1440;
  return Math.max(0, end - start - (Number(shift.breakMinutes) || 0)) / 60;
}

function updateWeekHours() {
  const hours = state.scenario.reduce((sum, shift) => sum + shiftHours(shift), 0);
  byId("weekHours").textContent = `${number.format(hours)} uur`;
}

function setCalculationState(message, error = false) {
  byId("calculationState").textContent = message;
  byId("calculationState").classList.toggle("error-banner", error);
}

function scheduleComparison() {
  clearTimeout(state.compareTimer);
  updateWage("left");
  updateWage("right");
  if (!state.left || !state.right || !byId("leftGroup").value || !byId("rightGroup").value || !byId("leftStep").value || !byId("rightStep").value) {
    byId("emptyResult").hidden = false;
    byId("resultSummary").hidden = true;
    byId("resultDetails").hidden = true;
    setCalculationState("Wacht op keuzes");
    return;
  }
  setCalculationState("Herberekenen...");
  state.compareTimer = setTimeout(compare, 250);
}

async function compare() {
  const requestId = ++state.requestId;
  try {
    const payload = await requestJson("/api/gelijkwaardig-belonen/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ab-csrf-token": ctx.csrfToken || "" },
      body: JSON.stringify({ leftProfileId: state.left.id, rightProfileId: state.right.id, leftSelection: selection("left"), rightSelection: selection("right"), scenario: state.scenario, personContext: personContext() })
    });
    if (requestId !== state.requestId) return;
    renderComparison(payload.comparison);
    setCalculationState(`Berekend om ${new Date().toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" })}`);
  } catch (error) {
    if (requestId !== state.requestId) return;
    setCalculationState(error.message, true);
  }
}

function percentage(value) {
  return `${value > 0 ? "+" : ""}${number.format(value)}%`;
}

function renderWeekMap(result) {
  const cells = result.weeklyAllowanceMatrix || [];
  const matrix = new Map(cells.map((cell) => [`${cell.day}:${cell.hour}`, cell]));
  const header = `<div class="week-map-corner">Dag / uur</div>${Array.from({ length: 24 }, (_, hour) => `<div class="week-map-hour">${String(hour).padStart(2, "0")}</div>`).join("")}`;
  const rows = Object.keys(dayLabels).map((day) => {
    const dayCells = Array.from({ length: 24 }, (_, hour) => matrix.get(`${day}:${hour}`) || {
      day, hour, leftPercentage: 0, rightPercentage: 0, leftRules: [], rightRules: [], status: "equal"
    });
    return `<div class="week-map-day"><strong>${escapeHtml(dayLabels[day])}</strong><span>${day === "Saturday" || day === "Sunday" ? "Weekend" : "Werkdag"}</span></div>${dayCells.map((cell) => {
      const rules = [`Eigen (${profileName(state.left, "eigen")}): ${(cell.leftRules || []).join(", ") || "geen toeslag"}`, `Te evenaren (${profileName(state.right, "doel")}): ${(cell.rightRules || []).join(", ") || "geen toeslag"}`].join(" · ");
      const scheduled = cell.scheduled ? " scheduled" : "";
      return `<div class="week-map-cell ${escapeHtml(cell.status)}${scheduled}" data-day="${escapeHtml(cell.day)}" data-hour="${cell.hour}" title="${escapeHtml(`${String(cell.hour).padStart(2, "0")}:00-${String((cell.hour + 1) % 24).padStart(2, "0")}:00 · ${rules}`)}" aria-label="${escapeHtml(`${dayLabels[cell.day]} ${cell.hour}:00. Eigen ${percentage(cell.leftPercentage)}, te evenaren ${percentage(cell.rightPercentage)}.`)}"><span class="cell-value own"><b>E</b><small>${percentage(cell.leftPercentage)}</small></span><span class="cell-value target"><b>T</b><strong>${percentage(cell.rightPercentage)}</strong></span></div>`;
    }).join("")}`;
  }).join("");
  byId("weekMapRows").innerHTML = header + rows;
  byId("weekMapOwnKey").textContent = `Eigen: ${profileName(state.left, "eigen pakket")}`;
  byId("weekMapTargetKey").textContent = `Te evenaren: ${profileName(state.right, "te evenaren pakket")}`;
  const scheduled = cells.filter((cell) => cell.scheduled).length;
  const higher = cells.filter((cell) => cell.status === "target-higher").length;
  byId("weekMapSummary").textContent = `${higher} uur met een hoger bekend klantpercentage. ${scheduled} klokuur uit het rooster is blauw gemarkeerd.`;
}

function renderTimeline(result) {
  const rows = new Map();
  for (const block of result.timeline || []) {
    if (!rows.has(block.shiftIndex)) rows.set(block.shiftIndex, []);
    rows.get(block.shiftIndex).push(block);
  }
  byId("timelineRows").innerHTML = [...rows.entries()].map(([shiftIndex, blocks]) => {
    const shift = state.scenario[shiftIndex] || {};
    const dayType = shift.dayType === "firstChristmas" ? "Eerste kerstdag" : shift.dayType === "holiday" ? "Feestdag" : "Werkdag";
    return `<div class="timeline-row">
      <div class="timeline-day"><strong>${escapeHtml(dayLabels[shift.day] || shift.day)}</strong><span>${escapeHtml(dayType)}</span></div>
      <div class="timeline-blocks">${blocks.map((block) => {
        const rules = [`Eigen (${profileName(state.left, "eigen")}): ${(block.leftRules || []).join(", ") || "geen toeslag"}`, `Te evenaren (${profileName(state.right, "doel")}): ${(block.rightRules || []).join(", ") || "geen toeslag"}`].join(" · ");
        return `<div class="hour-block ${escapeHtml(block.status)}${block.needsReview ? " needs-review" : ""}" title="${escapeHtml(rules)}">
          <span class="hour-time">${escapeHtml(block.start)}-${escapeHtml(block.end)}</span>
          <div class="hour-values"><span><small>Eigen</small><strong>${percentage(block.leftPercentage)}</strong></span><span><small>Te evenaren</small><strong>${percentage(block.rightPercentage)}</strong></span></div>
        </div>`;
      }).join("")}</div>
    </div>`;
  }).join("");
  const summary = result.timelineSummary || {};
  const parts = [];
  if (summary.targetHigherHours) parts.push(`te evenaren hoger op ${number.format(summary.targetHigherHours)} uur`);
  if (summary.ownHigherHours) parts.push(`eigen hoger op ${number.format(summary.ownHigherHours)} uur`);
  if (summary.equalHours) parts.push(`${number.format(summary.equalHours)} uur gelijk`);
  byId("timelineSummary").textContent = parts.length ? `${parts.join(" · ")}.` : "Geen betaalde uren in het scenario.";
  byId("timelineOwnHeading").textContent = state.left.companyName || "Eigen toeslag";
  byId("timelineTargetHeading").textContent = state.right.companyName || "Te evenaren toeslag";
}

function renderAction(result, blockers) {
  const targetHours = result.timelineSummary?.targetHigherHours || 0;
  const coverageBlockers = result.coverage?.blockingCount || 0;
  let text;
  if (blockers.length || coverageBlockers) {
    text = `Controleer eerst ${blockers.length} bronpunt${blockers.length === 1 ? "" : "en"} en ${coverageBlockers} onvolledig ${coverageBlockers === 1 ? "dekkingsonderdeel" : "dekkingsonderdelen"}. Pas daarna kan deze vergelijking als onderbouwing worden vastgelegd.`;
  } else if (result.advice.annual > 0.01) {
    text = `Vul het eigen pakket rekenkundig aan met minimaal ${euro.format(result.advice.hourly)} per gewerkt uur en leg vast met welke essentiële arbeidsvoorwaarde dit gebeurt.`;
  } else if (targetHours > 0) {
    text = `De totale pakketwaarde is toereikend, maar op ${number.format(targetHours)} roosteruur is de klanttoeslag hoger. Leg vast hoe die uren binnen het essentiële pakket worden gecompenseerd en licht dat herkenbaar toe.`;
  } else {
    text = "De berekende pakketwaarde is in dit rooster toereikend. Leg profielversies, functie, inschaling, rooster en beoordelingsdatum vast.";
  }
  byId("actionText").textContent = text;
}

function renderEmployeeExplanation(result, blockers) {
  const ownWeek = result.left.weeklyBase + result.left.weeklyAllowances;
  const targetWeek = result.right.weeklyBase + result.right.weeklyAllowances;
  const targetHours = result.timelineSummary?.targetHigherHours || 0;
  const context = result.personContext || {};
  const coverageBlockers = result.coverage?.blockingCount || 0;
  const identity = context.employeeName ? `${context.employeeName}, ` : "";
  const period = context.placementStart
    ? ` De beoordeling geldt vanaf ${formatDate(context.placementStart)}${context.placementEnd ? ` tot en met ${formatDate(context.placementEnd)}` : ""}.`
    : "";
  const sentences = [
    `${identity}jouw eigen pakket is ${profileName(state.left, "het eigen pakket")} en wordt getoetst aan ${profileName(state.right, "het te evenaren pakket")}.${period}`,
    `Voor deze voorbeeldweek komt het bruto basisloon met de herkende toeslagen uit op ${euro.format(ownWeek)} in het eigen pakket en op ${euro.format(targetWeek)} in het te evenaren pakket.`
  ];
  if (targetHours > 0) sentences.push(`Op ${number.format(targetHours)} gewerkt uur is het toeslagpercentage bij de klant hoger; die uren zijn afzonderlijk zichtbaar in het rooster.`);
  if (result.left.conditionalLeaveHours || result.right.conditionalLeaveHours) sentences.push(`Op basis van leeftijd en dienstjaren is respectievelijk ${number.format(result.left.conditionalLeaveHours)} en ${number.format(result.right.conditionalLeaveHours)} uur persoonsgebonden verlof meegenomen.`);
  if (result.advice.annual > 0.01) sentences.push(`Om het totale pakket in deze berekening minimaal gelijkwaardig te maken, is een aanvulling van ${euro.format(result.advice.hourly)} per gewerkt uur nodig.`);
  else sentences.push("Op basis van de rekenbare onderdelen is geen extra aanvulling op de totale pakketwaarde nodig.");
  if (blockers.length) sentences.push(`De uitkomst is nog niet definitief: ${blockers.length} voorwaarde${blockers.length === 1 ? "" : "n"} moet${blockers.length === 1 ? "" : "en"} eerst inhoudelijk worden gecontroleerd.`);
  if (coverageBlockers) sentences.push(`${coverageBlockers} onderdeel${coverageBlockers === 1 ? "" : "en"} van het arbeidsvoorwaardendossier ${coverageBlockers === 1 ? "is" : "zijn"} nog niet volledig onderbouwd.`);
  sentences.push("Voorwaardelijke rechten, zoals bijzonder verlof, ziekte, reiskosten en seniorenregelingen, blijven gelden zodra de beschreven situatie zich voordoet en worden niet weggestreept tegen een toeslag op een ander moment.");
  state.employeeText = sentences.join(" ");
  byId("employeeExplanation").textContent = state.employeeText;
}

function renderPension(result) {
  const render = (side, value) => `<div class="pension-value"><span>${escapeHtml(side.companyName || side.title)}</span><strong>${euro.format(value.pensionValue)} per jaar</strong><small>${escapeHtml(value.pension.name)} · werkgever ${number.format(value.pension.employerPercent)}% · franchise ${euro.format(value.pension.franchise)}</small></div>`;
  byId("pensionRows").innerHTML = render(state.left, result.left) + render(state.right, result.right);
  const ledger = (side, value) => {
    const calculation = value.pensionCalculation || {};
    const maximum = calculation.maximumPensionableSalary > 0
      ? `${euro.format(calculation.pensionableSalaryBeforeMaximum)} (maximum ${euro.format(calculation.maximumPensionableSalary)})`
      : `${euro.format(calculation.pensionableSalaryBeforeMaximum)} (geen maximum aangeleverd)`;
    const components = (calculation.pensionableComponents || []).map((item) => `${item.key}: ${euro.format(item.amount)}`).join(" · ") || "Alleen basisloon";
    return `<article class="pension-ledger"><h4>${escapeHtml(side.companyName || side.title)}</h4><dl>
      <div><dt>1. Pensioengevende onderdelen</dt><dd>${escapeHtml(components)}</dd></div>
      <div><dt>2. Pensioengevend jaarloon en maximum</dt><dd>${escapeHtml(maximum)}</dd></div>
      <div><dt>3. Franchise</dt><dd>-${euro.format(calculation.franchise)}</dd></div>
      <div><dt>4. Pensioengrondslag</dt><dd>${euro.format(calculation.pensionBase)}</dd></div>
      <div><dt>5. Werkgeverspremie</dt><dd>${number.format(calculation.employerPercent)}%</dd></div>
      <div><dt>6. Werkgeverswaarde per jaar</dt><dd>${euro.format(calculation.annualEmployerPremium)}</dd></div>
      <div><dt>7. Gemiddeld per gewerkt uur</dt><dd>${euro.format(calculation.employerPremiumPerHour)}</dd></div>
    </dl></article>`;
  };
  byId("pensionCalculationRows").innerHTML = ledger(state.left, result.left) + ledger(state.right, result.right);
  const advice = result.advice || {};
  byId("pensionCompensationRows").innerHTML = `<h4>Compensatiestap in deze vergelijking</h4><dl>
    <div><dt>Verschil werkgeverswaarde pensioen</dt><dd>${euro.format(advice.rawPensionGap || 0)}</dd></div>
    <div><dt>Correctiefactor</dt><dd>${number.format((advice.pensionCorrection || 0) * 100)}%</dd></div>
    <div><dt>Artikel 46 lid 1: premieverschil x eigen pensioengrondslag</dt><dd>${euro.format(advice.pensionMethodOne || 0)}</dd></div>
    <div><dt>Artikel 46 lid 2: verschil in werkgeverswaarde</dt><dd>${euro.format(advice.pensionMethodTwo || 0)}</dd></div>
    <div><dt>Gekozen laagste methode</dt><dd>${escapeHtml(advice.selectedPensionMethod || "-")} · ${euro.format(advice.correctedPensionGap || 0)}</dd></div>
    <div><dt>Overschot essentiële voorwaarden</dt><dd>-${euro.format(advice.essentialSurplus || 0)}</dd></div>
    <div class="total"><dt>Nog te compenseren pensioenwaarde</dt><dd>${euro.format(advice.pensionCompensation || 0)}</dd></div>
  </dl><p>Deze stap maakt zichtbaar welk pensioentekort na de in deze vergelijking gebruikte correctie en reeds hogere essentiële voorwaarden overblijft. Hij vervangt geen inhoudelijke beoordeling van de bronregeling.</p>`;
}

function reviewControls(item, mode = "open") {
  if (!ctx.canManageReviews) return "";
  if (mode === "acknowledged") {
    return `<div class="review-actions"><button class="secondary-button review-action" data-review-action="reopen" data-profile-id="${escapeHtml(item.profileId)}" data-review-key="${escapeHtml(item.reviewKey)}" type="button">Heropenen</button></div>`;
  }
  const common = `data-profile-id="${escapeHtml(item.profileId)}" data-review-key="${escapeHtml(item.reviewKey)}"`;
  if (item.kind === "allowance-interpretation" && (item.proposedRules || []).length) {
    const rules = item.proposedRules.map((rule) => `<label class="percentage-override"><span>${escapeHtml(rule.scope)}</span><span class="percentage-input"><input data-review-rule="${escapeHtml(rule.ruleId)}" type="number" min="0" max="500" step="0.01" value="${Number(rule.percentage) || 0}" aria-label="Toeslagpercentage voor ${escapeHtml(rule.scope)}" /><b>%</b></span></label>`).join("");
    return `<div class="review-actions structured-review">
      <button class="secondary-button review-action" data-review-action="acknowledge" ${common} type="button">Interpretatie klopt</button>
      <details class="override-editor"><summary>Percentages aanpassen</summary>${rules}<label class="review-note-field">Reden<input data-review-note="${escapeHtml(item.reviewKey)}" maxlength="1000" placeholder="Verplicht bij aanpassen" /></label><button class="secondary-button review-action deviation" data-review-action="override" ${common} type="button">Aangepaste percentages vastleggen</button></details>
    </div>`;
  }
  if (["missing-value", "allowance-unresolved", "unvalued-condition"].includes(item.kind)) {
    return `<div class="review-actions"><span class="review-source-correction">Dit punt blijft open. Vul de bron aan of voeg een ondersteunde rekenregel toe.</span></div>`;
  }
  return `<div class="review-actions"><button class="secondary-button review-action" data-review-action="acknowledge" ${common} type="button">Bron gecontroleerd</button><span class="review-source-correction">Onjuist? Corrigeer of vervang de brongegevens.</span></div>`;
}

function renderReviews(items, acknowledgedItems = []) {
  const section = byId("reviewSection");
  section.hidden = !items.length;
  if (items.length) {
    const blockers = items.filter((item) => item.level === "review");
    byId("reviewCount").textContent = blockers.length ? `${blockers.length} te controleren` : `${items.length} aannames`;
    byId("reviewTitle").textContent = blockers.length ? "Nog controleren voor vastlegging" : "Aannames bij de berekening";
    section.open = blockers.length > 0;
    const groups = new Map();
    for (const item of items) {
      if (!groups.has(item.profileTitle)) groups.set(item.profileTitle, []);
      groups.get(item.profileTitle).push(item);
    }
    byId("reviewRows").innerHTML = [...groups.entries()].map(([title, groupItems]) => `<div class="review-group"><h4>${escapeHtml(title)}</h4><ul>${groupItems.map((item) => `<li class="${item.level === "note" ? "review-note" : ""}"><strong>${escapeHtml(item.level === "note" ? "Aanname" : "Controle")}</strong>: ${escapeHtml(item.text)}${item.level === "review" ? reviewControls(item) : ""}</li>`).join("")}</ul></div>`).join("");
  }
  const acknowledgedSection = byId("acknowledgedSection");
  acknowledgedSection.hidden = !acknowledgedItems.length;
  if (acknowledgedItems.length) {
    byId("acknowledgedCount").textContent = `${acknowledgedItems.length} akkoord`;
    const groups = new Map();
    for (const item of acknowledgedItems) {
      if (!groups.has(item.profileTitle)) groups.set(item.profileTitle, []);
      groups.get(item.profileTitle).push(item);
    }
    byId("acknowledgedRows").innerHTML = [...groups.entries()].map(([title, groupItems]) => `<div class="review-group"><h4>${escapeHtml(title)}</h4><ul>${groupItems.map((item) => {
      const decision = item.decision || {};
      const kind = decision.decisionType === "override" ? "Percentages aangepast" : decision.decisionType === "deviation" ? "Afwijking vastgelegd" : "Geaccordeerd";
      const override = decision.override?.rules?.length ? `<span class="decision-note">${decision.override.rules.map((rule) => `${escapeHtml(rule.ruleId)}: ${number.format(rule.percentage)}%`).join(" · ")}</span>` : "";
      const note = decision.note ? `<span class="decision-note">${escapeHtml(decision.note)}</span>` : "";
      return `<li class="review-note"><strong>${kind}</strong>: ${escapeHtml(item.text)}<small>Door ${escapeHtml(decision.decidedBy || "onbekend")} op ${escapeHtml(formatDate(decision.decidedAt, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }))}</small>${override}${note}${reviewControls(item, "acknowledged")}</li>`;
    }).join("")}</ul></div>`).join("");
  }
}

function formatTraceValue(input) {
  if (input?.format === "currency") return euro.format(Number(input.value) || 0);
  if (input?.format === "percentage") return `${number.format(Number(input.value) || 0)}%`;
  if (input?.format === "hours") return `${number.format(Number(input.value) || 0)} uur`;
  if (input?.format === "number") return number.format(Number(input.value) || 0);
  return String(input?.value ?? "-");
}

function renderTrace(side, traceData) {
  if (!traceData) return `<article class="calculation-ledger"><h4>${escapeHtml(profileName(side, "Profiel"))}</h4><p>Geen rekenpad beschikbaar.</p></article>`;
  const inputs = (traceData.inputs || []).length
    ? `<dl>${traceData.inputs.map((input) => `<div><dt>${escapeHtml(input.label)}</dt><dd>${escapeHtml(formatTraceValue(input))}</dd></div>`).join("")}<div class="trace-total"><dt>Uitkomst</dt><dd>${euro.format(traceData.result || 0)}</dd></div></dl>`
    : `<p>In dit scenario is geen bedrag uit deze component ontstaan.</p>`;
  return `<article class="calculation-ledger"><h4>${escapeHtml(profileName(side, "Profiel"))}</h4><code>${escapeHtml(traceData.formula || "-")}</code>${inputs}<small>Bron: ${escapeHtml(traceData.source || side.source?.label || "onbekend")}</small></article>`;
}

function renderCoverage(result) {
  const coverage = result.coverage || { rows: [], blockingCount: 0 };
  byId("coverageOwnHeading").textContent = profileName(state.left, "Eigen pakket");
  byId("coverageTargetHeading").textContent = profileName(state.right, "Te evenaren pakket");
  byId("coverageStatus").textContent = coverage.blockingCount ? `${coverage.blockingCount} onvolledig` : "Dossier gedekt";
  byId("coverageStatus").className = `status-chip ${coverage.blockingCount ? "review" : "good"}`;
  byId("coverageRows").innerHTML = (coverage.rows || []).map((row) => `<tr class="coverage-${escapeHtml(row.status)}">
    <td><strong>${escapeHtml(row.label)}</strong><small>${row.essential ? "Essentieel" : "Niet-essentieel"}</small></td>
    <td><span class="coverage-state ${escapeHtml(row.own.status)}">${escapeHtml(coverageLabels[row.own.status] || row.own.status)}</span><p>${escapeHtml(row.own.summary)}</p></td>
    <td><span class="coverage-state ${escapeHtml(row.target.status)}">${escapeHtml(coverageLabels[row.target.status] || row.target.status)}</span><p>${escapeHtml(row.target.summary)}</p></td>
    <td><strong>${escapeHtml(coverageLabels[row.status] || row.status)}</strong><small>${row.status === "conditional" ? "Toepassen zodra de situatie zich voordoet" : row.status === "review" ? "Blokkeert definitieve vastlegging" : "In het rekenspoor opgenomen"}</small></td>
  </tr>`).join("");
}

function renderManualSourceWarnings(result) {
  const warnings = result.manualSourceWarnings || [];
  const banner = byId("manualSourceBanner");
  banner.hidden = !warnings.length;
  if (!warnings.length) return;
  banner.innerHTML = warnings.map((item) => {
    const missingText = item.missingCoverageAreas.length
      ? `Nog niet onderbouwd: ${item.missingCoverageAreas.join(", ")}.`
      : "Alle onderdelen zijn ingevuld, maar dat is niet hetzelfde als geverifieerd tegen een externe bron.";
    return `<p><strong>${escapeHtml(item.companyName || item.profileTitle)}</strong> is handmatig vastgelegd en niet tegen een externe bron geverifieerd. ${escapeHtml(missingText)} Gebruik dit niet als enige onderbouwing voor een automatische mutatie.</p>`;
  }).join("");
}

function renderComparison(result) {
  state.lastResult = result;
  byId("emptyResult").hidden = true;
  byId("resultSummary").hidden = false;
  byId("resultDetails").hidden = false;
  renderManualSourceWarnings(result);
  const blockers = (result.reviewItems || []).filter((item) => item.level === "review");
  const status = result.status === "equivalent" ? { label: "Pakket toereikend", css: "good" } : result.status === "review" ? { label: "Nog niet definitief", css: "review" } : { label: "Aanvulling nodig", css: "bad" };
  byId("resultStatus").textContent = status.label;
  byId("resultStatus").className = `status-chip ${status.css}`;
  byId("adviceHourly").textContent = `${euro.format(result.advice.hourly)} per gewerkt uur`;
  byId("adviceWeekly").textContent = euro.format(result.advice.weekly);
  byId("adviceMonthly").textContent = euro.format(result.advice.monthly);
  byId("adviceAnnual").textContent = euro.format(result.advice.annual);
  byId("leftResultHeading").textContent = state.left.companyName || state.left.title;
  byId("rightResultHeading").textContent = state.right.companyName || state.right.title;
  byId("differenceRows").innerHTML = result.differences.map((row) => {
    const deltaClass = row.delta > .01 ? "positive" : row.delta < -.01 ? "negative" : "";
    const sign = row.delta > .01 ? "+" : "";
    const help = termHelp[row.key] ? `<details class="term-help"><summary aria-label="Uitleg over ${escapeHtml(row.label)}">i</summary><p>${escapeHtml(termHelp[row.key])}</p></details>` : "";
    return `<tr class="${escapeHtml(row.kind)}"><td>${escapeHtml(row.label)}${help}</td><td><button class="amount-button" data-calculation-toggle="${escapeHtml(row.key)}" type="button" title="Open rekenpad eigen pakket">${euro.format(row.left)}</button></td><td><button class="amount-button" data-calculation-toggle="${escapeHtml(row.key)}" type="button" title="Open rekenpad te evenaren pakket">${euro.format(row.right)}</button></td><td class="${deltaClass}">${sign}${euro.format(row.delta)}</td></tr>
      <tr class="calculation-row" data-calculation-row="${escapeHtml(row.key)}" hidden><td colspan="4"><div class="calculation-grid">${renderTrace(state.left, row.leftTrace)}${renderTrace(state.right, row.rightTrace)}</div></td></tr>`;
  }).join("");
  byId("checkRows").innerHTML = result.checks.map((check) => `<div class="check-row"><span class="check-icon ${escapeHtml(check.status)}">${check.status === "pass" ? "✓" : check.status === "fail" ? "!" : "?"}</span><div><strong>${escapeHtml(check.label)}</strong><p>${escapeHtml(check.detail)}</p></div></div>`).join("");
  renderWeekMap(result);
  renderTimeline(result);
  renderAction(result, blockers);
  renderEmployeeExplanation(result, blockers);
  renderCoverage(result);
  renderPension(result);
  renderReviews(result.reviewItems || [], result.acknowledgedReviewItems || []);
  renderSources(result);
}

function renderSources(result) {
  const freshness = new Map((result.sourceFreshness || []).map((item) => [item.profileId, item]));
  byId("sourceRows").innerHTML = [state.left, state.right].map((profile) => {
    const source = profile.source || {};
    const freshnessItem = freshness.get(profile.id);
    const label = source.label || profile.title;
    const rendered = source.url ? `<a href="${escapeHtml(source.url)}" target="_blank" rel="noreferrer">${escapeHtml(label)}</a>` : escapeHtml(label);
    const publication = source.publishedAt ? `JSON gepubliceerd ${formatDate(source.publishedAt)} · ${sourceAgeLabel(freshnessItem)}` : "JSON-publicatiedatum ontbreekt";
    return `<div class="source-entry"><strong>${escapeHtml(profile.companyName || profile.title)}</strong>${rendered}<small class="source-age ${escapeHtml(freshnessItem?.status || "unknown")}">${escapeHtml(publication)}</small></div>`;
  }).join("");
  byId("sourceRows").insertAdjacentHTML("beforeend", `<div class="source-entry"><strong>Vergelijking</strong><small>Uitgevoerd op ${escapeHtml(formatDate(result.comparedAt, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }))}</small></div>`);
}

async function saveReviewDecision(button) {
  const action = button.dataset.reviewAction;
  const profileId = button.dataset.profileId;
  const reviewKey = button.dataset.reviewKey;
  const row = button.closest("li");
  const note = row?.querySelector(`[data-review-note="${reviewKey}"]`)?.value?.trim() || "";
  const overrideRules = [...(row?.querySelectorAll("[data-review-rule]") || [])].map((input) => ({ ruleId: input.dataset.reviewRule, percentage: Number(input.value) }));
  if (["override", "deviation"].includes(action) && !note) {
    setCalculationState("Geef eerst een reden voor de aangepaste bronwaarde.", true);
    row?.querySelector(`[data-review-note="${reviewKey}"]`)?.focus();
    return;
  }
  button.disabled = true;
  setCalculationState(action === "reopen" ? "Broncontrole heropenen..." : "Broncontrole vastleggen...");
  try {
    await requestJson("/api/gelijkwaardig-belonen/reviews/decision", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-ab-csrf-token": ctx.csrfToken || "" },
      body: JSON.stringify({ profileId, reviewKey, action, note, override: action === "override" ? { rules: overrideRules } : undefined })
    });
    scheduleComparison();
  } catch (error) {
    setCalculationState(error.message, true);
  } finally {
    button.disabled = false;
  }
}

async function loadCatalog(force = false) {
  byId("apiStatus").className = "status-chip pending";
  byId("apiStatus").textContent = "Cao-indeling laden";
  try {
    state.catalog = await requestJson(`/api/gelijkwaardig-belonen/catalog${force ? "?refresh=1" : ""}`);
    renderCatalogSelections();
    const apiCount = state.catalog.profiles.filter((item) => item.sourceType === "inlenersbeloning-api").length;
    byId("apiStatus").className = `status-chip ${state.catalog.apiConfigured ? (state.catalog.warnings.length ? "review" : "good") : "review"}`;
    byId("apiStatus").textContent = state.catalog.apiConfigured ? `${state.caoGroups.length} regelingen · ${apiCount} klanten` : "Alleen ingebouwde cao";
    await Promise.all([loadProfile("left", byId("leftProfile").value), loadProfile("right", byId("rightProfile").value)]);
  } catch (error) {
    byId("apiStatus").className = "status-chip bad";
    byId("apiStatus").textContent = "Bronfout";
    setCalculationState(error.message, true);
  }
}

for (const side of ["left", "right"]) {
  byId(`${side}Cao`).addEventListener("change", () => {
    byId(`${side}ProfileSearch`).value = "";
    renderProfileOptions(side);
  });
  byId(`${side}ProfileSearch`).addEventListener("input", () => renderProfileOptions(side));
  byId(`${side}Profile`).addEventListener("change", (event) => loadProfile(side, event.target.value));
  byId(`${side}Function`).addEventListener("change", () => {
    const fn = (state[side]?.functions || []).find((item) => item.id === byId(`${side}Function`).value);
    if (fn?.groupId) byId(`${side}Group`).value = fn.groupId;
    renderSteps(side);
    scheduleComparison();
  });
  byId(`${side}Group`).addEventListener("change", () => { renderSteps(side); scheduleComparison(); });
  byId(`${side}Step`).addEventListener("change", scheduleComparison);
}

byId("shiftRows").addEventListener("input", (event) => {
  const row = event.target.closest("tr[data-index]");
  const field = event.target.dataset.field;
  if (!row || !field) return;
  state.scenario[Number(row.dataset.index)][field] = field === "breakMinutes" ? Number(event.target.value) : event.target.value;
  updateWeekHours();
  scheduleComparison();
});
byId("shiftRows").addEventListener("click", (event) => {
  const button = event.target.closest("[data-remove]");
  if (!button) return;
  state.scenario.splice(Number(button.dataset.remove), 1);
  renderScenario();
  scheduleComparison();
});
byId("addShiftButton").addEventListener("click", () => { state.scenario.push({ day: "Saturday", start: "08:00", end: "16:00", breakMinutes: 30, dayType: "normal" }); renderScenario(); scheduleComparison(); });
byId("resetWeekButton").addEventListener("click", () => { state.scenario = defaultWeek(); renderScenario(); scheduleComparison(); });
for (const id of ["employeeName", "placementStart", "placementEnd", "employeeAge", "serviceYears"]) {
  byId(id).addEventListener("input", scheduleComparison);
}
byId("differenceRows").addEventListener("click", (event) => {
  const button = event.target.closest("[data-calculation-toggle]");
  if (!button) return;
  const row = byId("differenceRows").querySelector(`[data-calculation-row="${CSS.escape(button.dataset.calculationToggle)}"]`);
  if (row) row.hidden = !row.hidden;
});
byId("refreshButton").addEventListener("click", () => loadCatalog(true));
byId("copyExplanationButton").addEventListener("click", async () => {
  if (!state.employeeText) return;
  await navigator.clipboard.writeText(state.employeeText);
  const button = byId("copyExplanationButton");
  button.textContent = "Uitleg gekopieerd";
  setTimeout(() => { button.textContent = "Kopieer uitleg"; }, 1800);
});
for (const reviewContainerId of ["reviewRows", "acknowledgedRows"]) {
  byId(reviewContainerId).addEventListener("click", (event) => {
    const button = event.target.closest("[data-review-action]");
    if (button) void saveReviewDecision(button);
  });
}
byId("swapButton").addEventListener("click", async () => {
  const leftId = byId("leftProfile").value;
  const rightId = byId("rightProfile").value;
  for (const [side, id] of [["left", rightId], ["right", leftId]]) {
    const group = groupForProfile(id);
    byId(`${side}Cao`).value = group.key;
    byId(`${side}ProfileSearch`).value = "";
    renderProfileOptions(side, id, false);
  }
  await Promise.all([loadProfile("left", rightId), loadProfile("right", leftId)]);
});

(function setupFrameHeightSync() {
  if (window.top === window || !window.frameElement) return;
  let lastHeight = 0;
  const applyHeight = () => {
    const height = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0) + 4;
    if (Math.abs(height - lastHeight) < 2) return;
    lastHeight = height;
    try { window.frameElement.style.height = `${height}px`; } catch { /* Alleen same-origin embeds worden aangepast. */ }
  };
  if (document.body && typeof ResizeObserver === "function") new ResizeObserver(applyHeight).observe(document.body);
  window.addEventListener("resize", applyHeight);
  for (const delay of [100, 500, 1500]) setTimeout(applyHeight, delay);
})();

renderScenario();
loadCatalog();
