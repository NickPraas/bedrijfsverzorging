const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const MINUTES_PER_DAY = 24 * 60;
const WEEKS_PER_YEAR = 52;

function asArray(value) {
  if (Array.isArray(value)) return value;
  return value === null || value === undefined ? [] : [value];
}

function asNumber(value, fallback = 0) {
  let source = String(value ?? "").trim().replace(/\s/g, "");
  if (!source) return fallback;
  if (source.includes(",")) source = source.replace(/\./g, "").replace(",", ".");
  const parsed = Number(source);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function clean(value) {
  return String(value ?? "").trim();
}

function unique(values) {
  return [...new Set(values.filter(Boolean))];
}

function parseTime(value, fallback = 0) {
  const match = clean(value).match(/^(\d{1,2}):(\d{2})/);
  if (!match) return fallback;
  const hours = Math.min(24, Math.max(0, Number(match[1])));
  const minutes = hours === 24 ? 0 : Math.min(59, Math.max(0, Number(match[2])));
  return hours * 60 + minutes;
}

function normalizeClock(value) {
  const match = clean(value).match(/^(\d{1,2}):(\d{2})/);
  if (!match) return "";
  return `${String(Math.min(24, Number(match[1]))).padStart(2, "0")}:${match[2]}`;
}

function extractPercentage(text, typeCode) {
  const matches = [...clean(text).matchAll(/(\d+(?:[.,]\d+)?)\s*%/g)];
  if (!matches.length) return null;
  let value = asNumber(matches.at(-1)[1], NaN);
  if (!Number.isFinite(value)) return null;
  if (["Overtime", "Irregular"].includes(typeCode) && value >= 100) value -= 100;
  return value;
}

function extractAfterHours(text) {
  const source = clean(text).toLowerCase();
  if (/per\s+week|weekbasis|wekelijkse?/.test(source)) return null;
  const match = source.match(/(?:>|boven|meer dan|na)\s*(\d+(?:[.,]\d+)?)\s*uur/);
  return match ? asNumber(match[1], null) : null;
}

function extractAfterHoursPerWeek(text) {
  const source = clean(text).toLowerCase();
  const match = source.match(/(?:>|boven|meer dan|na)\s*(?:de\s+)?(?:standaard\s+)?(\d+(?:[.,]\d+)?)\s*uur[^.\n]{0,35}(?:per\s+week|weekbasis|wekelijkse?)/);
  return match ? asNumber(match[1], null) : null;
}

function extractTimeRanges(text) {
  return [...clean(text).matchAll(/(\d{1,2}:\d{2})\s*(?:-|–|tot)\s*(\d{1,2}:\d{2})(?:\s*(?:=|:)\s*(\d+(?:[.,]\d+)?)\s*%)?/gi)]
    .map((match) => ({ from: match[1], to: match[2], percentage: asNumber(match[3], null) }));
}

function extractClassificationWeekdays(text) {
  const source = clean(text).toLowerCase();
  const mapping = [
    ["maandag", "Monday"], ["dinsdag", "Tuesday"], ["woensdag", "Wednesday"],
    ["donderdag", "Thursday"], ["vrijdag", "Friday"], ["zaterdag", "Saturday"], ["zondag", "Sunday"]
  ];
  return mapping.filter(([label]) => source.includes(label)).map(([, value]) => value);
}

function appliesToFunction(item, functionId) {
  if (item?.appliesToAllFunctions !== false) return true;
  return asArray(item?.dependencyFunctions).map(clean).includes(clean(functionId));
}

function normalizedAmountType(value) {
  return clean(value?.value ?? value).toLowerCase();
}

function annualizeAmount(amount, interval, intervalAmount = 1) {
  const divisor = Math.max(0.0001, asNumber(intervalAmount, 1));
  const normalized = clean(interval).toLowerCase();
  if (normalized === "weekly") return amount * WEEKS_PER_YEAR / divisor;
  if (normalized === "monthly") return amount * 12 / divisor;
  if (normalized === "quarterly") return amount * 4 / divisor;
  if (normalized === "daily" || normalized === "workedday") return amount * 260 / divisor;
  if (normalized === "yearly" || normalized === "once") return amount / divisor;
  return 0;
}

function describeAmount(item) {
  const amount = asNumber(item?.amount, 0);
  const type = clean(item?.amountType?.value || item?.amountType || "");
  const interval = clean(item?.interval || "");
  if (!amount) return clean(item?.description || item?.conditions || "Voorwaardelijke aanspraak");
  return `${amount} ${type || "eenheid"}${interval ? ` per ${interval.toLowerCase()}` : ""}`;
}

function conditionTexts(item) {
  return unique([
    item?.description,
    item?.conditions,
    ...asArray(item?.condition).map((entry) => entry?.description),
    ...asArray(item?.conditions).map((entry) => entry?.description)
  ].flat().map(clean));
}

function entitlement(id, category, label, summary, options = {}) {
  return {
    id: clean(id),
    category,
    label: clean(label),
    summary: clean(summary),
    mode: clean(options.mode || "conditional"),
    conditions: unique(asArray(options.conditions).map(clean)),
    sourceReference: clean(options.sourceReference || ""),
    appliesToAllFunctions: options.appliesToAllFunctions !== false
  };
}

function normalizeOtherAnnualValue(raw) {
  let fixed = 0;
  let percentage = 0;
  const percentageItems = [];
  const fixedItems = [];

  const addItem = (item, label) => {
    const amount = asNumber(item?.amount, 0);
    const amountType = normalizedAmountType(item?.amountType);
    if (!amount) return;
    if (amountType === "percentage") {
      percentage += amount;
      percentageItems.push(`${label}: ${amount}%`);
      return;
    }
    if (amountType === "amount") {
      const annual = annualizeAmount(amount, item?.interval, item?.intervalAmount);
      if (annual) {
        fixed += annual;
        fixedItems.push(`${label}: ${amount}`);
      }
    }
  };

  const ikb = raw?.individualChoiceBudget;
  if (ikb?.hasIndividualChoiceBudget) {
    addItem(ikb, "Individueel keuzebudget");
    for (const item of asArray(ikb.items)) addItem(item, item?.title || "IKB-onderdeel");
  }

  const payments = raw?.paymentsData || {};
  for (const item of asArray(payments.fixedPayments)) addItem(item, item?.title || "Vaste uitkering");
  for (const item of asArray(payments.oneTimePayments)) addItem(item, item?.title || "Eenmalige uitkering");

  return { fixed, percentage, labels: [...percentageItems, ...fixedItems] };
}

function normalizeAllowance(allowance, component, index) {
  const typeCode = clean(allowance?.typeCode || "Other");
  const text = unique([
    allowance?.typeTitle,
    allowance?.name,
    allowance?.conditions,
    component?.description,
    component?.conditions
  ].map(clean)).join(". ");
  let structuredPercentage =
    component?.isDescribedAsAmount && normalizedAmountType(component?.amountType) === "percentage"
      ? asNumber(component.amount, 0)
      : 0;
  if (structuredPercentage >= 100) structuredPercentage -= 100;
  const inferredPercentage = structuredPercentage ? null : extractPercentage(text, typeCode);
  const structuredAfterHours = asNumber(component?.applicableAfterHoursAmount, null);
  const afterHours = structuredAfterHours > 0 ? structuredAfterHours : extractAfterHours(text);
  const afterHoursPerWeek = extractAfterHoursPerWeek(text);
  const structuredWeekdayValues = asArray(component?.weekdays).map((day) => clean(day?.value || day?.title || day));
  const structuredWeekdays = structuredWeekdayValues.filter((day) => WEEKDAYS.includes(day));
  let timeFrom = normalizeClock(component?.applicableTimeFrom);
  let timeTo = normalizeClock(component?.applicableTimeTo);
  if (timeFrom === "00:00" && timeTo === "00:00") {
    timeFrom = "";
    timeTo = "";
  }
  const classificationText = `${typeCode} ${clean(allowance?.typeTitle)} ${clean(allowance?.name)}`;
  const weekdays = unique([...structuredWeekdays, ...extractClassificationWeekdays(classificationText)]);
  const isHolidayRule = structuredWeekdayValues.includes("Holiday") || /feest|holiday|kerstdag|christmas/i.test(classificationText);
  const textTimeRanges = !timeFrom && !timeTo ? extractTimeRanges(text) : [];

  const buildRule = (overrides = {}) => ({
    id: clean(overrides.id || component?.id || allowance?.id || `allowance-${index}`),
    typeCode,
    label: clean(allowance?.name || allowance?.typeTitle || "Toeslag"),
    percentage: overrides.percentage ?? (structuredPercentage || inferredPercentage || 0),
    amount: component?.isDescribedAsAmount && normalizedAmountType(component?.amountType) === "amount"
      ? asNumber(component.amount, 0)
      : 0,
    basedOn: clean(component?.basedOn || "BaseWage"),
    interval: clean(component?.interval || "Hourly"),
    weekdays,
    timeFrom: overrides.timeFrom ?? timeFrom,
    timeTo: overrides.timeTo ?? timeTo,
    afterHoursPerDay: afterHours,
    afterHoursPerWeek,
    appliesToAllFunctions: component?.appliesToAllFunctions !== false,
    dependencyFunctions: asArray(component?.dependencyFunctions).map(clean),
    isHolidayRule,
    description: text,
    inferredFromText: Boolean(
      inferredPercentage ||
      (!component?.applicableAfterHoursAmount && (afterHours || afterHoursPerWeek)) ||
      textTimeRanges.length ||
      weekdays.length > structuredWeekdays.length
    ),
    evaluatable: Boolean(
      (structuredPercentage || inferredPercentage || asNumber(component?.amount, 0)) &&
      (typeCode === "Overtime"
        ? afterHours !== null || afterHoursPerWeek !== null
        : typeCode !== "Shifts" && Boolean(
          isHolidayRule || weekdays.length ||
          (overrides.timeFrom ?? timeFrom) || (overrides.timeTo ?? timeTo)
        ))
    )
  });

  if (textTimeRanges.length) {
    return textTimeRanges.map((range, rangeIndex) => buildRule({
      id: `${clean(component?.id || allowance?.id || `allowance-${index}`)}-time-${rangeIndex + 1}`,
      timeFrom: range.from,
      timeTo: range.to,
      percentage: range.percentage ?? (structuredPercentage || inferredPercentage || 0)
    }));
  }
  return [buildRule()];
}

function normalizeVacationHours(raw, workingHoursPerWeek) {
  const normalDayHours = workingHoursPerWeek > 0 ? workingHoursPerWeek / 5 : 8;
  const regular = asArray(raw?.leave?.vacationDays).filter((item) => {
    const group = clean(item?.targetGroup?.value).toLowerCase();
    return !group || group === "regularholidays";
  });
  return regular.reduce((sum, item) => {
    const amount = asNumber(item?.amount, 0);
    const type = normalizedAmountType(item?.amountType);
    return sum + (type === "days" ? amount * normalDayHours : amount);
  }, 0);
}

function normalizeConditionalLeaveRules(raw, workingHoursPerWeek) {
  const normalDayHours = workingHoursPerWeek > 0 ? workingHoursPerWeek / 5 : 8;
  return asArray(raw?.leave?.vacationDays).filter((item) => {
    const group = clean(item?.targetGroup?.value).toLowerCase();
    return Boolean(group && group !== "regularholidays") ||
      asNumber(item?.age?.from, 0) > 0 || asNumber(item?.employmentDuration?.from, 0) > 0;
  }).map((item, index) => {
    const amount = asNumber(item?.amount, 0);
    const type = normalizedAmountType(item?.amountType);
    return {
      id: clean(item?.id || `conditional-leave-${index + 1}`),
      label: clean(item?.description || item?.targetGroup?.otherValue || item?.targetGroup?.value || "Persoonsgebonden verlof"),
      hours: type === "days" ? amount * normalDayHours : amount,
      ageFrom: asNumber(item?.age?.from, 0),
      ageTo: asNumber(item?.age?.to, 0),
      serviceYearsFrom: asNumber(item?.employmentDuration?.from, 0),
      serviceYearsTo: asNumber(item?.employmentDuration?.to, 0),
      conditions: unique([item?.description, item?.conditions].map(clean))
    };
  }).filter((item) => item.hours > 0);
}

function normalizePension(raw) {
  const data = raw?.pensionData || {};
  const candidates = asArray(data.items);
  const item = candidates.find((entry) => !clean(entry?.targetGroup?.value)) || candidates[0] || {};
  return {
    hasPension: Boolean(data.hasPension),
    name: clean(item?.description || "Pensioenregeling"),
    employerPercent: asNumber(item?.amount, 0),
    franchise: item?.hasFranchise ? asNumber(item?.franchise, 0) : 0,
    maximumPensionableSalary: 0,
    correctionFactor: 0.853,
    description: clean(item?.conditions || item?.description || ""),
    pensionableEarnings: asArray(item?.pensionableEarnings).map((entry) => clean(entry?.code || entry?.title || entry)).filter(Boolean)
  };
}

function normalizeSickPay(raw) {
  return asArray(raw?.sickPay?.sickPayAmounts).map((item) => ({
    period: clean(item?.sickPayYear?.value || "Periode"),
    percentage: asNumber(item?.amount, 0),
    condition: clean(item?.description || "")
  }));
}

function normalizeEntitlements(raw, workingHoursPerWeek) {
  const items = [];
  for (const item of asArray(raw?.leave?.specialLeave)) {
    items.push(entitlement(item?.id, "special-leave", item?.occasion || "Bijzonder verlof", describeAmount(item), {
      conditions: conditionTexts(item),
      appliesToAllFunctions: item?.appliesToAllFunctions
    }));
  }
  for (const item of asArray(raw?.leave?.additionalParentalLeave)) {
    items.push(entitlement(item?.id, "special-leave", item?.occasion || item?.name || "Aanvullend WAZO-verlof", describeAmount(item), {
      conditions: conditionTexts(item),
      appliesToAllFunctions: item?.appliesToAllFunctions
    }));
  }
  for (const item of asArray(raw?.leave?.mandatoryLeave)) {
    items.push(entitlement(item?.id, "special-leave", item?.occasion || item?.name || "Verplicht verlof", describeAmount(item), {
      conditions: conditionTexts(item),
      appliesToAllFunctions: item?.appliesToAllFunctions
    }));
  }
  const sickPay = normalizeSickPay(raw);
  for (const [index, item] of sickPay.entries()) {
    items.push(entitlement(`sick-pay-${index + 1}`, "sick-pay", `Ziekte ${item.period}`, `${item.percentage}% van het gebruikelijke loon`, {
      conditions: [item.condition, raw?.sickPay?.sickPayCondition].filter(Boolean)
    }));
  }
  if (raw?.sickPay?.hasWaitingDays) {
    items.push(entitlement("sick-pay-waiting-days", "sick-pay", "Wachtdagen", `${asNumber(raw.sickPay.amount, 0)} dag(en)`, {
      conditions: [raw?.sickPay?.waitingDaysDescription, raw?.sickPay?.waitingDaysCondition].filter(Boolean)
    }));
  }
  for (const item of asArray(raw?.reimbursementsData?.reimbursements)) {
    items.push(entitlement(item?.id, "reimbursements", item?.name || "Onkostenvergoeding", describeAmount(item), {
      conditions: conditionTexts(item)
    }));
  }
  for (const item of asArray(raw?.travelExpensesData?.travelExpenses)) {
    items.push(entitlement(item?.id, "reimbursements", item?.name || "Reistijd of reiskosten", describeAmount(item), {
      conditions: conditionTexts(item)
    }));
  }
  for (const item of asArray(raw?.sustainableEmployability?.sustainableEmployabilityArrangements)) {
    items.push(entitlement(item?.id, "sustainable", item?.name || item?.title || "Duurzame inzetbaarheid", describeAmount(item), {
      conditions: conditionTexts(item)
    }));
  }
  for (const item of asArray(raw?.sustainableEmployability?.mandatoryEducation)) {
    items.push(entitlement(item?.id, "sustainable", item?.name || item?.title || "Verplichte scholing", describeAmount(item), {
      conditions: conditionTexts(item)
    }));
  }
  for (const item of [...asArray(raw?.insurancesData?.insurances), ...asArray(raw?.insurancesData?.socialSecurityArrangements)]) {
    items.push(entitlement(item?.id, "insurance", item?.name || item?.title || "Aanvullende regeling of verzekering", describeAmount(item), {
      conditions: conditionTexts(item)
    }));
  }
  for (const item of asArray(raw?.employmentConditions?.items || raw?.employmentConditions)) {
    items.push(entitlement(item?.id, "other", item?.name || item?.title || "Aanvullende arbeidsvoorwaarde", describeAmount(item), {
      conditions: conditionTexts(item),
      mode: "review",
      appliesToAllFunctions: item?.appliesToAllFunctions
    }));
  }
  for (const rule of normalizeConditionalLeaveRules(raw, workingHoursPerWeek)) {
    items.push(entitlement(rule.id, "personal-leave", rule.label, `${rule.hours} uur per jaar`, {
      conditions: [
        rule.ageFrom ? `Vanaf ${rule.ageFrom} jaar` : "",
        rule.ageTo ? `Tot en met ${rule.ageTo} jaar` : "",
        rule.serviceYearsFrom ? `Vanaf ${rule.serviceYearsFrom} dienstjaren` : ""
      ]
    }));
  }
  return items;
}

function sourceCoverage(raw) {
  return {
    workingTime: Boolean(raw?.workingHours),
    allowances: Boolean(raw?.allowances),
    vacation: Boolean(raw?.leave),
    specialLeave: Boolean(raw?.leave && Object.hasOwn(raw.leave, "hasSpecialLeave")),
    sickPay: Boolean(raw?.sickPay),
    reimbursements: Boolean(raw?.reimbursementsData || raw?.travelExpensesData),
    sustainable: Boolean(raw?.sustainableEmployability),
    insurance: Boolean(raw?.insurancesData),
    other: Boolean(raw?.employmentConditions || raw?.individualChoiceBudget || raw?.paymentsData),
    pension: Boolean(raw?.pensionData)
  };
}

export function normalizeInlenersRemuneration(raw, meta = {}) {
  const workingHoursPerWeek = asNumber(raw?.workingHours?.workingHoursPerWeek, 0) ||
    (clean(raw?.workingHours?.fullTimeHoursPer).toLowerCase().includes("week")
      ? asNumber(raw?.workingHours?.fullTimeHours, 0)
      : 0);
  const functions = [];
  const salaryGroups = asArray(raw?.functionGroups).map((group, groupIndex) => {
    const groupId = clean(group?.id || `group-${groupIndex + 1}`);
    for (const fn of asArray(group?.functions)) {
      functions.push({
        id: clean(fn?.id || `${groupId}-function-${functions.length + 1}`),
        title: clean(fn?.title || fn?.referenceTitle || "Functie"),
        groupId,
        description: clean(fn?.workingHoursComments || fn?.scalesComment || "")
      });
    }
    return {
      id: groupId,
      label: clean(group?.code ? `Schaal ${group.code}` : `Schaal ${groupIndex + 1}`),
      tableType: clean(group?.tableType || ""),
      steps: asArray(group?.steps).map((step, stepIndex) => ({
        id: clean(step?.functionGroupStepID || step?.ageStepID || step?.index || stepIndex + 1),
        label: clean(step?.stepTitle || step?.otherStepTitle || `Trede ${stepIndex + 1}`),
        hourlyWage: asNumber(step?.rawHourWage, 0) || asNumber(step?.hourWage, 0),
        salary: asNumber(step?.salary, 0)
      })).filter((step) => step.hourlyWage > 0)
    };
  });

  const allowances = [];
  asArray(raw?.allowances?.allowances).forEach((allowance, allowanceIndex) => {
    const components = asArray(allowance?.allowanceComponents);
    if (!components.length) components.push({});
    components.forEach((component, componentIndex) => {
      allowances.push(...normalizeAllowance(allowance, component, `${allowanceIndex}-${componentIndex}`));
    });
  });

  const holidayAllowancePercent = asArray(raw?.holidayAllowances)
    .filter((item) => normalizedAmountType(item?.amountType) === "percentage")
    .reduce((sum, item) => sum + asNumber(item?.amount, 0), 0);
  const otherAnnualValue = normalizeOtherAnnualValue(raw);
  const reviewItems = [];
  for (const item of allowances) {
    if (!item.evaluatable && !reviewItems.some((review) => review.text.startsWith(`${item.label}:`))) {
      reviewItems.push({
        kind: "allowance-unresolved",
        category: "Toeslag",
        level: "review",
        text: `${item.label}: niet automatisch te waarderen. ${item.description}`.trim()
      });
    }
  }
  const inferredGroups = new Map();
  for (const item of allowances.filter((allowance) => allowance.evaluatable && allowance.inferredFromText)) {
    if (!inferredGroups.has(item.label)) inferredGroups.set(item.label, []);
    const scope = [
      asArray(item.weekdays).join("/"),
      item.timeFrom && item.timeTo ? `${item.timeFrom}-${item.timeTo}` : "",
      item.afterHoursPerDay ? `na ${item.afterHoursPerDay} uur per dag` : "",
      item.afterHoursPerWeek ? `na ${item.afterHoursPerWeek} uur per week` : "",
      item.percentage ? `+${item.percentage}%` : ""
    ].filter(Boolean).join(" ");
    inferredGroups.get(item.label).push({
      ruleId: item.id,
      label: item.label,
      scope: scope || "Toepassingsbereik uit bron",
      percentage: item.percentage
    });
  }
  for (const [label, rules] of inferredGroups) {
    reviewItems.push({
      kind: "allowance-interpretation",
      category: "Toeslaginterpretatie",
      level: "review",
      text: `${label}: uit de omschrijving gelezen als ${rules.map((item) => item.scope).join(" en ")}. Controleer eenmalig of deze interpretatie klopt.`,
      proposedRules: rules
    });
  }
  if (raw?.workingHours?.workingHoursComments) reviewItems.push({ kind: "source-condition", category: "Arbeidsduur", level: "review", text: `Arbeidsduur: ${clean(raw.workingHours.workingHoursComments)}` });
  if (raw?.sickPay?.sickPayCondition) reviewItems.push({ kind: "source-condition", category: "Ziekte", level: "review", text: `Ziekte: ${clean(raw.sickPay.sickPayCondition)}` });
  if (raw?.pensionData?.hasPension && !asNumber(normalizePension(raw).employerPercent, 0)) {
    reviewItems.push({ kind: "missing-value", category: "Pensioen", level: "review", text: "Pensioen is aanwezig, maar de werkgeverspremie ontbreekt." });
  }
  if (raw?.reimbursementsData?.hasReimbursements || asArray(raw?.reimbursementsData?.reimbursements).length) {
    reviewItems.push({ kind: "source-condition", category: "Vergoedingen", level: "review", text: "Onkostenvergoedingen zijn aanwezig; controleer bedrag, eenheid, declaratievoorwaarden en bruto vergelijkingswaarde." });
  }
  if (raw?.travelExpensesData?.hasTravelExpenses || asArray(raw?.travelExpensesData?.travelExpenses).length) {
    reviewItems.push({ kind: "source-condition", category: "Reiskosten", level: "review", text: "Reiskosten zijn afstands- of vervoersafhankelijk en zijn niet zonder feitelijke reisgegevens gewaardeerd." });
  }
  if (raw?.sustainableEmployability?.hasSustainableEmployability) {
    reviewItems.push({ kind: "source-condition", category: "Duurzame inzetbaarheid", level: "review", text: "Duurzame-inzetbaarheidsvoorwaarden zijn aanwezig; bepaal per medewerker of en wanneer de aanspraak geldt." });
  }
  if (raw?.insurancesData?.hasInsurances || asArray(raw?.insurancesData?.insurances).length) {
    reviewItems.push({ kind: "source-condition", category: "Verzekeringen", level: "review", text: "Aanvullende verzekeringen zijn aanwezig; controleer werkgeversbijdrage, dekking en doelgroep." });
  }
  if (raw?.employmentConditions?.hasEmploymentConditions || asArray(raw?.employmentConditions?.items || raw?.employmentConditions).length) {
    reviewItems.push({ kind: "unvalued-condition", category: "Aanvullende voorwaarden", level: "review", text: "Aanvullende arbeidsvoorwaarden zijn nog niet omgerekend. Leg bedrag, eenheid, voorwaarden, grondslag en bruto vergelijkingswaarde vast voordat de vergelijking definitief kan worden." });
  }

  return {
    id: clean(meta.id || raw?.id || "inleners-profile"),
    sourceType: "inlenersbeloning-api",
    title: clean(raw?.title || meta.title || "Inlenersbeloning"),
    companyName: clean(raw?.company?.businessName || meta.companyName || ""),
    caoName: clean(raw?.baseOrganisationData?.cla || raw?.baseOrganisationData?.companyCLAName || ""),
    validFrom: clean(raw?.startDate || ""),
    validTo: clean(raw?.baseOrganisationData?.proprietaryRemunerationValidTill || ""),
    source: {
      label: `Inlenersbeloning.com API v8, publicatie ${clean(raw?.publishDate || "onbekend")}`,
      lenderVersion: asNumber(raw?.lenderVersion, 0),
      remunerationId: clean(raw?.id || meta.id || ""),
      publishedAt: clean(raw?.publishDate || "")
    },
    workingHoursPerWeek,
    normalHoursPerDay: workingHoursPerWeek ? workingHoursPerWeek / 5 : 8,
    paidBreaks: Boolean(raw?.paidBreaks?.hasPaidBreaks),
    holidayAllowancePercent,
    vacationHoursPerYear: normalizeVacationHours(raw, workingHoursPerWeek),
    holidayCountPerYear: asNumber(raw?.leave?.holidayCount, 0) || asArray(raw?.leave?.holidays).length,
    conditionalLeaveRules: normalizeConditionalLeaveRules(raw, workingHoursPerWeek),
    pension: normalizePension(raw),
    sickPay: normalizeSickPay(raw),
    entitlements: normalizeEntitlements(raw, workingHoursPerWeek),
    sourceCoverage: sourceCoverage(raw),
    functions,
    salaryGroups,
    allowances,
    otherAnnualValue,
    reviewItems
  };
}

export function prepareBuiltinProfile(profile) {
  return {
    ...profile,
    otherAnnualValue: profile.otherAnnualValue || { fixed: 0, percentage: 0, labels: [] },
    reviewItems: asArray(profile.reviewItems),
    entitlements: asArray(profile.entitlements),
    conditionalLeaveRules: asArray(profile.conditionalLeaveRules),
    sourceCoverage: profile.sourceCoverage || {},
    allowances: asArray(profile.allowances).map((item) => ({ ...item, evaluatable: true }))
  };
}

export function defaultScenario() {
  return ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"].map((day) => ({
    day,
    start: "08:00",
    end: "16:00",
    breakMinutes: 30,
    dayType: "normal"
  }));
}

