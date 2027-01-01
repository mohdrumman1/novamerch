import { NextResponse } from "next/server";
import { getGrowthEnv } from "@/lib/growth-env";
import { readGrowthState } from "@/lib/growth-runner";
import { applyGrowthAction } from "@/lib/growth-actions";
import { isSameOrigin } from "@/lib/growth-http";

export const dynamic = "force-dynamic";

export async function GET() {
  try { return NextResponse.json(await readGrowthState(getGrowthEnv())); }
  catch { return NextResponse.json({ error: "Growth storage is unavailable. Check the D1 migration." }, { status: 503 }); }
}

/** Admin-only via middleware. Changes only Growth OS state, never CRM or messages. */
export async function PATCH(request: Request) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  const input = await request.json().catch(() => null);
  const result = await applyGrowthAction(getGrowthEnv(), input);
  return result.ok ? NextResponse.json(result) : NextResponse.json({ error: result.error }, { status: result.status });
}
