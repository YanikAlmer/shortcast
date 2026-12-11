import type { NextConfig } from "next";

// Every page is per-pharmacy and live, so we use the plain dynamic model (no Cache Components).
const nextConfig: NextConfig = {
  // Keep app pages in the browser's router cache, so moving between tabs doesn't wait for the server again.
  // dynamic: a page you visited; static: a tab prefetched in full by the top bar (Link prefetch). Saving anything
  // (router.refresh, or a server action that calls revalidatePath or refresh) still clears it. A server action that only
  // redirects does not: its target shows the cached copy for up to a minute (ARC-137), so such actions revalidate.
  // `next dev` refuses its scripts to any address but localhost, so a phone or laptop on the LAN or Tailscale gets the
  // server-rendered still page: no sky, flat pills, flat glass. List those hosts in DEV_ORIGINS (comma-separated, in
  // .env.local) to try the dev server from another device. No effect on `next start` or a deployment.
  allowedDevOrigins: process.env.DEV_ORIGINS?.split(",").map((s) => s.trim()).filter(Boolean),
  experimental: {
    staleTimes: { dynamic: 60, static: 120 },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // The CREEM test store already has a webhook endpoint at /api/webhooks/creem (set up earlier); serve it from our route.
  async rewrites() {
    return [{ source: "/api/webhooks/creem", destination: "/api/creem/webhook" }];
  },
};

export default nextConfig;
