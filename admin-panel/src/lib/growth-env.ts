import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { GrowthEnv } from "./growth-runner";

export function getGrowthEnv(): GrowthEnv {
  try {
    return getCloudflareContext().env as unknown as GrowthEnv;
  } catch {
    // Next dev without a Cloudflare binding can still explain what is missing.
    return {
      AIRTABLE_API_KEY: process.env.AIRTABLE_API_KEY,
      AIRTABLE_LEADS_BASE_ID: process.env.AIRTABLE_LEADS_BASE_ID,
      AIRTABLE_OPERATIONS_BASE_ID: process.env.AIRTABLE_OPERATIONS_BASE_ID,
      GROWTH_SCHEDULE_ENABLED: process.env.GROWTH_SCHEDULE_ENABLED,
    };
  }
}
