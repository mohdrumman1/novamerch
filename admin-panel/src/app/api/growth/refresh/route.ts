import { NextResponse } from "next/server";
import { getGrowthEnv } from "@/lib/growth-env";
import { refreshGrowth } from "@/lib/growth-runner";
import { isSameOrigin } from "@/lib/growth-http";

export const dynamic = "force-dynamic";
export async function POST(request: Request) {
  if (!isSameOrigin(request)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  try {
    const result = await refreshGrowth(getGrowthEnv());
    return NextResponse.json(result, { status: result.outcome === "failed" ? 503 : result.outcome === "busy" ? 202 : 200 });
  } catch {
    return NextResponse.json({ outcome: "failed", error: "Growth storage is unavailable. Check the D1 migration." }, { status: 503 });
  }
}
