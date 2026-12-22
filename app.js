const app = document.getElementById("app"), C = window.KIRANA;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
let timer; const say = (t) => { const m = document.getElementById("msg"); m.textContent = t; clearTimeout(timer); timer = setTimeout(() => (m.textContent = ""), 6000); };
const must = (r) => { if (r.error) { say(r.error.message); throw r.error; } return r.data; };
const $ = (id) => document.getElementById(id), val = (id) => $(id).value.trim();
const on = (id, fn) => $(id) && ($(id).onclick = async (e) => { const b = e.currentTarget; b.disabled = true; try { await fn(); } catch (x) { console.error(x); say(x.message); } b.disabled = false; });
const field = (id, label, type = "text", v = "") => `<label>${label}<input id="${id}" type="${type}" value="${esc(v)}"></label>`;
const btn = (id, label, cls = "") => `<button id="${id}" class="${cls}">${label}</button>`;
let db, user, cfg, prefill = {};
const go = (h) => (location.hash === "#" + h ? render() : (location.hash = h));

function auth(recovery) {
  app.innerHTML = `<div class="auth"><img src="icon-512.png" alt="Maskot Kirana"><h1>Kirana Mail</h1>` + (recovery
    ? field("pw", "Sandi baru", "password") + btn("save", "Simpan sandi")
    : field("em", "Email pribadi", "email") + field("pw", "Sandi (minimal 8 huruf/angka)", "password") + btn("in", "Masuk") + btn("up", "Daftar", "alt") + btn("forgot", "Lupa sandi", "alt")) + `</div>`;
  const cred = () => ({ email: val("em"), password: $("pw").value });
  on("in", async () => must(await db.auth.signInWithPassword(cred())));
  on("up", async () => { if ($("pw").value.length < 8) return say("Sandi minimal 8 karakter");
    must(await db.auth.signUp({ ...cred(), options: { emailRedirectTo: location.origin } })); say("Cek email Anda untuk verifikasi"); });
  on("forgot", async () => { must(await db.auth.resetPasswordForEmail(val("em"), { redirectTo: location.origin })); say("Jika terdaftar, tautan reset akan dikirim"); });
  on("save", async () => { must(await db.auth.updateUser({ password: $("pw").value })); say("Sandi disimpan"); go("home"); });
}

const MENU = { home: "Beranda", compose: "Tulis", inbox: "Kotak Masuk", sent: "Terkirim", drafts: "Draft", starred: "Berbintang", archive: "Arsip", spam: "Spam", trash: "Sampah", all: "Semua", aliases: "Alamat Saya", settings: "Pengaturan" };
const aliases = async () => must(await db.from("email_aliases").select("*").is("deleted_at", null).order("created_at"));
const addressOf = (a) => `${a.local_part}@${cfg.domain ?? "(domain belum ada)"}`;

