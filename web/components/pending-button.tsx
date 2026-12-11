"use client";
import type { ReactNode } from "react";
import { useFormStatus } from "react-dom";
import { Button } from "@/components/ui";

// A button that shows it is working while its form's server action runs (live Keenable reads take seconds).
export function PendingButton({ children, pendingText, variant = "ghost", icon }: {
  children: ReactNode; pendingText: string; variant?: "primary" | "ghost"; icon?: ReactNode;
}) {
  const { pending } = useFormStatus();
  return (
    <Button variant={variant} disabled={pending} aria-busy={pending}>
      {pending ? <span className="size-3.5 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" aria-hidden="true" /> : icon}
      {pending ? pendingText : children}
    </Button>
  );
}

/** A submit button that locks while its form's action runs, so a second tap cannot send, spend or charge twice. Keeps its label. */
export function SubmitButton({ children, disabled, ...rest }: React.ComponentProps<typeof Button>) {
  const { pending } = useFormStatus();
  return (
    <Button {...rest} disabled={disabled || pending} aria-busy={pending || undefined}>
      {pending && <span className="size-3.5 shrink-0 rounded-full border-2 border-current border-r-transparent motion-safe:animate-spin" aria-hidden="true" />}
      {children}
    </Button>
  );
}
