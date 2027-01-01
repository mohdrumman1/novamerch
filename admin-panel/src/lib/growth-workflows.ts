/**
 * Pure, deterministic Growth OS rules. These rules create internal work only.
 * They never change Airtable records, contact customers, or authorise sending.
 */
export type GrowthRecord = { id: string; createdTime?: string; fields: Record<string, unknown> };
export type GrowthSources = {
  leads: GrowthRecord[]; customers: GrowthRecord[]; quotes: GrowthRecord[];
  orders: GrowthRecord[]; invoices: GrowthRecord[]; shipments: GrowthRecord[]; suppliers: GrowthRecord[];
};
export type WorkflowId = "inbound" | "quote" | "invoice" | "supplier" | "delivery" | "reorder";
export type TemplateId = "inbound" | "quote" | "club" | "trade" | "reorder";
export type GrowthTask = {
  id: string; workflow: WorkflowId; title: string; detail: string; priority: "high" | "normal";
  sourceUrl: string; template?: TemplateId; business?: string;
};
export type GrowthSnapshot = {
  generatedAt: string; tasks: GrowthTask[]; totalTasks: number;
  metrics: {
    newLeads: number; quotes: number; placedOrders: number; quoteValue: number | null;
    orderRevenue: number | null; projectedContribution: number | null;
    knownCostOrders: number; unknownCostOrders: number; unattributedLeads: number;
  };
  channels: { name: string; leads: number }[];
};

export const WORKFLOWS: { id: WorkflowId; title: string; trigger: string; outcome: string }[] = [
  { id: "inbound", title: "Enquiry triage", trigger: "New or replied lead", outcome: "Review the request and prepare a response." },
  { id: "quote", title: "Quote follow-up", trigger: "Sent quote at least 4 days old", outcome: "Check the conversation before following up." },
  { id: "invoice", title: "Overdue invoices", trigger: "Unpaid invoice past its due date", outcome: "Verify payment before requesting it." },
  { id: "supplier", title: "Supplier reconciliation", trigger: "Missing cost or conflicting payment data", outcome: "Confirm actual landed costs and balances." },
  { id: "delivery", title: "Delivery check", trigger: "Shipment delayed or past ETA", outcome: "Check tracking and update the customer if appropriate." },
  { id: "reorder", title: "Repeat business", trigger: "Delivered order at least 90 days ago", outcome: "Review the relationship and permission before offering a reorder." },
];

export const TEMPLATES: Record<TemplateId, { title: string; subject: string; body: string }> = {
  inbound: { title: "Requested enquiry", subject: "Your NovaMerch enquiry", body: "Hi {Business},\n\nThanks for getting in touch. Could you confirm the quantities, your preferred products and the date you need them? If you have a logo or artwork, please share that too. We can then check options and prepare a quote.\n\nThanks,\nNovaMerch" },
  quote: { title: "Quote check-in", subject: "Checking in on your NovaMerch quote", body: "Hi {Business},\n\nJust checking whether you had any questions about the quote we sent. If the quantities, artwork or timing have changed, let me know and we can review the options.\n\nThanks,\nNovaMerch" },
  club: { title: "Club season pack", subject: "Teamwear options for your club", body: "Hi {Business},\n\nIf you’re planning next season’s gear, we can put together teamwear and supporter options. Send your logo, approximate quantities and target date, and we can prepare three mockup directions for review.\n\nThanks,\nNovaMerch" },
  trade: { title: "Workwear starter pack", subject: "Branded workwear options", body: "Hi {Business},\n\nIf you’re reviewing staff uniforms, we can put together a practical workwear pack with branding options. What quantities, garments and target date are you working toward? We can check pricing and availability once we have the details.\n\nThanks,\nNovaMerch" },
  reorder: { title: "Reorder check-in", subject: "Any upcoming branded gear needs?", body: "Hi {Business},\n\nI’m checking whether you have any upcoming uniform or merchandise needs. If a top-up or a refresh would help, send through the quantities and timing and we can check the options.\n\nThanks,\nNovaMerch" },
};

const TABLES = {
  leads: ["appxYYtl9qnkcgUVx", "tbl1p7cvWR84ZjoKD"],
  quotes: ["appkQYN4Gcb1pSzu1", "tblNrBmVfAbgjStFw"],
  invoices: ["appkQYN4Gcb1pSzu1", "tbl6XvtZzTAfam8ri"],
  shipments: ["appkQYN4Gcb1pSzu1", "tblewbYvaWoMpVbgm"],
  suppliers: ["appkQYN4Gcb1pSzu1", "tblxltgMYzhzNYjOF"],
  orders: ["appkQYN4Gcb1pSzu1", "tblGL2t4RwE4gAldO"],
} as const;

