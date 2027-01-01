import { buildGrowthSnapshot, type GrowthRecord, type GrowthSnapshot, type GrowthSources } from "./growth-workflows.ts";

export type GrowthStatement = {
  first: <T = unknown>() => Promise<T | null>;
  all: <T = unknown>() => Promise<{ results: T[] }>;
  run: () => Promise<{ meta?: { changes?: number } }>;
};
export type GrowthDb = {
  prepare: (sql: string) => { bind: (...values: unknown[]) => GrowthStatement };
  batch?: (statements: GrowthStatement[]) => Promise<unknown[]>;
};
export type GrowthEnv = {
  DB?: GrowthDb; AIRTABLE_API_KEY?: string; AIRTABLE_LEADS_BASE_ID?: string;
  AIRTABLE_OPERATIONS_BASE_ID?: string; GROWTH_SCHEDULE_ENABLED?: string;
};
export type TaskState = { task_key: string; state: "handled" | "snoozed"; until_at: string | null; updated_at: string };
type SnapshotRow = {
  payload_json: string | null; generated_at: string | null; last_attempt_at: string | null;
  last_error: string | null; lock_until: string | null;
};
export type GrowthState = {
  snapshot: GrowthSnapshot | null; lastAttemptAt: string | null; error: string | null;
  running: boolean; taskStates: TaskState[]; target: number; scheduleEnabled: boolean;
};

