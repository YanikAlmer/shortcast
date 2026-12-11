// Provider and database errors can carry what was sent: a patient's message, a phone number, a transcript.
// The server log gets the HTTP status, the error code and the error's class name, never its message or body.

const WORD = /^[A-Za-z0-9_.-]{1,40}$/;

const pick = (v: unknown) => (typeof v === "number" && Number.isInteger(v)) || (typeof v === "string" && WORD.test(v)) ? String(v) : null;

/** "status 429, code 63016, RestException", or "no details" when the error has none of the three. */
export function errorSummary(error: unknown): string {
  if (!error || typeof error !== "object") return "no details";
  const e = error as Record<string, unknown>;
  const res = e.response && typeof e.response === "object" ? (e.response as Record<string, unknown>) : {};
  const status = pick(e.status) ?? pick(e.statusCode) ?? pick(res.status);
  const code = pick(e.code);
  const name = typeof e.name === "string" && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(e.name) ? e.name : null;
  const parts = [status && `status ${status}`, code && `code ${code}`, name].filter(Boolean);
  return parts.length ? parts.join(", ") : "no details";
}

/** console.error with a fixed message of ours and only the error's status, code and name. */
export function logError(message: string, error: unknown) {
  console.error(`${message} (${errorSummary(error)})`);
}
