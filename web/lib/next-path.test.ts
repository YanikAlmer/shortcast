import { describe, expect, it } from "vitest";
import { loginHref, onboardingHref, safeNext } from "./next-path";

describe("safeNext", () => {
  it.each([
    "/app",
    "/app/",
    "/app/pack/384498",
    "/app/order?view=late",
    "/app?tab=1",
    "/app/find?q=burana%20200",
  ])("keeps the app path %s", (p) => expect(safeNext(p)).toBe(p));

  it.each([
    ["protocol-relative", "//evil.example"],
    ["backslash host", "/\\evil.example"],
    ["backslash inside the app path", "/app/\\evil.example"],
    ["backslash host after /app", "/app\\\\evil.example"],
    ["absolute URL", "https://evil.example"],
    ["absolute URL with an /app path", "https://evil.example/app"],
    ["scheme", "javascript:alert(1)"],
    ["dot segments", "/app/../../x"],
    ["one dot segment", "/app/./x/../../login"],
    ["encoded dot segments", "/app/%2e%2e/%2e%2e/x"],
    ["prefix only", "/application"],
    ["encoded slashes", "/app%2F..%2F.."],
    ["double slash after /app", "/app//evil.example"],
    ["encoded double slash", "/app/%2F%2Fevil.example"],
    ["double-encoded double slash", "/app/%252F%252Fevil.example"],
    ["encoded backslash", "/app/%5Cevil.example"],
    ["a login link", "/login?next=/app"],
    ["a login link that points out", "/login?next=//evil.example"],
    ["relative path", "app/pack/1"],
    ["empty", ""],
    ["newline", "/app\n/x"],
    ["tab", "/app/\tx"],
    ["encoded newline", "/app/%0Ax"],
    ["broken escape", "/app/%E0%A4%A"],
    ["too long", "/app/" + "a".repeat(3000)],
  ])("falls back to /app for %s", (_, p) => expect(safeNext(p)).toBe("/app"));

  it("falls back to /app for values that are not a string", () => {
    expect(safeNext(undefined)).toBe("/app");
    expect(safeNext(null)).toBe("/app");
    expect(safeNext(["/app/order"])).toBe("/app");
  });
});

describe("loginHref", () => {
  it("carries the page in ?next=", () => {
    expect(loginHref("/app/order?view=late")).toBe("/login?next=%2Fapp%2Forder%3Fview%3Dlate");
  });
  it("drops next when it would only lead to /app or is not an app path", () => {
    expect(loginHref("/app")).toBe("/login");
    expect(loginHref("//evil.example")).toBe("/login");
  });
  it("keeps next on the sign-up link", () => {
    expect(loginHref("/app/pack/384498", "signup")).toBe("/login?mode=signup&next=%2Fapp%2Fpack%2F384498");
    expect(loginHref("/app", "signup")).toBe("/login?mode=signup");
  });
});

describe("onboardingHref (the sign-up confirmation link, ARC-134)", () => {
  it("carries a page inside the app as next", () => {
    expect(onboardingHref("/app/pack/384498")).toBe("/onboarding?next=%2Fapp%2Fpack%2F384498");
    expect(onboardingHref("/app/order?view=late&x=1")).toBe("/onboarding?next=%2Fapp%2Forder%3Fview%3Dlate%26x%3D1");
    expect(new URLSearchParams(onboardingHref("/app/find?q=burana%20200").split("?")[1]).get("next")).toBe("/app/find?q=burana%20200");
  });

  it("is plain /onboarding when there is no next or it would only lead to /app", () => {
    for (const next of ["/app", "", undefined, null, 7]) expect(onboardingHref(next)).toBe("/onboarding");
  });

  it.each([
    "//evil.example", "https://evil.example/app", "/\\evil.example", "/app/../../x", "/app//evil.example", "/login?next=//evil.example",
    "javascript:alert(1)", "/app/%2F%2Fevil.example", "/onboarding?next=//evil.example",
  ])("drops %s: the link never leaves the app", (next) => expect(onboardingHref(next)).toBe("/onboarding"));
});
