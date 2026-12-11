import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { loginHref } from "@/lib/next-path";

// Refreshes the Supabase session cookie and sends signed-out visitors of /app to the login page.
export async function proxy(request: NextRequest) {
  let response = NextResponse.next({ request });
  const supabase = createServerClient(process.env.SUPABASE_URL!, process.env.SUPABASE_PUBLISHABLE_KEY!, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  const { data } = await supabase.auth.getUser();
  if (!data.user && request.nextUrl.pathname.startsWith("/app")) {
    // The page asked for rides along as ?next=, so signing in lands there; its own query no longer leaks onto /login.
    return NextResponse.redirect(new URL(loginHref(request.nextUrl.pathname + request.nextUrl.search), request.url));
  }
  return response;
}

export const config = { matcher: ["/app/:path*", "/login"] };
