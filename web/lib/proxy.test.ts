import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The Supabase client is replaced: the test decides whether someone is signed in.
const session = vi.hoisted(() => ({ user: null as { id: string } | null }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: () => ({ auth: { getUser: async () => ({ data: { user: session.user } }) } }),
}));

const { proxy } = await import("@/proxy");

const visit = (path: string) => proxy(new NextRequest(new URL(path, "https://shortcast.test")));

describe("proxy", () => {
  beforeEach(() => { session.user = null; });

  it("sends a signed-out visitor to /login with the page as ?next=", async () => {
    const res = await visit("/app/pack/384498");
    expect(res.status).toBe(307);
    const to = new URL(res.headers.get("location")!);
    expect(to.origin).toBe("https://shortcast.test");
    expect(to.pathname).toBe("/login");
    expect(to.searchParams.get("next")).toBe("/app/pack/384498");
  });

  it("keeps the query inside next instead of leaking it onto /login", async () => {
    const to = new URL((await visit("/app/order?view=late")).headers.get("location")!);
    expect(to.pathname).toBe("/login");
    expect([...to.searchParams.keys()]).toEqual(["next"]);
    expect(to.searchParams.get("next")).toBe("/app/order?view=late");
  });

  it("sends a visitor of /app to the plain login page", async () => {
    const to = new URL((await visit("/app")).headers.get("location")!);
    expect(to.pathname + to.search).toBe("/login");
  });

  it("does not carry an app path that safeNext refuses", async () => {
    const to = new URL((await visit("/app/%5Cevil.example")).headers.get("location")!);
    expect(to.pathname + to.search).toBe("/login");
  });

  it("lets a signed-in visitor through", async () => {
    session.user = { id: "u1" };
    const res = await visit("/app/pack/384498");
    expect(res.headers.get("location")).toBeNull();
  });

  it("does not redirect the login page itself", async () => {
    const res = await visit("/login?next=/app/order");
    expect(res.headers.get("location")).toBeNull();
  });
});
