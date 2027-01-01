/** Accept the configured public origin when a reverse proxy changes the request URL. */
export function isSameOrigin(
  request: Request,
  publicAdminOrigin = process.env.PUBLIC_ADMIN_ORIGIN,
): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    const supplied = new URL(origin);
    // Origin headers must be serialized origins, not URLs with paths or credentials.
    if (supplied.origin === "null" || supplied.origin !== origin) return false;
    if (supplied.origin === new URL(request.url).origin) return true;
    if (!publicAdminOrigin) return false;
    const configured = new URL(publicAdminOrigin);
    if (configured.protocol !== "https:" || configured.username || configured.password ||
        configured.pathname !== "/" || configured.search || configured.hash) return false;
    return supplied.origin === configured.origin;
  } catch { return false; }
}
