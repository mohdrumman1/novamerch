import test from "node:test";
import assert from "node:assert/strict";
import { buildGrowthSnapshot, calculatePrice, type GrowthSources, type GrowthRecord } from "../src/lib/growth-workflows.ts";
import { inScheduledWindow, loadGrowthSources, readGrowthState, refreshGrowth, runScheduledGrowth, type GrowthDb } from "../src/lib/growth-runner.ts";
import { isSameOrigin } from "../src/lib/growth-http.ts";
import { applyGrowthAction } from "../src/lib/growth-actions.ts";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

const empty = (): GrowthSources => ({ leads: [], customers: [], quotes: [], orders: [], invoices: [], shipments: [], suppliers: [] });
const record = (id: string, fields: Record<string, unknown>, createdTime = "2026-12-25T00:00:00Z"): GrowthRecord => ({ id, fields, createdTime });
const now = new Date("2027-01-01T04:00:00Z");

test("queues only actionable internal work, never suppressed leads or cancelled reorders", () => {
  const s = empty();
  s.leads = [
    record("rec1", { "Business Name": "Club", Status: "New", "First Touch Source": "search" }),
    record("rec2", { "Business Name": "Suppressed", Status: "New", Suppressed: true }),
    record("rec3", { "Business Name": "Old", Status: "Follow-up 2" }),
    record("rec4", { "Business Name": "DNC", Status: "Do Not Contact" }),
  ];
  s.quotes = [record("q1", { "Quote Number": "Q1", Status: "Sent", "Date Created": "2026-12-20" })];
  s.invoices = [record("i1", { "Invoice Number": "I1", Status: "Sent", "Due Date": "2026-12-20", "Total Incl GST AUD": 100, "Amount Received AUD": 100 })];
  s.shipments = [record("s1", { Ref: "S1", Status: "Delivered", "Actual Delivery": "2026-08-01", Order: ["o1"] })];
  s.orders = [record("o1", { "Order Number": "O1", "Goods Status": "Cancelled", "Date Placed": "2026-12-20" })];
  const result = buildGrowthSnapshot(s, now);
  assert.deepEqual(result.tasks.map((t) => t.workflow).sort(), ["inbound", "quote"]);
  assert.equal(result.metrics.newLeads, 4);
  assert.equal(result.metrics.placedOrders, 0);
  assert.equal(result.metrics.projectedContribution, null);
  assert.equal(result.metrics.unattributedLeads, 3);
  assert.match(result.tasks[0].sourceUrl, /^https:\/\/airtable\.com\/app/);
});

test("costs are unknown when missing and not silently zero; multi-supplier costs are summed", () => {
  const s = empty();
  s.orders = [
    record("o1", { "Goods Status": "Completed", "Date Placed": "2026-12-20", "Line Items JSON": '[{"qty":10,"unitPrice":20}]', "Transport Cost AUD": 25 }),
    record("o2", { "Goods Status": "Ordered", "Date Placed": "2026-12-21", "Line Items JSON": '[{"qty":1,"unitPrice":100,"costPerUnit":40}]' }),
  ];
  s.suppliers = [
    record("p1", { "Related Order": ["o1"], "Projected Cost AUD": 50 }),
    record("p2", { "Related Order": ["o1"], "Projected Cost AUD": 25, "Payment Status": "Paid", "Pending Balance USD": 20 }),
  ];
  const out = buildGrowthSnapshot(s, now);
  assert.equal(out.metrics.orderRevenue, 300);
  assert.equal(out.metrics.projectedContribution, null);
  assert.equal(out.metrics.knownCostOrders, 1);
  assert.equal(out.metrics.unknownCostOrders, 1);
  assert.equal(out.tasks.filter((t) => t.workflow === "supplier").length, 1);
  s.orders.pop();
  assert.equal(buildGrowthSnapshot(s, now).metrics.projectedContribution, 100);
});

test("reorder prompts deduplicate deliveries and check completed orders", () => {
  const s = empty();
  s.orders = [record("o1", { "Order Number": "O1", "Goods Status": "Completed", Customer: ["c1"] })];
  s.customers = [record("c1", { "Business Name": "Club" })];
  s.shipments = [1, 2].map((n) => record("s" + n, { Status: "Delivered", "Actual Delivery": "2026-08-01", Order: ["o1"] }));
  const out = buildGrowthSnapshot(s, now);
  assert.equal(out.tasks.filter((t) => t.workflow === "reorder").length, 1);
  assert.equal(out.tasks[0].business, "Club");
});

