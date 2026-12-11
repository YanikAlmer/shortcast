import "server-only";

// Keenable REST client for calls the app makes while a pharmacist waits (ARC-32). The nightly pipeline has its own
// Python client. Each call returns its latency so the event log can show it.
const BASE = process.env.KEENABLE_API_URL ?? "https://api.keenable.ai";
const SESSION = "shortcast-app";

type Call<T> = { json: T; ms: number; endpoint: string };

async function post<T>(path: string, body: unknown): Promise<Call<T>> {
  const key = process.env.KEENABLE_API_KEY;
  // Without a key, use the keyless /public endpoints (rate-limited per IP, app identified by title).
  const endpoint = key ? path : `${path}/public`;
  const headers: Record<string, string> = { "content-type": "application/json", "X-Keenable-Session-Id": SESSION };
  if (key) headers["X-API-Key"] = key;
  else headers["X-Keenable-Title"] = "Shortcast";
  const t0 = Date.now();
  const res = await fetch(`${BASE}${endpoint}`, { method: "POST", headers, body: JSON.stringify(body), cache: "no-store",
                                                    signal: AbortSignal.timeout(25_000) });
  const ms = Date.now() - t0;
  if (!res.ok) throw new Error(`Keenable ${endpoint} ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return { json: (await res.json()) as T, ms, endpoint };
}

export type SearchResult = { title: string; url: string; snippet?: string; published_at?: string | null };
export type FetchResult = {
  url: string; title?: string; content?: string; error?: unknown;
  structured?: Record<string, unknown>; answer_error?: { code: string; message?: string };
};

export function search(query: string, opts: Record<string, unknown> = {}) {
  return post<{ results: SearchResult[] }>("/v1/search", { query, ...opts });
}

export function fetchPages(urls: string[], content: Record<string, unknown>, maxAgeHours?: number) {
  return post<{ results: FetchResult[] }>("/v1/fetch", {
    urls, content, ...(maxAgeHours === undefined ? {} : { retrieval: { max_age_hours: maxAgeHours } }),
  });
}
