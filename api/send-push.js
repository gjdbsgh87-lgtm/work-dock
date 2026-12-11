function getKstDateStr(offsetDays) {
  const now = new Date();
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  kst.setUTCDate(kst.getUTCDate() + (offsetDays || 0));
  const y = kst.getUTCFullYear();
  const m = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const d = String(kst.getUTCDate()).padStart(2, '0');
  return y + '-' + m + '-' + d;
}

function matchesDate(ev, targetStr) {
  if (ev.event_date === targetStr) return true;
  const rule = ev.repeat_rule || 'none';
  if (rule === 'none' || targetStr < ev.event_date) return false;
  const o = new Date(ev.event_date + 'T00:00:00Z');
  const t = new Date(targetStr + 'T00:00:00Z');
  if (rule === 'weekly') return o.getUTCDay() === t.getUTCDay();
  if (rule === 'monthly') return o.getUTCDate() === t.getUTCDate();
  if (rule === 'yearly') return o.getUTCMonth() === t.getUTCMonth() && o.getUTCDate() === t.getUTCDate();
  return false;
}

module.exports = async function handler(req, res) {
  try {
    const wpMod = await import('web-push'); const webpush = wpMod.default || wpMod;
    const { createClient } = require('@supabase/supabase-js');
    const slot = req.query && req.query.slot === 'pm' ? 'pm' : 'am';
    const pub = (process.env.VITE_VAPID_PUBLIC_KEY || '').trim();
    const priv = (process.env.VAPID_PRIVATE_KEY || '').trim();
    const supaUrl = (process.env.VITE_SUPABASE_URL || '').trim();
    const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

    if (!pub || !priv || !supaUrl || !serviceKey) {
      return res.status(500).json({ error: 'Missing env vars' });
    }

    webpush.setVapidDetails('mailto:sidenote@example.com', pub, priv);
    const supabase = createClient(supaUrl, serviceKey);

    const [evRes, subRes] = await Promise.all([
      supabase.from('calendar_events').select('id, user_id, event_date, title, repeat_rule, alert_days, alert_slot, done').eq('done', false),
      supabase.from('push_subscriptions').select('id, user_id, endpoint, p256dh, auth')
    ]);

    const events = evRes.data || [];
    const subs = subRes.data || [];
    const subsByUser = new Map();
    for (const s of subs) {
      if (!subsByUser.has(s.user_id)) subsByUser.set(s.user_id, []);
      subsByUser.get(s.user_id).push(s);
    }

    const offsets = [7, 3, 1];
    const dateByOffset = {};
    for (const o of offsets) dateByOffset[o] = getKstDateStr(o);

    let sent = 0;
    for (const ev of events) {
      const days = Array.isArray(ev.alert_days) ? ev.alert_days : [];
      const evSlot = ev.alert_slot || 'am';
      if (evSlot !== 'both' && evSlot !== slot) continue;
      const userSubs = subsByUser.get(ev.user_id) || [];
      if (userSubs.length === 0) continue;

      for (const offset of offsets) {
        if (!days.includes(offset)) continue;
        const targetStr = dateByOffset[offset];
        if (!matchesDate(ev, targetStr)) continue;

        const label = offset === 1 ? '\uB0B4\uC77C' : offset + '\uC77C \uD6C4';
        const payload = JSON.stringify({
          title: 'SideNote \uC77C\uC815 \uC54C\uB9BC (' + label + ')',
          body: targetStr + ' - ' + ev.title
        });

        for (const s of userSubs) {
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
            sent++;
          } catch (err) {
            if (err && (err.statusCode === 410 || err.statusCode === 404)) {
              await supabase.from('push_subscriptions').delete().eq('id', s.id);
            }
          }
        }
      }
    }
    return res.status(200).json({ ok: true, slot, sent });
  } catch (err) {
    return res.status(500).json({ error: String((err && err.message) || err) });
  }
};
