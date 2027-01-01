import { readGrowthState, type GrowthEnv, type GrowthStatement } from "./growth-runner.ts";

export type ActionResult = { ok: true } | { ok: false; status: number; error: string };
const fail = (status: number, error: string): ActionResult => ({ ok: false, status, error });

/** D1 batch commits the state change and audit event together. No CRM writes. */
export async function applyGrowthAction(env: GrowthEnv, input: unknown, now = new Date()): Promise<ActionResult> {
  if (!input || typeof input !== "object" || Array.isArray(input)) return fail(400, "Invalid request");
  const body = input as Record<string, unknown>;
  const db = env.DB;
  if (!db?.batch) return fail(503, "Growth storage is unavailable");
  const at = now.toISOString();
  try {
    const statements: GrowthStatement[] = [];
    if (body.action === "target") {
      if (typeof body.target !== "number" || !Number.isFinite(body.target) || body.target <= 0 || body.target > 10000000)
        return fail(400, "Enter a valid monthly target");
      statements.push(db.prepare("INSERT INTO growth_settings (id, monthly_target) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET monthly_target = excluded.monthly_target").bind(body.target));
      statements.push(db.prepare("INSERT INTO growth_action_log (id, action, created_at) VALUES (?, ?, ?)").bind(crypto.randomUUID(), "target_updated", at));
    } else {
      if (typeof body.taskId !== "string" || body.taskId.length > 160 ||
          !["handled", "snooze", "reopen"].includes(String(body.action)) ||
          (body.action === "snooze" && body.days !== 1 && body.days !== 7))
        return fail(400, "Invalid task action");
      const state = await readGrowthState(env, now);
      if (!state.snapshot?.tasks.some((task) => task.id === body.taskId)) return fail(409, "Task is no longer in the current snapshot");
      if (body.action === "reopen") {
        statements.push(db.prepare("DELETE FROM growth_task_state WHERE task_key = ?").bind(body.taskId));
      } else {
        const until = body.action === "snooze" ? new Date(now.getTime() + Number(body.days) * 86400000).toISOString() : null;
        statements.push(db.prepare("INSERT INTO growth_task_state (task_key, state, until_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(task_key) DO UPDATE SET state = excluded.state, until_at = excluded.until_at, updated_at = excluded.updated_at")
          .bind(body.taskId, body.action === "handled" ? "handled" : "snoozed", until, at));
      }
      statements.push(db.prepare("INSERT INTO growth_action_log (id, action, task_key, created_at) VALUES (?, ?, ?, ?)")
        .bind(crypto.randomUUID(), String(body.action), body.taskId, at));
    }
    await db.batch(statements);
    return { ok: true };
  } catch { return fail(503, "Could not save Growth OS changes"); }
}
