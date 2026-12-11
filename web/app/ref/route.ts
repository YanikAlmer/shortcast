import { NextResponse, type NextRequest } from "next/server";
import { AFFILIATE_COOKIE, affiliateCode } from "@/lib/billing-options";

export function GET(request: NextRequest) {
  const code = affiliateCode(request.nextUrl.searchParams.get("code"));
  const response = NextResponse.redirect(new URL("/", request.url));
  if (code) {
    response.cookies.set(AFFILIATE_COOKIE, code, {
      httpOnly: true,
      secure: request.nextUrl.protocol === "https:",
      sameSite: "lax",
      path: "/",
      maxAge: 30 * 24 * 60 * 60,
    });
  }
  return response;
}
