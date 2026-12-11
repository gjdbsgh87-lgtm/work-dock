export type WorkTagStyle = {
  bg: string;
  color: string;
  border: string;
};

export const UNIFIED_TASK_KINDS = [
  'AS/교체',
  '네이버/토스 설치',
  '신규설치',
  '추가설치',
  '폐업회수',
  '입고/출고',
  '시리얼공유'
] as const;

export type UnifiedTaskKind = (typeof UNIFIED_TASK_KINDS)[number];

export function normalizeWorkTag(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/폐업|회수|철거/i.test(s)) return '폐업회수';
  if (/네이버|토스|커넥트|프론트/i.test(s)) return '네이버/토스 설치';
  if (/추가\s*설치/i.test(s)) return '추가설치';
  if (/신규\s*설치|신규/i.test(s)) return '신규설치';
  if (/시리얼|S\/N|SR/i.test(s)) return '시리얼공유';
  if (/입고|출고|입출고/i.test(s)) return '입고/출고';
  if (/^AS$|^A\/S$|AS\/교체|장애|점검|교체/i.test(s)) return 'AS/교체';
  return s;
}

export function getWorkTagStyle(raw?: string | null): WorkTagStyle {
  const tag = String(raw || '').trim();
  if (/폐업|회수|철거/i.test(tag)) {
    return { bg: '#f5f3ff', color: '#6d28d9', border: '#c4b5fd' };
  }
  if (/AS|A\/S|교체|장애|점검/i.test(tag)) {
    return { bg: '#fff7ed', color: '#c2410c', border: '#fdba74' };
  }
  if (/네이버|토스|커넥트|프론트|신규/i.test(tag)) {
    return { bg: '#eff6ff', color: '#1d4ed8', border: '#93c5fd' };
  }
  if (/추가\s*설치/i.test(tag)) {
    return { bg: '#ecfdf5', color: '#047857', border: '#6ee7b7' };
  }
  if (/입고|출고|입출고/i.test(tag)) {
    return { bg: '#ecfeff', color: '#0e7490', border: '#67e8f9' };
  }
  if (/시리얼|S\/N/i.test(tag)) {
    return { bg: '#eef2ff', color: '#4338ca', border: '#a5b4fc' };
  }
  if (tag === '전화') {
    return { bg: '#ecfdf5', color: '#047857', border: '#a7f3d0' };
  }
  if (tag === '원격') {
    return { bg: '#f5f3ff', color: '#6d28d9', border: '#ddd6fe' };
  }
  if (tag === '방문') {
    return { bg: '#fef3c7', color: '#b45309', border: '#fde68a' };
  }
  return { bg: '#f3f4f6', color: '#374151', border: '#d1d5db' };
}

/** Extracts leading bracket tag like "[AS/교체]" or "[폐업회수]" from a summary string */
export function extractSummaryTag(summary?: string | null): { tag: string | null; rest: string } {
  const s = String(summary || '').trim();
  const m = s.match(/^\[([^\]]{1,24})\]\s*([\s\S]*)$/);
  if (!m) return { tag: null, rest: s };
  return { tag: m[1].trim(), rest: m[2].trim() };
}