test("pricing uses margin on sale, rounds up, and rejects incomplete inputs", () => {
  assert.deepEqual(calculatePrice(10, 7, 0, 30), { unitPrice: 10, revenue: 100, contribution: 30 });
  assert.equal(calculatePrice(3, 1, 1, 30)?.unitPrice, 1.91);
  assert.equal(calculatePrice(0, 1, 0, 30), null);
  assert.equal(calculatePrice(1, 1, 0, 100), null);
  assert.equal(calculatePrice(1, NaN, 0, 30), null);
});

test("Sydney schedule accounts for daylight saving and HTTP mutations require same origin", () => {
  assert.equal(inScheduledWindow(new Date("2027-01-01T00:00:00Z")), true);
  assert.equal(inScheduledWindow(new Date("2027-01-01T14:00:00Z")), false);
  assert.equal(inScheduledWindow(new Date("2027-07-01T00:00:00Z")), true);
  assert.equal(isSameOrigin(new Request("https://example.com/admin/api/growth", { headers: { origin: "https://example.com" } })), true);
  assert.equal(isSameOrigin(new Request("https://example.com/admin/api/growth", { headers: { origin: "https://evil.test" } })), false);
  assert.equal(isSameOrigin(new Request("https://example.com/admin/api/growth")), false);
});

test("growth mutations accept only the configured public origin behind a proxy", () => {
  const target = "https://novamerch-admin.rumman-formaai.workers.dev/admin/api/growth";
  const request = (origin: string, forwardedHost = "novamerchau.com") => new Request(target, {
    headers: { origin, "x-forwarded-host": forwardedHost },
  });
  assert.equal(isSameOrigin(request("https://novamerchau.com"), "https://novamerchau.com"), true);
  assert.equal(isSameOrigin(request("https://novamerch-admin.rumman-formaai.workers.dev"), ""), true);
  for (const origin of ["https://evil.example", "https://novamerchau.com.evil.example", "http://novamerchau.com", "null", "https://novamerchau.com/path"]) {
    assert.equal(isSameOrigin(request(origin), "https://novamerchau.com"), false, origin);
  }
  assert.equal(isSameOrigin(request("https://novamerchau.com"), ""), false);
  assert.equal(isSameOrigin(request("https://novamerchau.com"), "http://novamerchau.com"), false);
  assert.equal(isSameOrigin(request("https://novamerchau.com"), "https://novamerchau.com/path"), false);
});

function testDb(failAudit = false): GrowthDb {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0004_growth_os.sql", import.meta.url), "utf8"));
  if (failAudit) db.exec("CREATE TRIGGER fail_audit BEFORE INSERT ON growth_action_log BEGIN SELECT RAISE(ABORT, 'test failure'); END;");
  return {
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        db.exec("COMMIT");
        return results;
      } catch (error) { db.exec("ROLLBACK"); throw error; }
    },
    prepare(sql) {
      return { bind(...values) {
        const stmt = db.prepare(sql);
        const args = values as (string | number | null)[];
        return {
          async first<T>() { return (stmt.get(...args) ?? null) as T | null; },
          async all<T>() { return { results: stmt.all(...args) as T[] }; },
          async run() { const result = stmt.run(...args); return { meta: { changes: Number(result.changes) } }; },
        };
      } };
    },
  };
}

const mockFetch = (fail = false): typeof fetch => (async (input: RequestInfo | URL) => {
  const url = new URL(String(input));
  assert.ok(url.searchParams.getAll("fields[]").length > 0);
  if (fail) return new Response("private upstream error", { status: 403 });
  if (url.pathname.endsWith("/Leads")) {
    if (!url.searchParams.has("offset")) return Response.json({ records: [record("r1", { Status: "New", "Business Name": "Club" })], offset: "page2" });
    return Response.json({ records: [record("r2", { Status: "Do Not Contact" })] });
  }
  return Response.json({ records: [] });
}) as typeof fetch;

test("refresh paginates, persists, enforces cooldown and retains last good data on failure", async () => {
  const env = { DB: testDb(), AIRTABLE_API_KEY: "test", AIRTABLE_LEADS_BASE_ID: "appTestLeads", AIRTABLE_OPERATIONS_BASE_ID: "appTestOps", GROWTH_SCHEDULE_ENABLED: "true" };
  const sources = await loadGrowthSources(env, mockFetch());
  assert.equal(sources.leads.length, 2);
  assert.equal((await refreshGrowth(env, now, mockFetch())).outcome, "updated");
  const state = await readGrowthState(env, now);
  assert.equal(state.snapshot?.tasks.length, 1);
  assert.equal(state.scheduleEnabled, true);
  assert.equal((await refreshGrowth(env, new Date(now.getTime() + 1000), mockFetch())).outcome, "cooldown");
  assert.equal((await refreshGrowth(env, new Date(now.getTime() + 360000), mockFetch(true))).outcome, "failed");
  const failed = await readGrowthState(env, new Date(now.getTime() + 360000));
  assert.equal(failed.snapshot?.generatedAt, now.toISOString());
  assert.match(failed.error || "", /HTTP 403/);
  assert.doesNotMatch(failed.error || "", /private upstream error/);
});

