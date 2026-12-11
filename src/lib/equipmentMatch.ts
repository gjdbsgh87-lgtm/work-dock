import { supabase } from './supabase';
import { PhotoItem } from './imageUpload';
import { loadReadCache, saveReadCache } from './offlineQueue';

export type EquipmentItem = {
  id: string;
  model_code: string;
  aliases: string[];
  category: string;
  van_maker: string;
  spec_memo: string;
  photos?: PhotoItem[];
};

export function normalizeEquipKey(raw: string): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[-_\s/.·]+/g, '')
    .trim();
}

export async function fetchEquipmentsCached(): Promise<EquipmentItem[]> {
  try {
    if (!navigator.onLine) throw new Error('offline');
    const { data, error } = await supabase
      .from('equipments')
      .select('id, model_code, aliases, category, van_maker, spec_memo, photos')
      .order('model_code');
    if (error) throw error;
    const list = (data || []) as EquipmentItem[];
    saveReadCache('equipments_full', list);
    return list;
  } catch {
    return loadReadCache<EquipmentItem[]>('equipments_full', []);
  }
}

export function findMatchedEquipments(text: string, equipments: EquipmentItem[]): EquipmentItem[] {
  const raw = String(text || '').trim();
  if (!raw || !equipments || equipments.length === 0) return [];

  // 전화번호 형태(010-xxxx-xxxx)는 숫자 오매칭 방지를 위해 제거 후 검사
  const withoutPhones = raw.replace(/0\d{1,2}[-\s.]?\d{3,4}[-\s.]?\d{4}/g, ' ');
  const compactText = normalizeEquipKey(withoutPhones);
  const tokens = withoutPhones
    .split(/[^A-Za-z0-9가-힣-_]+/)
    .map((t) => normalizeEquipKey(t))
    .filter((t) => t.length >= 2);
  const tokenSet = new Set(tokens);

  const scored: { item: EquipmentItem; keyLen: number }[] = [];
  const seen = new Set<string>();

  for (const eq of equipments) {
    const keys = [eq.model_code, ...(eq.aliases || [])]
      .map(normalizeEquipKey)
      .filter((k) => k.length >= 2);

    let bestLen = 0;
    for (const k of keys) {
      const isNumericOnly = /^\d+$/.test(k);
      let matched = false;
      if (isNumericOnly) {
        matched = tokenSet.has(k);
      } else {
        matched = tokenSet.has(k) || compactText.includes(k);
      }
      if (matched && k.length > bestLen) {
        bestLen = k.length;
      }
    }

    if (bestLen > 0 && !seen.has(eq.id)) {
      seen.add(eq.id);
      scored.push({ item: eq, keyLen: bestLen });
    }
  }

  return scored.sort((a, b) => b.keyLen - a.keyLen).map((x) => x.item);
}
