module.exports = async function handler(req, res) {
  try {
    if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
    const wpMod = await import('web-push'); const webpush = wpMod.default || wpMod;
    const pub = (process.env.VITE_VAPID_PUBLIC_KEY || '').trim();
    const priv = (process.env.VAPID_PRIVATE_KEY || '').trim();
    if (!pub || !priv) {
      return res.status(500).json({ error: 'Missing VAPID env vars on Vercel' });
    }
    webpush.setVapidDetails('mailto:sidenote@example.com', pub, priv);
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    const subscription = body.subscription;
    if (!subscription || !subscription.endpoint) {
      return res.status(400).json({ error: 'Missing subscription object' });
    }
    await webpush.sendNotification(
      subscription,
      JSON.stringify({
        title: 'SideNote \uD14C\uC2A4\uD2B8 \uC54C\uB9BC',
        body: '\uC544\uC774\uD3F0 \uD478\uC2DC \uC54C\uB9BC\uC774 \uC815\uC0C1 \uC5F0\uACB0\uB418\uC5C8\uC2B5\uB2C8\uB2E4!'
      })
    );
    return res.status(200).json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: String((err && (err.body || err.message)) || err) });
  }
};