function shiftDuration(shift) {
  const start = parseTime(shift?.start, 0);
  let end = parseTime(shift?.end, start);
  if (end <= start) end += MINUTES_PER_DAY;
  const grossMinutes = Math.max(0, end - start);
  const breakMinutes = Math.min(grossMinutes, Math.max(0, asNumber(shift?.breakMinutes, 0)));
  return { start, end, grossMinutes, paidMinutes: grossMinutes - breakMinutes };
}

function timeWindowContains(minute, from, to) {
  const start = parseTime(from, 0);
  const end = parseTime(to, MINUTES_PER_DAY);
  const local = ((minute % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  if (start === end) return true;
  if (end > start) return local >= start && local < end;
  return local >= start || local < end;
}

function formatMinute(minute) {
  const local = ((minute % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  return `${String(Math.floor(local / 60)).padStart(2, "0")}:${String(local % 60).padStart(2, "0")}`;
}

function ruleApplies(rule, context) {
  if (!rule?.evaluatable) return false;
  if (!appliesToFunction(rule, context.functionId)) return false;
  if (rule.typeCode === "Overtime") {
    if (rule.afterHoursPerWeek !== null && rule.afterHoursPerWeek !== undefined) {
      return context.weeklyPaidElapsedHours >= asNumber(rule.afterHoursPerWeek, Number.POSITIVE_INFINITY);
    }
    return context.paidElapsedHours >= asNumber(rule.afterHoursPerDay, Number.POSITIVE_INFINITY);
  }
  if (rule.typeCode === "FirstChristmasDay") return context.dayType === "firstChristmas";
  if (rule.typeCode === "Holiday" || rule.isHolidayRule) return context.dayType !== "normal";
  if (asArray(rule.weekdays).length && !rule.weekdays.includes(context.weekday)) return false;
  if (rule.timeFrom || rule.timeTo) {
    return timeWindowContains(context.minute, rule.timeFrom || "00:00", rule.timeTo || "24:00");
  }
  return rule.typeCode !== "Shifts";
}

function selectedHourlyWage(profile, selection = {}) {
  const functionItem = asArray(profile.functions).find((item) => item.id === selection.functionId);
  const groupId = clean(selection.groupId || functionItem?.groupId || profile.salaryGroups?.[0]?.id);
  const group = asArray(profile.salaryGroups).find((item) => item.id === groupId) || profile.salaryGroups?.[0];
  const step = asArray(group?.steps).find((item) => item.id === clean(selection.stepId)) || group?.steps?.[0];
  return {
    functionItem: functionItem || null,
    group: group || null,
    step: step || null,
    hourlyWage: asNumber(selection.hourlyWage, 0) || asNumber(step?.hourlyWage, 0)
  };
}

function evaluateWeeklyCondition(profile, selection, weekday, hour) {
  const selected = selectedHourlyWage(profile, selection);
  const context = {
    functionId: selected.functionItem?.id || clean(selection.functionId),
    weekday,
    minute: hour * 60,
    dayType: "normal",
    // Overtime and holiday rules require the actual roster. They deliberately do
    // not colour the generic 24/7 conditions map.
    paidElapsedHours: 0,
    weeklyPaidElapsedHours: 0
  };
  const applicable = asArray(profile.allowances).filter((rule) => ruleApplies(rule, context));
  const chosen = applicable.reduce((best, rule) => {
    const value = asNumber(rule.percentage, 0) || asNumber(rule.amount, 0);
    const bestValue = asNumber(best?.percentage, 0) || asNumber(best?.amount, 0);
    return value > bestValue ? rule : best;
  }, null);
  const percentage = chosen?.percentage
    ? asNumber(chosen.percentage, 0)
    : selected.hourlyWage > 0 ? asNumber(chosen?.amount, 0) / selected.hourlyWage * 100 : 0;
  return {
    percentage,
    rules: applicable.map((rule) => rule.label),
    hasRosterDependentRules: asArray(profile.allowances).some((rule) => rule.typeCode === "Overtime" || rule.isHolidayRule)
  };
}

export function buildWeeklyAllowanceMatrix(leftProfile, rightProfile, options = {}) {
  const leftSelection = options.leftSelection || {};
  const rightSelection = options.rightSelection || {};
  return WEEKDAYS.flatMap((day) => Array.from({ length: 24 }, (_, hour) => {
    const left = evaluateWeeklyCondition(leftProfile, leftSelection, day, hour);
    const right = evaluateWeeklyCondition(rightProfile, rightSelection, day, hour);
    const deltaPercentage = right.percentage - left.percentage;
    return {
      day,
      hour,
      leftPercentage: left.percentage,
      rightPercentage: right.percentage,
      leftRules: left.rules,
      rightRules: right.rules,
      hasRosterDependentRules: left.hasRosterDependentRules || right.hasRosterDependentRules,
      status: Math.abs(deltaPercentage) < 0.01 ? "equal" : deltaPercentage > 0 ? "target-higher" : "own-higher"
    };
  }));
}

function calculateWeeklyScenario(profile, selection, scenario) {
  const selected = selectedHourlyWage(profile, selection);
  const hourlyWage = selected.hourlyWage;
  let paidHours = 0;
  let allowanceValue = 0;
  const allowanceByType = {};
  const allowanceContributions = new Map();
  const hourlyBlocks = new Map();
  let weeklyPaidElapsedMinutes = 0;

  for (const [shiftIndex, shift] of asArray(scenario).entries()) {
    const duration = shiftDuration(shift);
    if (!duration.paidMinutes) continue;
    paidHours += duration.paidMinutes / 60;
    const paidRatio = duration.grossMinutes ? duration.paidMinutes / duration.grossMinutes : 0;
    const weekdayIndex = Math.max(0, WEEKDAYS.indexOf(clean(shift.day)));
    let paidElapsedMinutes = 0;

    for (let offset = 0; offset < duration.grossMinutes; offset += 15) {
      const chunkGross = Math.min(15, duration.grossMinutes - offset);
      const chunkPaid = chunkGross * paidRatio;
      const absoluteMinute = duration.start + offset;
      const dayOffset = Math.floor(absoluteMinute / MINUTES_PER_DAY);
      const weekday = WEEKDAYS[(weekdayIndex + dayOffset) % WEEKDAYS.length];
      const context = {
        functionId: selected.functionItem?.id || clean(selection.functionId),
        weekday,
        minute: absoluteMinute,
        dayType: clean(shift.dayType || "normal"),
        paidElapsedHours: paidElapsedMinutes / 60,
        weeklyPaidElapsedHours: weeklyPaidElapsedMinutes / 60
      };
      const applicable = asArray(profile.allowances).filter((rule) => ruleApplies(rule, context));
      let chosen = null;
      if (applicable.length) {
        chosen = applicable.reduce((best, rule) => {
          const value = asNumber(rule.percentage, 0) || asNumber(rule.amount, 0);
          const bestValue = asNumber(best?.percentage, 0) || asNumber(best?.amount, 0);
          return value > bestValue ? rule : best;
        }, null);
        if (chosen) {
          const chunkHours = chunkPaid / 60;
          const value = chosen.percentage
            ? hourlyWage * chunkHours * chosen.percentage / 100
            : asNumber(chosen.amount, 0) * chunkHours;
          allowanceValue += value;
          allowanceByType[chosen.typeCode] = (allowanceByType[chosen.typeCode] || 0) + value;
          if (!allowanceContributions.has(chosen.id)) {
            allowanceContributions.set(chosen.id, { id: chosen.id, label: chosen.label, percentage: asNumber(chosen.percentage, 0), hours: 0, weeklyValue: 0 });
          }
          const contribution = allowanceContributions.get(chosen.id);
          contribution.hours += chunkHours;
          contribution.weeklyValue += value;
        }
      }
      const chunkHours = chunkPaid / 60;
      const blockOffset = Math.floor(offset / 60);
      const blockKey = `${shiftIndex}:${blockOffset}`;
      if (!hourlyBlocks.has(blockKey)) {
        hourlyBlocks.set(blockKey, {
          shiftIndex,
          blockIndex: blockOffset,
          day: weekday,
          dayType: clean(shift.dayType || "normal"),
          start: formatMinute(duration.start + blockOffset * 60),
          end: formatMinute(Math.min(duration.end, duration.start + (blockOffset + 1) * 60)),
          paidHours: 0,
          baseValue: 0,
          allowanceValue: 0,
          weightedPercentageHours: 0,
          rules: new Set()
        });
      }
      const block = hourlyBlocks.get(blockKey);
      const chosenPercentage = chosen?.percentage
        ? asNumber(chosen.percentage, 0)
        : hourlyWage > 0 ? asNumber(chosen?.amount, 0) / hourlyWage * 100 : 0;
      const chosenValue = chosen
        ? chosen.percentage
          ? hourlyWage * chunkHours * chosen.percentage / 100
          : asNumber(chosen.amount, 0) * chunkHours
        : 0;
      block.paidHours += chunkHours;
      block.baseValue += hourlyWage * chunkHours;
      block.allowanceValue += chosenValue;
      block.weightedPercentageHours += chosenPercentage * chunkHours;
      if (chosen?.label) block.rules.add(chosen.label);
      paidElapsedMinutes += chunkPaid;
      weeklyPaidElapsedMinutes += chunkPaid;
    }
  }

  return {
    ...selected,
    paidHours,
    baseValue: paidHours * hourlyWage,
    allowanceValue,
    allowanceByType,
    allowanceContributions: [...allowanceContributions.values()],
    hourlyBlocks: [...hourlyBlocks.values()].map((block) => ({
      ...block,
      allowancePercent: block.paidHours ? block.weightedPercentageHours / block.paidHours : 0,
      hourlyValue: block.paidHours ? (block.baseValue + block.allowanceValue) / block.paidHours : 0,
      rules: [...block.rules],
      hasUnvaluedAllowances: asArray(profile.allowances).some((rule) => !rule.evaluatable)
    }))
  };
}

function conditionalLeaveApplies(rule, personContext) {
  const age = asNumber(personContext?.age, 0);
  const serviceYears = asNumber(personContext?.serviceYears, 0);
  if ((rule.ageFrom || rule.ageTo) && !age) return false;
  if ((rule.serviceYearsFrom || rule.serviceYearsTo) && !serviceYears) return false;
  if (rule.ageFrom && age < rule.ageFrom) return false;
  if (rule.ageTo && age > rule.ageTo) return false;
  if (rule.serviceYearsFrom && serviceYears < rule.serviceYearsFrom) return false;
  if (rule.serviceYearsTo && serviceYears > rule.serviceYearsTo) return false;
  return true;
}

function pensionableComponentKeys(pension) {
  const codes = asArray(pension?.pensionableEarnings).map(clean);
  if (!codes.length) return ["annualBase"];
  const keys = new Set();
  for (const code of codes) {
    if (/wagetable|periodeloon|salary|basis/i.test(code)) keys.add("annualBase");
    if (/allowance|toeslag/i.test(code)) keys.add("annualAllowances");
    if (/holidayallowance|vakantiebijslag/i.test(code)) keys.add("holidayAllowance");
    if (/caoHoliday$|vakantiedag/i.test(code)) keys.add("vacationValue");
    if (/payment|uitkering|ikb/i.test(code)) keys.add("otherAnnualValue");
  }
  if (!keys.size) keys.add("annualBase");
  return [...keys];
}

function trace(label, formula, inputs, result, source) {
  return { label, formula, inputs, result, source };
}

export function valueProfile(profile, selection, scenario, personContext = {}) {
  const weekly = calculateWeeklyScenario(profile, selection, scenario);
  const annualBase = weekly.baseValue * WEEKS_PER_YEAR;
  const annualAllowances = weekly.allowanceValue * WEEKS_PER_YEAR;
  const holidayAllowanceBase = annualBase + Object.entries(weekly.allowanceByType)
    .filter(([type]) => type !== "Overtime")
    .reduce((sum, [, value]) => sum + value * WEEKS_PER_YEAR, 0);
  const holidayAllowance = holidayAllowanceBase * asNumber(profile.holidayAllowancePercent, 0) / 100;
  const vacationValue = asNumber(profile.vacationHoursPerYear, 0) * weekly.hourlyWage;
  const normalDayHours = asNumber(profile.normalHoursPerDay, 0) || (weekly.paidHours / 5);
  const holidayValue = asNumber(profile.holidayCountPerYear, 0) * normalDayHours * weekly.hourlyWage;
  const applicableLeaveRules = asArray(profile.conditionalLeaveRules).filter((rule) => conditionalLeaveApplies(rule, personContext));
  const conditionalLeaveHours = applicableLeaveRules.reduce((sum, rule) => sum + asNumber(rule.hours, 0), 0);
  const conditionalLeaveValue = conditionalLeaveHours * weekly.hourlyWage;
  const otherAnnualValue = asNumber(profile.otherAnnualValue?.fixed, 0) +
    annualBase * asNumber(profile.otherAnnualValue?.percentage, 0) / 100;
  const essentialTotal = annualBase + annualAllowances + holidayAllowance + vacationValue + holidayValue + conditionalLeaveValue + otherAnnualValue;

  const pension = profile.pension || {};
  const pensionComponents = { annualBase, annualAllowances, holidayAllowance, vacationValue, holidayValue, conditionalLeaveValue, otherAnnualValue };
  const pensionComponentKeys = pensionableComponentKeys(pension);
  const pensionableSalaryBeforeMaximum = pensionComponentKeys.reduce((sum, key) => sum + asNumber(pensionComponents[key], 0), 0);
  const pensionSalary = pension.maximumPensionableSalary
    ? Math.min(pensionableSalaryBeforeMaximum, asNumber(pension.maximumPensionableSalary, pensionableSalaryBeforeMaximum))
    : pensionableSalaryBeforeMaximum;
  const pensionBase = Math.max(0, pensionSalary - asNumber(pension.franchise, 0));
  const pensionValue = pension.hasPension ? pensionBase * asNumber(pension.employerPercent, 0) / 100 : 0;
  const annualHours = Math.max(1, weekly.paidHours * WEEKS_PER_YEAR);

  return {
    profileId: profile.id,
    hourlyWage: weekly.hourlyWage,
    weeklyHours: weekly.paidHours,
    weeklyBase: weekly.baseValue,
    weeklyAllowances: weekly.allowanceValue,
    annualBase,
    annualAllowances,
    holidayAllowance,
    vacationValue,
    holidayValue,
    conditionalLeaveHours,
    conditionalLeaveValue,
    applicableLeaveRules,
    otherAnnualValue,
    essentialTotal,
    pensionValue,
    pensionBase,
    pensionCalculation: {
      annualBase,
      pensionableComponentKeys,
      pensionableComponents: pensionComponentKeys.map((key) => ({ key, amount: pensionComponents[key] })),
      pensionableSalaryBeforeMaximum,
      maximumPensionableSalary: asNumber(pension.maximumPensionableSalary, 0),
      pensionableSalary: pensionSalary,
      franchise: asNumber(pension.franchise, 0),
      pensionBase,
      employerPercent: asNumber(pension.employerPercent, 0),
      annualEmployerPremium: pensionValue,
      annualHours,
      employerPremiumPerHour: pensionValue / annualHours
    },
    totalPackage: essentialTotal + pensionValue,
    calculationTraces: {
      hourlyWage: trace("Bruto uurloon", "Uurloon uit de gekozen functie, schaal en trede", [
        { label: "Functie", value: weekly.functionItem?.title || "Niet gekozen" },
        { label: "Schaal", value: weekly.group?.label || "Niet gekozen" },
        { label: "Trede", value: weekly.step?.label || "Niet gekozen" }
      ], weekly.hourlyWage, profile.source?.label),
      annualBase: trace("Basisloon per jaar", "uurloon x betaalde uren per week x 52", [
        { label: "Uurloon", value: weekly.hourlyWage, format: "currency" },
        { label: "Betaalde uren per week", value: weekly.paidHours, format: "number" },
        { label: "Weken", value: WEEKS_PER_YEAR, format: "number" }
      ], annualBase, profile.source?.label),
      annualAllowances: trace("Toeslagen", "som van de hoogste toepasselijke toeslag per kwartier x 52", weekly.allowanceContributions.map((item) => ({
        label: `${item.label} (${item.hours.toFixed(2)} uur x ${item.percentage}%)`,
        value: item.weeklyValue * WEEKS_PER_YEAR,
        format: "currency"
      })), annualAllowances, profile.source?.label),
      holidayAllowance: trace("Vakantiebijslag", "grondslag vakantiebijslag x percentage", [
        { label: "Grondslag", value: holidayAllowanceBase, format: "currency" },
        { label: "Percentage", value: asNumber(profile.holidayAllowancePercent, 0), format: "percentage" }
      ], holidayAllowance, profile.source?.label),
      vacationValue: trace("Vakantiedagen", "vakantie-uren per jaar x uurloon", [
        { label: "Vakantie-uren", value: asNumber(profile.vacationHoursPerYear, 0), format: "number" },
        { label: "Uurloon", value: weekly.hourlyWage, format: "currency" }
      ], vacationValue, profile.source?.label),
      holidayValue: trace("Feestdagen", "feestdagen x normale uren per dag x uurloon", [
        { label: "Feestdagen", value: asNumber(profile.holidayCountPerYear, 0), format: "number" },
        { label: "Uren per dag", value: normalDayHours, format: "number" },
        { label: "Uurloon", value: weekly.hourlyWage, format: "currency" }
      ], holidayValue, profile.source?.label),
      conditionalLeaveValue: trace("Persoonsgebonden verlof", "toepasselijke extra verlofuren x uurloon", [
        { label: "Leeftijd op 1 januari", value: asNumber(personContext?.age, 0) || "Niet ingevuld" },
        { label: "Dienstjaren", value: asNumber(personContext?.serviceYears, 0) || "Niet ingevuld" },
        ...applicableLeaveRules.map((rule) => ({ label: rule.label, value: rule.hours, format: "hours" }))
      ], conditionalLeaveValue, profile.source?.label),
      otherAnnualValue: trace("Overige vaste waarde", "vaste jaarbedragen + basisloon x vaste percentages", [
        { label: "Vaste bedragen", value: asNumber(profile.otherAnnualValue?.fixed, 0), format: "currency" },
        { label: "Percentage over basisloon", value: asNumber(profile.otherAnnualValue?.percentage, 0), format: "percentage" }
      ], otherAnnualValue, profile.source?.label),
      pensionValue: trace("Werkgeverswaarde pensioen", "(pensioengevend loon na maximum - franchise) x werkgeverspremie", [
        ...pensionComponentKeys.map((key) => ({ label: `Pensioengevend: ${key}`, value: pensionComponents[key], format: "currency" })),
        { label: "Franchise", value: asNumber(pension.franchise, 0), format: "currency" },
        { label: "Werkgeverspremie", value: asNumber(pension.employerPercent, 0), format: "percentage" }
      ], pensionValue, profile.source?.label)
    },
    hourlyBlocks: weekly.hourlyBlocks,
    pension: {
      name: clean(pension.name || "Pensioenregeling"),
      employerPercent: asNumber(pension.employerPercent, 0),
      franchise: asNumber(pension.franchise, 0),
      maximumPensionableSalary: asNumber(pension.maximumPensionableSalary, 0),
      hasPension: Boolean(pension.hasPension)
    },
    selection: {
      function: weekly.functionItem?.title || "Niet gekozen",
      group: weekly.group?.label || "Niet gekozen",
      step: weekly.step?.label || "Niet gekozen"
    }
  };
}

function differenceRow(key, label, left, right, kind = "essential", leftTrace = null, rightTrace = null) {
  const delta = right - left;
  return {
    key,
    label,
    kind,
    left,
    right,
    delta,
    leftTrace,
    rightTrace,
    status: Math.abs(delta) < 0.01 ? "equal" : delta > 0 ? "target-higher" : "own-higher"
  };
}

const COVERAGE_CATEGORIES = [
  { id: "pay", label: "Loon, functie en periodieken", essential: true },
  { id: "working-time", label: "Arbeidstijd, pauzes en rooster", essential: true },
  { id: "allowances", label: "Toeslagen, overwerk en feestdagwerk", essential: true },
  { id: "leave", label: "Vakantie en feestdagen", essential: true },
  { id: "personal-leave", label: "Senioren-, vitaliteits- en bijzonder verlof", essential: true },
  { id: "sick-pay", label: "Loondoorbetaling bij ziekte", essential: true },
  { id: "reimbursements", label: "Reis-, onkosten- en thuiswerkvergoedingen", essential: true },
  { id: "other", label: "Bijzondere uitkeringen en overige voorwaarden", essential: true },
  { id: "sustainable", label: "Scholing en duurzame inzetbaarheid", essential: true },
  { id: "insurance", label: "Aanvullende regelingen en verzekeringen", essential: true },
  { id: "pension", label: "Pensioen", essential: false }
];

function entitlementSummary(profile, category) {
  const matching = asArray(profile.entitlements).filter((item) => item.category === category);
  if (!matching.length) return "Geen regeling in de bron";
  return matching.slice(0, 3).map((item) => `${item.label}: ${item.summary}`).join("; ") + (matching.length > 3 ? `; +${matching.length - 3} meer` : "");
}

function profileCoverage(profile, value, category, personContext) {
  const source = profile.sourceCoverage || {};
  if (category === "pay") {
    return value.hourlyWage > 0
      ? { status: "calculated", summary: `${value.selection.function}, ${value.selection.group}, ${value.selection.step}; ${value.hourlyWage.toFixed(2)} per uur` }
      : { status: "missing", summary: "Geen herleidbaar uurloon" };
  }
  if (category === "working-time") {
    return profile.workingHoursPerWeek > 0 && source.workingTime !== false
      ? { status: "calculated", summary: `${profile.workingHoursPerWeek} uur per week; pauze ${profile.paidBreaks ? "betaald" : "onbetaald"}` }
      : { status: "missing", summary: "Arbeidsduur of pauzeregel ontbreekt" };
  }
  if (category === "allowances") {
    const unresolved = asArray(profile.allowances).filter((rule) => !rule.evaluatable).length;
    if (source.allowances === false && !profile.allowances?.length) return { status: "missing", summary: "Toeslagbron ontbreekt" };
    return unresolved
      ? { status: "review", summary: `${unresolved} toeslagregel niet rekenbaar` }
      : { status: "calculated", summary: `${asArray(profile.allowances).length} toeslagregels per kwartier doorgerekend` };
  }
  if (category === "leave") {
    return source.vacation === false && !profile.vacationHoursPerYear
      ? { status: "missing", summary: "Vakantiegegevens ontbreken" }
      : { status: "calculated", summary: `${profile.vacationHoursPerYear || 0} vakantie-uren en ${profile.holidayCountPerYear || 0} feestdagen per jaar` };
  }
  if (category === "personal-leave") {
    const matching = asArray(profile.entitlements).filter((item) => ["personal-leave", "special-leave"].includes(item.category));
    if (!matching.length && source.specialLeave === false) return { status: "documented", summary: "Bron meldt geen aanvullende regeling" };
    if (!matching.length) return { status: "missing", summary: "Geen informatie over persoonsgebonden of bijzonder verlof" };
    const needsAge = asArray(profile.conditionalLeaveRules).some((rule) => rule.ageFrom || rule.ageTo);
    if (needsAge && !asNumber(personContext?.age, 0)) return { status: "review", summary: "Leeftijd op 1 januari nodig voor de persoonlijke aanspraak" };
    return { status: "conditional", summary: matching.slice(0, 3).map((item) => `${item.label}: ${item.summary}`).join("; ") + (matching.length > 3 ? `; +${matching.length - 3} meer` : "") };
  }
  if (category === "sick-pay") {
    if (!source.sickPay && !profile.sickPay?.length) return { status: "missing", summary: "Ziekteregeling ontbreekt" };
    return { status: "conditional", summary: entitlementSummary(profile, "sick-pay") };
  }
  if (category === "reimbursements") {
    if (!source.reimbursements && !asArray(profile.entitlements).some((item) => item.category === category)) return { status: "missing", summary: "Vergoedingen zijn niet uitgevraagd" };
    return { status: "conditional", summary: entitlementSummary(profile, category) };
  }
  if (category === "other") {
    const matching = asArray(profile.entitlements).filter((item) => item.category === category);
    if (!source.other && !matching.length) return { status: "missing", summary: "Bijzondere uitkeringen en overige voorwaarden zijn niet uitgevraagd" };
    if (matching.some((item) => item.mode === "review")) return { status: "review", summary: entitlementSummary(profile, category) };
    if (value.otherAnnualValue > 0) {
      const labels = asArray(profile.otherAnnualValue?.labels).filter(Boolean);
      return { status: "calculated", summary: labels.join("; ") || `${value.otherAnnualValue.toFixed(2)} per jaar` };
    }
    return { status: "conditional", summary: entitlementSummary(profile, category) };
  }
  if (category === "sustainable") {
    if (!source.sustainable && !asArray(profile.entitlements).some((item) => item.category === category)) return { status: "missing", summary: "Duurzame inzetbaarheid is niet uitgevraagd" };
    return { status: "conditional", summary: entitlementSummary(profile, category) };
  }
  if (category === "insurance") {
    if (!source.insurance && !asArray(profile.entitlements).some((item) => item.category === category)) return { status: "missing", summary: "Aanvullende regelingen zijn niet uitgevraagd" };
    return { status: "conditional", summary: entitlementSummary(profile, category) };
  }
  if (category === "pension") {
    if (!source.pension && !profile.pension) return { status: "missing", summary: "Pensioenbron ontbreekt" };
    if (profile.pension?.hasPension && !profile.pension?.employerPercent) return { status: "missing", summary: "Werkgeverspremie ontbreekt" };
    if (!profile.pension?.hasPension) return { status: "documented", summary: "Bron meldt geen pensioenregeling" };
    return { status: "calculated", summary: `${profile.pension.name}; werkgever ${profile.pension.employerPercent}%` };
  }
  return { status: "missing", summary: "Niet beoordeeld" };
}

function buildCoverage(leftProfile, rightProfile, left, right, personContext) {
  const rows = COVERAGE_CATEGORIES.map((category) => {
    const own = profileCoverage(leftProfile, left, category.id, personContext);
    const target = profileCoverage(rightProfile, right, category.id, personContext);
    const blocking = [own.status, target.status].some((status) => ["missing", "review"].includes(status));
    return { ...category, own, target, status: blocking ? "review" : own.status === "calculated" && target.status === "calculated" ? "calculated" : "conditional" };
  });
  return { rows, blockingCount: rows.filter((row) => row.status === "review").length };
}

export function compareProfiles(leftProfile, rightProfile, options = {}) {
  const scenario = asArray(options.scenario).length ? options.scenario : defaultScenario();
  const personContext = options.personContext || {};
  const left = valueProfile(leftProfile, options.leftSelection || {}, scenario, personContext);
  const right = valueProfile(rightProfile, options.rightSelection || {}, scenario, personContext);
  const differences = [
    differenceRow("hourlyWage", "Bruto uurloon", left.hourlyWage, right.hourlyWage, "essential", left.calculationTraces.hourlyWage, right.calculationTraces.hourlyWage),
    differenceRow("annualBase", "Basisloon per jaar", left.annualBase, right.annualBase, "essential", left.calculationTraces.annualBase, right.calculationTraces.annualBase),
    differenceRow("annualAllowances", "Toeslagen in gekozen week", left.annualAllowances, right.annualAllowances, "essential", left.calculationTraces.annualAllowances, right.calculationTraces.annualAllowances),
    differenceRow("holidayAllowance", "Vakantietoeslag", left.holidayAllowance, right.holidayAllowance, "essential", left.calculationTraces.holidayAllowance, right.calculationTraces.holidayAllowance),
    differenceRow("vacationValue", "Vakantiedagen", left.vacationValue, right.vacationValue, "essential", left.calculationTraces.vacationValue, right.calculationTraces.vacationValue),
    differenceRow("holidayValue", "Feestdagen", left.holidayValue, right.holidayValue, "essential", left.calculationTraces.holidayValue, right.calculationTraces.holidayValue),
    differenceRow("conditionalLeaveValue", "Persoonsgebonden verlof", left.conditionalLeaveValue, right.conditionalLeaveValue, "essential", left.calculationTraces.conditionalLeaveValue, right.calculationTraces.conditionalLeaveValue),
    differenceRow("otherAnnualValue", "Overige vaste waarde", left.otherAnnualValue, right.otherAnnualValue, "essential", left.calculationTraces.otherAnnualValue, right.calculationTraces.otherAnnualValue),
    differenceRow("pensionValue", "Werkgeverswaarde pensioen", left.pensionValue, right.pensionValue, "non-essential", left.calculationTraces.pensionValue, right.calculationTraces.pensionValue)
  ];

  const essentialGap = Math.max(0, right.essentialTotal - left.essentialTotal);
  const essentialSurplus = Math.max(0, left.essentialTotal - right.essentialTotal);
  const rawPensionGap = Math.max(0, right.pensionValue - left.pensionValue);
  const pensionCorrection = asNumber(leftProfile.pension?.correctionFactor, 0.853);
  const pensionMethodOne = Math.max(0, right.pensionBase * Math.max(0, right.pension.employerPercent - left.pension.employerPercent) / 100) * pensionCorrection;
  const pensionMethodTwo = rawPensionGap * pensionCorrection;
  const positiveMethods = [pensionMethodOne, pensionMethodTwo].filter((value) => value > 0.01);
  const pensionCompensation = positiveMethods.length ? Math.min(...positiveMethods) : 0;
  const additionalPensionCompensation = Math.max(0, pensionCompensation - essentialSurplus);
  const annualAdvice = essentialGap + additionalPensionCompensation;
  const annualHours = Math.max(1, left.weeklyHours * WEEKS_PER_YEAR);
  const timeline = left.hourlyBlocks.map((leftBlock, index) => {
    const rightBlock = right.hourlyBlocks[index] || {};
    const leftPercentage = asNumber(leftBlock.allowancePercent, 0);
    const rightPercentage = asNumber(rightBlock.allowancePercent, 0);
    const deltaPercentage = rightPercentage - leftPercentage;
    return {
      shiftIndex: leftBlock.shiftIndex,
      blockIndex: leftBlock.blockIndex,
      day: leftBlock.day,
      dayType: leftBlock.dayType,
      start: leftBlock.start,
      end: leftBlock.end,
      paidHours: leftBlock.paidHours,
      leftPercentage,
      rightPercentage,
      deltaPercentage,
      leftHourlyValue: leftBlock.hourlyValue,
      rightHourlyValue: asNumber(rightBlock.hourlyValue, 0),
      leftRules: leftBlock.rules || [],
      rightRules: rightBlock.rules || [],
      needsReview: Boolean(leftBlock.hasUnvaluedAllowances || rightBlock.hasUnvaluedAllowances),
      status: Math.abs(deltaPercentage) < 0.01 ? "equal" : deltaPercentage > 0 ? "target-higher" : "own-higher"
    };
  });
  const timelineSummary = timeline.reduce((summary, block) => {
    if (block.status === "target-higher") summary.targetHigherHours += block.paidHours;
    else if (block.status === "own-higher") summary.ownHigherHours += block.paidHours;
    else summary.equalHours += block.paidHours;
    if (block.needsReview) summary.reviewHours += block.paidHours;
    return summary;
  }, { targetHigherHours: 0, ownHigherHours: 0, equalHours: 0, reviewHours: 0 });
  const scheduledHours = new Set(timeline.map((block) => `${block.day}:${Math.floor(parseTime(block.start, 0) / 60)}`));
  const weeklyAllowanceMatrix = buildWeeklyAllowanceMatrix(leftProfile, rightProfile, options).map((cell) => ({
    ...cell,
    scheduled: scheduledHours.has(`${cell.day}:${cell.hour}`)
  }));
  const reviewItems = [];
  for (const profile of [leftProfile, rightProfile]) {
    for (const item of asArray(profile.reviewItems)) {
      const text = clean(item?.text ?? item);
      if (!text || reviewItems.some((existing) => existing.profileId === profile.id && existing.text === text)) continue;
      reviewItems.push({
        ...(typeof item === "object" && item ? item : {}),
        profileId: profile.id,
        profileTitle: profile.title,
        level: clean(item?.level || (profile.sourceType === "builtin-cao" ? "note" : "review")),
        category: clean(item?.category || (profile.sourceType === "builtin-cao" ? "Aanname" : "Broncontrole")),
        text
      });
    }
  }
  const blockingReviewItems = reviewItems.filter((item) => item.level === "review");
  const coverage = buildCoverage(leftProfile, rightProfile, left, right, personContext);
  const hasBlockingEvidence = blockingReviewItems.length > 0 || coverage.blockingCount > 0;

  return {
    scenario,
    personContext,
    left,
    right,
    differences,
    timeline,
    timelineSummary,
    weeklyAllowanceMatrix,
    coverage,
    advice: {
      annual: annualAdvice,
      hourly: annualAdvice / annualHours,
      weekly: annualAdvice / WEEKS_PER_YEAR,
      monthly: annualAdvice / 12,
      essentialGap,
      essentialSurplus,
      rawPensionGap,
      pensionCorrection,
      pensionMethodOne,
      pensionMethodTwo,
      selectedPensionMethod: pensionMethodOne <= pensionMethodTwo ? "Artikel 46 lid 1" : "Artikel 46 lid 2",
      correctedPensionGap: pensionCompensation,
      pensionCompensation: additionalPensionCompensation
    },
    status: annualAdvice <= 0.01
      ? hasBlockingEvidence ? "review" : "equivalent"
      : hasBlockingEvidence ? "review" : "shortfall",
    checks: [
      {
        id: "essential",
        status: essentialGap <= 0.01 ? "pass" : "fail",
        label: "Essentiele arbeidsvoorwaarden",
        detail: essentialGap <= 0.01 ? "Het eigen essentiele pakket is in dit scenario minimaal gelijkwaardig." : "Het eigen essentiele pakket heeft in dit scenario een tekort."
      },
      {
        id: "pension",
        status: rawPensionGap <= 0.01 ? "pass" : additionalPensionCompensation <= 0.01 ? "pass" : "fail",
        label: "Pensioen",
        detail: rawPensionGap <= 0.01 ? "De werkgeverswaarde van het eigen pensioen is minimaal gelijk." : "Het pensioentekort moet met een essentiele arbeidsvoorwaarde worden gecompenseerd."
      },
      {
        id: "conditions",
        status: hasBlockingEvidence ? "review" : "pass",
        label: "Voorwaarden en vrije tekst",
        detail: hasBlockingEvidence ? `${blockingReviewItems.length} bronpunt(en) en ${coverage.blockingCount} ${coverage.blockingCount === 1 ? "dekkingsonderdeel" : "dekkingsonderdelen"} vragen controle.` : "Alle gebruikte voorwaarden zijn berekend of als voorwaardelijke aanspraak vastgelegd."
      },
      {
        id: "schedule",
        status: timelineSummary.targetHigherHours > 0 ? "review" : "pass",
        label: "Toeslagen in dit rooster",
        detail: timelineSummary.targetHigherHours > 0
          ? `Op ${timelineSummary.targetHigherHours.toFixed(2)} uur is het toeslagpercentage bij het te evenaren pakket hoger. Deze uren blijven afzonderlijk zichtbaar.`
          : "In de gekozen week is nergens een hoger toeslagpercentage bij het te evenaren pakket gevonden."
      }
    ],
    reviewItems
  };
}
