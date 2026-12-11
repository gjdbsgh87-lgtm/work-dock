export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (req.method === 'OPTIONS') return res.status(200).end();

  try {
    const upstream = await fetch('https://haram-store-dashboard.vercel.app/merchants.json', {
      headers: { 'User-Agent': 'SideNoteHaramSync/5.5.1' }
    });
    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: 'upstream_failed', status: upstream.status });
    }
    const data = await upstream.json();
    res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
    return res.status(200).json(data);
  } catch (err) {
    return res.status(502).json({ error: String(err?.message || err) });
  }
}
