// Where to go after signing in. The address comes from the visitor's own URL (?next=), so it is checked here,
// in one place, before any redirect uses it: only a path inside the app passes, never another host.

export const HOME = "/app";

const MAX = 2048;
// Each check runs on the raw value and on every decoded layer, so %2F, %5C or %2e%2e cannot hide a bad part.
const MAX_LAYERS = 4;

function insideApp(s: string) {
  if (!/^\/app(?:$|[/?#])/.test(s)) return false;
  if (s.includes("//") || s.includes("\\")) return false;
  if (/[\u0000-\u001f\u007f]/.test(s)) return false;
  // A dot segment would let the browser climb out of /app: /app/../login.
  const path = s.split(/[?#]/, 1)[0];
  return !path.split("/").some((seg) => seg === "." || seg === "..");
}

/** The `next` value if it is a path inside the app (/app, /app/..., /app?...), else /app. */
export function safeNext(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX) return HOME;
  let s = raw;
  for (let i = 0; i <= MAX_LAYERS; i++) {
    if (!insideApp(s)) return HOME;
    let decoded: string;
    try {
      decoded = decodeURIComponent(s);
    } catch {
      return HOME;
    }
    if (decoded === s) return raw;
    s = decoded;
  }
  return HOME;
}

/** Onboarding that opens `next` once the pharmacy exists; plain /onboarding when `next` would only lead to /app. */
export function onboardingHref(next: unknown) {
  const safe = safeNext(next);
  return safe === HOME ? "/onboarding" : `/onboarding?${new URLSearchParams({ next: safe })}`;
}

/** The login address that returns to `next` (path and query) afterwards; the plain one when it would only lead to /app. */
export function loginHref(next: string, mode?: "signup") {
  const p = new URLSearchParams();
  if (mode) p.set("mode", mode);
  const safe = safeNext(next);
  if (safe !== HOME) p.set("next", safe);
  const qs = p.toString();
  return qs ? `/login?${qs}` : "/login";
}
