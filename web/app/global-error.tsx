"use client";
import "./globals.css";
import { ErrorView, useErrorLang } from "@/components/error-view";

// A failure in a layout, the app shell's included (it reads the pharmacy, its plan and its shelf). This replaces the
// root layout, so it brings its own document and styles.
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  const lang = useErrorLang();
  return (
    <html lang={lang} className="dark h-full antialiased">
      <body className="flex min-h-full flex-col font-sans">
        <title>Shortcast</title>
        <main id="main" className="flex flex-1 flex-col justify-center px-4 py-10">
          <ErrorView lang={lang} retry={retry} />
        </main>
      </body>
    </html>
  );
}
