// Supabase Edge Function (Deno): sends due Web Push reminders to the user's registered iPhone/web devices.
// Runs with the SERVICE ROLE key, which exists only as a server-side secret of this function — never in an app.
// Scheduled every minute with pg_cron + pg_net (see docs/CLOUD-SETUP.md).
// NOT TESTED against a live Supabase project in the build environment — verify with the steps in the setup guide.
import { createClient } from 'npm:@supabase/supabase-js@2';
import webpush from 'npm:web-push@3.6.7';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const VAPID_PUBLIC = Deno.env.get('VAPID_PUBLIC_KEY')!;
const VAPID_PRIVATE = Deno.env.get('VAPID_PRIVATE_KEY')!;
const VAPID_SUBJECT = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@example.invalid';
const CRON_SECRET = Deno.env.get('CRON_SECRET') ?? '';

webpush.setVapidDetails(VAPID_SUBJECT, VAPID_PUBLIC, VAPID_PRIVATE);

Deno.serve(async (req) => {
  if (!CRON_SECRET || req.headers.get('x-cron-secret') !== CRON_SECRET) return new Response('forbidden', { status: 403 });
  const db = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { persistSession: false } });
  const { data: due, error } = await db.from('push_reminders').select('*').is('sent_at', null).lte('fire_at', new Date().toISOString()).gte('fire_at', new Date(Date.now() - 6 * 3600e3).toISOString()).limit(200);
  if (error) return new Response(error.message, { status: 500 });
  let sent = 0;
  for (const r of due ?? []) {
    // Mark first (idempotent): a reminder is attempted at most once even if two runs overlap.
    const { data: claimed } = await db.from('push_reminders').update({ sent_at: new Date().toISOString() }).eq('user_id', r.user_id).eq('key', r.key).is('sent_at', null).select('key');
    if (!claimed?.length) continue;
    const { data: devices } = await db.from('devices').select('device_id,push_endpoint,push_p256dh,push_auth').eq('user_id', r.user_id).eq('receives_reminders', true).not('push_endpoint', 'is', null);
    for (const d of devices ?? []) {
      try {
        await webpush.sendNotification({ endpoint: d.push_endpoint, keys: { p256dh: d.push_p256dh, auth: d.push_auth } }, JSON.stringify({ title: r.title, body: r.body, url: r.url, tag: r.key }), { TTL: 3600, urgency: 'high' });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await db.from('devices').update({ push_endpoint: null }).eq('user_id', r.user_id).eq('device_id', d.device_id);
      }
    }
  }
  return new Response(JSON.stringify({ due: due?.length ?? 0, sent }), { headers: { 'content-type': 'application/json' } });
});