async function render() {
  if (!user) return auth();
  const [page, id] = (location.hash.slice(1) || "home").split("/");
  cfg = must(await db.from("admin_settings").select("*").single());
  app.innerHTML = `<nav>${Object.entries(MENU).map(([k, v]) => `<a href="#${k}" class="${k === page ? "on" : ""}">${v}</a>`).join("")}</nav><main id="view"></main>`;
  const view = $("view"), head = `<h1>${MENU[page] ?? "Pesan"}</h1>`;
  if (page === "home") {
    const count = async (f) => { const r = await f(db.from("emails").select("id", { count: "exact", head: true }).eq("direction", "in")); must(r); return r.count; };
    const [total, unread, al] = [await count((q) => q), await count((q) => q.eq("is_read", false).eq("folder", "inbox")), await aliases()];
    const recent = must(await db.from("emails").select("*").order("created_at", { ascending: false }).limit(5));
    const st = (x) => (cfg.domain_verified && x ? "Aktif" : "BELUM TERHUBUNG");
    view.innerHTML = head + `<p>Email masuk: <b>${total}</b><br>Belum dibaca: <b>${unread}</b><br>Alamat email: <b>${al.length}</b><br>Penerimaan: <b>${st(cfg.inbound_enabled)}</b><br>Pengiriman: <b>${st(cfg.outbound_enabled)}</b></p><h2>Aktivitas terbaru</h2>` + rows(recent);
  } else if (page === "compose") await compose(view, head);
  else if (page === "mail") await read(view, id);
  else if (page === "drafts") {
    const d = must(await db.from("drafts").select("*").order("updated_at", { ascending: false }));
    view.innerHTML = head + (d.map((x) => `<a class="row" href="#compose" data-id="${x.id}">${esc(x.subject || "(tanpa subjek)")}<br>${esc(x.to_list)}</a>`).join("") || "<p>Belum ada draft.</p>");
    view.querySelectorAll("a").forEach((a) => (a.onclick = () => { const x = d.find((y) => y.id === a.dataset.id); prefill = { draft: x.id, alias: x.alias_id, to: x.to_list, cc: x.cc_list, bcc: x.bcc_list, subject: x.subject, body: x.body }; }));
  } else if (page === "aliases") {
    const al = await aliases();
    view.innerHTML = head + (cfg.domain_verified ? "" : "<p><b>Domain BELUM TERHUBUNG.</b> Alamat belum bisa dipakai.</p>") +
      al.map((a) => `<div class="row">${esc(addressOf(a))} <div class="bar">${btn("del" + a.id, "Hapus alias", "alt")}</div></div>`).join("") +
      field("local", "Nama alamat baru") + field("dn", "Nama pengirim") + btn("add", "Buat alamat");
    al.forEach((a) => on("del" + a.id, async () => { if (!confirm(`Hapus ${addressOf(a)}?`)) return; must(await db.from("email_aliases").update({ deleted_at: new Date().toISOString() }).eq("id", a.id)); render(); }));
    on("add", async () => { const name = val("local").toLowerCase();
      if (!must(await db.rpc("alias_available", { name }))) return say("Nama sudah dipakai");
      must(await db.from("email_aliases").insert({ user_id: user.id, local_part: name, display_name: val("dn") })); render(); });
  } else if (page === "settings") {
    const p = must(await db.from("profiles").select("*").eq("id", user.id).single()), s = must(await db.from("user_settings").select("*").eq("user_id", user.id).single());
    view.innerHTML = head + `<p>${esc(user.email)}</p>` + field("name", "Nama", "text", p.full_name) + `<label>Tanda tangan<textarea id="sig">${esc(s.signature)}</textarea></label>` + btn("save", "Simpan profil") + field("pw", "Sandi baru", "password") + btn("chg", "Ganti sandi", "alt") + btn("out", "Keluar", "alt");
    on("save", async () => { must(await db.from("profiles").update({ full_name: val("name") }).eq("id", user.id)); must(await db.from("user_settings").update({ signature: $("sig").value }).eq("user_id", user.id)); say("Profil disimpan"); });
    on("chg", async () => { if ($("pw").value.length < 8) return say("Sandi minimal 8 karakter"); must(await db.auth.updateUser({ password: $("pw").value })); say("Sandi diganti"); });
    on("out", async () => must(await db.auth.signOut()));
  } else {
    let q = db.from("emails").select("*").order("created_at", { ascending: false }).limit(50);
    if (page === "starred") q = q.eq("is_starred", true); else if (page !== "all") q = q.eq("folder", page);
    view.innerHTML = head + rows(must(await q));
  }
}
const rows = (list) => list.map((m) => `<a class="row ${m.is_read ? "" : "unread"}" href="#mail/${m.id}">${m.is_starred ? "★ " : ""}${esc(m.direction === "in" ? m.from_name || m.from_address : "Dari saya: " + m.from_address)}<br>${esc(m.subject || "(tanpa subjek)")}<br><small>${new Date(m.created_at).toLocaleString("id-ID")}${m.status === "failed" ? ", GAGAL terkirim" : m.status === "sending" ? ", belum dikonfirmasi" : ""}</small></a>`).join("") || "<p>Belum ada email.</p>";

