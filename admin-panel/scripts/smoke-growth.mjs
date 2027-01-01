// Local-only HTTP smoke test. Run after npm run build. No production bindings.
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const port = await new Promise((resolve, reject) => {
  const server = createServer();
  server.once("error", reject);
  server.listen(0, "127.0.0.1", () => {
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    server.close(() => resolve(port));
  });
});
const origin = "http://127.0.0.1:" + port;
const child = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)], {
  env: { ...process.env, ADMIN_USERNAME: "smoke", ADMIN_PASSWORD: "local-test-only",
    ADMIN_SESSION_SECRET: "local-test-only", PUBLIC_ADMIN_ORIGIN: "https://novamerchau.com", AIRTABLE_API_KEY: "",
    AIRTABLE_BASE_ID: "", AIRTABLE_LEADS_BASE_ID: "", AIRTABLE_OPERATIONS_BASE_ID: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
child.stdout.on("data", (data) => { output = (output + data).slice(-4000); });
child.stderr.on("data", (data) => { output = (output + data).slice(-4000); });
try {
  let ready = false;
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) throw new Error("Next exited: " + output);
    try { await fetch(origin + "/admin/login", { redirect: "manual" }); ready = true; break; }
    catch { await sleep(200); }
  }
  assert.ok(ready, "Next did not start: " + output);
  const unauth = await fetch(origin + "/admin/growth", { redirect: "manual" });
  assert.equal(unauth.status, 307);
  assert.match(unauth.headers.get("location") || "", /\/admin\/login/);
  const oldPayload = "smoke.1.expired";
  const signature = createHmac("sha256", "local-test-only").update(oldPayload).digest("hex");
  const expired = await fetch(origin + "/admin/api/growth", {
    redirect: "manual", headers: { cookie: "novamerch_admin_session=" + oldPayload + "." + signature },
  });
  assert.equal(expired.status, 307, "Expired sessions must not read growth data");
  const login = await fetch(origin + "/admin/api/auth/login", {
    method: "POST", redirect: "manual",
    body: new URLSearchParams({ username: "smoke", password: "local-test-only", next: "/admin/growth" }),
  });
  assert.equal(login.status, 303);
  const cookie = login.headers.getSetCookie().map((v) => v.split(";")[0]).join("; ");
  assert.ok(cookie, "No session cookie");
  const page = await fetch(origin + "/admin/growth", { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /Growth OS/);
  const missing = await fetch(origin + "/admin/api/growth", { headers: { cookie }, redirect: "manual" });
  assert.equal(missing.status, 503, "Node server must not pretend a D1 binding exists");
  const crossOrigin = await fetch(origin + "/admin/api/growth", {
    method: "PATCH", headers: { cookie, origin: "https://example.invalid", "content-type": "application/json" },
    body: JSON.stringify({ action: "target", target: 100 }),
  });
  assert.equal(crossOrigin.status, 403);
  const noOrigin = await fetch(origin + "/admin/api/growth/refresh", { method: "POST", headers: { cookie } });
  assert.equal(noOrigin.status, 403);
  // A proxy may preserve the browser's public Origin while changing the
  // upstream request URL. This must reach the handler, not fail CSRF.
  const publicOrigin = await fetch(origin + "/admin/api/growth/refresh", {
    method: "POST", headers: { cookie, origin: "https://novamerchau.com" },
  });
  assert.equal(publicOrigin.status, 503, "Trusted public origin must reach the missing-D1 check");
  console.log("Growth HTTP smoke: auth, page, missing binding and proxy CSRF checks passed.");
} finally {
  child.kill("SIGTERM");
}
