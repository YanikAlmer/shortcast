"use client";

import { useState } from "react";
import { IconTrash } from "@tabler/icons-react";
import { SubmitButton } from "@/components/pending-button";
import { removePatient } from "./patients-actions";

type Text = { remove: string; removeConfirm: string; removeYes: string; cancel: string };

// "Remove" next to one opted-in patient. Deleting a number cannot be undone, so it asks once before the form is sent.
export function RemovePatient({ vnr, optinId, label, t }: { vnr: string; optinId: number; label: string; t: Text }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirming(true)} aria-label={`${t.remove}: ${label}`}>
        <IconTrash size={15} aria-hidden="true" />{t.remove}
      </button>
    );
  }
  const textId = `remove-${optinId}`;
  return (
    <form action={removePatient} role="alertdialog" aria-labelledby={textId}
      className="grid w-full gap-2.5 rounded-[10px] p-3" style={{ boxShadow: "inset 0 0 0 1px var(--c-watch)" }}>
      <input type="hidden" name="vnr" value={vnr} />
      <input type="hidden" name="optin" value={optinId} />
      <p id={textId} className="text-sm font-semibold">{t.removeConfirm}</p>
      <div className="flex flex-wrap gap-2">
        <SubmitButton size="sm" autoFocus>{t.removeYes}</SubmitButton>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirming(false)}>{t.cancel}</button>
      </div>
    </form>
  );
}
