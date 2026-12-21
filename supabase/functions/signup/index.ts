// Creates an account that can sign in straight away (no confirmation email needed).
// The first account becomes the owner; after that, sign-ups only work while the owner has opened them.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  let body: { email?: unknown; password?: unknown };
  try {
    body = await req.json();
  } catch {
    return json({ error: "Bad request." }, 400);
  }
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = body.password;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return json({ error: "Enter a valid email address." }, 400);
  }
  if (typeof password !== "string" || password.length < 8 || password.length > 72) {
    return json({ error: "Use a password of 8 to 72 characters." }, 400);
  }

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const [settings, list] = await Promise.all([
    admin.from("app_settings").select("signups_open").eq("id", 1).maybeSingle(),
    admin.auth.admin.listUsers({ page: 1, perPage: 1 }),
  ]);
  if (list.error || settings.error) return json({ error: "The server could not check accounts. Try again." }, 500);
  if (list.data.users.length > 0 && !settings.data?.signups_open) {
    return json({ error: "Sign-ups are closed. The owner of this Link Atlas can open them in Settings → Account." }, 403);
  }

  const { error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) {
    const taken = /already|exists|registered/i.test(error.message);
    return json(
      { error: taken ? "An account with this email already exists. Sign in instead." : error.message },
      taken ? 409 : 400,
    );
  }
  return json({ ok: true });
});