function sourceUrl(table: keyof typeof TABLES, id: string, bases?: { leads: string; operations: string }): string {
  const [defaultBase, tableId] = TABLES[table];
  const base = bases ? (table === "leads" ? bases.leads : bases.operations) : defaultBase;
  // A copied base has different table IDs. Link to its base rather than to
  // production or to a guessed record URL.
  if (base !== defaultBase) return "https://airtable.com/" + encodeURIComponent(base);
  return "https://airtable.com/" + base + "/" + tableId + "/" + encodeURIComponent(id);
}
function str(value: unknown): string {
  if (typeof value === "string") return value.trim().slice(0, 180);
  if (value && typeof value === "object" && "name" in value) return str(value.name);
  return "";
}
function number(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}
function links(value: unknown): string[] {
  return Array.isArray(value) ? value.map((v) => typeof v === "string" ? v : v && typeof v === "object" && "id" in v ? String(v.id) : "").filter(Boolean) : [];
}
function dateMs(value: unknown): number | null {
  if (typeof value !== "string" || !value) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}
function daysOld(value: unknown, now: number): number | null {
  const ms = dateMs(value);
  return ms === null ? null : (now - ms) / 86400000;
}
function inWindow(value: unknown, now: number): boolean {
  const age = daysOld(value, now);
  return age !== null && age >= 0 && age <= 30;
}
function sydneyDay(value: Date): string {
  const parts = new Intl.DateTimeFormat("en-AU", {
    timeZone: "Australia/Sydney", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(value);
  const part = (type: string) => parts.find((p) => p.type === type)?.value || "";
  return part("year") + "-" + part("month") + "-" + part("day");
}
function isPastDay(value: unknown, now: number): boolean {
  if (typeof value !== "string") return false;
  const day = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value
    : dateMs(value) !== null ? sydneyDay(new Date(value)) : "";
  return Boolean(day && Number.isFinite(Date.parse(day)) && day < sydneyDay(new Date(now)));
}

// The existing intake appends timestamped JSON to Notes on a repeat enquiry
// without changing the sales stage. Extract only its timestamp, never its text.
function latestInbound(notes: unknown, now: number): string | null {
  if (typeof notes !== "string") return null;
  const matches = notes.matchAll(/"consentCapturedAt"\s*:\s*"(\d{4}-\d{2}-\d{2}T[\d:.]+Z)"/g);
  let latest: string | null = null;
  for (const match of matches) {
    const time = Date.parse(match[1]);
    if (Number.isFinite(time) && time <= now && (!latest || time > Date.parse(latest))) latest = match[1];
  }
  return latest;
}
function safeLineTotals(raw: unknown): { revenue: number | null; cost: number | null } {
  let items: unknown = raw;
  if (typeof raw === "string") {
    try { items = JSON.parse(raw); } catch { return { revenue: null, cost: null }; }
  }
  if (!Array.isArray(items) || !items.length) return { revenue: null, cost: null };
  let revenue = 0, cost = 0, costKnown = true;
  for (const item of items) {
    if (!item || typeof item !== "object") return { revenue: null, cost: null };
    const qty = number(item.qty), price = number(item.unitPrice), unitCost = number(item.costPerUnit);
    if (qty === null || qty <= 0 || price === null) return { revenue: null, cost: null };
    revenue += qty * price;
    if (!Number.isFinite(revenue)) return { revenue: null, cost: null };
    if (unitCost === null) costKnown = false;
    else {
      cost += qty * unitCost;
      if (!Number.isFinite(cost)) costKnown = false;
    }
  }
  return { revenue, cost: costKnown ? cost : null };
}
function sumComplete(values: (number | null)[]): number | null {
  return !values.length || values.some((v) => v === null) ? null : values.reduce<number>((a, b) => a + (b ?? 0), 0);
}

export function buildGrowthSnapshot(s: GrowthSources, clock = new Date(), bases?: { leads: string; operations: string }): GrowthSnapshot {
  const link = (table: keyof typeof TABLES, id: string) => sourceUrl(table, id, bases);
  const now = clock.getTime();
  if (!Number.isFinite(now)) throw new Error("Invalid clock");
  const tasks: GrowthTask[] = [];
  const add = (t: GrowthTask) => tasks.push(t);
  const customerNames = new Map(s.customers.map((r) => [r.id, str(r.fields["Business Name"]) || "Customer"]));
  const orderNames = new Map(s.orders.map((r) => [r.id, str(r.fields["Order Number"]) || "Order"]));
  const channels = new Map<string, number>();
  let newLeads = 0, unattributedLeads = 0;
  for (const r of s.leads) {
    const f = r.fields, status = str(f.Status), business = str(f["Business Name"]) || "Unnamed lead";
    if (inWindow(r.createdTime, now)) {
      newLeads++;
      const source = str(f["First Touch Source"]) || "Unattributed";
      channels.set(source, (channels.get(source) || 0) + 1);
      if (source === "Unattributed") unattributedLeads++;
    }
    if (f.Suppressed === true || status === "Do Not Contact" || status === "Lost" || status === "Not Interested") continue;
    const inboundAt = latestInbound(f.Notes, now);
    const recentInbound = inboundAt !== null && inWindow(inboundAt, now);
    if (recentInbound || ["New", "Replied", "Mockup Requested", "Quote Requested"].includes(status)) {
      const key = inboundAt || (status === "Replied" ? str(f["Replied Date"]) || status : status);
      add({
        id: "inbound:" + r.id + ":" + key, workflow: "inbound",
        title: "Review " + business, business, priority: recentInbound || status !== "New" ? "high" : "normal",
        detail: (recentInbound ? "Recent website enquiry; check if already handled. " : status + ". ") + "Check the actual enquiry and contact permission before responding.",
        sourceUrl: link("leads", r.id),
        ...(recentInbound || status === "Mockup Requested" || status === "Quote Requested" ? { template: "inbound" as const } : {}),
      });
    }
  }
  const convertedQuotes = new Set(s.orders
    .filter((r) => str(r.fields["Goods Status"]) !== "Cancelled")
    .flatMap((r) => links(r.fields.Quote)));
  for (const r of s.quotes) {
    const f = r.fields, status = str(f.Status), ref = str(f["Quote Number"]) || "Quote";
    const age = daysOld(f["Date Created"], now);
    if (status === "Sent" && !convertedQuotes.has(r.id) && age !== null && age >= 4) {
      const business = customerNames.get(links(f.Customer)[0]) || ref;
      add({ id: "quote:" + r.id, workflow: "quote", title: "Review follow-up: " + ref, business,
        priority: "normal", detail: "Quote created at least 4 days ago. Verify when it was sent and whether the buyer replied.",
        sourceUrl: link("quotes", r.id), template: "quote" });
    }
  }
  for (const r of s.invoices) {
    const f = r.fields, status = str(f.Status);
    const total = number(f["Total Incl GST AUD"]), paid = number(f["Amount Received AUD"]);
    if (["Sent", "Overdue"].includes(status) && isPastDay(f["Due Date"], now) &&
        !(total !== null && paid !== null && paid >= total)) {
      const ref = str(f["Invoice Number"]) || "Invoice";
      add({ id: "invoice:" + r.id, workflow: "invoice", title: "Check payment: " + ref,
        priority: "high", detail: "Due date has passed. Verify the bank and invoice before contacting anyone.",
        sourceUrl: link("invoices", r.id) });
    }
  }
  const supplierByOrder = new Map<string, GrowthRecord[]>();
  for (const r of s.suppliers) {
    const f = r.fields, ids = links(f["Related Order"]), projected = number(f["Projected Cost AUD"]);
    for (const id of ids) supplierByOrder.set(id, [...(supplierByOrder.get(id) || []), r]);
    const conflict = str(f["Payment Status"]) === "Paid" && (number(f["Pending Balance USD"]) ?? 0) > 0;
    if (ids.length && (projected === null || conflict)) {
      add({ id: "supplier:" + r.id, workflow: "supplier", title: "Reconcile supplier order " + (str(f["Alibaba Order Number"]) || ""),
        priority: conflict ? "high" : "normal", detail: conflict ? "Paid status conflicts with a recorded pending balance." : "Projected AUD cost is not recorded.",
        sourceUrl: link("suppliers", r.id) });
    }
  }
  const shipmentsByOrder = new Map<string, GrowthRecord[]>();
  for (const r of s.shipments) {
    const f = r.fields, status = str(f.Status);
    if (status === "Exception" || status === "Delayed" || (status === "In Transit" && isPastDay(f.ETA, now))) {
      add({ id: "delivery:" + r.id, workflow: "delivery", title: "Check shipment " + (str(f.Ref) || ""),
        priority: "high", detail: "Shipment is delayed or past its recorded ETA. Verify tracking.",
        sourceUrl: link("shipments", r.id) });
    }
    for (const orderId of links(f.Order)) {
      shipmentsByOrder.set(orderId, [...(shipmentsByOrder.get(orderId) || []), r]);
    }
  }
  for (const order of s.orders) {
    if (str(order.fields["Goods Status"]) !== "Completed") continue;
    const shipments = shipmentsByOrder.get(order.id);
    if (!shipments?.length || shipments.some((shipment) =>
      !["Delivered", "Arrived"].includes(str(shipment.fields.Status)) ||
      (daysOld(shipment.fields["Actual Delivery"], now) ?? -1) < 90)) continue;
    const business = customerNames.get(links(order.fields.Customer)[0]) || orderNames.get(order.id) || "Customer";
    add({ id: "reorder:" + order.id, workflow: "reorder", title: "Review reorder opportunity: " + (orderNames.get(order.id) || ""),
      business, priority: "normal", detail: "All recorded shipments were delivered at least 90 days ago. Check permission and recent contact first.",
      sourceUrl: link("orders", order.id), template: "reorder" });
  }
  const orders = s.orders.filter((r) => str(r.fields["Goods Status"]) !== "Cancelled" && inWindow(r.fields["Date Placed"], now));
  const revenues: (number | null)[] = [], contributions: (number | null)[] = [];
  let knownCostOrders = 0;
  for (const r of orders) {
    const f = r.fields, line = safeLineTotals(f["Line Items JSON"]), transport = number(f["Transport Cost AUD"]);
    const suppliers = supplierByOrder.get(r.id);
    const goods = suppliers?.length ? sumComplete(suppliers.map((x) => number(x.fields["Projected Cost AUD"]))) : line.cost;
    const cost = goods === null || transport === null ? null : goods + transport;
    if (cost !== null) knownCostOrders++;
    revenues.push(line.revenue);
    contributions.push(line.revenue === null || cost === null ? null : line.revenue - cost);
  }
  const quotes = s.quotes.filter((r) => inWindow(r.fields["Date Created"], now));
  tasks.sort((a, b) => Number(b.priority === "high") - Number(a.priority === "high") || a.workflow.localeCompare(b.workflow) || a.id.localeCompare(b.id));
  return {
    generatedAt: clock.toISOString(), tasks: tasks.slice(0, 300), totalTasks: tasks.length,
    metrics: { newLeads, quotes: quotes.length, placedOrders: orders.length,
      quoteValue: sumComplete(quotes.map((r) => number(r.fields["Total Revenue AUD"]))),
      orderRevenue: sumComplete(revenues), projectedContribution: sumComplete(contributions),
      knownCostOrders, unknownCostOrders: orders.length - knownCostOrders, unattributedLeads },
    channels: [...channels].map(([name, leads]) => ({ name, leads })).sort((a, b) => b.leads - a.leads).slice(0, 12),
  };
}

/** Target is gross margin on ex-GST sales, not markup on cost. */
export function calculatePrice(quantity: number, unitCost: number, extraCosts: number, marginPct: number) {
  if (![quantity, unitCost, extraCosts, marginPct].every(Number.isFinite) ||
      !Number.isSafeInteger(quantity) || quantity < 1 || unitCost < 0 || extraCosts < 0 ||
      unitCost * quantity + extraCosts <= 0 || marginPct < 0 || marginPct >= 100) return null;
  const cost = quantity * unitCost + extraCosts;
  if (!Number.isFinite(cost)) return null;
  const rawCents = ((cost / (1 - marginPct / 100)) / quantity) * 100;
  const nearest = Math.round(rawCents);
  const cents = nearest > 0 && Math.abs(rawCents - nearest) < 1e-8 ? nearest : Math.ceil(rawCents);
  if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(cents * quantity)) return null;
  const unitPrice = cents / 100;
  const revenue = Math.round(unitPrice * quantity * 100) / 100;
  return { unitPrice, revenue, contribution: Math.round((revenue - cost) * 100) / 100 };
}
