"use client";

import { ConversationProvider, useConversation } from "@elevenlabs/react";
import { IconChevronRight, IconPhone, IconPhoneOff } from "@tabler/icons-react";
import { useRef, useState } from "react";
import { Pilvi } from "@/components/mascot";
import type { CommsText } from "@/lib/comms/ui-text";

type Text = CommsText["call"];

export function WebCall({ pharmacyId, t }: { pharmacyId: string; t: Text }) {
  return (
    <ConversationProvider>
      <CallControls pharmacyId={pharmacyId} t={t} />
    </ConversationProvider>
  );
}

/** Tells the server a call it opened never connected, so the try does not count toward the 10-minute limit (ARC-133). */
function release(callRef: string) {
  void fetch("/api/voice/web-call", {
    method: "DELETE",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ call_ref: callRef }),
    keepalive: true,
  }).catch(() => {});
}

function CallControls({ pharmacyId, t }: { pharmacyId: string; t: Text }) {
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  // The call the server opened and that has not connected yet.
  const waiting = useRef<string | null>(null);
  const giveUp = () => {
    if (waiting.current) release(waiting.current);
    waiting.current = null;
  };
  const conversation = useConversation({
    onConnect: () => {
      waiting.current = null;
    },
    onDisconnect: giveUp,
    onError: (message) => {
      giveUp();
      setError(message);
    },
  });
  const live = conversation.status === "connected" || conversation.status === "connecting";

  async function start() {
    setError(null);
    setStarting(true);
    try {
      await navigator.mediaDevices.getUserMedia({ audio: true });
      const res = await fetch("/api/voice/web-call", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pharmacy_id: pharmacyId, phone: phone.trim() || undefined }),
      });
      // The body may be empty or not JSON when the server or a proxy fails: then the page's own sentence.
      const session = (await res.json().catch(() => ({}))) as { token?: string; dynamicVariables?: Record<string, string>; error?: string };
      if (!res.ok || !session.token) throw new Error(typeof session.error === "string" && session.error ? session.error : t.failed);
      waiting.current = session.dynamicVariables?.call_ref ?? null;
      try {
        conversation.startSession({ conversationToken: session.token, connectionType: "webrtc", dynamicVariables: session.dynamicVariables });
      } catch (startError) {
        giveUp();
        throw startError;
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : t.failed);
    } finally {
      setStarting(false);
    }
  }

  const connected = conversation.status === "connected";
  const state = connected ? (conversation.isSpeaking ? t.talking : t.listening) : live || starting ? t.connecting : t.tapToStart;
  // One round button, the way a phone shows a call: pale to start, coral to hang up.
  const round = "mx-auto flex size-28 cursor-pointer items-center justify-center rounded-full transition-transform duration-150 active:scale-95 disabled:cursor-progress";
  return (
    <div className="mt-6 flex flex-col items-center">
      <div className="relative">
        {live ? (
          <button type="button" onClick={() => conversation.endSession()} aria-label={t.end}
            className={`${round} bg-[#ff8f82] text-[#2a0a06] hover:bg-[#ffa398] ${connected ? "alive motion-safe:animate-[pulse-ring_1.6s_ease-out_infinite]" : ""}`}>
            <IconPhoneOff size={44} aria-hidden="true" />
          </button>
        ) : (
          <button type="button" onClick={start} disabled={starting} aria-busy={starting} aria-label={t.start}
            className={`${round} bg-paper text-paper-ink hover:bg-white`}>
            {starting
              ? <span className="size-9 rounded-full border-[3px] border-current border-r-transparent motion-safe:animate-spin" aria-hidden="true" />
              : <IconPhone size={44} aria-hidden="true" />}
          </button>
        )}
        <span className="pointer-events-none absolute -top-5 -right-9">
          <Pilvi size={56} mood={connected && conversation.isSpeaking ? "watch" : "calm"} alive={connected} />
        </span>
      </div>
      <p className="mt-4 text-[17px] font-semibold" aria-live="polite">{live ? state : t.start}</p>
      {!live && <p className="mt-0.5 text-sm text-ink-2">{state}</p>}
      {error && <p role="alert" className="note note-bad mt-4 w-full text-left">{error}</p>}
      <details className="group mt-5 w-full text-left">
        <summary className="link inline-flex min-h-11 items-center gap-1.5 text-sm">
          <IconChevronRight size={15} aria-hidden="true" className="transition-transform duration-150 group-open:rotate-90" />
          {t.callback}
        </summary>
        <div className="pt-1 pb-1">
          <label htmlFor="callback" className="label">{t.phone}</label>
          <input id="callback" type="tel" inputMode="tel" autoComplete="tel" placeholder="+358 40 123 4567" value={phone} disabled={live}
            onChange={(e) => setPhone(e.target.value)} className="field disabled:opacity-60" />
        </div>
      </details>
    </div>
  );
}
