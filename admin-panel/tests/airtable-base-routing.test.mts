import test from "node:test";
import assert from "node:assert/strict";
import { createRecord, listRecords } from "../src/lib/airtable.ts";

test("routes leads and operations to their own bases and refuses a missing operations binding", async () => {
  const saved = { ...process.env };
  const originalFetch = globalThis.fetch;
  const requests: string[] = [];
  process.env.AIRTABLE_API_KEY = "test-only";
  process.env.AIRTABLE_BASE_ID = "appLegacy";
  process.env.AIRTABLE_LEADS_BASE_ID = "appLeads";
  process.env.AIRTABLE_OPERATIONS_BASE_ID = "appOperations";
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requests.push(String(input));
    return Response.json(String(input).includes("Leads") ? { records: [] } : { id: "recTest", fields: {} });
  }) as typeof fetch;
  try {
    await listRecords("Leads");
    await createRecord("Orders", { "Order Number": "test" });
    assert.match(requests[0], /\/appLeads\/Leads/);
    assert.match(requests[1], /\/appOperations\/Orders/);
    delete process.env.AIRTABLE_OPERATIONS_BASE_ID;
    await assert.rejects(createRecord("Orders", {}), /not configured/);
    assert.equal(requests.length, 2);
    delete process.env.AIRTABLE_LEADS_BASE_ID;
    await createRecord("Orders", {});
    assert.match(requests[2], /\/appLegacy\/Orders/);
  } finally {
    globalThis.fetch = originalFetch;
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  }
});
