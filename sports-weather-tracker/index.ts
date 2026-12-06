// Court Conditions: Supabase Edge Function  (name it exactly: court-conditions)
//
// What it does
//   1. action "weather": asks Open-Meteo for the 5 measurements the dashboard needs
//      (temperature_2m, apparent_temperature, relative_humidity_2m, wind_speed_10m, precipitation)
//      for 1 or 2 locations and returns ONLY those values (plus a timestamp and time zone name).
//   2. action "search": looks a city up with Open-Meteo's free geocoding service, so users
//      can pick a city to compare against Dhahran.
//
// Secrets (Supabase > Edge Functions > Secrets)
//   api_url        = https://api.open-meteo.com/v1/forecast        (required)
//   geocoding_url  = https://geocoding-api.open-meteo.com/v1/search (optional, this is the default)
//
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided automatically by Supabase.
// They are only used for the small optional cache table (see court-conditions.sql).
// No API key is needed for Open-Meteo, and nothing secret is ever sent to the browser.

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

const DEFAULT_GEOCODING_URL = "https://geocoding-api.open-meteo.com/v1/search";
const CACHE_TTL_MS = 5 * 60 * 1000; // reuse a fetched reading for 5 minutes
const MAX_LOCATIONS = 2;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function isNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

/* ---------- optional cache (table public.court_conditions_cache) ---------- */

function cacheConfig() {
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return {
    base: `${url}/rest/v1/court_conditions_cache`,
    headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  };
}

async function cacheRead(cacheKey: string) {
  try {
    const cfg = cacheConfig();
    if (!cfg) return null;
    const response = await fetch(
      `${cfg.base}?cache_key=eq.${encodeURIComponent(cacheKey)}&select=payload,fetched_at&limit=1`,
      { headers: cfg.headers, signal: AbortSignal.timeout(2500) },
    );
    if (!response.ok) return null;
    const rows = await response.json();
    if (!Array.isArray(rows) || rows.length === 0) return null;
    const age = Date.now() - Date.parse(rows[0].fetched_at);
    return age >= 0 && age < CACHE_TTL_MS ? rows[0].payload : null;
  } catch (_error) {
    return null; // the cache is a bonus, never a requirement
  }
}

async function cacheWrite(cacheKey: string, payload: unknown) {
  try {
    const cfg = cacheConfig();
    if (!cfg) return;
    await fetch(`${cfg.base}?on_conflict=cache_key`, {
      method: "POST",
      headers: { ...cfg.headers, Prefer: "resolution=merge-duplicates,return=minimal" },
      body: JSON.stringify({ cache_key: cacheKey, payload, fetched_at: new Date().toISOString() }),
      signal: AbortSignal.timeout(2500),
    });
  } catch (_error) {
    /* ignore */
  }
}

/* ---------- weather ---------- */

