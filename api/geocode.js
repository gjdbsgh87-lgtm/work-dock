export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, x-kakao-key');
  if (req.method === 'OPTIONS') return res.status(200).end();

  const kakaoKey = (process.env.KAKAO_REST_API_KEY || req.headers['x-kakao-key'] || '').trim();

  if (req.query.status === '1') {
    return res.status(200).json({
      kakaoConfigured: Boolean(process.env.KAKAO_REST_API_KEY),
      kakaoAvailable: Boolean(kakaoKey)
    });
  }

  const q = String(req.query.q || '').trim();
  const name = String(req.query.name || '').trim();
  if (!q && !name) {
    return res.status(400).json({ error: 'q parameter required' });
  }

  // 1순위: 카카오 로컬 API (한국 도로명·지번·상호 100% 건물 단위 정밀 좌표)
  if (kakaoKey) {
    try {
      if (q) {
        const addrUrl = `https://dapi.kakao.com/v2/local/search/address.json?query=${encodeURIComponent(q)}&size=1`;
        const addrRes = await fetch(addrUrl, {
          headers: { Authorization: `KakaoAK ${kakaoKey}` }
        });
        if (addrRes.ok) {
          const addrData = await addrRes.json();
          const doc = addrData.documents && addrData.documents[0];
          if (doc && doc.y && doc.x) {
            const isExact = Boolean(doc.road_address?.main_building_no || doc.address?.main_address_no);
            return res.status(200).json({
              lat: parseFloat(doc.y),
              lng: parseFloat(doc.x),
              displayName: doc.road_address?.address_name || doc.address_name || q,
              source: 'kakao_address',
              precision: isExact ? 'building' : 'dong'
            });
          }
        }
      }

      // 주소 검색 실패 시 카카오 키워드(장소) 검색으로 재시도 (주소+상호 또는 주소)
      const kwQueries = [];
      if (q && name) kwQueries.push(`${q} ${name}`);
      if (q) kwQueries.push(q);
      if (name) kwQueries.push(name);

      for (const kw of kwQueries) {
        const kwUrl = `https://dapi.kakao.com/v2/local/search/keyword.json?query=${encodeURIComponent(kw)}&size=1`;
        const kwRes = await fetch(kwUrl, {
          headers: { Authorization: `KakaoAK ${kakaoKey}` }
        });
        if (kwRes.ok) {
          const kwData = await kwRes.json();
          const doc = kwData.documents && kwData.documents[0];
          if (doc && doc.y && doc.x) {
            return res.status(200).json({
              lat: parseFloat(doc.y),
              lng: parseFloat(doc.x),
              displayName: doc.road_address_name || doc.address_name || doc.place_name || kw,
              source: 'kakao_keyword',
              precision: 'building'
            });
          }
        }
      }
    } catch (err) {
      console.warn('Kakao geocode error:', err);
    }
  }

  // 2순위: Nominatim 다단계 (전체 -> 도로명+번호 -> 도로명 -> 동/읍/면/리)
  async function queryNominatim(text) {
    const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=kr&q=${encodeURIComponent(text)}`;
    const r = await fetch(url, {
      headers: {
        'Accept-Language': 'ko',
        'User-Agent': 'SideNoteHaramMap/5.5'
      }
    });
    if (!r.ok) return null;
    const arr = await r.json();
    if (!arr || arr.length === 0) return null;
    return {
      lat: parseFloat(arr[0].lat),
      lng: parseFloat(arr[0].lon),
      displayName: arr[0].display_name
    };
  }

  try {
    let hit = await queryNominatim(q);
    if (hit) {
      return res.status(200).json({ ...hit, source: 'nominatim', precision: 'building' });
    }

    const roadMatch = q.match(/^(.+?(?:로|길)\s*\d+(?:-\d+)?)/);
    if (roadMatch && roadMatch[1] !== q) {
      hit = await queryNominatim(roadMatch[1]);
      if (hit) {
        return res.status(200).json({ ...hit, source: 'nominatim_road', precision: 'building' });
      }
    }

    const streetOnly = q.match(/^(.+?(?:로|길))/);
    if (streetOnly && streetOnly[1] !== q) {
      hit = await queryNominatim(streetOnly[1]);
      if (hit) {
        return res.status(200).json({ ...hit, source: 'nominatim_street', precision: 'street' });
      }
    }

    // 동/읍/면/리 단위 폴백 (예: 인천광역시 서구 가좌동 482-4 -> 인천광역시 서구 가좌동)
    const dongMatch = q.match(/^(.+?(?:동|읍|면|리|가))(?:\s|$)/);
    if (dongMatch && dongMatch[1] !== q) {
      hit = await queryNominatim(dongMatch[1]);
      if (hit) {
        return res.status(200).json({ ...hit, source: 'nominatim_dong', precision: 'dong' });
      }
    }
  } catch (err) {
    console.warn('Nominatim geocode error:', err);
  }

  return res.status(404).json({ error: 'not_found', kakaoAvailable: Boolean(kakaoKey) });
}
