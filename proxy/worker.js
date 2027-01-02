const GATE_API = "https://api.gateio.ws/api/v4";
const ALLOWED_ORIGIN = "https://peterbarlok-netizen.github.io";

function cors(origin) {
  const allowed = origin === ALLOWED_ORIGIN;
  return {
    "Access-Control-Allow-Origin": allowed ? origin : ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}

export default {
  async fetch(request) {
    const url = new URL(request.url);
    const headers = cors(request.headers.get("Origin") || "");
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "GET") return Response.json({ error: "Method not allowed" }, { status: 405, headers });

    // Only public spot-market endpoints used by LEO are exposed.
    const allowedPaths = new Set(["/spot/tickers", "/spot/candlesticks"]);
    if (!allowedPaths.has(url.pathname)) {
      return Response.json({ error: "Endpoint not allowed" }, { status: 404, headers });
    }

    const pair = url.searchParams.get("currency_pair");
    if (pair !== "SOL_USDT") return Response.json({ error: "Unsupported currency_pair" }, { status: 400, headers });

    if (url.pathname.endsWith("/candlesticks")) {
      const interval = url.searchParams.get("interval");
      const supported = new Set(["1m", "5m", "15m", "1h", "4h", "1d"]);
      if (!supported.has(interval)) return Response.json({ error: "Unsupported interval" }, { status: 400, headers });
      const from = url.searchParams.get("from");
      const to = url.searchParams.get("to");
      const limit = url.searchParams.get("limit");
      if (from && to && limit) return Response.json({ error: "Use from/to or limit, not both" }, { status: 400, headers });
      if (from && (!/^\\d+$/.test(from) || !/^\\d+$/.test(to || ""))) {
        return Response.json({ error: "Invalid time range" }, { status: 400, headers });
      }
      if (limit && (!/^\\d+$/.test(limit) || Number(limit) > 1000)) {
        return Response.json({ error: "Invalid limit" }, { status: 400, headers });
      }
    }

    const target = new URL(GATE_API + url.pathname);
    for (const [key, value] of url.searchParams) target.searchParams.set(key, value);
    const cache = caches.default;
    const cacheKey = new Request(target.toString(), { method: "GET" });
    const cached = await cache.match(cacheKey);
    if (cached) {
      const responseHeaders = new Headers(cached.headers);
      for (const [key, value] of Object.entries(headers)) responseHeaders.set(key, value);
      responseHeaders.set("X-LEO-Proxy-Cache", "HIT");
      return new Response(cached.body, { status: cached.status, headers: responseHeaders });
    }
    try {
      const upstream = await fetch(target.toString(), {
        headers: { "Accept": "application/json", "User-Agent": "LEO-Mobile-GateProxy/1.0" }
      });
      const body = await upstream.text();
      const ttl = url.pathname.endsWith("/tickers") ? 3 : (url.searchParams.has("from") ? 3600 : 10);
      const responseHeaders = new Headers({
        ...headers,
        "Content-Type": upstream.headers.get("Content-Type") || "application/json",
        "Cache-Control": "public, max-age=" + ttl,
        "X-LEO-Proxy-Cache": "MISS"
      });
      const response = new Response(body, { status: upstream.status, headers: responseHeaders });
      if (upstream.ok) await cache.put(cacheKey, response.clone());
      return response;
    } catch (error) {
      return Response.json({ error: "Upstream request failed", detail: String(error?.message || error) }, { status: 502, headers });
    }
  }
};
