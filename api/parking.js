function haversineMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

const PUBLIC_PARKING_RE = /(공영|노상|노외|시영|구영|군영|공설|공용|환승|주민센터|행정복지|구청|시청|군청)/;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-kakao-key');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const lat = parseFloat(String(req.query.lat || ''));
  const lng = parseFloat(String(req.query.lng || ''));
  const rawRadius = parseInt(String(req.query.radius || '200'), 10);
  const radius = Number.isFinite(rawRadius) ? Math.min(Math.max(rawRadius, 50), 500) : 200;

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ error: 'lat and lng parameters required' });
  }

  const kakaoKey = (process.env.KAKAO_REST_API_KEY || req.headers['x-kakao-key'] || '').trim();

  // 1순위: 카카오 로컬 API (반경 내 공영주차장 정밀 검색)
  if (kakaoKey) {
    try {
      const headers = { Authorization: `KakaoAK ${kakaoKey}` };
      const kwUrl = `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent('공영주차장')}&x=${lng}&y=${lat}&radius=${radius}&sort=distance&size=15`;
      const catUrl = `https://dapi.kakao.com/v2/local/search/category.json?category_group_code=PK6&x=${lng}&y=${lat}&radius=${radius}&sort=distance&size=15`;

      const [kwRes, catRes] = await Promise.all([
        fetch(kwUrl, { headers }).catch(() => null),
        fetch(catUrl, { headers }).catch(() => null)
      ]);

      const merged = new Map();
      const addDoc = (doc, strictPublic) => {
        if (!doc || !doc.y || !doc.x) return;
        const pLat = parseFloat(doc.y);
        const pLng = parseFloat(doc.x);
        if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) return;
        const dist = doc.distance ? parseInt(doc.distance, 10) : haversineMeters(lat, lng, pLat, pLng);
        if (dist > radius) return;
        const name = String(doc.place_name || '').trim();
        const cat = String(doc.category_name || '').trim();
        if (strictPublic && !PUBLIC_PARKING_RE.test(name) && !PUBLIC_PARKING_RE.test(cat)) {
          return;
        }
        const key = doc.id ? String(doc.id) : `${pLat.toFixed(5)},${pLng.toFixed(5)}`;
        if (!merged.has(key)) {
          merged.set(key, {
            id: key,
            name: name || '공영주차장',
            address: String(doc.road_address_name || doc.address_name || '').trim(),
            lat: pLat,
            lng: pLng,
            distance: dist,
            phone: String(doc.phone || '').trim(),
            url: String(doc.place_url || '').trim()
          });
        }
      };

      if (kwRes && kwRes.ok) {
        const kwData = await kwRes.json();
        (kwData.documents || []).forEach((d) => addDoc(d, false));
      }
      if (catRes && catRes.ok) {
        const catData = await catRes.json();
        (catData.documents || []).forEach((d) => addDoc(d, true));
      }

      const items = Array.from(merged.values()).sort((a, b) => a.distance - b.distance);
      return res.status(200).json({ source: 'kakao', radius, items });
    } catch (e) {
      // 카카오 실패 시 OSM 폴백 진행
    }
  }

  // 2순위: OpenStreetMap Overpass API 폴백
  try {
    const query = `[out:json][timeout:8];(node["amenity"="parking"](around:${radius},${lat},${lng});way["amenity"="parking"](around:${radius},${lat},${lng}););out center 15;`;
    const osmRes = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: `data=${encodeURIComponent(query)}`
    });
    if (osmRes.ok) {
      const osmData = await osmRes.json();
      const items = [];
      for (const el of osmData.elements || []) {
        const pLat = el.lat ?? el.center?.lat;
        const pLng = el.lon ?? el.center?.lon;
        if (!Number.isFinite(pLat) || !Number.isFinite(pLng)) continue;
        const tags = el.tags || {};
        if (tags.access === 'private' || tags.access === 'no') continue;
        const name = String(tags.name || tags['name:ko'] || '').trim();
        const isPublic = tags.operator_type === 'public' || tags.access === 'public' || PUBLIC_PARKING_RE.test(name);
        if (!isPublic && name) continue;
        const dist = haversineMeters(lat, lng, pLat, pLng);
        if (dist > radius) continue;
        items.push({
          id: `osm_${el.type}_${el.id}`,
          name: name || '공영주차장',
          address: String(tags['addr:full'] || tags['addr:street'] || '').trim(),
          lat: pLat,
          lng: pLng,
          distance: dist,
          phone: '',
          url: ''
        });
      }
      items.sort((a, b) => a.distance - b.distance);
      return res.status(200).json({ source: 'osm', radius, items });
    }
  } catch (e) {}

  return res.status(200).json({ source: 'none', radius, items: [] });
}
