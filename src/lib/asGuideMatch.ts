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

/**
 * 공백 구분 다중 키워드 AND 검색 + 하이픈/대소문자 무시 장비명 매칭
 */
export function matchesAsGuide(guide: AsGuideItem, query: string): boolean {
  const q = String(query || '').trim();
  if (!q) return true;
  const tokens = q.split(/\s+/).filter(Boolean);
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
