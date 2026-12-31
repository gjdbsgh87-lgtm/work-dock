function extractSectionLatLngs(section, fallbackFrom, fallbackTo) {
  const coords = [];
  const roads = Array.isArray(section && section.roads) ? section.roads : [];
  for (const road of roads) {
    const v = Array.isArray(road && road.vertexes) ? road.vertexes : [];
    for (let i = 0; i + 1 < v.length; i += 2) {
      const lng = Number(v[i]);
      const lat = Number(v[i + 1]);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const prev = coords[coords.length - 1];
      if (!prev || prev[0] !== lat || prev[1] !== lng) {
        coords.push([lat, lng]);
      }
    }
  }
  if (coords.length >= 2) return coords;
  return [
    [fallbackFrom.lat, fallbackFrom.lng],
    [fallbackTo.lat, fallbackTo.lng]
  ];
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-kakao-key');
  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, reason: 'method_not_allowed' });

  const kakaoKey = (process.env.KAKAO_REST_API_KEY || req.headers['x-kakao-key'] || '').trim();
  if (!kakaoKey) {
    return res.status(200).json({ ok: false, reason: 'no_kakao_key' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = {}; }
  }
  const rawPoints = Array.isArray(body && body.points) ? body.points : [];
  const points = rawPoints
    .map((p) => ({
      lat: Number(p && p.lat),
      lng: Number(p && p.lng),
      name: String((p && p.name) || '').trim()
    }))
    .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lng));

  if (points.length < 2) {
    return res.status(400).json({ ok: false, reason: 'at_least_2_points_required' });
  }
  if (points.length > 32) {
    return res.status(200).json({ ok: false, reason: 'too_many_waypoints' });
  }

  try {
    const origin = points[0];
    const dest = points[points.length - 1];
    const mids = points.slice(1, -1);

    let kakaoRes;
    if (mids.length === 0) {
      const qs = new URLSearchParams({
        origin: `${origin.lng},${origin.lat}`,
        destination: `${dest.lng},${dest.lat}`,
        priority: 'RECOMMEND'
      });
      kakaoRes = await fetch(`https://apis-navi.kakaomobility.com/v1/directions?${qs.toString()}`, {
        method: 'GET',
        headers: {
          Authorization: `KakaoAK ${kakaoKey}`,
          'Content-Type': 'application/json'
        }
      });
    } else {
      const payload = {
        origin: { x: String(origin.lng), y: String(origin.lat) },
        destination: { x: String(dest.lng), y: String(dest.lat) },
        waypoints: mids.map((w, idx) => ({
          name: w.name || `경유지${idx + 1}`,
          x: w.lng,
          y: w.lat
        })),
        priority: 'RECOMMEND'
      };
      kakaoRes = await fetch('https://apis-navi.kakaomobility.com/v1/waypoints/directions', {
        method: 'POST',
        headers: {
          Authorization: `KakaoAK ${kakaoKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });
    }

    if (!kakaoRes.ok) {
      return res.status(200).json({ ok: false, reason: 'kakao_http_error', status: kakaoRes.status });
    }

    const data = await kakaoRes.json();
    const route = Array.isArray(data && data.routes) ? data.routes[0] : null;
    if (!route || route.result_code !== 0 || !Array.isArray(route.sections) || route.sections.length === 0) {
      return res.status(200).json({
        ok: false,
        reason: 'kakao_route_failed',
        resultCode: route ? route.result_code : -1,
        resultMsg: route ? route.result_msg : ''
      });
    }

    const legs = route.sections.map((sec, idx) => {
      const fromPt = points[idx] || origin;
      const toPt = points[idx + 1] || dest;
      return {
        distanceKm: (Number(sec.distance) || 0) / 1000,
        durationMin: Math.max(1, Math.round((Number(sec.duration) || 0) / 60)),
        latlngs: extractSectionLatLngs(sec, fromPt, toPt)
      };
    });

    const allLatLngs = [];
    for (const leg of legs) {
      for (const pt of leg.latlngs) {
        const prev = allLatLngs[allLatLngs.length - 1];
        if (!prev || prev[0] !== pt[0] || prev[1] !== pt[1]) {
          allLatLngs.push(pt);
        }
      }
    }

    const totalDistM = Number(route.summary && route.summary.distance);
    const totalDurS = Number(route.summary && route.summary.duration);
    const distanceKm = Number.isFinite(totalDistM) && totalDistM > 0
      ? totalDistM / 1000
      : legs.reduce((acc, l) => acc + l.distanceKm, 0);
    const durationMin = Number.isFinite(totalDurS) && totalDurS > 0
      ? Math.max(1, Math.round(totalDurS / 60))
      : legs.reduce((acc, l) => acc + l.durationMin, 0);

    return res.status(200).json({
      ok: true,
      source: 'kakao',
      distanceKm,
      durationMin,
      legs,
      latlngs: allLatLngs
    });
  } catch (err) {
    return res.status(200).json({ ok: false, reason: 'kakao_network_error', message: String(err && err.message ? err.message : err) });
  }
}
