// DEMO-frontend: beperkte scope, geen productie-implementatie. Zie PLAN.md ("Demo-scope").

const state = {
  placements: [],
  selected: null,
  dryRun: null
};

const number = new Intl.NumberFormat("nl-NL", { minimumFractionDigits: 2, maximumFractionDigits: 4 });
const currency = new Intl.NumberFormat("nl-NL", { style: "currency", currency: "EUR" });

function byId(id) {
  return document.getElementById(id);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

async function requestJson(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...(options.headers || {}) }
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok && !(payload && payload.ok)) {
    throw new Error(payload?.message || `Onverwachte fout (HTTP ${response.status}).`);
  }
  return payload;
}

function setStatus(elementId, text, tone = "pending") {
  const el = byId(elementId);
  el.textContent = text;
  el.className = `status-chip ${tone}`;
}

// -- Stap 1: plaatsingen ophalen -----------------------------------------------------------

async function loadPlacements() {
  setStatus("loadStatus", "Laden...", "pending");
  try {
    const result = await requestJson("/api/plaatsing-demo/plaatsingen?take=25");
    state.placements = result.plaatsingen || [];
    renderPlacements();
    setStatus("loadStatus", `${state.placements.length} plaatsing(en) via ${escapeHtml(result.connector)}`, "good");
  } catch (error) {
    setStatus("loadStatus", error.message, "bad");
  }
}

function renderPlacements() {
  const body = byId("placementsBody");
  if (!state.placements.length) {
    body.innerHTML = `<tr><td colspan="6">Geen plaatsingen gevonden.</td></tr>`;
    return;
  }
  body.innerHTML = state.placements.map((item, index) => `
    <tr>
      <td>${escapeHtml(item.id)}</td>
      <td>${escapeHtml(item.highlights.employeeName) || "&mdash;"}</td>
      <td>${escapeHtml(item.highlights.clientName) || "&mdash;"}</td>
      <td>${escapeHtml(item.highlights.startDate) || "&mdash;"}</td>
      <td>${escapeHtml(item.highlights.endDate) || "&mdash;"}</td>
      <td><button class="select-button" data-index="${index}" type="button">Selecteer</button></td>
    </tr>
    <tr>
      <td></td>
      <td colspan="5" class="raw-fields"><details><summary>Alle velden (ruw, ter controle)</summary><pre>${escapeHtml(JSON.stringify(item.fields, null, 2))}</pre></details></td>
    </tr>
  `).join("");
}

function selectPlacement(index) {
  state.selected = state.placements[index] || null;
  state.dryRun = null;
  const label = byId("selectedPlacement");
  if (!state.selected) {
    label.textContent = "Nog geen plaatsing geselecteerd.";
    byId("calculateButton").disabled = true;
  } else {
    label.textContent = `Geselecteerd: ${state.selected.highlights.employeeName || state.selected.id} (id ${state.selected.id})`;
    byId("calculateButton").disabled = false;
  }
  byId("calculationResult").hidden = true;
  byId("dryRunButton").disabled = true;
  byId("dryRunResult").hidden = true;
  resetSendControls();
}

// -- Stap 2: DEMO-bedrag berekenen ---------------------------------------------------------

async function calculateAmount() {
  if (!state.selected) return;
  try {
    const result = await requestJson("/api/plaatsing-demo/berekenen", {
      method: "POST",
      body: JSON.stringify({ placementId: state.selected.id })
    });
    const box = byId("calculationResult");
    box.hidden = false;
    box.className = "result-box warn";
    box.innerHTML = `
      <p><strong>DEMO-waarde</strong> — ${escapeHtml(result.toelichting)}</p>
      <dl>
        <dt>Onafgerond</dt><dd>${currency.format(result.amount.raw)} per uur (${number.format(result.amount.raw)})</dd>
        <dt>Afgerond (naar boven, 2 decimalen)</dt><dd>${currency.format(result.amount.rounded)} per uur</dd>
      </dl>
    `;
    byId("dryRunButton").disabled = false;
  } catch (error) {
    const box = byId("calculationResult");
    box.hidden = false;
    box.className = "result-box bad";
    box.innerHTML = `<p>${escapeHtml(error.message)}</p>`;
  }
}

// -- Stap 3: dry-run ------------------------------------------------------------------------