async function fetchWeather(apiUrl: string, lat: number, lon: number) {
  const cacheKey = `${lat.toFixed(2)},${lon.toFixed(2)}`;
  const cached = await cacheRead(cacheKey);
  if (cached) return { ...cached, cached: true };

  const url = new URL(apiUrl);
  url.searchParams.set("latitude", String(lat));
  url.searchParams.set("longitude", String(lon));
  url.searchParams.set(
    "current",
    "temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,precipitation",
  );
  url.searchParams.set("temperature_unit", "celsius");
  url.searchParams.set("wind_speed_unit", "kmh");
  url.searchParams.set("precipitation_unit", "mm");
  url.searchParams.set("timezone", "auto");

  const response = await fetch(url.toString(), { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`Open-Meteo answered with status ${response.status}`);
  const data = await response.json();
  const c = data && data.current;
  if (
    !c ||
    ![c.temperature_2m, c.apparent_temperature, c.relative_humidity_2m, c.wind_speed_10m, c.precipitation].every(isNumber) ||
    typeof c.time !== "string"
  ) {
    throw new Error("Open-Meteo returned an unexpected response");
  }

  // Open-Meteo gives local time ("2026-12-06T09:30"); convert it to a true UTC timestamp.
  const offset = isNumber(data.utc_offset_seconds) ? data.utc_offset_seconds : 0;
  const observedMs = Date.parse(`${c.time}:00Z`) - offset * 1000;
  const result = {
    timezone: typeof data.timezone === "string" ? data.timezone : "UTC",
    observed_at: Number.isFinite(observedMs) ? new Date(observedMs).toISOString() : new Date().toISOString(),
    temperature: c.temperature_2m,
    feels_like: c.apparent_temperature,
    humidity: c.relative_humidity_2m,
    wind_speed: c.wind_speed_10m,
    precipitation: c.precipitation,
  };
  await cacheWrite(cacheKey, result);
  return { ...result, cached: false };
}

async function handleWeather(body: any) {
  const apiUrl = Deno.env.get("api_url");
  if (!apiUrl) return json({ ok: false, error: "The api_url secret is not set in Supabase." }, 500);

  const list = Array.isArray(body.locations) ? body.locations : [];
  if (list.length < 1 || list.length > MAX_LOCATIONS) {
    return json({ ok: false, error: `Send between 1 and ${MAX_LOCATIONS} locations.` }, 400);
  }
  for (const place of list) {
    if (!place || !isNumber(place.lat) || !isNumber(place.lon) || place.lat < -90 || place.lat > 90 || place.lon < -180 || place.lon > 180) {
      return json({ ok: false, error: "Each location needs a valid lat (-90 to 90) and lon (-180 to 180)." }, 400);
    }
  }

  const results = await Promise.all(
    list.map(async (place: { lat: number; lon: number }) => {
      try {
        const reading = await fetchWeather(apiUrl, place.lat, place.lon);
        return { ok: true, lat: place.lat, lon: place.lon, ...reading };
      } catch (error) {
        console.error("weather failed:", error instanceof Error ? error.message : error);
        return { ok: false, lat: place.lat, lon: place.lon, error: "The weather service did not respond." };
      }
    }),
  );
  const anyOk = results.some((r) => r.ok);
  return json({ ok: anyOk, fetched_at: new Date().toISOString(), results }, anyOk ? 200 : 502);
}

/* ---------- city search ---------- */

async function handleSearch(body: any) {
  const query = typeof body.query === "string" ? body.query.trim().replace(/\s+/g, " ") : "";
  if (query.length < 2 || query.length > 80) {
    return json({ ok: false, error: "Type 2 to 80 characters to search for a city." }, 400);
  }
  const base = Deno.env.get("geocoding_url") || DEFAULT_GEOCODING_URL;
  try {
    const url = new URL(base);
    url.searchParams.set("name", query);
    url.searchParams.set("count", "6");
    url.searchParams.set("language", "en");
    url.searchParams.set("format", "json");
    const response = await fetch(url.toString(), { signal: AbortSignal.timeout(8000) });
    if (!response.ok) throw new Error(`Geocoding answered with status ${response.status}`);
    const data = await response.json();
    const places = Array.isArray(data.results) ? data.results : [];
    const results = places
      .filter((p: any) => isNumber(p.latitude) && isNumber(p.longitude) && typeof p.name === "string")
      .map((p: any) => ({
        name: p.name,
        admin1: typeof p.admin1 === "string" ? p.admin1 : "",
        country: typeof p.country === "string" ? p.country : "",
        lat: p.latitude,
        lon: p.longitude,
      }));
    return json({ ok: true, results });
  } catch (error) {
    console.error("search failed:", error instanceof Error ? error.message : error);
    return json({ ok: false, error: "The city search service did not respond." }, 502);
  }
}

/* ---------- entry point ---------- */

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS_HEADERS });
  if (request.method !== "POST") return json({ ok: false, error: "Use POST." }, 405);

  let body: any;
  try {
    body = await request.json();
  } catch (_error) {
    return json({ ok: false, error: "The request body must be JSON." }, 400);
  }
  if (!body || typeof body !== "object") return json({ ok: false, error: "The request body must be JSON." }, 400);

  if (body.action === "weather") return await handleWeather(body);
  if (body.action === "search") return await handleSearch(body);
  return json({ ok: false, error: 'Unknown action. Use "weather" or "search".' }, 400);
});
