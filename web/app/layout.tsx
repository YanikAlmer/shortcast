import type { Metadata, Viewport } from "next";
import { Big_Shoulders, IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";
import { THEME_SCRIPT } from "@/components/theme";
import "./globals.css";

// IBM Plex Sans for everything that is read: plain zeros in doses ("100 mg"), clinical without being cold.
const plex = IBM_Plex_Sans({ variable: "--font-body", subsets: ["latin", "latin-ext"], weight: ["400", "500", "600", "700"] });
// Big Shoulders: the condensed capitals of page titles and big figures. Never used for labels, buttons or table text.
// next/font has no fallback metrics for it, so globals.css defines a width-matched stand-in ("Shoulders Fallback").
const shoulders = Big_Shoulders({ variable: "--font-disp", subsets: ["latin", "latin-ext"], weight: ["700", "800"], adjustFontFallback: false });
// IBM Plex Mono: the small instrument labels (dates, sources, units).
const mono = IBM_Plex_Mono({ variable: "--font-code", subsets: ["latin", "latin-ext"], weight: ["400", "500"] });

export const metadata: Metadata = {
  title: { default: "Shortcast: know which medicines run short, before they do", template: "%s · Shortcast" },
  description: "For Finnish pharmacies: which medicines are heading for a shortage, when a short one is really back, and what you may give instead.",
};

export const viewport: Viewport = { themeColor: "#050a1c", colorScheme: "dark" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`dark ${plex.variable} ${shoulders.variable} ${mono.variable} h-full antialiased`}>
      {/* The app's stored theme, set before the first paint. Here and not in the app layout: a script rendered
          inside a component that React can render on the client makes React log an error on every app page. */}
      <head><script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} /></head>
      <body className="flex min-h-full flex-col font-sans">{children}</body>
    </html>
  );
}
