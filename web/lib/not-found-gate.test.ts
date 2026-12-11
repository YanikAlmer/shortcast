// ARC-138: an unknown pack or pharmacy answers HTTP 404. The gate throws Next's own not-found error (digest
// NEXT_HTTP_ERROR_FALLBACK;404), which sets the status as long as nothing has streamed; the layout and the call page
// call it before their loading.tsx or Suspense. The register lookup runs against the local stack when
// TEST_DATABASE_URL is set (never the team's project); without it that part is skipped.
import { beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
else process.env.DATABASE_URL ??= "postgres://unused@127.0.0.1:1/unused"; // the module connects lazily; nothing is queried

const notFoundDigest = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { digest?: string }).digest ?? String(e);
  }
  return null;
};

describe("the 404 gate", () => {
  let gate: typeof import("./not-found-gate");
  beforeAll(async () => {
    gate = await import("./not-found-gate");
  });

  it("throws Next's 404 for a missing thing and passes a found one through", () => {
    expect(notFoundDigest(() => gate.orNotFound(false))).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(notFoundDigest(() => gate.orNotFound(null))).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(gate.orNotFound({ id: "x" })).toEqual({ id: "x" });
  });

  it("knows a VNR and a pharmacy id by their shape", () => {
    expect(gate.isVnr("085987")).toBe(true);
    expect(gate.isVnr("abc")).toBe(false);
    expect(gate.isVnr("123456789")).toBe(false);
    expect(gate.isUuid("3f2b8c1e-0d4a-4b7e-9a51-2c6f0e8d9b13")).toBe(true);
    expect(gate.isUuid("not-a-uuid")).toBe(false);
  });

  it("answers false for a VNR of the wrong shape without asking the database", async () => {
    expect(await gate.packExists("abc")).toBe(false);
    expect(await gate.packExists("1; drop table pack_index")).toBe(false);
  });

  it.skipIf(!url)("looks the VNR up in the register: 999999 is unknown, a listed pack is found", async () => {
    const { sql } = await import("./sql");
    const [known] = await sql<{ vnr: string }[]>`select vnr from pack_index limit 1`;
    expect(known).toBeTruthy();
    expect(await gate.packExists(known.vnr)).toBe(true);
    expect(await gate.packExists("999999")).toBe(false);
  });
});