async function read(view, id) {
  const m = must(await db.from("emails").select("*, email_recipients(*), attachments(*)").eq("id", id).single());
  if (!m.is_read) must(await db.from("emails").update({ is_read: true }).eq("id", id));
  const who = (k) => m.email_recipients.filter((r) => r.kind === k).map((r) => r.address);
  view.innerHTML = `<h2>${esc(m.subject || "(tanpa subjek)")}</h2><p>${esc(m.from_name)}<br>${esc(m.from_address)}<br>Kepada: ${esc(who("to").join(", "))}<br>CC: ${esc(who("cc").join(", "))}<br>${new Date(m.created_at).toLocaleString("id-ID")}</p>
  <div class="bar">${btn("re", "Balas")}${btn("reall", "Balas semua", "alt")}${btn("fw", "Teruskan", "alt")}${btn("star", m.is_starred ? "Lepas bintang" : "Beri bintang", "alt")}${btn("arc", "Arsipkan", "alt")}${btn("spam", "Spam", "alt")}${btn("del", m.folder === "trash" ? "Hapus permanen" : "Hapus", "alt")}</div>
  <div id="body"></div>${m.attachments.map((a) => btn("f" + a.id, "Unduh " + esc(a.filename), "alt")).join("")}`;
  if (m.body_text || !m.body_html) { const pre = document.createElement("pre"); pre.textContent = m.body_text ?? ""; $("body").append(pre); }
  else { const f = document.createElement("iframe"); f.sandbox = ""; f.srcdoc = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">` + m.body_html; $("body").append(f); }
  const me = (await aliases()).map(addressOf), others = (l) => l.filter((a) => !me.includes(a));
  const quote = `\n\n--- ${m.from_address} menulis ---\n${m.body_text ?? ""}`;
  const reply = (all) => { const to = m.direction === "in" ? [m.from_address] : who("to");
    prefill = { alias: m.alias_id, to: [...new Set(all ? [...to, ...others(who("to"))] : to)].join(", "), cc: all ? others(who("cc")).join(", ") : "", subject: "Re: " + (m.subject ?? ""), body: quote }; go("compose"); };
  on("re", () => reply(false)); on("reall", () => reply(true));
  on("fw", () => { prefill = { subject: "Fwd: " + (m.subject ?? ""), body: quote }; if (m.attachments.length) say("Lampiran tidak ikut diteruskan"); go("compose"); });
  const move = async (patch) => { must(await db.from("emails").update(patch).eq("id", id)); go("inbox"); };
  on("star", async () => { must(await db.from("emails").update({ is_starred: !m.is_starred }).eq("id", id)); render(); });
  on("arc", () => move({ folder: "archive" })); on("spam", () => move({ folder: "spam" }));
  on("del", async () => { if (m.folder !== "trash") return move({ folder: "trash" }); if (!confirm("Hapus permanen?")) return; must(await db.from("emails").delete().eq("id", id)); go("trash"); });
  m.attachments.forEach((a) => on("f" + a.id, async () => { location.href = must(await db.storage.from("kirana-attachments").createSignedUrl(a.storage_path, 60, { download: a.filename })).signedUrl; }));
}

async function compose(view, head) {
  const al = await aliases(), p = prefill; prefill = {};
  const sig = must(await db.from("user_settings").select("signature").eq("user_id", user.id).single()).signature;
  view.innerHTML = head + (al.length ? "" : "<p>Buat alamat dulu di menu Alamat Saya.</p>") +
    `<label>Dari<select id="from">${al.map((a) => `<option value="${a.id}" ${a.id === p.alias ? "selected" : ""}>${esc(addressOf(a))}</option>`).join("")}</select></label>` +
    field("to", "Kepada (pisahkan dengan koma)", "text", p.to) + field("cc", "CC", "text", p.cc) + field("bcc", "BCC", "text", p.bcc) + field("sub", "Subjek", "text", p.subject) +
    `<label>Isi pesan<textarea id="text">${esc(p.draft ? p.body : (sig ? "\n\n" + sig : "") + (p.body ?? ""))}</textarea></label>` + btn("send", "Kirim") + btn("draft", "Simpan draft", "alt");
  let draft = p.draft;
  const split = (i) => val(i).split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  on("draft", async () => { const row = { alias_id: $("from").value || null, to_list: val("to"), cc_list: val("cc"), bcc_list: val("bcc"), subject: val("sub"), body: $("text").value, updated_at: new Date().toISOString() };
    draft = must(await (draft ? db.from("drafts").update(row).eq("id", draft) : db.from("drafts").insert(row)).select().single()).id; say("Draft disimpan"); });
  on("send", async () => {
    const { error } = await db.functions.invoke("send-email", { body: { alias_id: $("from").value, to: split("to"), cc: split("cc"), bcc: split("bcc"), subject: val("sub"), text: $("text").value } });
    if (error) return say((await error.context?.json?.().catch(() => null))?.error ?? "Tidak ada konfirmasi. Cek Terkirim sebelum mengulang.");
    if (draft) must(await db.from("drafts").delete().eq("id", draft));
    say("Diterima provider untuk dikirim"); go("sent");
  });
}

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js");
if (!C.url || !C.key) app.innerHTML = `<div class="auth"><h1>Kirana Mail</h1><p><b>BELUM TERHUBUNG.</b> Isi url dan key di config.js.</p></div>`;
else {
  db = supabase.createClient(C.url, C.key);
  let recovering = false;
  db.auth.onAuthStateChange((ev, session) => setTimeout(() => {
    const changed = user?.id !== session?.user.id; user = session?.user;
    if (ev === "PASSWORD_RECOVERY") { recovering = true; return auth(true); }
    if (ev === "SIGNED_OUT") { recovering = false; prefill = {}; }
    if (!recovering && (changed || ev === "INITIAL_SESSION")) render();
  }));
  addEventListener("hashchange", () => { recovering = false; render(); });
}
