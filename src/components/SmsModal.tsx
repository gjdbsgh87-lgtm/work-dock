import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  Copy,
  Download,
  Image as ImageIcon,
  MessageSquare,
  Pencil,
  Plus,
  Share2,
  Star,
  Trash2,
  X
} from 'lucide-react';
import { supabase } from '../lib/supabase';

export type CustomSmsTemplate = {
  id: string;
  name: string;
  body: string;
  sort_order?: number;
};

export type SmsQueueItem = {
  rawStoreName: string;
  phone?: string;
  altPhone?: string;
  workType?: string;
  note?: string;
};

export type DayPresetKey = '오늘' | '내일' | '모레' | '다음주 월요일' | '일정일' | '직접선택' | '비워두기';
export type TimeModeKey = '오전 중' | '오후 중' | '시간설정' | '비워두기';

export const CUSTOM_SMS_STORAGE_KEY = 'sidenote_custom_sms_templates_v1';
export const DEFAULT_SMS_TPL_STORAGE_KEY = 'sidenote_default_sms_tpl_id_v1';
export const BUSINESS_CARD_URL = '/haram-business-card.jpg?v=701';

export function loadCustomSmsTemplates(): CustomSmsTemplate[] {
  try {
    const raw = localStorage.getItem(CUSTOM_SMS_STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr.filter((x) => x && typeof x.name === 'string' && typeof x.body === 'string');
  } catch {
    return [];
  }
}

export function saveCustomSmsTemplates(list: CustomSmsTemplate[]) {
  try {
    localStorage.setItem(CUSTOM_SMS_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}

export function loadDefaultSmsTplId(): string | null {
  try {
    return localStorage.getItem(DEFAULT_SMS_TPL_STORAGE_KEY) || null;
  } catch {
    return null;
  }
}

export function saveDefaultSmsTplId(id: string | null) {
  try {
    if (id) localStorage.setItem(DEFAULT_SMS_TPL_STORAGE_KEY, id);
    else localStorage.removeItem(DEFAULT_SMS_TPL_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function cleanStoreNameForSms(rawName: string): string {
  const original = String(rawName || '').trim();
  if (!original) return '가맹점';
  let s = original;
  // 1) 앞쪽 괄호 태그 반복 제거: (N), (T), (K), (O), (주), [토스], [폐업], 【...】, <...> 등
  s = s.replace(/^(\s*[\(\[\{【<（［][^)\]\}>】）］]*[\)\]\}>】）］]\s*)+/g, '');
  // 2) 앞쪽 법인명 접두어 제거
  s = s.replace(/^(주식회사|유한회사|합자회사|합명회사|사단법인|재단법인|농업회사법인|영농조합법인|㈜|㈲)\s*/g, '');
  // 2-b) 법인명 접두어 뒤 앞쪽 괄호 태그 한 번 더 제거
  s = s.replace(/^(\s*[\(\[\{【<（［][^)\]\}>】）］]*[\)\]\}>】）］]\s*)+/g, '');
  // 3) 뒤쪽 괄호 부가정보 반복 제거: (RH)(K), (명일동), (KOKIRI), (폐업), (구,...), (신), (1층), [회수] 등
  s = s.replace(/(\s*[\(\[\{【<（［][^)\]\}>】）］]*[\)\]\}>】）］]\s*)+$/g, '');
  // 4) 뒤쪽 법인명 접미어 제거
  s = s.replace(/\s*(주식회사|유한회사|㈜|㈲)$/g, '');
  // 5) 뒤쪽 하이픈/언더바 상태 표기 제거 (예: " - 폐업", "_폐업", "_N")
  s = s.replace(/\s*[-_/]\s*(폐업|회수|신규|이관|철거|보류|중지|N|T|K)$/i, '');
  // 6) 상태 표기 제거 후 남은 뒤쪽 괄호 재정리
  s = s.replace(/(\s*[\(\[\{【<（［][^)\]\}>】）］]*[\)\]\}>】）］]\s*)+$/g, '');
  // 7) 중간 (주) / 주식회사 표기 정리
  s = s.replace(/\s*\(주\)|\s*주식회사\s*/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  if (!s) {
    s = original.replace(/^[\(\[\{【<（［]+|[\)\]\}>】）］]+$/g, '').trim();
  }
  return s || original || '가맹점';
}

const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];

