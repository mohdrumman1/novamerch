import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { orderToFields } from "../src/lib/airtable-mappers.ts";
import type { Order } from "../src/lib/types";

test("staging cannot inherit production routes or Airtable bindings", () => {
  const cfg = JSON.parse(readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8"));
  const stage = cfg.env.staging;
  assert.deepEqual(stage.routes, []);
  assert.deepEqual(stage.triggers.crons, []);
  assert.equal(stage.vars.GROWTH_SCHEDULE_ENABLED, "false");
  const productionIds = new Set([cfg.vars.AIRTABLE_BASE_ID, cfg.vars.AIRTABLE_LEADS_BASE_ID, cfg.vars.AIRTABLE_OPERATIONS_BASE_ID]);
  for (const key of ["AIRTABLE_BASE_ID", "AIRTABLE_LEADS_BASE_ID", "AIRTABLE_OPERATIONS_BASE_ID"]) {
    assert.equal(typeof stage.vars[key], "string");
    assert.equal(productionIds.has(stage.vars[key]), false, key + " must not point to production");
  }
  assert.equal(stage.vars.ALLOWED_ORIGINS, "");
  assert.notEqual(stage.d1_databases[0].database_id, cfg.d1_databases[0].database_id);
});

test("ordinary order writes do not require optional refund fields in Airtable", () => {
  const order = {
    ref: "#Test", customerId: "recCustomer", goodsStatus: "Pending", invoiceStatus: "Need to Invoice",
    transportType: "Agent Sea", fy: "FY2026/27", orderedAt: "2027-01-01", lineItems: [],
  } as unknown as Order;
  const fields = orderToFields(order);
  assert.equal("Refund Amount AUD" in fields, false);
  assert.equal("Refund Status" in fields, false);
  const explicit = orderToFields({ ...order, refundAmountAud: 0, refundStatus: "Declined" });
  assert.equal(explicit["Refund Amount AUD"], 0);
  assert.equal(explicit["Refund Status"], "Declined");
});
