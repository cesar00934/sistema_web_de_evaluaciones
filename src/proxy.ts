import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
export async function proxy(request: NextRequest) {
  if (
    !process.env.NEXT_PUBLIC_SUPABASE_URL ||
    !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  )
    return NextResponse.next();
  let response = NextResponse.next({ request });
  // Route handlers own session validation and can write refreshed cookies.
  // Keep the workspace gate here for client navigations with a reused layout.
  if (!request.nextUrl.pathname.startsWith("/sistema")) {
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  const db = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (values) => {
          values.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          values.forEach(({ name, value, options }) =>
            response.cookies.set(name, value, options),
          );
        },
      },
    },
  );
  // The session hint only skips a network call for signed-out requests.
  // Supabase validates the JWT for the RPC, which also checks revocation and expiry.
  const {
    data: { session },
  } = await db.auth.getSession();
  const active = session ? await db.rpc("account_is_active") : null;
  if (!active || active.error || active.data !== true) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    const redirect = NextResponse.redirect(url);
    response.cookies.getAll().forEach((c) => redirect.cookies.set(c));
    redirect.headers.set("Cache-Control", "private, no-store");
    return redirect;
  }
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
export const config = {
  matcher: ["/sistema/:path*", "/api/:path*", "/auth/:path*"],
};