function toYmd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function addDays(base: Date, days: number): Date {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

function getNextMonday(base: Date): Date {
  const dow = base.getDay(); // 0=일, 1=월, ..., 5=금, 6=토
  const diff = dow === 0 ? 1 : 8 - dow;
  return addDays(base, diff);
}

export function formatKoreanDate(ymd: string): string {
  const parts = String(ymd || '').split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return '';
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  if (isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}월 ${d.getDate()}일(${WEEKDAYS_KO[d.getDay()]})`;
}

export function resolveDayWord(
  preset: DayPresetKey,
  useExactDate: boolean,
  customDateYmd: string,
  eventDateYmd?: string,
  nowDate: Date = new Date()
): string {
  if (preset === '비워두기') return '';
  if (preset === '직접선택') {
    return formatKoreanDate(customDateYmd) || '';
  }
  if (preset === '일정일' && eventDateYmd) {
    return formatKoreanDate(eventDateYmd) || '';
  }
  const todayD = new Date(nowDate.getFullYear(), nowDate.getMonth(), nowDate.getDate());
  if (preset === '오늘') {
    return useExactDate ? `오늘(${formatKoreanDate(toYmd(todayD))})` : '오늘';
  }
  if (preset === '내일') {
    const tmr = addDays(todayD, 1);
    return useExactDate ? formatKoreanDate(toYmd(tmr)) : '내일';
  }
  if (preset === '모레') {
    const dat = addDays(todayD, 2);
    return useExactDate ? formatKoreanDate(toYmd(dat)) : '모레';
  }
  if (preset === '다음주 월요일') {
    const mon = getNextMonday(todayD);
    return useExactDate ? `다음주 월요일(${mon.getMonth() + 1}/${mon.getDate()})` : '다음주 월요일';
  }
  return '';
}

function cleanSmsSpacing(text: string): string {
  return text
    .split('\n')
    .map((line) => line.replace(/[ \t]{2,}/g, ' ').replace(/^[ \t]+/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export type SmsDeviceKey = 'naver' | 'toss';
export type SmsDocKey = 'id_card' | 'biz_reg' | 'ext_photo' | 'int_photo';

const SMS_DEVICE_OPTIONS: { key: SmsDeviceKey; label: string; text: string }[] = [
  { key: 'naver', label: '네이버커넥트', text: '네이버커넥트' },
  { key: 'toss', label: '토스프론트', text: '토스프론트' }
];

const SMS_DOC_OPTIONS: { key: SmsDocKey; label: string; text: string }[] = [
  { key: 'biz_reg', label: '사업자등록증', text: '사업자등록증' },
  { key: 'id_card', label: '신분증', text: '대표자 신분증 (주민번호 뒷자리 가림 가능)' },
  { key: 'ext_photo', label: '매장외부사진', text: '매장 외부(간판) 사진' },
  { key: 'int_photo', label: '매장내부사진', text: '매장 내부 사진' }
];

export type SmsHonorificKey = '사장님' | '대표님';
export type SmsExtraOpts = {
  devices: SmsDeviceKey[];
  docs: SmsDocKey[];
  honorific?: SmsHonorificKey;
};

function inferDevicesFromNote(note?: string): SmsDeviceKey[] {
  const s = String(note || '');
  const hasNaver = /네이버|커넥트|npay/i.test(s);
  const hasToss = /토스|프론트/i.test(s);
  if (hasNaver && !hasToss) return ['naver'];
  if (hasToss && !hasNaver) return ['toss'];
  return ['naver', 'toss'];
}

function inferDocsFromNote(note?: string): SmsDocKey[] {
  const s = String(note || '');
  const docs: SmsDocKey[] = [];
  if (/사업자/.test(s)) docs.push('biz_reg');
  if (/신분증/.test(s)) docs.push('id_card');
  if (/내[·.\s/]*외부|외부사진|간판/.test(s)) docs.push('ext_photo');
  if (/내[·.\s/]*외부|내부사진/.test(s)) docs.push('int_photo');
  return docs;
}

function formatDevicesText(devices: SmsDeviceKey[]): string {
  const labels = SMS_DEVICE_OPTIONS.filter((o) => devices.includes(o.key)).map((o) => o.text);
  return labels.length > 0 ? labels.join(' / ') : '최신 단말기';
}

function formatDocsSummaryText(docs: SmsDocKey[]): string {
  const labels = SMS_DOC_OPTIONS.filter((o) => docs.includes(o.key)).map((o) => o.text);
  return labels.join(', ');
}

function inferDefaultTplKey(workType?: string, note?: string): string {
  const s = `${workType || ''} ${note || ''}`;
  if (/폐업|회수|해지|철거/.test(s)) return '폐업회수';
  if (/커넥트|프론트/.test(s)) {
    return inferDocsFromNote(note).length > 0 ? '사전안내_서류' : '사전안내_간편';
  }
  if (/추가|교체/.test(s)) return '추가설치';
  if (/신규/.test(s)) return '신규설치';
  if (/AS|점검|수리|고장|오류/i.test(s)) return 'AS';
  return '기본';
}

function joinPrefix(prefix: string, rest: string): string {
  return prefix.trim() ? `${prefix.trim()} ${rest}` : rest;
}

function buildBuiltinSmsText(
  tplKey: string,
  storeName: string,
  dayWord: string,
  timeWord: string,
  extra?: SmsExtraOpts
): string {
  const name = storeName.trim() || '가맹점';
  const d = dayWord.trim();
  const t = timeWord.trim();
  const dt = [d, t].filter(Boolean).join(' ') || '일정 협의';
  const honorific = extra?.honorific || '대표님';
  if (tplKey === '사전안내_서류' || tplKey === '사전안내') {
    const devText = formatDevicesText(extra?.devices || ['naver', 'toss']);
    const docs = extra?.docs && extra.docs.length > 0 ? extra.docs : (['biz_reg', 'id_card'] as SmsDocKey[]);
    const docLine = formatDocsSummaryText(docs);
    const hasExt = docs.includes('ext_photo');
    const hasInt = docs.includes('int_photo');
    let photoSelfLine = '';
    if (!hasExt && !hasInt) {
      photoSelfLine = '- ※ 매장 간판 및 내부 사진은 방문 시 제가 직접 촬영하겠습니다.';
    } else if (!hasExt && hasInt) {
      photoSelfLine = '- ※ 매장 간판(외부) 사진은 방문 시 제가 직접 촬영하겠습니다.';
    } else if (hasExt && !hasInt) {
      photoSelfLine = '- ※ 매장 내부 사진은 방문 시 제가 직접 촬영하겠습니다.';
    }
    return cleanSmsSpacing(
      [
        '[하람아이앤씨 가맹점 사전 안내]',
        `안녕하십니까, ${name} ${honorific}!`,
        '귀 매장의 결제 시스템을 전담 관리하는 (주)하람아이앤씨 기술지원팀입니다.',
        `보안 기준 강화에 따른 결제 오류를 예방하고, 최신 결제 환경(애플페이·네이버페이 등)을 지원하기 위해 [${devText} 무상 추가 지원] 방문 점검을 순차 진행하고 있습니다.`,
        `■ 방문 예정: ${dt}`,
        '■ 지원 혜택: 기존 관리 가맹점 전용 무상 지원 (기기값·추가 약정 없음)',
        '■ 담당 엔지니어: 기술지원팀 허윤호 과장 (문의: 1811-9179)',
        '방문 시 결제 중단 없이 5분 내로 바로 개통해 드리기 위해 전산 사전 등록을 진행하고 있습니다. 원활한 교체를 위해 아래 서류를 미리 문자로 보내주시면 감사하겠습니다.',
        `- 사전 준비 서류: ${docLine}`,
        photoSelfLine,
        '시간 변경이 필요하시면 편하게 연락 부탁드립니다. 감사합니다.'
      ]
        .filter(Boolean)
        .join('\n')
    );
  }
  if (tplKey === '사전안내_간편') {
    const devText = formatDevicesText(extra?.devices || ['naver', 'toss']);
    return cleanSmsSpacing(
      [
        '[하람아이앤씨 가맹점 사전 안내]',
        `안녕하십니까, ${name} ${honorific}!`,
        '귀 매장의 결제 시스템을 전담 관리하는 (주)하람아이앤씨 기술지원팀입니다.',
        `보안 기준 강화에 따른 결제 오류 예방과 최신 결제 환경(애플페이·네이버페이 등) 지원을 위해 [${devText} 무상 추가 지원] 매장 방문 점검을 진행하고자 합니다.`,
        `- 방문 예정: ${dt} (영업에 지장 없도록 신속히 진행됩니다)`,
        '- 지원 내용: 기존 관리 가맹점 전용 무상 혜택 (기기값 및 추가 약정 없음)',
        '- 담당 엔지니어: 기술지원팀 허윤호 과장 (대표번호: 1811-9179)',
        '일정 조정이 필요하시면 언제든 편하게 회신해 주세요. 감사합니다.'
      ].join('\n')
    );
  }
  if (tplKey === '출발안내') {
    const devText = formatDevicesText(extra?.devices || ['naver', 'toss']);
    const etaPart = t ? `${t} 도착 예정이며, ` : '잠시 후 도착 예정이며, ';
    return cleanSmsSpacing(
      [
        `안녕하십니까, ${name} ${honorific}!`,
        '(주)하람아이앤씨 기술지원팀 허윤호 과장입니다.',
        `안내드린 [${devText} 무상 추가 지원] 방문을 위해 지금 매장으로 이동 중입니다.`,
        `${etaPart}결제 중단 없이 신속히 진행해 드리겠습니다.`,
        '잠시 후 뵙겠습니다. (문의: 1811-9179)'
      ].join('\n')
    );
  }
  if (tplKey === '폐업회수') {
    return cleanSmsSpacing(
      [
        `${name} 대표님 하람아이앤씨입니다`,
        joinPrefix(d, '장비회수 진행하도록 하겠습니다'),
        joinPrefix(t, '방문 예정입니다.'),
        `감사합니다.`
      ].join('\n')
    );
  }
  if (tplKey === '추가설치') {
    return cleanSmsSpacing(
      [
        `${name} 대표님 하람아이앤씨입니다`,
        joinPrefix(d, '멀티패드 회수 및 최신기기 교체건으로'),
        joinPrefix(t, '방문하도록 하겠습니다.'),
        `감사합니다.`
      ].join('\n')
    );
  }
  if (tplKey === '신규설치') {
    return cleanSmsSpacing(
      [
        `${name} 대표님 하람아이앤씨입니다`,
        joinPrefix(d, '신규 장비 설치 진행하도록 하겠습니다'),
        joinPrefix(t, '방문 예정입니다.'),
        `감사합니다.`
      ].join('\n')
    );
  }
  if (tplKey === 'AS') {
    return cleanSmsSpacing(
      [
        `${name} 대표님 하람아이앤씨입니다`,
        joinPrefix(d, '장비 점검(AS) 진행하도록 하겠습니다'),
        joinPrefix(t, '방문 예정입니다.'),
        `감사합니다.`
      ].join('\n')
    );
  }
  return cleanSmsSpacing(
    [
      `${name} 대표님 하람아이앤씨입니다`,
      joinPrefix(d, '매장 방문 진행하도록 하겠습니다'),
      joinPrefix(t, '방문 예정입니다.'),
      `감사합니다.`
    ].join('\n')
  );
}

const HARDCODED_DAY_RE = /(?:오늘(?:\([^)]*\))?|내일(?:\([^)]*\))?|모레(?:\([^)]*\))?|다음주\s*월요일(?:\([^)]*\))?|\d{1,2}월\s*\d{1,2}일(?:\([월화수목금토일]\))?)/;
const HARDCODED_TIME_RE = /(?:오전\s*중|오후\s*중|(?:오전|오후)?\s*\d{1,2}시(?:\s*\d{1,2}분)?경?)/;

export function applyTemplateVars(
  body: string,
  storeName: string,
  dayWord: string,
  timeWord: string,
  extra?: SmsExtraOpts
): string {
  const name = storeName.trim() || '가맹점';
  const d = dayWord.trim();
  const t = timeWord.trim();
  const devText = formatDevicesText(extra?.devices || ['naver', 'toss']);
  const docText = formatDocsSummaryText(extra?.docs || []);
  let out = body.replace(/\{상호\}/g, name);

  if (out.includes('{날짜}')) {
    out = out.replace(/\{날짜\}/g, d);
  } else {
    out = out.replace(HARDCODED_DAY_RE, d);
  }

  if (out.includes('{시간}')) {
    out = out.replace(/\{시간\}/g, t);
  } else {
    out = out.replace(HARDCODED_TIME_RE, t);
  }

  if (out.includes('{기기}')) {
    out = out.replace(/\{기기\}/g, devText);
  }
  if (out.includes('{서류}')) {
    out = out.replace(/\{서류\}/g, docText || '별도 준비 서류 없음');
  }

  return cleanSmsSpacing(out);
}

async function fetchBusinessCardAsPngBlob(): Promise<Blob> {
  const res = await fetch(BUSINESS_CARD_URL);
  if (!res.ok) throw new Error('명함 이미지를 불러오지 못했습니다.');
  const jpgBlob = await res.blob();
  return new Promise<Blob>((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const objUrl = URL.createObjectURL(jpgBlob);
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('canvas context error');
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((pngBlob) => {
          URL.revokeObjectURL(objUrl);
          if (pngBlob) resolve(pngBlob);
          else reject(new Error('PNG 변환 실패'));
        }, 'image/png');
      } catch (err) {
        URL.revokeObjectURL(objUrl);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objUrl);
      reject(new Error('이미지 로드 실패'));
    };
    img.src = objUrl;
  });
}

const BUILTIN_TPLS = [
  { key: '사전안내_서류', label: '① 사전안내(서류요청)' },
  { key: '사전안내_간편', label: '② 사전안내(간편)' },
  { key: '출발안내', label: '출발/도착안내' },
  { key: '폐업회수', label: '장비회수' },
  { key: '추가설치', label: '교체/추가설치' },
  { key: '신규설치', label: '신규설치' },
  { key: 'AS', label: 'AS/점검' },
  { key: '기본', label: '일반방문' }
];

const SPECIFIC_TIMES = ['9시경', '10시경', '11시경', '12시경', '13시경', '14시경', '15시경', '16시경', '17시경', '18시경'];

export type SmsModalProps = {
  rawStoreName: string;
  phone?: string;
  initialPhone?: string;
  altPhone?: string;
  workType?: string;
  note?: string;
  defaultDay?: string;
  eventDate?: string;
  queue?: SmsQueueItem[];
  initialQueueIndex?: number;
  onClose: () => void;
};

export function SmsModal({
  rawStoreName,
  phone,
  initialPhone,
  altPhone = '',
  workType = '',
  note = '',
  defaultDay = '오늘',
  eventDate = '',
  queue,
  initialQueueIndex = 0,
  onClose
}: SmsModalProps) {
  const hasQueue = Boolean(queue && queue.length > 1);
  const [queueIdx, setQueueIdx] = useState(initialQueueIndex);
  const curQueueItem = hasQueue && queue ? queue[queueIdx] || queue[0] : null;

  const activeRawStoreName = curQueueItem ? curQueueItem.rawStoreName : rawStoreName;
  const mainPhone = curQueueItem ? (curQueueItem.phone || '') : (phone || initialPhone || '');
  const curAltPhone = curQueueItem ? (curQueueItem.altPhone || '') : altPhone;
  const curWorkType = curQueueItem ? (curQueueItem.workType || '') : workType;
  const curNote = curQueueItem ? (curQueueItem.note || '') : note;

  const cleanedName = cleanStoreNameForSms(activeRawStoreName);

  const todayYmd = useMemo(() => toYmd(new Date()), []);
  const tomorrowYmd = useMemo(() => toYmd(addDays(new Date(), 1)), []);
  const hasDistinctEventDate = Boolean(eventDate && eventDate !== todayYmd && eventDate !== tomorrowYmd);
  const eventDateLabel = useMemo(() => (eventDate ? formatKoreanDate(eventDate) : ''), [eventDate]);

  const initialDayPreset: DayPresetKey = hasDistinctEventDate
    ? '일정일'
    : defaultDay === '내일'
      ? '내일'
      : '오늘';

  const initialCachedTemplates = useMemo(() => loadCustomSmsTemplates(), []);
  const initialDefaultId = useMemo(() => {
    const pinned = initialCachedTemplates.find((t) => typeof t.sort_order === 'number' && t.sort_order < 0);
    if (pinned) return pinned.id;
    const saved = loadDefaultSmsTplId();
    if (saved && initialCachedTemplates.some((t) => t.id === saved)) return saved;
    return null;
  }, [initialCachedTemplates]);

  const [phoneInput, setPhoneInput] = useState(mainPhone || curAltPhone || '');
  const [storeName, setStoreName] = useState(cleanedName);
  const [tplKey, setTplKey] = useState(() => inferDefaultTplKey(curWorkType, curNote));
  const [activeCustomId, setActiveCustomId] = useState<string | null>(initialDefaultId);
  const [defaultCustomId, setDefaultCustomId] = useState<string | null>(initialDefaultId);
  const [dayPreset, setDayPreset] = useState<DayPresetKey>(initialDayPreset);
  const [useExactDate, setUseExactDate] = useState(false);
  const [customDateYmd, setCustomDateYmd] = useState(() => eventDate || tomorrowYmd);
  const [timeMode, setTimeMode] = useState<TimeModeKey>('오후 중');
  const [specificTime, setSpecificTime] = useState('11시경');
  const [selectedDevices, setSelectedDevices] = useState<SmsDeviceKey[]>(() => inferDevicesFromNote(curNote));
  const [selectedDocs, setSelectedDocs] = useState<SmsDocKey[]>(() => inferDocsFromNote(curNote));
  const [honorific, setHonorific] = useState<SmsHonorificKey>('대표님');

  const initialDayWord = resolveDayWord(initialDayPreset, false, eventDate || tomorrowYmd, eventDate);
  const [body, setBody] = useState(() => {
    const initExtra: SmsExtraOpts = {
      devices: inferDevicesFromNote(curNote),
      docs: inferDocsFromNote(curNote)
    };
    if (initialDefaultId) {
      const defTpl = initialCachedTemplates.find((t) => t.id === initialDefaultId);
      if (defTpl) return applyTemplateVars(defTpl.body, cleanedName, initialDayWord, '오후 중', initExtra);
    }
    return buildBuiltinSmsText(inferDefaultTplKey(curWorkType, curNote), cleanedName, initialDayWord, '오후 중', initExtra);
  });

  const userManuallyEditedRef = useRef(false);
  const [customTemplates, setCustomTemplates] = useState<CustomSmsTemplate[]>(initialCachedTemplates);
  const [dbSynced, setDbSynced] = useState<'loading' | 'synced' | 'missing_table' | 'offline'>('loading');
  const [savingTplOpen, setSavingTplOpen] = useState(false);
  const [savingBusy, setSavingBusy] = useState(false);
  const [newTplName, setNewTplName] = useState('');

  // Inline editing state for an existing custom template
  const [editingTplId, setEditingTplId] = useState<string | null>(null);
  const [editTplName, setEditTplName] = useState('');
  const [editTplBody, setEditTplBody] = useState('');
  const [editBusy, setEditBusy] = useState(false);

  const [copied, setCopied] = useState(false);
  const [cardCopied, setCardCopied] = useState(false);
  const [cardBusy, setCardBusy] = useState(false);

  const activeDayWord = resolveDayWord(dayPreset, useExactDate, customDateYmd, eventDate);
  const activeTimeWord =
    timeMode === '비워두기'
      ? ''
      : timeMode === '시간설정'
        ? specificTime.trim()
        : timeMode;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Load templates from Supabase (shared across PC & phone)
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!navigator.onLine) {
        if (!cancelled) setDbSynced('offline');
        return;
      }
      try {
        const { data, error } = await supabase
          .from('sms_templates')
          .select('id, name, body, sort_order')
          .order('sort_order', { ascending: true })
          .order('created_at', { ascending: true });
        if (error) {
          const msg = `${error.message || ''} ${error.code || ''}`;
          if (!cancelled) {
            setDbSynced(msg.includes('42P01') || msg.includes('PGRST205') || msg.includes('sms_templates') ? 'missing_table' : 'offline');
          }
          return;
        }
        if (!cancelled && Array.isArray(data)) {
          const rows: CustomSmsTemplate[] = data.map((r) => ({
            id: String(r.id),
            name: String(r.name),
            body: String(r.body),
            sort_order: typeof r.sort_order === 'number' ? r.sort_order : 0
          }));
          setCustomTemplates(rows);
          saveCustomSmsTemplates(rows);
          setDbSynced('synced');

          const dbPinned = rows.find((r) => (r.sort_order ?? 0) < 0);
          if (dbPinned) {
            setDefaultCustomId(dbPinned.id);
            saveDefaultSmsTplId(dbPinned.id);
            if (!userManuallyEditedRef.current) {
              setActiveCustomId(dbPinned.id);
              setBody(applyTemplateVars(dbPinned.body, storeName, activeDayWord, activeTimeWord, { devices: selectedDevices, docs: selectedDocs }));
            }
          }
        }
      } catch {
        if (!cancelled) setDbSynced('offline');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const rebuildBody = (
    nextTplKey: string,
    nextCustomId: string | null,
    nextStore: string,
    nextDay: string,
    nextTime: string,
    templatesList: CustomSmsTemplate[] = customTemplates,
    nextExtra: SmsExtraOpts = { devices: selectedDevices, docs: selectedDocs, honorific }
  ) => {
    if (nextCustomId) {
      const found = templatesList.find((t) => t.id === nextCustomId);
      if (found) {
        setBody(applyTemplateVars(found.body, nextStore, nextDay, nextTime, nextExtra));
        return;
      }
    }
    setBody(buildBuiltinSmsText(nextTplKey, nextStore, nextDay, nextTime, nextExtra));
  };

  const handleToggleDevice = (dev: SmsDeviceKey) => {
    userManuallyEditedRef.current = true;
    const nextDevices = selectedDevices.includes(dev)
      ? selectedDevices.filter((x) => x !== dev)
      : [...selectedDevices, dev];
    setSelectedDevices(nextDevices);
    const isPreNotice = tplKey === '사전안내_서류' || tplKey === '사전안내_간편' || tplKey === '출발안내';
    const nextTpl = activeCustomId ? tplKey : isPreNotice ? tplKey : selectedDocs.length > 0 ? '사전안내_서류' : '사전안내_간편';
    if (!activeCustomId && nextTpl !== tplKey) setTplKey(nextTpl);
    rebuildBody(nextTpl, activeCustomId, storeName, activeDayWord, activeTimeWord, customTemplates, {
      devices: nextDevices,
      docs: selectedDocs,
      honorific
    });
  };

  const handleToggleDoc = (doc: SmsDocKey) => {
    userManuallyEditedRef.current = true;
    const nextDocs = selectedDocs.includes(doc)
      ? selectedDocs.filter((x) => x !== doc)
      : [...selectedDocs, doc];
    setSelectedDocs(nextDocs);
    const nextTpl = activeCustomId ? tplKey : nextDocs.length > 0 ? '사전안내_서류' : '사전안내_간편';
    if (!activeCustomId && nextTpl !== tplKey) setTplKey(nextTpl);
    rebuildBody(nextTpl, activeCustomId, storeName, activeDayWord, activeTimeWord, customTemplates, {
      devices: selectedDevices,
      docs: nextDocs,
      honorific
    });
  };

  const handleHonorificChange = (nextH: SmsHonorificKey) => {
    userManuallyEditedRef.current = true;
    setHonorific(nextH);
    rebuildBody(tplKey, activeCustomId, storeName, activeDayWord, activeTimeWord, customTemplates, {
      devices: selectedDevices,
      docs: selectedDocs,
      honorific: nextH
    });
  };

  // Queue navigation (연속 발송: 템플릿/날짜/시간 유지한 채 상호·번호·기기/서류 자동 교체)
  const goQueueIndex = (nextIdx: number) => {
    if (!queue || nextIdx < 0 || nextIdx >= queue.length) return;
    const item = queue[nextIdx];
    const nextCleaned = cleanStoreNameForSms(item.rawStoreName);
    const nextPhone = item.phone || item.altPhone || '';
    const nextDevs = inferDevicesFromNote(item.note);
    const nextDocs = inferDocsFromNote(item.note);
    setQueueIdx(nextIdx);
    setStoreName(nextCleaned);
    setPhoneInput(nextPhone);
    setSelectedDevices(nextDevs);
    setSelectedDocs(nextDocs);
    setCopied(false);
    const nextBuiltinKey = activeCustomId ? tplKey : inferDefaultTplKey(item.workType, item.note);
    if (!activeCustomId) setTplKey(nextBuiltinKey);
    rebuildBody(nextBuiltinKey, activeCustomId, nextCleaned, activeDayWord, activeTimeWord, customTemplates, {
      devices: nextDevs,
      docs: nextDocs
    });
  };

  const handleSelectBuiltin = (key: string) => {
    userManuallyEditedRef.current = true;
    setTplKey(key);
    setActiveCustomId(null);
    let nextDocs = selectedDocs;
    if (key === '사전안내_서류' && selectedDocs.length === 0) {
      nextDocs = ['biz_reg', 'id_card'];
      setSelectedDocs(nextDocs);
    } else if (key === '사전안내_간편') {
      nextDocs = [];
      setSelectedDocs([]);
    }
    rebuildBody(key, null, storeName, activeDayWord, activeTimeWord, customTemplates, {
      devices: selectedDevices,
      docs: nextDocs,
      honorific
    });
  };

  const handleSelectCustom = (tpl: CustomSmsTemplate) => {
    userManuallyEditedRef.current = true;
    setActiveCustomId(tpl.id);
    setBody(applyTemplateVars(tpl.body, storeName, activeDayWord, activeTimeWord, { devices: selectedDevices, docs: selectedDocs }));
  };

  const handleDayPresetChange = (nextPreset: DayPresetKey) => {
    userManuallyEditedRef.current = true;
    setDayPreset(nextPreset);
    const nextWord = resolveDayWord(nextPreset, useExactDate, customDateYmd, eventDate);
    rebuildBody(tplKey, activeCustomId, storeName, nextWord, activeTimeWord);
  };

  const handleToggleExactDate = () => {
    userManuallyEditedRef.current = true;
    const nextExact = !useExactDate;
    setUseExactDate(nextExact);
    const nextWord = resolveDayWord(dayPreset, nextExact, customDateYmd, eventDate);
    rebuildBody(tplKey, activeCustomId, storeName, nextWord, activeTimeWord);
  };

  const handleCustomDateChange = (ymd: string) => {
    userManuallyEditedRef.current = true;
    setCustomDateYmd(ymd);
    setDayPreset('직접선택');
    const nextWord = resolveDayWord('직접선택', useExactDate, ymd, eventDate);
    rebuildBody(tplKey, activeCustomId, storeName, nextWord, activeTimeWord);
  };

  const handleTimeModeChange = (nextMode: TimeModeKey) => {
    userManuallyEditedRef.current = true;
    setTimeMode(nextMode);
    const nextTime = nextMode === '비워두기' ? '' : nextMode === '시간설정' ? specificTime.trim() : nextMode;
    rebuildBody(tplKey, activeCustomId, storeName, activeDayWord, nextTime);
  };

  const handleTimeInputPicker = (hhmm: string) => {
    const parts = hhmm.split(':');
    if (parts.length !== 2) return;
    const h = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    if (isNaN(h) || isNaN(m)) return;
    const formatted = m === 0 ? `${h}시경` : `${h}시 ${m}분경`;
    userManuallyEditedRef.current = true;
    setTimeMode('시간설정');
    setSpecificTime(formatted);
    rebuildBody(tplKey, activeCustomId, storeName, activeDayWord, formatted);
  };

  const handleSaveCustomTemplate = async () => {
    const name = newTplName.trim();
    const text = body.trim();
    if (!name) {
      alert('템플릿 이름을 입력해 주세요. (예: 멀티패드 교체, 도착 10분전)');
      return;
    }
    if (!text) {
      alert('저장할 문자 내용을 입력해 주세요.');
      return;
    }
    let reusableBody = text;
    if (storeName.trim()) {
      reusableBody = reusableBody.split(storeName.trim()).join('{상호}');
    }
    if (activeDayWord.trim() && !reusableBody.includes('{날짜}')) {
      reusableBody = reusableBody.replace(activeDayWord.trim(), '{날짜}');
    }
    if (activeTimeWord.trim() && !reusableBody.includes('{시간}')) {
      reusableBody = reusableBody.replace(activeTimeWord.trim(), '{시간}');
    }

    setSavingBusy(true);
    try {
      let savedRow: CustomSmsTemplate | null = null;
      if (navigator.onLine && dbSynced !== 'missing_table') {
        const { data, error } = await supabase
          .from('sms_templates')
          .upsert({ name, body: reusableBody, updated_at: new Date().toISOString() }, { onConflict: 'name' })
          .select('id, name, body, sort_order')
          .single();
        if (!error && data) {
          savedRow = { id: String(data.id), name: String(data.name), body: String(data.body), sort_order: data.sort_order ?? 0 };
          setDbSynced('synced');
        } else if (error) {
          const msg = `${error.message || ''} ${error.code || ''}`;
          if (msg.includes('42P01') || msg.includes('PGRST205') || msg.includes('sms_templates')) {
            setDbSynced('missing_table');
          }
        }
      }

      const existing = customTemplates.find((t) => t.name === name);
      const finalRow: CustomSmsTemplate = savedRow || {
        id: existing ? existing.id : `local_${Date.now()}`,
        name,
        body: reusableBody,
        sort_order: existing?.sort_order ?? 0
      };
      const next = existing
        ? customTemplates.map((t) => (t.name === name ? finalRow : t))
        : [...customTemplates, finalRow];

      setCustomTemplates(next);
      saveCustomSmsTemplates(next);
      setActiveCustomId(finalRow.id);
      setNewTplName('');
      setSavingTplOpen(false);
    } finally {
      setSavingBusy(false);
    }
  };

  // Start inline editing an existing template
  const startEditTemplate = (tpl: CustomSmsTemplate) => {
    setEditingTplId(tpl.id);
    setEditTplName(tpl.name);
    setEditTplBody(tpl.body);
    setSavingTplOpen(false);
  };

  const handleUpdateCustomTemplate = async () => {
    if (!editingTplId) return;
    const name = editTplName.trim();
    const rawBody = editTplBody.trim();
    if (!name || !rawBody) {
      alert('템플릿 이름과 내용을 모두 입력해 주세요.');
      return;
    }
    setEditBusy(true);
    try {
      if (navigator.onLine && dbSynced === 'synced' && !editingTplId.startsWith('local_')) {
        const { error } = await supabase
          .from('sms_templates')
          .update({ name, body: rawBody, updated_at: new Date().toISOString() })
          .eq('id', editingTplId);
        if (error) {
          alert(`템플릿 수정 오류: ${error.message}`);
          return;
        }
      }
      const next = customTemplates.map((t) =>
        t.id === editingTplId ? { ...t, name, body: rawBody } : t
      );
      setCustomTemplates(next);
      saveCustomSmsTemplates(next);
      if (activeCustomId === editingTplId) {
        setBody(applyTemplateVars(rawBody, storeName, activeDayWord, activeTimeWord));
      }
      setEditingTplId(null);
    } finally {
      setEditBusy(false);
    }
  };

  // Pin / Unpin default template (synced via sort_order = -1 in Supabase)
  const handleToggleDefaultTemplate = async (tpl: CustomSmsTemplate) => {
    const isAlreadyDefault = defaultCustomId === tpl.id;
    const nextDefaultId = isAlreadyDefault ? null : tpl.id;
    setDefaultCustomId(nextDefaultId);
    saveDefaultSmsTplId(nextDefaultId);

    const next = customTemplates
      .map((t) => ({
        ...t,
        sort_order: nextDefaultId && t.id === nextDefaultId ? -1 : 0
      }))
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0));
    setCustomTemplates(next);
    saveCustomSmsTemplates(next);

    if (navigator.onLine && dbSynced === 'synced') {
      try {
        await supabase.from('sms_templates').update({ sort_order: 0 }).lt('sort_order', 0);
        if (nextDefaultId && !nextDefaultId.startsWith('local_')) {
          await supabase.from('sms_templates').update({ sort_order: -1 }).eq('id', nextDefaultId);
        }
      } catch {
        // ignore
      }
    }
  };

  const handleDeleteCustomTemplate = async (tpl: CustomSmsTemplate) => {
    const next = customTemplates.filter((t) => t.id !== tpl.id);
    setCustomTemplates(next);
    saveCustomSmsTemplates(next);
    if (activeCustomId === tpl.id) setActiveCustomId(null);
    if (defaultCustomId === tpl.id) {
      setDefaultCustomId(null);
      saveDefaultSmsTplId(null);
    }
    if (editingTplId === tpl.id) setEditingTplId(null);

    if (navigator.onLine && dbSynced === 'synced' && !tpl.id.startsWith('local_')) {
      try {
        await supabase.from('sms_templates').delete().eq('id', tpl.id);
      } catch {
        // ignore
      }
    }
  };

  const handleCopy = async () => {
    if (!body.trim()) return;
    try {
      await navigator.clipboard.writeText(body);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      alert('복사에 실패했습니다. 문구를 직접 선택해 복사해 주세요.');
    }
  };

  const handleCopyBusinessCard = async () => {
    setCardBusy(true);
    try {
      const pngBlob = await fetchBusinessCardAsPngBlob();
      if (navigator.clipboard && typeof ClipboardItem !== 'undefined') {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
        setCardCopied(true);
        setTimeout(() => setCardCopied(false), 2200);
      } else {
        handleDownloadBusinessCard();
      }
    } catch {
      // Fallback: download image so user can attach immediately from gallery
      handleDownloadBusinessCard();
      alert('이 브라우저에서는 이미지 직접 복사가 제한되어 명함 이미지를 저장했습니다. 문자창에서 바로 첨부해 주세요.');
    } finally {
      setCardBusy(false);
    }
  };

  const handleShareCardWithText = async () => {
    setCardBusy(true);
    try {
      const res = await fetch(BUSINESS_CARD_URL);
      const blob = await res.blob();
      const file = new File([blob], '하람아이앤씨_명함.jpg', { type: 'image/jpeg' });
      const nav = navigator as Navigator & { canShare?: (data?: ShareData) => boolean };
      if (nav.share && (!nav.canShare || nav.canShare({ files: [file] }))) {
        await nav.share({
          title: '하람아이앤씨 방문 안내',
          text: body,
          files: [file]
        });
      } else {
        await handleCopy();
        await handleCopyBusinessCard();
      }
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError') {
        await handleCopyBusinessCard();
      }
    } finally {
      setCardBusy(false);
    }
  };

  const handleDownloadBusinessCard = () => {
    const a = document.createElement('a');
    a.href = BUSINESS_CARD_URL;
    a.download = '하람아이앤씨_명함.jpg';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  const handleOpenSmsApp = () => {
    const cleanNum = phoneInput.replace(/[^0-9+*#]/g, '');
    const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    const sep = isIOS ? '&' : '?';
    window.location.href = `sms:${cleanNum}${sep}body=${encodeURIComponent(body)}`;
  };

  const chipStyle = (active: boolean) => ({
    fontSize: 11,
    padding: '4px 8px',
    borderRadius: 999,
    border: `1px solid ${active ? '#2563eb' : '#d1d5db'}`,
    background: active ? '#2563eb' : '#f9fafb',
    color: active ? '#fff' : '#374151',
    fontWeight: active ? 700 : 500,
    cursor: 'pointer'
  });

  const nextMonDate = useMemo(() => getNextMonday(new Date()), []);
  const nextMonShort = `${nextMonDate.getMonth() + 1}/${nextMonDate.getDate()}`;

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(15, 23, 42, 0.55)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 12
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 460,
          maxHeight: '92vh',
          overflow: 'hidden',
          background: '#fff',
          borderRadius: 14,
          boxShadow: '0 20px 50px rgba(0,0,0,0.28)',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {/* Sticky Header (X 버튼 1시 방향 상단 고정) */}
        <div
          style={{
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '11px 14px',
            borderBottom: '1px solid #e5e7eb',
            background: '#f8fafc',
            borderTopLeftRadius: 14,
            borderTopRightRadius: 14
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 14, color: '#0f172a', minWidth: 0 }}>
            <MessageSquare size={15} color="#2563eb" style={{ flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>문자 초안 · {storeName}</span>
          </div>
          <button type="button" className="btn-ghost" onClick={onClose} style={{ padding: 4, flexShrink: 0 }} title="닫기">
            <X size={17} />
          </button>
        </div>

        {/* Queue Bar (일정 전체 연속 발송 모드) */}
        {hasQueue && queue && (
          <div
            style={{
              flexShrink: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 6,
              padding: '7px 12px',
              background: '#eff6ff',
              borderBottom: '1px solid #bfdbfe',
              fontSize: 11.5
            }}
          >
            <button
              type="button"
              disabled={queueIdx <= 0}
              onClick={() => goQueueIndex(queueIdx - 1)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 2,
                padding: '3px 8px',
                borderRadius: 6,
                border: '1px solid #93c5fd',
                background: queueIdx <= 0 ? '#f1f5f9' : '#fff',
                color: queueIdx <= 0 ? '#94a3b8' : '#1d4ed8',
                fontWeight: 700,
                cursor: queueIdx <= 0 ? 'default' : 'pointer'
              }}
            >
              <ChevronLeft size={13} /> 이전
            </button>
            <div style={{ fontWeight: 800, color: '#1e3a8a', textAlign: 'center', minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              연속 발송 {queueIdx + 1} / {queue.length}
            </div>
            <button
              type="button"
              disabled={queueIdx >= queue.length - 1}
              onClick={() => goQueueIndex(queueIdx + 1)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 2,
                padding: '3px 9px',
                borderRadius: 6,
                border: '1px solid #2563eb',
                background: queueIdx >= queue.length - 1 ? '#f1f5f9' : '#2563eb',
                color: queueIdx >= queue.length - 1 ? '#94a3b8' : '#fff',
                fontWeight: 800,
                cursor: queueIdx >= queue.length - 1 ? 'default' : 'pointer'
              }}
            >
              다음 매장 <ChevronRight size={13} />
            </button>
          </div>
        )}

        {/* Scrollable Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: 13, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {/* 받는번호 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 11, color: '#6b7280', width: 52, flexShrink: 0, fontWeight: 600 }}>받는번호</span>
            <input
              type="text"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder="전화번호 입력 (예: 010-1234-5678)"
              style={{ flex: 1, fontSize: 12, padding: '5px 8px' }}
            />
            {mainPhone && curAltPhone && mainPhone !== curAltPhone && (
              <button
                type="button"
                onClick={() => setPhoneInput(phoneInput === mainPhone ? curAltPhone : mainPhone)}
                style={{ fontSize: 10, padding: '4px 7px', borderRadius: 6, border: '1px solid #d1d5db', background: '#f9fafb' }}
                title="다른 번호로 전환"
              >
                번호전환
              </button>
            )}
          </div>

          {/* 표시상호 */}
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ fontSize: 11, color: '#6b7280', width: 52, flexShrink: 0, fontWeight: 600 }}>표시상호</span>
            <input
              type="text"
              value={storeName}
              onChange={(e) => {
                const v = e.target.value;
                setStoreName(v);
                rebuildBody(tplKey, activeCustomId, v, activeDayWord, activeTimeWord);
              }}
              placeholder="문자 호칭용 상호명"
              style={{ flex: 1, fontSize: 12, padding: '5px 8px' }}
            />
            <button
              type="button"
              onClick={() => {
                const next = storeName === cleanedName ? activeRawStoreName : cleanedName;
                setStoreName(next);
                rebuildBody(tplKey, activeCustomId, next, activeDayWord, activeTimeWord);
              }}
              style={{ fontSize: 11, padding: '4px 8px', borderRadius: 6, border: '1px solid #d1d5db', background: '#f9fafb' }}
            >
              원본
            </button>
          </div>

          {/* 1) 기본 업무 문구 */}
          <div>
            <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 5, fontWeight: 600 }}>1) 기본 업무 문구</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {BUILTIN_TPLS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => handleSelectBuiltin(t.key)}
                  style={chipStyle(!activeCustomId && tplKey === t.key)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>

          {/* 내 저장 템플릿 (수정 · 기본값 고정 · 클라우드 동기화) */}
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 10, padding: '8px 10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6, gap: 6 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: '#334155' }}>
                  ★ 내 저장 템플릿 ({customTemplates.length})
                </span>
                {dbSynced === 'synced' && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 10, color: '#0f766e', background: '#ccfbf1', padding: '1px 6px', borderRadius: 999, fontWeight: 700 }}>
                    <Cloud size={10} /> 기기 동기화
                  </span>
                )}
                {dbSynced === 'missing_table' && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 10, color: '#b45309', background: '#fef3c7', padding: '1px 6px', borderRadius: 999, fontWeight: 700 }}>
                    <CloudOff size={10} /> SQL 실행 필요
                  </span>
                )}
                {dbSynced === 'offline' && (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 10, color: '#64748b', background: '#e2e8f0', padding: '1px 6px', borderRadius: 999, fontWeight: 600 }}>
                    <CloudOff size={10} /> 로컬 캐시
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSavingTplOpen((v) => !v);
                  setEditingTplId(null);
                }}
                style={{
                  fontSize: 11,
                  padding: '2px 8px',
                  borderRadius: 999,
                  background: '#fff',
                  border: '1px solid #cbd5e1',
                  color: '#1d4ed8',
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  cursor: 'pointer'
                }}
              >
                <Plus size={11} /> 현재 문구 저장
              </button>
            </div>

            {savingTplOpen && (
              <div style={{ display: 'flex', gap: 5, marginBottom: 7 }}>
                <input
                  type="text"
                  value={newTplName}
                  onChange={(e) => setNewTplName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSaveCustomTemplate();
                    }
                  }}
                  placeholder="템플릿 이름 (예: 멀티패드 교체, 도착 10분전)"
                  style={{ flex: 1, fontSize: 11, padding: '4px 8px', background: '#fff' }}
                />
                <button
                  type="button"
                  disabled={savingBusy}
                  onClick={handleSaveCustomTemplate}
                  className="btn-primary"
                  style={{ fontSize: 11, padding: '4px 10px' }}
                >
                  {savingBusy ? '저장중' : '저장'}
                </button>
              </div>
            )}

            {/* 템플릿 직접 수정 박스 */}
            {editingTplId && (
              <div style={{ background: '#fff', border: '1px solid #93c5fd', borderRadius: 8, padding: 8, marginBottom: 7, display: 'flex', flexDirection: 'column', gap: 5 }}>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: '#1d4ed8' }}>
                  ✏️ 템플릿 수정 (변수: {'{상호}'}, {'{날짜}'}, {'{시간}'})
                </div>
                <input
                  type="text"
                  value={editTplName}
                  onChange={(e) => setEditTplName(e.target.value)}
                  placeholder="템플릿 이름"
                  style={{ fontSize: 11.5, padding: '4px 7px' }}
                />
                <textarea
                  rows={4}
                  value={editTplBody}
                  onChange={(e) => setEditTplBody(e.target.value)}
                  style={{ fontSize: 11.5, lineHeight: 1.45, padding: 6, borderRadius: 6, border: '1px solid #cbd5e1' }}
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 5 }}>
                  <button type="button" className="btn-ghost" onClick={() => setEditingTplId(null)} style={{ fontSize: 11, padding: '3px 8px' }}>
                    취소
                  </button>
                  <button type="button" className="btn-primary" disabled={editBusy} onClick={handleUpdateCustomTemplate} style={{ fontSize: 11, padding: '3px 10px' }}>
                    {editBusy ? '저장중' : '수정 저장'}
                  </button>
                </div>
              </div>
            )}

            {customTemplates.length === 0 ? (
              <div style={{ fontSize: 11, color: '#94a3b8' }}>
                자주 쓰는 문구를 수정한 뒤 [+ 현재 문구 저장]을 누르면 PC·폰·지도에 자동 동기화됩니다.
              </div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {customTemplates.map((tpl) => {
                  const isAct = activeCustomId === tpl.id;
                  const isDef = defaultCustomId === tpl.id;
                  return (
                    <span
                      key={tpl.id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 3,
                        borderRadius: 999,
                        padding: '3px 6px 3px 7px',
                        fontSize: 11,
                        background: isAct ? '#0f766e' : '#fff',
                        color: isAct ? '#fff' : '#0f172a',
                        border: `1px solid ${isAct ? '#0f766e' : isDef ? '#f59e0b' : '#cbd5e1'}`,
                        fontWeight: isAct ? 700 : 500
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleDefaultTemplate(tpl)}
                        title={isDef ? '기본 템플릿 해제' : '기본 템플릿으로 고정 (열 때 자동 선택)'}
                        style={{ background: 'none', border: 'none', padding: 1, color: isDef ? '#f59e0b' : isAct ? '#99f6e4' : '#cbd5e1', cursor: 'pointer', display: 'inline-flex' }}
                      >
                        <Star size={11} fill={isDef ? '#f59e0b' : 'none'} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectCustom(tpl)}
                        style={{ background: 'none', border: 'none', padding: 0, color: 'inherit', fontSize: 11, fontWeight: 'inherit', cursor: 'pointer' }}
                      >
                        {tpl.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEditTemplate(tpl)}
                        title="템플릿 수정"
                        style={{ background: 'none', border: 'none', padding: 1, color: isAct ? '#ccfbf1' : '#64748b', cursor: 'pointer', display: 'inline-flex' }}
                      >
                        <Pencil size={10} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomTemplate(tpl)}
                        title="템플릿 삭제"
                        style={{ background: 'none', border: 'none', padding: 1, color: isAct ? '#ccfbf1' : '#94a3b8', cursor: 'pointer', display: 'inline-flex' }}
                      >
                        <Trash2 size={10} />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {/* 설치기기 & 요청서류 체크 선택 */}
          <div style={{ background: '#f0f9ff', border: '1px solid #bae6fd', borderRadius: 10, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4, gap: 6 }}>
                <span style={{ fontSize: 11, color: '#0369a1', fontWeight: 700 }}>설치기기 선택</span>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                  <span style={{ fontSize: 10, color: '#64748b' }}>호칭:</span>
                  {(['대표님', '사장님'] as SmsHonorificKey[]).map((h) => (
                    <button
                      key={h}
                      type="button"
                      onClick={() => handleHonorificChange(h)}
                      style={{
                        fontSize: 10,
                        padding: '1px 6px',
                        borderRadius: 999,
                        border: `1px solid ${honorific === h ? '#0284c7' : '#cbd5e1'}`,
                        background: honorific === h ? '#0284c7' : '#fff',
                        color: honorific === h ? '#fff' : '#475569',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      {h}
                    </button>
                  ))}
                </div>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {SMS_DEVICE_OPTIONS.map((opt) => {
                  const checked = selectedDevices.includes(opt.key);
                  return (
                    <label
                      key={opt.key}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '3px 9px',
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: checked ? 700 : 500,
                        background: checked ? '#0284c7' : '#fff',
                        color: checked ? '#fff' : '#334155',
                        border: `1px solid ${checked ? '#0284c7' : '#cbd5e1'}`,
                        cursor: 'pointer',
                        userSelect: 'none'
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleDevice(opt.key)}
                        style={{ margin: 0, width: 12, height: 12, accentColor: '#0284c7' }}
                      />
                      {opt.label}
                    </label>
                  );
                })}
              </div>
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
                <span style={{ fontSize: 11, color: '#0369a1', fontWeight: 700 }}>요청서류 선택 (미체크 시 서류 없는 간편안내)</span>
                {selectedDocs.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      userManuallyEditedRef.current = true;
                      setSelectedDocs([]);
                      const nextTpl = activeCustomId ? tplKey : '사전안내_간편';
                      if (!activeCustomId && tplKey !== '사전안내_간편') setTplKey('사전안내_간편');
                      rebuildBody(nextTpl, activeCustomId, storeName, activeDayWord, activeTimeWord, customTemplates, {
                        devices: selectedDevices,
                        docs: [],
                        honorific
                      });
                    }}
                    style={{ fontSize: 10, padding: '1px 6px', borderRadius: 999, border: '1px solid #cbd5e1', background: '#fff', color: '#64748b', cursor: 'pointer' }}
                  >
                    전체 해제
                  </button>
                )}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {SMS_DOC_OPTIONS.map((opt) => {
                  const checked = selectedDocs.includes(opt.key);
                  return (
                    <label
                      key={opt.key}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        padding: '3px 9px',
                        borderRadius: 999,
                        fontSize: 11,
                        fontWeight: checked ? 700 : 500,
                        background: checked ? '#0f766e' : '#fff',
                        color: checked ? '#fff' : '#334155',
                        border: `1px solid ${checked ? '#0f766e' : '#cbd5e1'}`,
                        cursor: 'pointer',
                        userSelect: 'none'
                      }}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleDoc(opt.key)}
                        style={{ margin: 0, width: 12, height: 12, accentColor: '#0f766e' }}
                      />
                      {opt.label}
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          {/* 2) 방문 날짜 */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5, gap: 6 }}>
              <span style={{ fontSize: 11, color: '#6b7280', fontWeight: 600 }}>2) 방문 날짜</span>
              <button
                type="button"
                onClick={handleToggleExactDate}
                style={{
                  fontSize: 10,
                  padding: '2px 7px',
                  borderRadius: 999,
                  border: `1px solid ${useExactDate ? '#0f766e' : '#cbd5e1'}`,
                  background: useExactDate ? '#ccfbf1' : '#fff',
                  color: useExactDate ? '#0f766e' : '#475569',
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  cursor: 'pointer'
                }}
                title="내일 대신 '12월 15일(화)'처럼 날짜+요일로 표기"
              >
                <Calendar size={10} /> 날짜+요일 표기 {useExactDate ? 'ON' : 'OFF'}
              </button>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, alignItems: 'center' }}>
              {hasDistinctEventDate && (
                <button
                  type="button"
                  onClick={() => handleDayPresetChange('일정일')}
                  style={chipStyle(dayPreset === '일정일')}
                >
                  일정({eventDateLabel})
                </button>
              )}
              {(['오늘', '내일', '모레'] as DayPresetKey[]).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => handleDayPresetChange(d)}
                  style={chipStyle(dayPreset === d)}
                >
                  {d}
                </button>
              ))}
              <button
                type="button"
                onClick={() => handleDayPresetChange('다음주 월요일')}
                style={chipStyle(dayPreset === '다음주 월요일')}
              >
                다음주 월({nextMonShort})
              </button>
              <button
                type="button"
                onClick={() => handleDayPresetChange('비워두기')}
                style={chipStyle(dayPreset === '비워두기')}
              >
                비워두기
              </button>
              <input
                type="date"
                value={customDateYmd}
                onChange={(e) => handleCustomDateChange(e.target.value)}
                title="직접 날짜 선택"
                style={{
                  fontSize: 11,
                  padding: '2px 6px',
                  borderRadius: 8,
                  border: `1px solid ${dayPreset === '직접선택' ? '#2563eb' : '#d1d5db'}`,
                  background: dayPreset === '직접선택' ? '#eff6ff' : '#fff',
                  color: '#1e293b',
                  height: 25
                }}
              />
            </div>
          </div>

          {/* 3) 방문 시간 */}
          <div>
            <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 5, fontWeight: 600 }}>3) 방문 시간</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
              {(['오전 중', '오후 중', '시간설정', '비워두기'] as TimeModeKey[]).map((tm) => (
                <button
                  key={tm}
                  type="button"
                  onClick={() => handleTimeModeChange(tm)}
                  style={chipStyle(timeMode === tm)}
                >
                  {tm === '시간설정' ? '시간 설정' : tm}
                </button>
              ))}
            </div>
          </div>

          {timeMode === '시간설정' && (
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {SPECIFIC_TIMES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      userManuallyEditedRef.current = true;
                      setSpecificTime(st);
                      rebuildBody(tplKey, activeCustomId, storeName, activeDayWord, st);
                    }}
                    style={chipStyle(specificTime === st)}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input
                  type="text"
                  value={specificTime}
                  onChange={(e) => {
                    const v = e.target.value;
                    userManuallyEditedRef.current = true;
                    setSpecificTime(v);
                    rebuildBody(tplKey, activeCustomId, storeName, activeDayWord, v);
                  }}
                  placeholder="직접 입력 (예: 11시 30분경, 14시~15시)"
                  style={{ flex: 1, fontSize: 12, padding: '4px 8px', background: '#fff' }}
                />
                <input
                  type="time"
                  onChange={(e) => handleTimeInputPicker(e.target.value)}
                  title="시간 선택"
                  style={{ fontSize: 11, padding: '3px 6px', borderRadius: 6, border: '1px solid #d1d5db', background: '#fff' }}
                />
              </div>
            </div>
          )}

          {/* 4) 문자 본문 */}
          <div>
            <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 4, fontWeight: 600 }}>
              4) 문자 내용 확인 및 수정 (자동 발송되지 않습니다)
            </div>
            <textarea
              rows={6}
              value={body}
              onChange={(e) => {
                userManuallyEditedRef.current = true;
                setBody(e.target.value);
              }}
              style={{ width: '100%', fontSize: 12, lineHeight: 1.55, padding: 8, borderRadius: 8, border: '1px solid #cbd5e1', resize: 'vertical' }}
            />
          </div>

          {/* 5) 하람아이앤씨 명함 원탭 복사 · 공유 */}
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '7px 9px',
              borderRadius: 10,
              background: '#f1f5f9',
              border: '1px solid #cbd5e1'
            }}
          >
            <img
              src={BUSINESS_CARD_URL}
              alt="하람아이앤씨 명함"
              style={{ width: 58, height: 34, objectFit: 'cover', borderRadius: 5, border: '1px solid #cbd5e1', flexShrink: 0, background: '#fff' }}
            />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 11, fontWeight: 800, color: '#0f172a' }}>하람아이앤씨 명함</div>
              <div style={{ fontSize: 10, color: '#64748b' }}>복사 후 문자창에 바로 붙여넣기</div>
            </div>
            <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
              <button
                type="button"
                disabled={cardBusy}
                onClick={handleCopyBusinessCard}
                style={{
                  fontSize: 10.5,
                  padding: '5px 8px',
                  borderRadius: 7,
                  border: `1px solid ${cardCopied ? '#16a34a' : '#2563eb'}`,
                  background: cardCopied ? '#dcfce7' : '#eff6ff',
                  color: cardCopied ? '#15803d' : '#1d4ed8',
                  fontWeight: 800,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3,
                  cursor: 'pointer'
                }}
              >
                {cardCopied ? <Check size={11} /> : <ImageIcon size={11} />}
                {cardCopied ? '복사됨!' : '명함 복사'}
              </button>
              <button
                type="button"
                disabled={cardBusy}
                onClick={handleShareCardWithText}
                title="모바일 공유 시트로 명함+문구 함께 보내기"
                style={{
                  fontSize: 10.5,
                  padding: '5px 7px',
                  borderRadius: 7,
                  border: '1px solid #cbd5e1',
                  background: '#fff',
                  color: '#334155',
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 2,
                  cursor: 'pointer'
                }}
              >
                <Share2 size={11} /> 공유
              </button>
              <button
                type="button"
                onClick={handleDownloadBusinessCard}
                title="명함 이미지 저장"
                style={{
                  fontSize: 10.5,
                  padding: '5px 6px',
                  borderRadius: 7,
                  border: '1px solid #cbd5e1',
                  background: '#fff',
                  color: '#475569',
                  display: 'inline-flex',
                  alignItems: 'center',
                  cursor: 'pointer'
                }}
              >
                <Download size={11} />
              </button>
            </div>
          </div>
        </div>

        {/* Sticky Footer */}
        <div
          style={{
            flexShrink: 0,
            display: 'flex',
            gap: 8,
            padding: '10px 13px',
            borderTop: '1px solid #e5e7eb',
            background: '#f8fafc',
            borderBottomLeftRadius: 14,
            borderBottomRightRadius: 14
          }}
        >
          <button
            type="button"
            onClick={handleCopy}
            style={{
              flex: 1,
              padding: '8px 10px',
              borderRadius: 8,
              border: '1px solid #cbd5e1',
              background: copied ? '#dcfce7' : '#fff',
              color: copied ? '#15803d' : '#1e293b',
              fontWeight: 700,
              fontSize: 12,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 5,
              cursor: 'pointer'
            }}
          >
            {copied ? <Check size={14} /> : <Copy size={14} />}
            {copied ? '복사됨!' : '문구 복사'}
          </button>
          <button
            type="button"
            onClick={handleOpenSmsApp}
            className="btn-primary"
            style={{
              flex: 1.4,
              padding: '8px 10px',
              borderRadius: 8,
              fontWeight: 800,
              fontSize: 12,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 5
            }}
          >
            📱 문자앱 열기
          </button>
        </div>
      </div>
    </div>
  );
}