test("missing bindings fail closed without a false empty snapshot", async () => {
  const env = { DB: testDb() };
  assert.equal((await refreshGrowth(env, now, mockFetch())).outcome, "failed");
  assert.equal((await readGrowthState(env, now)).snapshot, null);
});

test("repeat website enquiries create a new review even when the sales stage did not change", () => {
  const s = empty();
  s.leads = [
    record("repeat", { Status: "Follow-up 2", "Business Name": "Club", Notes: '{"consentCapturedAt":"2026-12-29T10:00:00.000Z","message":"private text"}' }),
    record("blocked", { Status: "Do Not Contact", Notes: '{"consentCapturedAt":"2026-12-29T10:00:00.000Z"}' }),
  ];
  const tasks = buildGrowthSnapshot(s, now).tasks;
  assert.equal(tasks.length, 1);
  assert.match(tasks[0].id, /2026-12-29/);
  assert.doesNotMatch(JSON.stringify(tasks), /private text/);
});

test("converted quotes are not followed up and copied bases do not link to production", () => {
  const s = empty();
  s.quotes = [record("q1", { Status: "Sent", "Date Created": "2026-12-01" })];
  s.orders = [record("o1", { "Goods Status": "Ordered", Quote: ["q1"] })];
  assert.equal(buildGrowthSnapshot(s, now).tasks.length, 0);
  s.leads = [record("r1", { Status: "New", "Business Name": "Demo" })];
  assert.equal(buildGrowthSnapshot(s, now, { leads: "appCopy", operations: "appOther" }).tasks[0].sourceUrl, "https://airtable.com/appCopy");
});

test("a partially delivered or recently delivered order cannot trigger a reorder", () => {
  const s = empty();
  s.orders = [record("o1", { "Goods Status": "Completed" })];
  s.shipments = [
    record("s1", { Status: "Delivered", "Actual Delivery": "2026-08-01", Order: ["o1"] }),
    record("s2", { Status: "In Transit", Order: ["o1"] }),
  ];
  assert.equal(buildGrowthSnapshot(s, now).tasks.filter((t) => t.workflow === "reorder").length, 0);
  s.shipments[1] = record("s2", { Status: "Delivered", "Actual Delivery": "2026-12-31", Order: ["o1"] });
  assert.equal(buildGrowthSnapshot(s, now).tasks.filter((t) => t.workflow === "reorder").length, 0);
  s.shipments[1] = record("s2", { Status: "Delivered", Order: ["o1"] });
  assert.equal(buildGrowthSnapshot(s, now).tasks.filter((t) => t.workflow === "reorder").length, 0);
});

test("overdue uses Sydney calendar days, not UTC elapsed 24 hours", () => {
  const s = empty();
  s.invoices = [
    record("old", { Status: "Sent", "Due Date": "2026-12-31", "Total Incl GST AUD": 100 }),
    record("today", { Status: "Sent", "Due Date": "2027-01-01", "Total Incl GST AUD": 100 }),
  ];
  const tasks = buildGrowthSnapshot(s, new Date("2026-12-31T13:15:00Z")).tasks;
  assert.deepEqual(tasks.map((t) => t.id), ["invoice:old"]);
});

test("price calculator rejects unsafe numeric inputs", () => {
  assert.equal(calculatePrice(Number.MAX_SAFE_INTEGER + 1, 1, 0, 30), null);
  assert.equal(calculatePrice(1, 1e308, 1e308, 99), null);
  assert.equal(calculatePrice(1, 0, 0, 30), null);
  assert.equal(calculatePrice(1, 1, 0, Infinity), null);
});

test("handled, snoozed, reopened and target actions persist without CRM mutation", async () => {
  const env = { DB: testDb(), AIRTABLE_API_KEY: "test", AIRTABLE_LEADS_BASE_ID: "appTestLeads", AIRTABLE_OPERATIONS_BASE_ID: "appTestOps" };
  await refreshGrowth(env, now, mockFetch());
  const key = (await readGrowthState(env, now)).snapshot!.tasks[0].id;
  assert.deepEqual(await applyGrowthAction(env, { action: "snooze", days: 1, taskId: key }, now), { ok: true });
  let state = await readGrowthState(env, now);
  assert.equal(state.taskStates[0].state, "snoozed");
  assert.equal(state.taskStates[0].until_at, "2027-01-02T04:00:00.000Z");
  assert.deepEqual(await applyGrowthAction(env, { action: "handled", taskId: key }, now), { ok: true });
  state = await readGrowthState(env, now);
  assert.equal(state.taskStates[0].state, "handled");
  assert.equal(state.taskStates[0].until_at, null);
  assert.deepEqual(await applyGrowthAction(env, { action: "reopen", taskId: key }, now), { ok: true });
  assert.equal((await readGrowthState(env, now)).taskStates.length, 0);
  assert.deepEqual(await applyGrowthAction(env, { action: "target", target: 15000 }, now), { ok: true });
  assert.equal((await readGrowthState(env, now)).target, 15000);
  assert.equal((await applyGrowthAction(env, { action: "target", target: -1 }, now)).ok, false);
  assert.equal((await applyGrowthAction(env, { action: "handled", taskId: "bad" }, now)).ok, false);
  assert.equal((await applyGrowthAction(env, { action: "snooze", days: -1, taskId: key }, now)).ok, false);
  assert.equal((await applyGrowthAction(env, [], now)).ok, false);
});

