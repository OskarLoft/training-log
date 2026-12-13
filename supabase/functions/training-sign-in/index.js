import { createClient } from "npm:@supabase/supabase-js@2.120.0";

const url = Deno.env.get("SUPABASE_URL");
const publishableKeys = Object.values(JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}"));
const adminKey = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}").default ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const allowedOrigins = new Set(["https://shrill-art-c66d.ophloft.workers.dev", "http://127.0.0.1:8091", "http://127.0.0.1:8092"]);
const clientOptions = { auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false } };

Deno.serve(async (request) => {
  const origin = request.headers.get("origin");
  const cors = allowedOrigins.has(origin) ? {
    "access-control-allow-origin": origin,
    "access-control-allow-methods": "POST, OPTIONS",
    "access-control-allow-headers": "apikey, content-type, authorization, x-client-info",
    "vary": "Origin",
  } : {};
  const reply = (data, status) => Response.json(data, { status, headers: { ...cors, "cache-control": "no-store" } });
  if (origin && !allowedOrigins.has(origin)) return reply({ code: "origin_denied" }, 403);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  if (request.method !== "POST") return reply({ code: "method_not_allowed" }, 405);
  const publicKey = request.headers.get("apikey");
  if (!url || !adminKey || !publishableKeys.length) return reply({ code: "login_unavailable" }, 503);
  if (!publishableKeys.includes(publicKey)) return reply({ code: "invalid_api_key" }, 401);

  try {
    const body = await request.text();
    if (body.length > 2048) return reply({ code: "invalid_credentials" }, 400);
    const { username, password } = JSON.parse(body);
    if (typeof username !== "string" || !/^[a-z0-9._-]{3,30}$/.test(username) ||
        typeof password !== "string" || !password || password.length > 256) {
      return reply({ code: "invalid_credentials" }, 400);
    }
    const admin = createClient(url, adminKey, clientOptions);
    const { data: email, error: lookupError } = await admin.rpc("training_email_for_username", { requested: username });
    if (lookupError) return reply({ code: "login_unavailable" }, 503);

    const auth = createClient(url, publicKey, clientOptions).auth;
    const { data, error } = await auth.signInWithPassword({ email: email ?? `${crypto.randomUUID()}@training-log.invalid`, password });
    if (error?.status === 429) return reply({ code: "too_many_attempts" }, 429);
    if (!email || error || !data.session) return reply({ code: "invalid_credentials" }, 401);
    return reply({ access_token: data.session.access_token, refresh_token: data.session.refresh_token }, 200);
  } catch {
    return reply({ code: "login_unavailable" }, 503);
  }
});
