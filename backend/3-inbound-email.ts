import { createClient } from "npm:@supabase/supabase-js@2";
const env = (k: string) => Deno.env.get(k)!;
const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"));
const b64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function verified(req: Request, raw: string) {
  const id = req.headers.get("svix-id"), ts = req.headers.get("svix-timestamp"), sig = req.headers.get("svix-signature");
  if (!id || !ts || !sig || !(Math.abs(Date.now() / 1000 - Number(ts)) < 300)) return false;
  const key = await crypto.subtle.importKey("raw", b64(env("RESEND_WEBHOOK_SECRET").replace("whsec_", "")), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  const data = new TextEncoder().encode(`${id}.${ts}.${raw}`);
  for (const s of sig.split(" ")) {
    const v = s.split(",")[1];
    if (v && await crypto.subtle.verify("HMAC", key, b64(v), data)) return true;
  }
  return false;
}
async function api(path: string) {
  const r = await fetch(`https://api.resend.com/emails/receiving/${path}`, { headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}` } });
  if (!r.ok) throw new Error(`Provider ${r.status}`);
  return r.json();
}
const ok = <T>(r: { data: T; error: unknown }) => { if (r.error) throw r.error; return r.data; };

Deno.serve(async (req) => {
  const raw = await req.text();
  if (req.method !== "POST" || !(await verified(req, raw).catch(() => false))) return new Response("Ditolak", { status: 401 });
  const event = JSON.parse(raw);
  if (event.type !== "email.received") return new Response("Diabaikan");
  try {
    const cfg = ok(await db.from("admin_settings").select("*").single());
    if (!cfg.inbound_enabled || !cfg.domain_verified) return new Response("Belum aktif", { status: 503 });
    const m = await api(event.data.email_id);
    const addr = (v: string) => (v.match(/<([^>]+)>/)?.[1] ?? v).trim().toLowerCase();
    const groups = { to: (m.to ?? []).map(addr), cc: (m.cc ?? []).map(addr), bcc: (m.bcc ?? []).map(addr) };
    const suffix = "@" + cfg.domain.toLowerCase();
    const names = Object.values(groups).flat().filter((a: string) => a.endsWith(suffix)).map((a: string) => a.slice(0, -suffix.length));
    const aliases = ok(await db.from("email_aliases").select("*").in("local_part", names).is("deleted_at", null)) ?? [];
    for (const al of new Map(aliases.map((a) => [a.user_id, a])).values()) {
      const found = ok(await db.from("emails").select("id").match({ user_id: al.user_id, direction: "in", provider_id: event.data.email_id }).maybeSingle());
      const mail = found ?? ok(await db.from("emails").insert({ user_id: al.user_id, alias_id: al.id, direction: "in", status: "received",
        from_address: addr(m.from), from_name: m.headers?.from ?? m.from, subject: m.subject, body_text: m.text, body_html: m.html,
        message_id: m.message_id, provider_id: event.data.email_id }).select("id").single())!;
      ok(await db.from("email_recipients").delete().eq("email_id", mail.id));
      const own = `${al.local_part}${suffix}`;
      ok(await db.from("email_recipients").insert(Object.entries(groups).flatMap(([kind, v]) =>
        (v as string[]).filter((a) => kind !== "bcc" || a === own).map((address) => ({ email_id: mail.id, kind, address })))));
      const list = await api(`${event.data.email_id}/attachments`);
      for (const f of list.data ?? []) {
        if (f.size > cfg.max_attachment_bytes) {
          await db.from("email_events").insert({ user_id: al.user_id, email_id: mail.id, event: "attachment_too_large", detail: f.filename });
          continue;
        }
        const file = await fetch(f.download_url);
        if (!file.ok) throw new Error("Unduh lampiran gagal");
        const path = `${al.user_id}/${mail.id}/${f.id}`;
        ok(await db.storage.from("kirana-attachments").upload(path, await file.arrayBuffer(), { upsert: true, contentType: "application/octet-stream" }));
        ok(await db.from("attachments").upsert({ email_id: mail.id, filename: f.filename ?? "lampiran", mime: f.content_type, size: f.size, storage_path: path }, { onConflict: "storage_path" }));
      }
    }
    return new Response("OK");
  } catch (e) {
    console.error(e);
    return new Response("Coba lagi", { status: 500 }); // provider akan mengirim ulang
  }
});