test("concurrent refreshes use one lease; failed fetch preserves the last good snapshot", async () => {
  const env = { DB: testDb(), AIRTABLE_API_KEY: "test", AIRTABLE_LEADS_BASE_ID: "appTestLeads", AIRTABLE_OPERATIONS_BASE_ID: "appTestOps" };
  const results = await Promise.all([refreshGrowth(env, now, mockFetch()), refreshGrowth(env, now, mockFetch())]);
  assert.deepEqual(results.map((r) => r.outcome).sort(), ["busy", "updated"]);
  assert.equal((await readGrowthState(env, now)).snapshot?.tasks.length, 1);
});

test("malformed source data fails instead of publishing an empty report", async () => {
  const env = { DB: testDb(), AIRTABLE_API_KEY: "test", AIRTABLE_LEADS_BASE_ID: "appTestLeads", AIRTABLE_OPERATIONS_BASE_ID: "appTestOps" };
  const bad = (async () => Response.json({ unexpected: true })) as typeof fetch;
  assert.equal((await refreshGrowth(env, now, bad)).outcome, "failed");
  const state = await readGrowthState(env, now);
  assert.equal(state.snapshot, null);
  assert.match(state.error || "", /Invalid Airtable/);
});

test("scheduler respects the enable flag and Sydney window, and surfaces failures", async () => {
  const db = testDb();
  const env = { DB: db, AIRTABLE_API_KEY: "test", AIRTABLE_LEADS_BASE_ID: "appTestLeads", AIRTABLE_OPERATIONS_BASE_ID: "appTestOps" };
  const event = { scheduledTime: now.getTime() };
  assert.deepEqual(await runScheduledGrowth(event, env, now, mockFetch()), { outcome: "skipped" });
  assert.deepEqual(await runScheduledGrowth({ scheduledTime: Date.parse("2027-01-01T14:00:00Z") },
    { ...env, GROWTH_SCHEDULE_ENABLED: "true" }, now, mockFetch()), { outcome: "skipped" });
  assert.equal((await runScheduledGrowth(event, { ...env, GROWTH_SCHEDULE_ENABLED: "true" }, now, mockFetch())).outcome, "updated");
  await assert.rejects(runScheduledGrowth(event, { DB: testDb(), GROWTH_SCHEDULE_ENABLED: "true" }, now, mockFetch()), /Airtable/);
});

test("an old handled inbound task keeps its identity as the request ages", () => {
  const s = empty();
  s.leads = [record("r1", { Status: "New", "Business Name": "Club", Notes: '{"consentCapturedAt":"2026-12-01T00:00:00.000Z"}' })];
  const early = buildGrowthSnapshot(s, new Date("2026-12-10T00:00:00Z")).tasks[0].id;
  const late = buildGrowthSnapshot(s, new Date("2027-01-15T00:00:00Z")).tasks[0].id;
  assert.equal(early, late);
});

test("a failed audit event rolls back the target change", async () => {
  const env = { DB: testDb(true) };
  const result = await applyGrowthAction(env, { action: "target", target: 20000 }, now);
  assert.equal(result.ok, false);
  assert.equal((await readGrowthState(env, now)).target, 10000);
});

test("rate limiting fails closed without publishing partial data", async () => {
  const env = { DB: testDb(), AIRTABLE_API_KEY: "test", AIRTABLE_LEADS_BASE_ID: "appTestLeads", AIRTABLE_OPERATIONS_BASE_ID: "appTestOps" };
  const limited = (async () => new Response("", { status: 429 })) as typeof fetch;
  assert.equal((await refreshGrowth(env, now, limited)).outcome, "failed");
  const state = await readGrowthState(env, now);
  assert.equal(state.snapshot, null);
  assert.match(state.error || "", /HTTP 429/);
  assert.equal(inScheduledWindow(new Date("invalid")), false);
});
