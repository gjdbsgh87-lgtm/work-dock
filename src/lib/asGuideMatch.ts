import { supabase } from './supabase';
import { EquipmentItem, normalizeEquipKey } from './equipmentMatch';
import { loadReadCache, saveReadCache } from './offlineQueue';

export type AsGuideLink = {
  label: string;
  url: string;
};

export type AsGuideItem = {
  id: string;
  slug?: string | null;
  category: string;
  equipment_tags: string[];
  title: string;
  symptom: string;
  resolution: string;
  resolve_mode: string;
  source: string;
  pinned: boolean;
  links: AsGuideLink[];
  created_at?: string;
  updated_at?: string;
};

export const AS_CATEGORIES = [
  '커넥트/프론트',
  '유선/무선단말기',
  'POS/프로그램',
  '서명패드/주변기기',
  '결제/취소/CS',
  '비번/설정/관리자',
  '체크리스트/매뉴얼'
] as const;

export const AS_RESOLVE_MODES = ['전화/원격', '전화→방문', '현장방문', '참고/계정'] as const;

export const AS_SOURCES = ['브이존', '현장메모', '카톡방', 'AI분석', '직접등록'] as const;

export async function fetchAsGuidesCached(): Promise<{ items: AsGuideItem[]; missingTable: boolean }> {
  try {
    if (!navigator.onLine) throw new Error('offline');
    const { data, error } = await supabase
      .from('as_guides')
      .select('id, slug, category, equipment_tags, title, symptom, resolution, resolve_mode, source, pinned, links, created_at, updated_at')
      .order('pinned', { ascending: false })
      .order('updated_at', { ascending: false });
    if (error) {
      const msg = String(error.message || '').toLowerCase();
      if (msg.includes('does not exist') || msg.includes('as_guides') || error.code === '42P01' || error.code === 'PGRST205') {
        return { items: [], missingTable: true };
      }
      throw error;
    }
    const list = ((data || []) as AsGuideItem[]).map((row) => ({
      ...row,
      equipment_tags: Array.isArray(row.equipment_tags) ? row.equipment_tags : [],
      links: Array.isArray(row.links) ? row.links : []
    }));
    saveReadCache('as_guides_full', list);
    return { items: list, missingTable: false };
  } catch {
    return { items: await loadReadCache<AsGuideItem[]>('as_guides_full', []), missingTable: false };
  }
}