const SOURCE_SPEC: Record<keyof GrowthSources, { table: string; fields: string[]; base: "leads" | "operations" }> = {
  leads: { table: "Leads", base: "leads", fields: ["Business Name", "Status", "Suppressed", "First Touch Source", "Notes", "Replied Date"] },
  customers: { table: "Customers", base: "operations", fields: ["Business Name"] },
  quotes: { table: "Quotes", base: "operations", fields: ["Quote Number", "Status", "Date Created", "Customer", "Total Revenue AUD"] },
  orders: { table: "Orders", base: "operations", fields: ["Order Number", "Goods Status", "Date Placed", "Customer", "Quote", "Line Items JSON", "Transport Cost AUD"] },
  invoices: { table: "Invoices", base: "operations", fields: ["Invoice Number", "Status", "Due Date", "Total Incl GST AUD", "Amount Received AUD"] },
  shipments: { table: "Shipments", base: "operations", fields: ["Ref", "Status", "ETA", "Actual Delivery", "Order"] },
  suppliers: { table: "Supplier Orders", base: "operations", fields: ["Alibaba Order Number", "Related Order", "Projected Cost AUD", "Payment Status", "Pending Balance USD"] },
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Fetcher = typeof fetch;

/** Read only the needed fields. Serial requests per base stay below the API rate limit. */
export async function loadGrowthSources(env: GrowthEnv, fetcher: Fetcher = fetch): Promise<GrowthSources> {
  if (!env.AIRTABLE_API_KEY || !env.AIRTABLE_LEADS_BASE_ID || !env.AIRTABLE_OPERATIONS_BASE_ID)
    throw new Error("Airtable leads and operations bindings are required");
  const key = env.AIRTABLE_API_KEY;
  const result = {} as GrowthSources;
  async function readGroup(base: "leads" | "operations") {
    const baseId = base === "leads" ? env.AIRTABLE_LEADS_BASE_ID! : env.AIRTABLE_OPERATIONS_BASE_ID!;
    if (!/^app[A-Za-z0-9]+$/.test(baseId)) throw new Error("Invalid Airtable base configuration");
    let lastRequest = 0;
    for (const [name, spec] of Object.entries(SOURCE_SPEC) as [keyof GrowthSources, (typeof SOURCE_SPEC)[keyof GrowthSources]][]) {
      if (spec.base !== base) continue;
      const rows: GrowthRecord[] = [];
      let offset: string | undefined, pages = 0;
      do {
        if (++pages > 250) throw new Error("Airtable page limit exceeded for " + spec.table);
        const url = new URL("https://api.airtable.com/v0/" + baseId + "/" + encodeURIComponent(spec.table));
        url.searchParams.set("pageSize", "100");
        for (const field of spec.fields) url.searchParams.append("fields[]", field);
        if (offset) url.searchParams.set("offset", offset);
        let response: Response | undefined;
        for (let attempt = 0; attempt < 3; attempt++) {
          await sleep(Math.max(0, 230 - (Date.now() - lastRequest)));
          lastRequest = Date.now();
          response = await fetcher(url.toString(), {
            headers: { Authorization: "Bearer " + key }, cache: "no-store", signal: AbortSignal.timeout(15000),
          });
          // Airtable rate-limit recovery can take 30 seconds. Fail closed
          // instead of repeatedly retrying within the same rate-limit window.
          if (response.status === 429 || response.status < 500) break;
          if (attempt < 2) await sleep(Math.min(5000, 1000 * 2 ** attempt));
        }
        if (!response?.ok) throw new Error("Airtable " + spec.table + " unavailable (HTTP " + (response?.status ?? "unknown") + ")");
        const data = await response.json() as { records?: GrowthRecord[]; offset?: string };
        if (!Array.isArray(data.records)) throw new Error("Invalid Airtable response for " + spec.table);
        rows.push(...data.records);
        offset = data.offset;
      } while (offset);
      result[name] = rows;
    }
  }
  await Promise.all([readGroup("leads"), readGroup("operations")]);
  return result;
}

export async function readGrowthState(env: GrowthEnv, now = new Date()): Promise<GrowthState> {
  if (!env.DB) throw new Error("Growth storage is not configured");
  const db = env.DB;
  const [row, states, settings] = await Promise.all([
    db.prepare("SELECT payload_json, generated_at, last_attempt_at, last_error, lock_until FROM growth_snapshot WHERE id = 1").bind().first<SnapshotRow>(),
    db.prepare("SELECT task_key, state, until_at, updated_at FROM growth_task_state").bind().all<TaskState>(),
    db.prepare("SELECT monthly_target FROM growth_settings WHERE id = 1").bind().first<{ monthly_target: number }>(),
  ]);
  return {
    snapshot: row?.payload_json ? JSON.parse(row.payload_json) as GrowthSnapshot : null,
    lastAttemptAt: row?.last_attempt_at ?? null, error: row?.last_error ?? null,
    running: Boolean(row?.lock_until && row.lock_until > now.toISOString()),
    taskStates: states.results, target: settings?.monthly_target ?? 10000,
    scheduleEnabled: env.GROWTH_SCHEDULE_ENABLED === "true",
  };
}

export type RefreshResult = { outcome: "updated" | "busy" | "cooldown" | "failed"; error?: string };
/**
 * A short D1 lease prevents concurrent browser and cron refreshes. Store the
 * previous good snapshot on failure; never convert an unavailable source to zero.
 */
export async function refreshGrowth(env: GrowthEnv, now = new Date(), fetcher: Fetcher = fetch): Promise<RefreshResult> {
  const db = env.DB;
  if (!db) return { outcome: "failed", error: "Growth storage is not configured" };
  const at = now.toISOString(), token = crypto.randomUUID();
  const lease = new Date(now.getTime() + 180000).toISOString();
  const cooldown = new Date(now.getTime() - 300000).toISOString();
  const claim = await db.prepare(
    "UPDATE growth_snapshot SET lock_token = ?, lock_until = ?, last_attempt_at = ? WHERE id = 1 AND (lock_until IS NULL OR lock_until < ?) AND (last_attempt_at IS NULL OR last_attempt_at <= ?)"
  ).bind(token, lease, at, at, cooldown).run();
  if (!claim.meta?.changes) {
    const row = await db.prepare("SELECT lock_until FROM growth_snapshot WHERE id = 1").bind().first<{ lock_until: string | null }>();
    return { outcome: row?.lock_until && row.lock_until > at ? "busy" : "cooldown" };
  }
  try {
    const sources = await loadGrowthSources(env, fetcher);
    const snapshot = buildGrowthSnapshot(sources, now, {
      leads: env.AIRTABLE_LEADS_BASE_ID!, operations: env.AIRTABLE_OPERATIONS_BASE_ID!,
    });
    const saved = await db.prepare(
      "UPDATE growth_snapshot SET payload_json = ?, generated_at = ?, last_error = NULL, lock_token = NULL, lock_until = NULL WHERE id = 1 AND lock_token = ?"
    ).bind(JSON.stringify(snapshot), at, token).run();
    if (!saved.meta?.changes) return { outcome: "busy" };
    return { outcome: "updated" };
  } catch (error) {
    // Only our own safe messages, never raw upstream response bodies or tokens.
    const message = error instanceof Error && /^(Airtable |Invalid Airtable |Growth storage)/.test(error.message)
      ? error.message.slice(0, 180) : "Refresh failed. Check Airtable and Worker configuration.";
    await db.prepare("UPDATE growth_snapshot SET last_error = ?, lock_token = NULL, lock_until = NULL WHERE id = 1 AND lock_token = ?")
      .bind(message, token).run();
    return { outcome: "failed", error: message };
  }
}

/** Cloudflare cron uses UTC. Restrict reads to daytime in Sydney, including DST. */
export function inScheduledWindow(date: Date): boolean {
  if (!Number.isFinite(date.getTime())) return false;
  const hour = Number(new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Sydney", hour: "2-digit", hourCycle: "h23" }).format(date));
  return hour >= 7 && hour <= 20;
}

/** Scheduled entry point, shared with tests. The trigger cannot send messages. */
export async function runScheduledGrowth(
  event: { scheduledTime: number }, env: GrowthEnv, now = new Date(), fetcher: Fetcher = fetch,
): Promise<RefreshResult | { outcome: "skipped" }> {
  if (env.GROWTH_SCHEDULE_ENABLED !== "true" || !inScheduledWindow(new Date(event.scheduledTime)))
    return { outcome: "skipped" };
  const result = await refreshGrowth(env, now, fetcher);
  if (result.outcome === "failed") throw new Error(result.error || "Growth refresh failed");
  return result;
}
