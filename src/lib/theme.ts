export type TabId = 'calendar' | 'memo' | 'company' | 'equipment' | 'weather';

export type FontOption = 'pretendard' | 'malgun' | 'noto' | 'mono';

export type UserPrefs = {
  accentHex: string;
  font: FontOption;
  fontSize: number;
  defaultTab: TabId;
  tabOrder: TabId[];
  showWeatherOnMobile: boolean;
  staleDays: number;
  backupRetentionDays: number;
};

export const APP_VERSION = 'v7.2.0';

export const TAB_META: Record<TabId, { label: string }> = {
  calendar: { label: '달력' },
  memo: { label: '메모' },
  company: { label: '업체' },
  equipment: { label: '장비' },
  weather: { label: '날씨' }
};

export const THEME_PRESETS = [
  { name: '슬레이트 블루', hex: '#2563eb' },
  { name: '딥 인디고', hex: '#4f46e5' },
  { name: '포레스트 그린', hex: '#059669' },
  { name: '오션 틸', hex: '#0d9488' },
  { name: '코랄 로즈', hex: '#e11d48' },
  { name: '모카 앰버', hex: '#d97706' }
];

const ALL_TABS: TabId[] = ['calendar', 'memo', 'company', 'equipment', 'weather'];

export const DEFAULT_PREFS: UserPrefs = {
  accentHex: '#2563eb',
  font: 'pretendard',
  fontSize: 13,
  defaultTab: 'calendar',
  tabOrder: ALL_TABS,
  showWeatherOnMobile: false,
  staleDays: 30,
  backupRetentionDays: 30
};

const PREFS_KEY = 'sidenote_prefs_v8';

export function loadPrefs(): UserPrefs {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw);
    const order: TabId[] = Array.isArray(parsed.tabOrder)
      ? [...parsed.tabOrder.filter((t: TabId) => ALL_TABS.includes(t)), ...ALL_TABS.filter((t) => !parsed.tabOrder.includes(t))]
      : DEFAULT_PREFS.tabOrder;
    const defaultTab: TabId = ALL_TABS.includes(parsed.defaultTab) ? parsed.defaultTab : 'calendar';
    return { ...DEFAULT_PREFS, ...parsed, tabOrder: order, defaultTab };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function savePrefs(prefs: UserPrefs) {
  localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
}

function hexToHsl(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
}

export function applyThemePrefs(prefs: UserPrefs) {
  const [h, s] = hexToHsl(prefs.accentHex || '#2563eb');
  const analogousH = (h + 18) % 360;
  const root = document.documentElement;
  root.style.setProperty('--accent', prefs.accentHex);
  root.style.setProperty('--accent-hover', `hsl(${h}, ${Math.min(90, s)}%, 38%)`);
  root.style.setProperty('--accent-soft', `hsl(${analogousH}, ${Math.min(85, Math.max(40, s))}%, 96%)`);
  root.style.setProperty('--accent-border', `hsl(${analogousH}, ${Math.min(70, Math.max(30, s))}%, 84%)`);
  root.style.setProperty('--rail-bg', `hsl(${h}, ${Math.min(35, Math.round(s * 0.45))}%, 12%)`);
  root.style.setProperty('--rail-hover', `hsl(${h}, ${Math.min(35, Math.round(s * 0.45))}%, 21%)`);
  root.style.setProperty('--bg-surface', `hsl(${analogousH}, 18%, 97%)`);
  root.style.setProperty('--base-font-size', `${prefs.fontSize}px`);

  const fontMap: Record<FontOption, string> = {
    pretendard: "'Pretendard', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    malgun: "'Malgun Gothic', '맑은 고딕', sans-serif",
    noto: "'Noto Sans KR', 'Apple SD Gothic Neo', sans-serif",
    mono: "'D2Coding', 'Consolas', monospace"
  };
  root.style.setProperty('--app-font', fontMap[prefs.font] || fontMap.pretendard);

  if (typeof document !== 'undefined' && !document.getElementById('sidenote-typo-fix')) {
    const styleEl = document.createElement('style');
    styleEl.id = 'sidenote-typo-fix';
    styleEl.textContent = `
      body, .panel, .card, button, label, span, small, th, td {
        word-break: keep-all;
        overflow-wrap: break-word;
      }
      .btn-primary, .btn-ghost, .mobile-header button, .mobile-nav button, .rail-btn {
        white-space: nowrap;
        flex-shrink: 0;
      }
    `;
    document.head.appendChild(styleEl);
  }
}
