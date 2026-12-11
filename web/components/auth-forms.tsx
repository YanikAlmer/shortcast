"use client";
import { useActionState } from "react";
import { IconArrowRight } from "@tabler/icons-react";
import { createPharmacy, signIn, signUp } from "@/app/actions";
import type { Country } from "@/lib/country";
import { Button } from "./ui";

type S = { error?: string; info?: string } | undefined;

function Spinner() {
  return <span className="size-3.5 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" aria-hidden="true" />;
}

export function AuthForm({ mode, next, labels }: { mode: "signin" | "signup"; next?: string; labels: { email: string; password: string; emailPh: string; passwordHint: string; submit: string } }) {
  const [state, action, pending] = useActionState<S, FormData>(mode === "signup" ? signUp : signIn, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      {next && <input type="hidden" name="next" value={next} />}
      <div>
        <label htmlFor="email" className="label">{labels.email}</label>
        <input id="email" name="email" type="email" required placeholder={labels.emailPh} className="field" autoComplete="email" spellCheck={false} />
      </div>
      <div>
        <label htmlFor="password" className="label">{labels.password}</label>
        <input id="password" name="password" type="password" required minLength={8} className="field"
          aria-describedby={mode === "signup" ? "password-hint" : undefined} autoComplete={mode === "signup" ? "new-password" : "current-password"} />
        {mode === "signup" && <p id="password-hint" className="mt-1.5 text-[13px] text-ink-2">{labels.passwordHint}</p>}
      </div>
      <div aria-live="polite">
        {state?.error && <p role="alert" className="note note-bad">{state.error}</p>}
        {state?.info && <p className="note note-ok">{state.info}</p>}
      </div>
      <Button disabled={pending} aria-busy={pending} className="min-h-12 w-full">
        {pending ? <Spinner /> : null}{labels.submit}{!pending && <IconArrowRight size={18} aria-hidden="true" />}
      </Button>
    </form>
  );
}

// The country at sign-up, as two radios that look like the fields above them. Left out (undefined) until migration 0030.
type CountryChoice = { legend: string; fi: string; ch: string; initial: Country };

export function PharmacyForm({ next, labels, country }: { next?: string; labels: { name: string; city: string; namePh: string; cityPh: string; submit: string }; country?: CountryChoice }) {
  const [state, action, pending] = useActionState<S, FormData>(createPharmacy, undefined);
  return (
    <form action={action} className="flex flex-col gap-4">
      {next && <input type="hidden" name="next" value={next} />}
      <div>
        <label htmlFor="name" className="label">{labels.name}</label>
        <input id="name" name="name" required minLength={2} placeholder={labels.namePh} autoComplete="organization" className="field" />
      </div>
      <div>
        <label htmlFor="city" className="label">{labels.city}</label>
        <input id="city" name="city" placeholder={labels.cityPh} autoComplete="address-level2" className="field" />
      </div>
      {country && (
        <fieldset>
          <legend className="label">{country.legend}</legend>
          <div className="grid grid-cols-2 gap-2.5">
            {([["FI", country.fi], ["CH", country.ch]] as const).map(([v, text]) => (
              // The radio dot stays visible, so the choice does not rest on the ring's colour alone.
              <label key={v} className="field flex min-h-11 cursor-pointer items-center gap-2.5 has-[:checked]:bg-[var(--field-on)] has-[:checked]:font-semibold has-[:checked]:shadow-[inset_0_0_0_2px_var(--ice)] has-[:focus-visible]:shadow-[inset_0_0_0_2px_var(--focus)]">
                <input type="radio" name="country" value={v} defaultChecked={v === country.initial} />{text}
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div aria-live="polite">{state?.error && <p role="alert" className="note note-bad">{state.error}</p>}</div>
      <Button disabled={pending} aria-busy={pending} className="min-h-12 w-full">
        {pending ? <Spinner /> : null}{labels.submit}{!pending && <IconArrowRight size={18} aria-hidden="true" />}
      </Button>
    </form>
  );
}
