# Kirana Mail, Tahap 1
1. Buat proyek Supabase **baru** agar proyek lama aman.
2. SQL Editor: tempel `1-database.sql`, Run.
3. Authentication: aktifkan konfirmasi email.
4. Edge Functions > buat lewat editor: `send-email` (isi file 2) dan `inbound-email` (isi file 3). Pada `inbound-email`, **matikan Verify JWT**.
5. Di resend.com: tambahkan domain yang SUDAH Anda beli (disarankan subdomain, mis. mail.domainanda), aktifkan Sending dan Receiving.
6. Di pengelola DNS domain, salin persis record MX, SPF, DKIM dari Resend. Tambahkan DMARC: TXT `_dmarc`, nilai `v=DMARC1; p=none`.
7. Resend > Webhooks: URL `https://<ref>.supabase.co/functions/v1/inbound-email`, event `email.received`.
8. Isi Secrets sesuai `.env.example` (APP_URL = alamat aplikasi nanti di Vercel, tanpa garis miring di akhir).
9. Setelah domain berstatus Verified, jalankan:
   `update admin_settings set domain='DOMAIN_ANDA', domain_verified=true, inbound_enabled=true, outbound_enabled=true;`
10. Jadikan diri admin (setelah membuat akun):
    `update profiles set is_admin=true where id=(select id from auth.users where email='EMAIL_ANDA');`

## Uji terima
Buat alias (SQL, ganti email): `insert into email_aliases(user_id,local_part) select id,'udin' from auth.users where email='EMAIL_ANDA';`
Kirim dari Gmail ke udin@DOMAIN_ANDA, lalu cek tabel `emails`. Uji kirim dilakukan dari aplikasi di Tahap 2.

## Tahap 2: memasang aplikasi (bisa dari HP)
1. Isi `web/config.js` dengan Project URL dan anon/publishable key.
2. Unggah **isi folder web** ke repositori GitHub baru, lalu di vercel.com pilih Add New > Project, impor, Framework "Other", Deploy.
3. Supabase > Authentication > URL Configuration: Site URL dan Redirect URL = alamat Vercel.
4. Supabase > Authentication > SMTP: pakai SMTP sendiri (Resend: host `smtp.resend.com`, port 465, user `resend`, sandi = API key). SMTP bawaan sangat terbatas.
5. Secret `APP_URL` = alamat Vercel.
6. Buka di Chrome Android > menu > "Instal aplikasi".

Uji kirim: buat alamat, kirim ke Gmail Anda, pastikan tiba. Balas dari Gmail, pastikan muncul di Kotak Masuk.
