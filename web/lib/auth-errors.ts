// Supabase Auth answers in English and its wording is not ours to show (ARC-138). The sign-in and sign-up forms
// show our own sentence in the page's language for the errors a user can cause, and one general sentence for the
// rest. Supabase's message never reaches the page.

export type AuthErrorKind = "wrongPassword" | "notConfirmed" | "registered" | "weakPassword" | "tooMany" | "badEmail" | "other";

/** The words for each kind, from lib/i18n.ts (`site.auth.err`). */
export type AuthErrorText = Record<AuthErrorKind, string>;

// Supabase's error codes (supabase-js AuthError.code); the messages are the older servers' text for the same cases.
const BY_CODE: Record<string, AuthErrorKind> = {
  invalid_credentials: "wrongPassword",
  email_not_confirmed: "notConfirmed",
  user_already_exists: "registered",
  email_exists: "registered",
  weak_password: "weakPassword",
  over_request_rate_limit: "tooMany",
  over_email_send_rate_limit: "tooMany",
  email_address_invalid: "badEmail",
};
const BY_MESSAGE: [RegExp, AuthErrorKind][] = [
  [/invalid login credentials/i, "wrongPassword"],
  [/email not confirmed/i, "notConfirmed"],
  [/already (registered|been registered|exists)/i, "registered"],
  [/password should|weak password/i, "weakPassword"],
  [/rate limit|too many/i, "tooMany"],
  [/invalid.*email|email.*invalid|validate email/i, "badEmail"],
];

export function authErrorKind(error: { code?: string | null; message?: string | null; status?: number | null }): AuthErrorKind {
  const byCode = error.code ? BY_CODE[error.code] : undefined;
  if (byCode) return byCode;
  const message = error.message ?? "";
  for (const [pattern, kind] of BY_MESSAGE) if (pattern.test(message)) return kind;
  if (error.status === 429) return "tooMany";
  return "other";
}

export const authErrorText = (t: AuthErrorText, error: Parameters<typeof authErrorKind>[0]) => t[authErrorKind(error)];