async function showDryRun() {
  if (!state.selected) return;
  try {
    const result = await requestJson("/api/plaatsing-demo/dry-run", {
      method: "POST",
      body: JSON.stringify({ placementId: state.selected.id })
    });
    state.dryRun = result;
    const box = byId("dryRunResult");
    box.hidden = false;
    const allowed = result.environment.allowedToSend;
    box.className = `result-box ${result.blocked ? "bad" : allowed ? "warn" : "bad"}`;

    const blockedNotice = result.blocked
      ? `<p><strong>Verzenden geblokkeerd.</strong> Verplicht(e) veld(en) ontbreken op deze plaatsing: ${escapeHtml(result.missingFields.join(", "))}. Er wordt niets verstuurd — vul de bron aan of kies een andere plaatsing.</p>`
      : "";
    const environmentNotice = !result.blocked && !allowed
      ? `<p><strong>Versturen geblokkeerd door de omgevingscheck.</strong></p>`
      : "";

    box.innerHTML = `
      ${blockedNotice}
      ${environmentNotice}
      <dl>
        <dt>Afgeleide omgeving</dt><dd>${escapeHtml(result.environment.detected)}</dd>
        <dt>Doel-URL</dt><dd>${escapeHtml(result.targetUrl) || "(AFAS_BASE_URL niet geconfigureerd)"}</dd>
        <dt>Connector</dt><dd>${escapeHtml(result.connector)}</dd>
        <dt>Methode</dt><dd>${escapeHtml(result.method)}</dd>
        <dt>Toeslagveld</dt><dd>${escapeHtml(result.amountField)} = ${currency.format(result.amount.rounded)}</dd>
      </dl>
      <p class="section-note">Verplichte velden (vers opgehaald via GET voor PUT, nooit verzonnen):</p>
      <dl>
        ${Object.entries(result.requiredFields).map(([field, value]) => `<dt>${escapeHtml(field)}</dt><dd>${escapeHtml(value) || "<em>ontbreekt</em>"}</dd>`).join("")}
      </dl>
      <p class="section-note">Headers (Authorization gemaskeerd, nooit getoond of gelogd):</p>
      <pre>${escapeHtml(JSON.stringify(result.headers, null, 2))}</pre>
      <p class="section-note">Payload:</p>
      <pre>${escapeHtml(JSON.stringify(result.payload, null, 2))}</pre>
    `;
    resetSendControls();
    byId("confirmCheckbox").disabled = !allowed;
  } catch (error) {
    const box = byId("dryRunResult");
    box.hidden = false;
    box.className = "result-box bad";
    box.innerHTML = `<p>${escapeHtml(error.message)}</p>`;
  }
}

// -- Stap 4: versturen ----------------------------------------------------------------------

function resetSendControls() {
  byId("confirmCheckbox").checked = false;
  byId("confirmCheckbox").disabled = true;
  byId("sendButton").disabled = true;
  byId("sendResult").hidden = true;
}

function updateSendButtonState() {
  const canSend = Boolean(state.dryRun?.environment?.allowedToSend) && byId("confirmCheckbox").checked;
  byId("sendButton").disabled = !canSend;
}

async function sendMutation() {
  if (!state.selected || !state.dryRun) return;
  const box = byId("sendResult");
  box.hidden = false;
  box.className = "result-box";
  box.innerHTML = "<p>Versturen...</p>";
  try {
    const result = await requestJson("/api/plaatsing-demo/send", {
      method: "POST",
      body: JSON.stringify({ placementId: state.selected.id, confirm: true })
    });
    if (result.outcome === "sent") {
      box.className = "result-box good";
      box.innerHTML = `<p><strong>Verstuurd.</strong> AFAS gaf HTTP ${escapeHtml(result.httpStatus)}. Bedrag: ${currency.format(result.amount.rounded)}.</p>`;
    } else if (result.outcome === "unknown") {
      box.className = "result-box warn";
      box.innerHTML = `<p><strong>Onbekend.</strong> ${escapeHtml(result.message)}</p>`;
    } else if (result.outcome === "rejected") {
      box.className = "result-box bad";
      box.innerHTML = `<p><strong>Geweigerd.</strong> ${escapeHtml(result.message)}</p>`;
    } else {
      box.className = "result-box bad";
      box.innerHTML = `<p><strong>Mislukt.</strong> ${escapeHtml(result.message)}</p>`;
    }
  } catch (error) {
    box.className = "result-box bad";
    box.innerHTML = `<p>${escapeHtml(error.message)}</p>`;
  }
}

byId("loadButton").addEventListener("click", loadPlacements);
byId("calculateButton").addEventListener("click", calculateAmount);
byId("dryRunButton").addEventListener("click", showDryRun);
byId("confirmCheckbox").addEventListener("change", updateSendButtonState);
byId("sendButton").addEventListener("click", sendMutation);
byId("placementsBody").addEventListener("click", (event) => {
  const button = event.target.closest(".select-button");
  if (!button) return;
  selectPlacement(Number(button.dataset.index));
});