export function extractQueryTokens(query: string): string[] {
  return String(query || '')
    .trim()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/**
 * 공백 구분 다중 키워드 AND 검색 + 하이픈/대소문자 무시 장비명 매칭
 */
export function matchesAsGuide(guide: AsGuideItem, query: string): boolean {
  const tokens = extractQueryTokens(query);
  if (tokens.length === 0) return true;

  const rawHay = [
    guide.title,
    guide.symptom,
    guide.resolution,
    guide.category,
    guide.resolve_mode,
    guide.source,
    ...(guide.equipment_tags || []),
    ...(guide.links || []).map((l) => `${l.label} ${l.url}`)
  ].join(' ');
  const lowerHay = rawHay.toLowerCase();
  const normHay = normalizeEquipKey(rawHay);

  return tokens.every((tok) => {
    const lt = tok.toLowerCase();
    if (lowerHay.includes(lt)) return true;
    const nt = normalizeEquipKey(tok);
    return nt.length >= 2 && normHay.includes(nt);
  });
}

/**
 * 검색어 관련도 점수 계산 (제목/장비태그 > 증상 > 본문 > 카테고리 순)
 */
export function scoreAsGuide(guide: AsGuideItem, query: string): number {
  const tokens = extractQueryTokens(query);
  if (tokens.length === 0) return guide.pinned ? 10 : 0;

  const titleLower = (guide.title || '').toLowerCase();
  const titleNorm = normalizeEquipKey(guide.title || '');
  const symptomLower = (guide.symptom || '').toLowerCase();
  const resLower = (guide.resolution || '').toLowerCase();
  const tagsLower = (guide.equipment_tags || []).map((t) => t.toLowerCase());
  const tagsNorm = (guide.equipment_tags || []).map((t) => normalizeEquipKey(t));
  const fullQ = tokens.join(' ').toLowerCase();

  let score = 0;
  if (titleLower === fullQ) score += 200;
  else if (titleLower.includes(fullQ)) score += 90;

  for (const tok of tokens) {
    const lt = tok.toLowerCase();
    const nt = normalizeEquipKey(tok);

    if (titleLower.includes(lt) || (nt.length >= 2 && titleNorm.includes(nt))) {
      score += 55;
    }
    if (tagsLower.some((t) => t === lt) || (nt.length >= 2 && tagsNorm.some((t) => t === nt))) {
      score += 50;
    } else if (tagsLower.some((t) => t.includes(lt)) || (nt.length >= 2 && tagsNorm.some((t) => t.includes(nt)))) {
      score += 35;
    }
    if (symptomLower.includes(lt)) {
      score += 25;
    }
    if (resLower.includes(lt)) {
      score += 10;
    }
  }

  if (guide.pinned) score += 3;
  return score;
}

/**
 * 긴 대응 본문에서 검색어가 포함된 핵심 줄만 발췌 (하이라이트가 가려지지 않도록)
 */
export function buildMatchingSnippet(text: string, query: string, maxLines = 5): { text: string; truncated: boolean } {
  const raw = String(text || '');
  const tokens = extractQueryTokens(query);
  if (!raw || tokens.length === 0) {
    return { text: raw, truncated: raw.length > 260 };
  }

  const lines = raw.split('\n');
  if (lines.length <= maxLines && raw.length <= 280) {
    return { text: raw, truncated: false };
  }

  const lowerTokens = tokens.map((t) => t.toLowerCase());
  const hitIndices: number[] = [];
  lines.forEach((ln, idx) => {
    const ll = ln.toLowerCase();
    if (lowerTokens.some((t) => ll.includes(t))) {
      hitIndices.push(idx);
    }
  });

  if (hitIndices.length === 0) {
    const slice = lines.slice(0, maxLines).join('\n');
    return { text: slice.length > 260 ? `${slice.slice(0, 260)}...` : slice, truncated: true };
  }

  const picked = new Set<number>();
  for (const hi of hitIndices) {
    if (hi > 0) picked.add(hi - 1);
    picked.add(hi);
    if (hi + 1 < lines.length) picked.add(hi + 1);
    if (picked.size >= maxLines) break;
  }

  const sorted = Array.from(picked).sort((a, b) => a - b).slice(0, maxLines);
  const out: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    const idx = sorted[i];
    if (i === 0 && idx > 0) out.push('...');
    else if (i > 0 && idx > sorted[i - 1] + 1) out.push('...');
    out.push(lines[idx]);
  }
  if (sorted[sorted.length - 1] < lines.length - 1) out.push('...');

  return { text: out.join('\n'), truncated: true };
}

/**
 * 장비도감 카드 1개에 연결되는 A/S 대응 카드 찾기
 */
export function findAsGuidesForEquipment(eq: EquipmentItem, guides: AsGuideItem[]): AsGuideItem[] {
  if (!eq || !guides || guides.length === 0) return [];
  const eqKeys = [eq.model_code, ...(eq.aliases || [])]
    .map(normalizeEquipKey)
    .filter((k) => k.length >= 2);
  if (eqKeys.length === 0) return [];

  return guides.filter((g) => {
    const tagKeys = (g.equipment_tags || []).map(normalizeEquipKey).filter((k) => k.length >= 2);
    const titleNorm = normalizeEquipKey(`${g.title} ${g.symptom}`);
    for (const ek of eqKeys) {
      for (const tk of tagKeys) {
        if (tk === ek || (ek.length >= 3 && tk.includes(ek)) || (tk.length >= 3 && ek.includes(tk))) {
          return true;
        }
      }
      if (ek.length >= 3 && titleNorm.includes(ek)) {
        return true;
      }
    }
    return false;
  });
}

export function resolveModeStyle(mode: string): { bg: string; color: string } {
  switch (mode) {
    case '전화/원격':
      return { bg: '#dcfce7', color: '#166534' };
    case '전화→방문':
      return { bg: '#fef3c7', color: '#92400e' };
    case '현장방문':
      return { bg: '#fee2e2', color: '#991b1b' };
    default:
      return { bg: '#e0e7ff', color: '#3730a3' };
  }
}
