import { NextResponse } from "next/server";
import { listRecords } from "@/lib/airtable";
import {
  recordToCustomer, recordToQuote, recordToOrder,
  recordToInvoice, recordToShipment,
  recordToSupplierOrder,
} from "@/lib/airtable-mappers";

export const dynamic = "force-dynamic";
export async function GET() {
  type BootstrapRecord = Parameters<typeof recordToCustomer>[0];
  type BootstrapSource = {
    key: string;
    table: string;
    mapper: (record: BootstrapRecord) => unknown;
  };

  const sources: BootstrapSource[] = [
    { key: "customers", table: "Customers", mapper: recordToCustomer },
    { key: "quotes", table: "Quotes", mapper: recordToQuote },
    { key: "orders", table: "Orders", mapper: recordToOrder },
    { key: "invoices", table: "Invoices", mapper: recordToInvoice },
    { key: "shipments", table: "Shipments", mapper: recordToShipment },
    { key: "supplierOrders", table: "Supplier Orders", mapper: recordToSupplierOrder },
  ];

  // Airtable limits requests per base; avoid a burst of six parallel reads.
  const results: PromiseSettledResult<BootstrapRecord[]>[] = [];
  for (const { table } of sources) {
    try { results.push({ status: "fulfilled", value: await listRecords(table) }); }
    catch (reason) { results.push({ status: "rejected", reason }); }
    await new Promise((resolve) => setTimeout(resolve, 230));
  }

  const payload: Record<string, unknown> = {};
  const issues: string[] = [];

  results.forEach((result, index) => {
    const { key, table, mapper } = sources[index];
    if (result.status === "fulfilled") {
      payload[key] = result.value.map(mapper);
    } else {
      payload[key] = [];
      issues.push(table);
      console.error(`[bootstrap] Failed to load ${table}`, result.reason);
    }
  });

  return NextResponse.json({ ...payload, issues });
}
