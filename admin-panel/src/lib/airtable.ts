type AirtableRecord = { id: string; fields: Record<string, unknown> };

// Leads and operations are separate bases. Route operational writes explicitly.
const BASE = (table: string) => {
  const base = table === "Leads"
    ? process.env.AIRTABLE_LEADS_BASE_ID || process.env.AIRTABLE_BASE_ID
    : process.env.AIRTABLE_OPERATIONS_BASE_ID || (process.env.AIRTABLE_LEADS_BASE_ID ? undefined : process.env.AIRTABLE_BASE_ID);
  if (!base || !/^app[A-Za-z0-9]+$/.test(base) || !process.env.AIRTABLE_API_KEY)
    throw new Error("Airtable base or API key is not configured");
  return "https://api.airtable.com/v0/" + base;
};
const AUTH = () => ({ Authorization: `Bearer ${process.env.AIRTABLE_API_KEY}`, "Content-Type": "application/json" });

export async function listRecords(
  table: string,
  opts?: { filterByFormula?: string; maxRecords?: number; signal?: AbortSignal },
): Promise<AirtableRecord[]> {
  const records: AirtableRecord[] = [];
  let offset: string | undefined;
  do {
    const url = new URL(`${BASE(table)}/${encodeURIComponent(table)}`);
    url.searchParams.set("pageSize", "100");
    if (offset) url.searchParams.set("offset", offset);
    if (opts?.filterByFormula) url.searchParams.set("filterByFormula", opts.filterByFormula);
    if (opts?.maxRecords) url.searchParams.set("maxRecords", String(opts.maxRecords));
    const res = await fetch(url.toString(), { headers: AUTH(), cache: "no-store", signal: opts?.signal });
    if (!res.ok) throw new Error(`Airtable listRecords error: ${await res.text()}`);
    const data = await res.json();
    records.push(...data.records);
    offset = data.offset;
    if (opts?.maxRecords && records.length >= opts.maxRecords) break;
    if (offset) await new Promise((resolve) => setTimeout(resolve, 230));
  } while (offset);
  return records;
}

export async function createRecord(
  table: string,
  fields: Record<string, unknown>,
  opts?: { signal?: AbortSignal },
): Promise<AirtableRecord> {
  const res = await fetch(`${BASE(table)}/${encodeURIComponent(table)}`, {
    method: "POST",
    headers: AUTH(),
    body: JSON.stringify({ fields }),
    signal: opts?.signal,
  });
  if (!res.ok) throw new Error(`Airtable createRecord error: ${await res.text()}`);
  return res.json();
}

export async function updateRecord(table: string, id: string, fields: Record<string, unknown>): Promise<AirtableRecord> {
  const res = await fetch(`${BASE(table)}/${encodeURIComponent(table)}/${id}`, {
    method: "PATCH",
    headers: AUTH(),
    body: JSON.stringify({ fields }),
  });
  if (!res.ok) throw new Error(`Airtable updateRecord error: ${await res.text()}`);
  return res.json();
}

export async function deleteRecord(table: string, id: string): Promise<void> {
  const res = await fetch(`${BASE(table)}/${encodeURIComponent(table)}/${id}`, {
    method: "DELETE",
    headers: AUTH(),
  });
  if (!res.ok) throw new Error(`Airtable deleteRecord error: ${await res.text()}`);
}
