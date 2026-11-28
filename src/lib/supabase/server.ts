import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
export function configured() {
  return (
    !!process.env.NEXT_PUBLIC_SUPABASE_URL &&
    !!process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
  );
}
export async function serverClient() {
  const jar = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll: () => jar.getAll(),
        setAll: (values) => {
          try {
            values.forEach(({ name, value, options }) =>
              jar.set(name, value, options),
            );
          } catch {
            /* Proxy handles refresh in Server Components. */
          }
        },
      },
    },
  );
}
export async function authenticated(client?: Awaited<ReturnType<typeof serverClient>>) {
  const db = client ?? await serverClient();
  const [
    {
      data: { user },
      error,
    },
    { data: active, error: accessError },
  ] = await Promise.all([db.auth.getUser(), db.rpc("account_is_active")]);
  if (error || !user) throw Error("Sesión requerida");
  if (accessError || !active)
    throw Error("Esta cuenta no tiene acceso al sistema");
  return { db, user };
}
