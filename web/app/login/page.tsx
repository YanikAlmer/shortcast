import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "@/components/auth-forms";
import { AuthFrame, firstSteps } from "@/components/site";
import { DICTS } from "@/lib/i18n";
import { HOME, loginHref, safeNext } from "@/lib/next-path";
import { getLang } from "@/lib/session";

// Signing in, or step one of three for a new pharmacy (?mode=signup).
export async function generateMetadata({ searchParams }: PageProps<"/login">): Promise<Metadata> {
  const [sp, lang] = await Promise.all([searchParams, getLang()]);
  const t = DICTS[lang].site;
  return { title: sp.mode === "signup" ? t.navStart : t.auth.signin };
}

export default async function Login({ searchParams }: PageProps<"/login">) {
  const [sp, lang] = await Promise.all([searchParams, getLang()]);
  const signup = sp.mode === "signup";
  const t = DICTS[lang].site, a = t.auth;
  // Where to land afterwards; kept when switching between sign-in and sign-up.
  const target = safeNext(Array.isArray(sp.next) ? sp.next[0] : sp.next);
  const next = target === HOME ? undefined : target;
  const labels = { email: t.email, password: t.password, emailPh: a.emailPh, passwordHint: a.passwordHint, submit: signup ? a.submitSignup : a.submitSignin };
  return signup ? (
    <AuthFrame stage="night" title={a.signup} lead={a.signupLead} headline={a.asideSignup} steps={firstSteps(a, 1)}
      footer={<>{a.have} <Link className="link font-semibold" href={loginHref(target)}>{a.toSignin}</Link></>}>
      {/* Keyed by mode: the two forms sit in the same place, and without a key a sign-in error carries over. */}
      <AuthForm key="signup" mode="signup" next={next} labels={labels} />
    </AuthFrame>
  ) : (
    <AuthFrame stage="dusk" title={a.signin} lead={a.signinLead} headline={a.asideSignin} about={a.asideSigninLead}
      footer={<>{a.fresh} <Link className="link font-semibold" href={loginHref(target, "signup")}>{a.toSignup}</Link></>}>
      <AuthForm key="signin" mode="signin" next={next} labels={labels} />
    </AuthFrame>
  );
}
