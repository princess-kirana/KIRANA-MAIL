import { createClient } from "npm:@supabase/supabase-js@2";
const env = (k: string) => Deno.env.get(k)!;
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
const cors = { "Access-Control-Allow-Origin": env("APP_URL"), "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info" };
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: cors });
const EMAIL = /^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]+$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply(405, { error: "Metode salah" });
  const token = req.headers.get("Authorization")?.replace("Bearer ", "") ?? "";
  const { data: { user } } = await db.auth.getUser(token);
  if (!user?.email_confirmed_at) return reply(401, { error: "Login dan verifikasi email dahulu" });
  const { data: p } = await db.from("profiles").select("is_disabled").eq("id", user.id).single();
  if (!p || p.is_disabled) return reply(403, { error: "Akun nonaktif" });
  const { data: cfg } = await db.from("admin_settings").select("*").single();
  if (!cfg?.domain || !cfg.domain_verified || !cfg.outbound_enabled) return reply(503, { error: "Email keluar BELUM TERHUBUNG" });

  const b = await req.json().catch(() => null);
  const list = (v: unknown) => Array.isArray(v) ? v.map((x) => String(x).trim()) : [];
  const to = list(b?.to), cc = list(b?.cc), bcc = list(b?.bcc), all = [...to, ...cc, ...bcc];
  const subject = String(b?.subject ?? "").replace(/[\r\n]/g, " "), text = String(b?.text ?? "");
  if (!to.length || all.length > 50 || !all.every((a) => EMAIL.test(a)) || !text || text.length > 200000 || subject.length > 300)
    return reply(400, { error: "Periksa penerima, subjek, dan isi pesan" });
  const { data: alias } = await db.from("email_aliases").select("*").eq("id", b.alias_id).eq("user_id", user.id).is("deleted_at", null).maybeSingle();
  if (!alias) return reply(403, { error: "Alamat pengirim bukan milik Anda" });

  const from = `${alias.local_part}@${cfg.domain}`;
  const name = String(alias.display_name ?? "").replace(/[<>"\r\n,]/g, "");
  const { data: mail, error } = await db.from("emails").insert({ user_id: user.id, alias_id: alias.id, direction: "out", folder: "sent",
    from_address: from, from_name: name, subject, body_text: text, status: "sending", is_read: true }).select().single();
  if (error) return reply(500, { error: "Gagal menyimpan" });
  const fail = async (status: number, msg: string) => {
    await db.from("emails").update({ status: "failed" }).eq("id", mail.id);
    await db.from("email_events").insert({ user_id: user.id, email_id: mail.id, event: "send_failed", detail: msg });
    return reply(status, { error: msg });
  };
  const { count } = await db.from("emails").select("id", { count: "exact", head: true }).eq("user_id", user.id).eq("direction", "out")
    .gt("created_at", new Date(Date.now() - 3600000).toISOString());
  if ((count ?? 0) > cfg.send_limit_hour) return fail(429, "Batas kirim per jam tercapai");
  await db.from("email_recipients").insert(Object.entries({ to, cc, bcc }).flatMap(([kind, v]) => v.map((address) => ({ email_id: mail.id, kind, address }))));

  // Adapter provider: ganti blok ini bila pindah dari Resend.
  const res = await fetch("https://api.resend.com/emails", { method: "POST",
    headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: name ? `${name} <${from}>` : from, to, cc, bcc, subject, text }) }).catch(() => null);
  const out = await res?.json().catch(() => null);
  if (!res?.ok || !out?.id) return fail(502, out?.message ?? "Provider tidak mengonfirmasi");
  await db.from("emails").update({ status: "sent", provider_id: out.id }).eq("id", mail.id);
  return reply(200, { id: mail.id, note: "Diterima provider untuk dikirim" });
});
