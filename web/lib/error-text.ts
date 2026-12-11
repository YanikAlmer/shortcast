// The words of the error pages (app/app/error.tsx, app/global-error.tsx). An error boundary is a client component
// and gets no words from the server, so it imports this small file rather than all of lib/i18n.ts. i18n.ts carries
// it as `error`, so its tests check the four languages like every other block.
// Never the error's own text: it can carry a database or provider message.
import type { Lang } from "./i18n";

export type ErrorText = { title: string; lead: string; retry: string; shelf: string };

export const ERROR_TEXT: Record<Lang, ErrorText> = {
  en: {
    title: "This page could not be loaded",
    lead: "Something went wrong while loading it, for example the database did not answer in time.",
    retry: "Try again", shelf: "Back to the shelf",
  },
  fi: {
    title: "Sivua ei voitu ladata",
    lead: "Sivun lataamisessa tapahtui virhe, esimerkiksi tietokanta ei vastannut ajoissa.",
    retry: "Yritä uudelleen", shelf: "Takaisin hyllyyn",
  },
  sv: {
    title: "Sidan kunde inte laddas",
    lead: "Något gick fel när sidan laddades, till exempel svarade databasen inte i tid.",
    retry: "Försök igen", shelf: "Tillbaka till hyllan",
  },
  de: {
    title: "Diese Seite konnte nicht geladen werden",
    lead: "Beim Laden ist ein Fehler aufgetreten, zum Beispiel hat die Datenbank nicht rechtzeitig geantwortet.",
    retry: "Erneut versuchen", shelf: "Zurück zum Sortiment",
  },
};
