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

  // 2순위: Photon (무료 OSM 기반, 대량 요청 시 Nominatim 429 차단 우회)
  async function queryPhoton(text) {
    if (!text) return null;
    try {
      const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(text)}&limit=1`;
      const r = await fetch(url, { headers: { 'User-Agent': 'SideNoteHaramMap/7.2' } });
      if (!r.ok) return null;
      const data = await r.json();
      const feat = data && Array.isArray(data.features) ? data.features[0] : null;
      if (!feat || !feat.geometry || !Array.isArray(feat.geometry.coordinates)) return null;
      const [lng, lat] = feat.geometry.coordinates;
      // 대한민국 위경도 범위 확인 (33~39, 124~132)
      if (lat < 33 || lat > 39 || lng < 124 || lng > 132) return null;
      return { lat: Number(lat), lng: Number(lng), displayName: feat.properties?.name || text };
    } catch {
      return null;
    }
  }

  // 3순위: Nominatim 다단계 (전체 -> 도로명+번호 -> 도로명 -> 동/읍/면/리)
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

  const normKrAddr = (raw) => String(raw || '')
    .replace(/^서울시\s+/, '서울특별시 ')
    .replace(/^서울\s+/, '서울특별시 ')
    .replace(/^인천시\s+/, '인천광역시 ')
    .replace(/^인천\s+/, '인천광역시 ')
    .replace(/^경기\s+/, '경기도 ')
    .replace(/^부산시\s+/, '부산광역시 ')
    .replace(/^대구시\s+/, '대구광역시 ')
    .replace(/^대전시\s+/, '대전광역시 ')
    .replace(/^광주시\s+/, '광주광역시 ')
    .replace(/^울산시\s+/, '울산광역시 ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const qNorm = normKrAddr(q);

  try {
    let hit = await queryPhoton(qNorm || q);
    if (hit) {
      return res.status(200).json({ ...hit, source: 'photon', precision: 'building' });
    }
    const pRoad = qNorm.match(/^(.+?(?:로|길)\s*\d+(?:-\d+)?)/);
    if (pRoad && pRoad[1] !== qNorm) {
      hit = await queryPhoton(pRoad[1]);
      if (hit) return res.status(200).json({ ...hit, source: 'photon_road', precision: 'building' });
    }
    const pGuDong = qNorm.match(/([가-힣]+(?:구|군|시))\s+([가-힣0-9]+(?:동|읍|면|로|길))/);
    if (pGuDong) {
      hit = await queryPhoton(`${pGuDong[1]} ${pGuDong[2]}`);
      if (hit) return res.status(200).json({ ...hit, source: 'photon_gu_dong', precision: 'dong' });
    }

    hit = await queryNominatim(qNorm || q);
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

    // 동/읍/면/리 단위 폴백 (예: 서울특별시 강동구 길동 123 -> 서울특별시 강동구 길동)
    const dongMatch = qNorm.match(/^(.+?(?:동|읍|면|리|가))(?:\s|$)/);
    if (dongMatch && dongMatch[1] !== qNorm) {
      hit = await queryNominatim(dongMatch[1]);
      if (hit) {
        return res.status(200).json({ ...hit, source: 'nominatim_dong', precision: 'dong' });
      }
    }

    // 구/군 + 동/로 키워드 폴백 (주소 괄호 안에 동 이름이 있던 경우 포함)
    const guMatch = qNorm.match(/([가-힣]+(?:구|군|시))\s+([가-힣0-9]+(?:동|읍|면|로|길))/);
    if (guMatch) {
      hit = await queryNominatim(`${guMatch[1]} ${guMatch[2]}`);
      if (hit) {
        return res.status(200).json({ ...hit, source: 'nominatim_gu_dong', precision: 'dong' });
      }
    }

    // 상호명에서 동/역 힌트 추출 폴백 (예: 오공김밥 길동점 -> 길동)
    if (name) {
      const hintMatch = name.match(/([가-힣]{2,5}(?:동|역|읍|면))(?:점)?/);
      if (hintMatch) {
        const guOnly = (qNorm.match(/([가-힣]+(?:구|군|시))/) || [])[1] || '';
        hit = await queryNominatim(`${guOnly} ${hintMatch[1]}`.trim());
        if (hit) {
          return res.status(200).json({ ...hit, source: 'nominatim_name_hint', precision: 'dong' });
        }
      }
    }
  } catch (err) {
    console.warn('Nominatim geocode error:', err);
  }

  return res.status(404).json({ error: 'not_found', kakaoAvailable: Boolean(kakaoKey) });
}
