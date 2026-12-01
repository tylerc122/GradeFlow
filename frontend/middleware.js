/**
 * Vercel Routing Middleware: proxies same-origin /api/* to the GradeFlow API.
 *
 * Done here instead of a vercel.json rewrite so the upstream request can carry
 *  - X-GF-Proxy-Secret: proves the request came through this proxy (the API rejects
 *    direct hits on the tunnel hostname without it), from the GF_PROXY_SECRET env var
 *  - X-GF-Client-IP: the visitor's real IP, for the API's rate limiting and logs
 * Any X-GF-* header the client sent is dropped first so neither can be spoofed.
 * Everything else (the SPA fallback, static files) is left to vercel.json.
 */
import { ipAddress, rewrite } from "@vercel/functions";

export const config = { matcher: "/api/:path*" };

const UPSTREAM = "https://gradeflow-api.tylercollo.com";

export default function middleware(request) {
  const secret = process.env.GF_PROXY_SECRET;
  if (!secret) {
    return new Response(JSON.stringify({ detail: "The API proxy isn't configured." }), {
      status: 503,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    });
  }

  const url = new URL(request.url);
  const target = new URL(url.pathname + url.search, UPSTREAM);

  const headers = new Headers();
  for (const [key, value] of request.headers) {
    const k = key.toLowerCase();
    // host stays the upstream's (the tunnel routes on it); x-middleware-* is Vercel's own channel
    if (k.startsWith("x-gf-") || k === "host" || k.startsWith("x-middleware-")) continue;
    headers.set(key, value);
  }
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = ipAddress(request) || request.headers.get("x-real-ip") || forwarded || "";
  headers.set("x-gf-proxy-secret", secret);
  if (ip) headers.set("x-gf-client-ip", ip);

  return rewrite(target, { request: { headers } });
}
