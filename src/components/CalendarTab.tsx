import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  Building2,
  Camera,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  ClipboardList,
  Copy,
  Download,
  ExternalLink,
  MapPin,
  MessageSquare,
  Pencil,
  Phone,
  Plus,
  Repeat,
  Square,
  Package,
  Trash2,
  Wrench,
  X
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { fetchAllRows } from '../lib/fetchAll';
import { PhotoItem, uploadCompressedPhoto } from '../lib/imageUpload';
import { getPendingQueue, loadReadCache, removePendingOp, saveReadCache, safeInsert } from '../lib/offlineQueue';
import { pushTrashItem } from '../lib/trashStack';
import { extractSummaryTag, getWorkTagStyle } from '../lib/workTagColors';
import { extractImagesFromClipboardEvent, readImagesFromClipboard } from '../lib/clipboardImage';
import { PhotoStrip } from './PhotoStrip';
import { extractHaramMapUrl } from './MapRouteModal';
import { EquipmentItem, fetchEquipmentsCached } from '../lib/equipmentMatch';
import { EquipmentPreviewBar } from './EquipmentPreviewBar';
import { EditingVisitLog, FieldReportModal, FieldTaskKind } from './FieldReportModal';
import { SmsModal, SmsQueueItem } from './SmsModal';

type EventKind = '일반' | '기념일' | '중요';
type RepeatRule = 'none' | 'weekly' | 'monthly' | 'yearly';
type AlertSlot = 'am' | 'pm' | 'both';
type WorkType = '방문' | '전화' | '원격' | '기타';

type CalEvent = {
  id: string;
  event_date: string;
  title: string;
  memo?: string;
  done?: boolean;
  remind_time?: string;
  event_kind?: EventKind;
  repeat_rule?: RepeatRule;
  alert_days?: number[];
  alert_slot?: AlertSlot;
};

type WorkRecord = {
  id: string;
  visit_date: string;
  company_id: string | null;
  work_type?: WorkType;
  summary: string;
  photos?: PhotoItem[];
  companies?: { name: string; mobile?: string | null; tel?: string | null } | null;
};

type Company = {
  id: string;
  name: string;
  biz_no?: string;
  owner_name?: string | null;
  address?: string | null;
  mobile?: string | null;
  tel?: string | null;
  lat?: number | null;
  lng?: number | null;
  van?: string | null;
  installed_equipments?: { name: string; category?: string; qty?: number; old?: boolean; contract?: string }[];
  support_history?: { date?: string; orderNo?: string; type?: string; status?: string; regUser?: string; charger?: string; summary?: string }[];
};
type CachedDailyWeather = { date: string; code: number; tMin: number; tMax: number; windMax: number; precipProb: number };

type ParsedRouteStop = {
  order: number;
  workType: string;
  name: string;
  note: string;
  companyId?: string;
  bizNo?: string;
};

type ParsedRoute = {
  title: string;
  routeMemo: string;
  stops: ParsedRouteStop[];
  url: string | null;
};

const WORK_TYPES: WorkType[] = ['방문', '전화', '원격', '기타'];
const ALERT_DAY_OPTIONS = [7, 3, 1];

function fmt(y: number, m: number, d: number) {
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const PHONE_LINE_RE = /^(?:0\d{1,2}-\d{3,4}-\d{4}|0\d{8,10}|1[568]\d{2}-\d{4})$/;

function getCompanyPrimaryPhone(c?: { mobile?: string | null; tel?: string | null } | null): string {
  if (!c) return '';
  return String(c.mobile || c.tel || '').trim();
}

function splitPhoneAndBody(rawSummary: string, fallbackPhone?: string): { phone: string; body: string } {
  const lines = String(rawSummary || '').replace(/\r/g, '').split('\n');
  const first = (lines[0] || '').trim();
  if (first && PHONE_LINE_RE.test(first)) {
    const rest = lines.slice(1).join('\n').replace(/^\n+/, '').trim();
    return { phone: first, body: rest };
  }
  return { phone: String(fallbackPhone || '').trim(), body: String(rawSummary || '').trim() };
}

function formatWorkRecordForCopy(storeName: string, phone: string, body: string): string {
  const headerLines = [storeName.trim(), phone.trim()].filter(Boolean);
  const cleanBody = body.trim();
  if (headerLines.length > 0 && cleanBody) {
    return `${headerLines.join('\n')}\n\n${cleanBody}`;
  }
  return [...headerLines, cleanBody].filter(Boolean).join('\n');
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function todayStr() {
  const n = new Date();
  return fmt(n.getFullYear(), n.getMonth(), n.getDate());
}

function matchesDate(ev: CalEvent, dateStr: string): boolean {
  if (ev.event_date === dateStr) return true;
  const rule = ev.repeat_rule || 'none';
  if (rule === 'none' || dateStr < ev.event_date) return false;
  const orig = new Date(`${ev.event_date}T00:00:00`);
  const target = new Date(`${dateStr}T00:00:00`);
  if (rule === 'weekly') return orig.getDay() === target.getDay();
  if (rule === 'monthly') return orig.getDate() === target.getDate();
  if (rule === 'yearly') return orig.getMonth() === target.getMonth() && orig.getDate() === target.getDate();
  return false;
}

function getWeekRange(baseDateStr: string) {
  const d = new Date(`${baseDateStr}T00:00:00`);
  const day = d.getDay();
  const diffToMon = day === 0 ? -6 : 1 - day;
  const mon = new Date(d);
  mon.setDate(d.getDate() + diffToMon);
  const sun = new Date(mon);
  sun.setDate(mon.getDate() + 6);
  const f = (x: Date) => fmt(x.getFullYear(), x.getMonth(), x.getDate());
  return { start: f(mon), end: f(sun) };
}



function extractStopMeta(rawLine: string) {
  let line = rawLine.trim();
  let companyId = '';
  let bizNo = '';
  const metaMatch = line.match(/\s*\{\{([^}]+)\}\}\s*$/);
  if (metaMatch) {
    line = line.slice(0, metaMatch.index).trim();
    for (const part of metaMatch[1].split('|')) {
      if (part.startsWith('#id:')) companyId = part.slice(4).trim();
      else if (part.startsWith('#biz:')) bizNo = part.slice(5).replace(/[^0-9]/g, '');
    }
  }
  return { line, companyId, bizNo };
}

function parseMemoStops(memo?: string): ParsedRouteStop[] {
  if (!memo) return [];
  const stops: ParsedRouteStop[] = [];
  for (const rawLine of memo.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('🗺️') || trimmed.startsWith('📝')) continue;
    const { line, companyId, bizNo } = extractStopMeta(trimmed);
    const m = line.match(/^(\d+)\.\s*(?:\[([^\]]+)\])?\s*(.+)$/);
    if (m) {
      const body = (m[3] || '').trim();
      const splitIdx = body.search(/\s+-\s+/);
      const name = (splitIdx >= 0 ? body.slice(0, splitIdx) : body).trim();
      const note = (splitIdx >= 0 ? body.slice(splitIdx).replace(/^\s+-\s+/, '') : '').trim();
      if (name && !name.startsWith('http')) {
        stops.push({
          order: Number(m[1]),
          workType: (m[2] || '').trim(),
          name,
          note,
          ...(companyId ? { companyId } : {}),
          ...(bizNo ? { bizNo } : {})
        });
      }
    } else if (stops.length > 0 && !/^https?:\/\//.test(line)) {
      // 여러 줄로 입력된 업무 메모가 다음 줄로 넘어간 경우 직전 정차지 메모에 안전하게 병합
      const last = stops[stops.length - 1];
      if (line) last.note = last.note ? `${last.note}
${line}` : line;
      if (!last.companyId && companyId) last.companyId = companyId;
      if (!last.bizNo && bizNo) last.bizNo = bizNo;
    }
  }
  return stops;
}

function inferTaskKind(workType?: string, note?: string): FieldTaskKind {
  const s = `${workType || ''} ${note || ''}`;
  if (/입고|출고/.test(s)) return '입고/출고';
  if (/시리얼/.test(s)) return '시리얼공유';
  if (/폐업|회수|철거/.test(s)) return '폐업회수';
  if (/네이버|토스|커넥트|프론트/.test(s)) return '네이버/토스 설치';
  if (/추가\s*설치/.test(s)) return '추가설치';
  if (/신규\s*설치|신규/.test(s)) return '신규설치';
  return 'AS/교체';
}

function parseSharedRouteText(raw: string): ParsedRoute | null {
  const text = raw.trim();
  if (!text) return null;
  const url = extractHaramMapUrl(text);
  const hasHeader = text.includes('[방문 경로]') || text.includes('[최적 경로');
  const hasArrow = /1\.\s*(\[[^\]]+\])?.+→/.test(text);
  if (!hasHeader && !hasArrow && !url) return null;

  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  let title = '';
  let routeMemo = '';
  const stops: ParsedRouteStop[] = [];

  for (const line of lines) {
    if (line.includes('[방문 경로]') || line.includes('[최적 경로')) {
      title = line.replace(/^🗺️\s*/, '').trim();
    } else if (line.startsWith('📝 메모:') || line.startsWith('메모:')) {
      routeMemo = line.replace(/^📝\s*메모:\s*|^메모:\s*/, '').trim();
    } else if (/^1\./.test(line) && line.includes('→')) {
      const parts = line.split('→').map((p) => p.trim()).filter(Boolean);
      parts.forEach((p, idx) => {
        const m = p.match(/^(\d+)\.\s*(?:\[([^\]]+)\])?\s*([^(]+?)(?:\((.+)\))?$/);
        if (m) {
          stops.push({
            order: Number(m[1]) || idx + 1,
            workType: (m[2] || '').trim(),
            name: (m[3] || '').trim(),
            note: (m[4] || '').trim()
          });
        } else {
          stops.push({ order: idx + 1, workType: '', name: p.replace(/^\d+\.\s*/, ''), note: '' });
        }
      });
    }
  }

  if (!title) {
    title = stops.length > 0
      ? `[방문 경로] ${stops[0].name}${stops.length > 1 ? ` 외 ${stops.length - 1}곳` : ''}`
      : '[방문 경로] 지도 공유 경로';
  }

  return { title, routeMemo, stops, url };
}

export function CalendarTab({ initialDate }: { initialDate?: string }) {
  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth());
  const [selected, setSelected] = useState(initialDate || todayStr());

  const [allEvents, setAllEvents] = useState<CalEvent[]>([]);
  const [records, setRecords] = useState<WorkRecord[]>([]);
  const [companies, setCompanies] = useState<Company[]>([]);
  const [equipments, setEquipments] = useState<EquipmentItem[]>([]);

  const [addMode, setAddMode] = useState<'work' | 'event'>('work');
  const [fieldReportInit, setFieldReportInit] = useState<{ companyId?: string; companyName?: string; taskKind?: FieldTaskKind; note?: string; editingLog?: EditingVisitLog } | null>(null);

  // 일정 입력
  const [eventTitle, setEventTitle] = useState('');
  const [eventMemo, setEventMemo] = useState('');
  const [eventKind, setEventKind] = useState<EventKind>('일반');

  // 일정 수정
  const [editingEvId, setEditingEvId] = useState<string | null>(null);
  const [editEvDate, setEditEvDate] = useState('');
  const [editEvTitle, setEditEvTitle] = useState('');
  const [editEvMemo, setEditEvMemo] = useState('');
  const [editEvKind, setEditEvKind] = useState<EventKind>('일반');
  const [editEvRemind, setEditEvRemind] = useState('');
  const [repeatRule, setRepeatRule] = useState<RepeatRule>('none');
  const [eventRemind, setEventRemind] = useState('');
  const [alertDays, setAlertDays] = useState<number[]>([1]);
  const [alertSlot, setAlertSlot] = useState<AlertSlot>('am');

  // 업무기록 입력 + 검색형 업체 선택
  const [workType, setWorkType] = useState<WorkType>('방문');
  const [companyId, setCompanyId] = useState('');
  const [companySearch, setCompanySearch] = useState('');
  const [showCompanyPick, setShowCompanyPick] = useState(false);
  const [workSummary, setWorkSummary] = useState('');
  const [workPhone, setWorkPhone] = useState('');
  const [copiedRecId, setCopiedRecId] = useState<string | null>(null);
  const [savedCopyToast, setSavedCopyToast] = useState(false);
  const [workPhotos, setWorkPhotos] = useState<PhotoItem[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [showQuickCompany, setShowQuickCompany] = useState(false);
  const [quickCompanyName, setQuickCompanyName] = useState('');
  const workFileRef = useRef<HTMLInputElement | null>(null);

  // 업무기록 수정 (사진 추가/삭제 포함)
  const [editingRecId, setEditingRecId] = useState<string | null>(null);
  const [editRecType, setEditRecType] = useState<WorkType>('방문');
  const [editRecCompanyId, setEditRecCompanyId] = useState('');
  const [editRecSummary, setEditRecSummary] = useState('');
  const [editRecPhotos, setEditRecPhotos] = useState<PhotoItem[]>([]);
  const [uploadingEditPhoto, setUploadingEditPhoto] = useState(false);
  const editWorkFileRef = useRef<HTMLInputElement | null>(null);

  // 경로 텍스트 가져오기
  const [routeImportOpen, setRouteImportOpen] = useState(false);
  const [routeRawText, setRouteRawText] = useState('');
  const [routeImportMode, setRouteImportMode] = useState<'single' | 'split'>('single');
  const [routeImportMsg, setRouteImportMsg] = useState('');

  const [copiedWeekly, setCopiedWeekly] = useState(false);
  const [copiedBizKey, setCopiedBizKey] = useState<string | null>(null);
  const [copiedAddrKey, setCopiedAddrKey] = useState<string | null>(null);
  const [expandedStopInfo, setExpandedStopInfo] = useState<Record<string, boolean>>({});
  const [prepOpenEv, setPrepOpenEv] = useState<Record<string, boolean>>({});
  const [prepChecked, setPrepChecked] = useState<Record<string, boolean>>({});
  const [copiedPrepEvId, setCopiedPrepEvId] = useState<string | null>(null);
  const [memoPrepRules, setMemoPrepRules] = useState<{ trigger: string; item: string }[]>([]);
  const [smsTarget, setSmsTarget] = useState<{
    rawStoreName: string;
    phone?: string;
    altPhone?: string;
    workType?: string;
    note?: string;
    defaultDay?: string;
    eventDate?: string;
    queue?: SmsQueueItem[];
    initialQueueIndex?: number;
  } | null>(null);
  const [exportingExcel, setExportingExcel] = useState(false);

  useEffect(() => {
    if (initialDate) {
      setSelected(initialDate);
      const d = new Date(`${initialDate}T00:00:00`);
      if (!isNaN(d.getTime())) {
        setYear(d.getFullYear());
        setMonth(d.getMonth());
      }
    }
  }, [initialDate]);

  const loadCompanies = async () => {
    try {
      if (!navigator.onLine) throw new Error('offline');
      const data = await fetchAllRows<Company>('companies', 'id, name, biz_no, owner_name, address, mobile, tel, lat, lng, van, installed_equipments, support_history', 'name', true);
      saveReadCache('companies_lite', data);
      setCompanies(data);
    } catch {
      setCompanies(await loadReadCache<Company[]>('companies_lite', []));
    }
  };

  const loadMonth = async () => {
    const start = fmt(year, month, 1);
    const lastDay = new Date(year, month + 1, 0).getDate();
    const end = fmt(year, month, lastDay);
    const pendingEvs: CalEvent[] = getPendingQueue()
      .filter((op) => op.table === 'calendar_events')
      .map((op) => ({
        id: `pending_${op.id}`,
        event_date: String(op.payload.event_date || ''),
        title: `[대기] ${String(op.payload.title || '')}`,
        memo: String(op.payload.memo || ''),
        done: false,
        event_kind: (op.payload.event_kind as EventKind) || '일반',
        repeat_rule: (op.payload.repeat_rule as RepeatRule) || 'none',
        alert_days: (op.payload.alert_days as number[]) || [],
        alert_slot: (op.payload.alert_slot as AlertSlot) || 'am'
      }));
    const pendingRecs: WorkRecord[] = getPendingQueue()
      .filter((op) => op.table === 'visit_logs')
      .map((op) => ({
        id: `pending_${op.id}`,
        visit_date: String(op.payload.visit_date || ''),
        company_id: (op.payload.company_id as string) || null,
        work_type: (op.payload.work_type as WorkType) || '방문',
        summary: `[대기] ${String(op.payload.summary || '')}`
      }));

    try {
      if (!navigator.onLine) throw new Error('offline');
      const [evRes, recRes] = await Promise.all([
        supabase
          .from('calendar_events')
          .select('id, event_date, title, memo, done, remind_time, event_kind, repeat_rule, alert_days, alert_slot')
          .order('created_at'),
        supabase
          .from('visit_logs')
          .select('id, visit_date, company_id, work_type, summary, photos, companies(name, mobile, tel)')
          .gte('visit_date', start)
          .lte('visit_date', end)
          .order('created_at', { ascending: false })
      ]);
      if (evRes.data) {
        saveReadCache('events', evRes.data);
        setAllEvents([...(evRes.data as CalEvent[]), ...pendingEvs]);
      }
      if (recRes.data) {
        saveReadCache(`records_${year}_${month}`, recRes.data);
        setRecords([...pendingRecs, ...(recRes.data as unknown as WorkRecord[])]);
      }
    } catch {
      const cachedEv = await loadReadCache<CalEvent[]>('events', []);
      const cachedRec = await loadReadCache<WorkRecord[]>(`records_${year}_${month}`, []);
      setAllEvents([...cachedEv, ...pendingEvs]);
      setRecords([...pendingRecs, ...cachedRec]);
    }
  };

  const loadEquipments = async () => {
    const list = await fetchEquipmentsCached();
    setEquipments(list);
    try {
      const { data } = await supabase.from('memos').select('content').limit(100);
      if (Array.isArray(data)) {
        const parsed: { trigger: string; item: string }[] = [];
        for (const row of data) {
          const text = String(row.content || '');
          for (const rawLine of text.split(/\r?\n/)) {
            const m = rawLine.trim().match(/^([A-Za-z0-9가-힣._/-]{2,24})\s*(?:=>|->|→)\s*(.+)$/);
            if (m && m[1] && m[2]) {
              parsed.push({ trigger: m[1].trim(), item: m[2].trim() });
            }
          }
        }
        setMemoPrepRules(parsed);
      }
    } catch {
      // ignore offline
    }
  };

  useEffect(() => {
    loadCompanies();
    loadEquipments();
  }, []);

  useEffect(() => {
    loadMonth();
    const channel = supabase
      .channel(`realtime-cal-v60-${year}-${month}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'calendar_events' }, loadMonth)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'visit_logs' }, loadMonth)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'companies' }, loadCompanies)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'equipments' }, loadEquipments)
      .subscribe();
    const onRestored = () => loadMonth();
    window.addEventListener('sidenote:restored', onRestored);
    return () => {
      window.removeEventListener('sidenote:restored', onRestored);
      supabase.removeChannel(channel);
    };
  }, [year, month]);

  const parsedRoute = parseSharedRouteText(routeRawText);

  const openRouteImporter = async () => {
    setRouteImportOpen((v) => !v);
    setRouteImportMsg('');
    if (!routeImportOpen && navigator.clipboard?.readText) {
      try {
        const clip = await navigator.clipboard.readText();
        if (parseSharedRouteText(clip)) setRouteRawText(clip);
      } catch {
        // ignore
      }
    }
  };

  const handleImportRoute = async () => {
    if (!parsedRoute) return;
    if (routeImportMode === 'single') {
      const lines: string[] = [];
      if (parsedRoute.routeMemo) lines.push(`📝 ${parsedRoute.routeMemo}`);
      parsedRoute.stops.forEach((s) => {
        const wt = s.workType ? `[${s.workType}] ` : '';
        const note = s.note ? ` - ${s.note}` : '';
        lines.push(`${s.order}. ${wt}${s.name}${note}`);
      });
      if (parsedRoute.url) lines.push(`🗺️ ${parsedRoute.url}`);

      await safeInsert(
        'calendar_events',
        {
          event_date: selected,
          title: parsedRoute.title,
          memo: lines.join('\n'),
          event_kind: '중요',
          repeat_rule: 'none',
          remind_time: '',
          alert_days: [],
          alert_slot: 'am',
          done: false
        },
        `방문경로 일정(${selected}): ${parsedRoute.title}`
      );
      setRouteImportMsg('일정 1건으로 깔끔하게 등록했습니다!');
    } else {
      const list = parsedRoute.stops.length > 0
        ? parsedRoute.stops
        : [{ order: 1, workType: '', name: parsedRoute.title, note: parsedRoute.routeMemo }];

      for (const s of list) {
        const normName = s.name.replace(/\s+/g, '').toLowerCase();
        const matched = companies.find((c) => {
          const cn = c.name.replace(/\s+/g, '').toLowerCase();
          return cn === normName || cn.includes(normName) || normName.includes(cn);
        });
        const wt = s.workType ? `[${s.workType}] ` : '';
        const summary = `${s.order}번 방문 · ${wt}${matched ? '' : s.name + ' '}${s.note || '현장 방문'}`.trim();
        await safeInsert(
          'visit_logs',
          {
            visit_date: selected,
            company_id: matched?.id || null,
            work_type: '방문',
            summary,
            photos: []
          },
          `방문기록(${selected}): ${s.name}`
        );
      }
      setRouteImportMsg(`업체별 업무기록 ${list.length}건으로 등록했습니다!`);
    }

    setRouteRawText('');
    await loadMonth();
    setTimeout(() => {
      setRouteImportOpen(false);
      setRouteImportMsg('');
    }, 1200);
  };

  const toggleAlertDay = (d: number) => {
    setAlertDays((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d].sort((a, b) => b - a)));
  };

  const addEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!eventTitle.trim()) return;
    if (parseSharedRouteText(eventTitle)) {
      setRouteRawText(eventTitle);
      setEventTitle('');
      setRouteImportOpen(true);
      return;
    }
    await safeInsert(
      'calendar_events',
      {
        event_date: selected,
        title: eventTitle.trim(),
        memo: eventMemo.trim(),
        event_kind: eventKind,
        repeat_rule: eventKind === '기념일' && repeatRule === 'none' ? 'yearly' : repeatRule,
        remind_time: eventRemind || '',
        alert_days: alertDays,
        alert_slot: alertSlot,
        done: false
      },
      `일정(${selected}): ${eventTitle.trim()}`
    );
    setEventTitle('');
    setEventMemo('');
    setEventRemind('');
    loadMonth();
  };

  const startEditEvent = (ev: CalEvent) => {
    setEditingEvId(ev.id);
    setEditEvDate(ev.event_date || selected);
    setEditEvTitle(ev.title || '');
    setEditEvMemo(ev.memo || '');
    setEditEvKind(ev.event_kind || '일반');
    setEditEvRemind(ev.remind_time || '');
  };

  const saveEditEvent = async (id: string) => {
    if (!editEvTitle.trim()) return;
    const { error } = await supabase
      .from('calendar_events')
      .update({
        event_date: editEvDate || selected,
        title: editEvTitle.trim(),
        memo: editEvMemo.trim(),
        event_kind: editEvKind,
        remind_time: editEvRemind || ''
      })
      .eq('id', id);
    if (error) {
      alert(`일정 수정 실패: ${error.message}`);
      return;
    }
    setEditingEvId(null);
    await loadMonth();
  };

  const toggleEventDone = async (ev: CalEvent) => {
    setAllEvents((prev) => prev.map((x) => (x.id === ev.id ? { ...x, done: !x.done } : x)));
    if (ev.id.startsWith('pending_')) return;
    const { error } = await supabase.from('calendar_events').update({ done: !ev.done }).eq('id', ev.id);
    if (error) alert(`일정 상태 변경 실패: ${error.message}`);
    await loadMonth();
  };

  const removeEvent = async (id: string) => {
    const target = allEvents.find((x) => x.id === id);
    if (!confirm(`'${target?.title || '이 일정'}'을(를) 삭제할까요?\n(삭제 후 최근 5개까지 상단 [복구]에서 되돌릴 수 있습니다)`)) return;
    if (target) {
      pushTrashItem('calendar_events', target.event_kind === '기념일' ? '기념일' : '일정', `${target.event_date} · ${target.title}`, target as unknown as Record<string, unknown>);
    }
    setAllEvents((prev) => prev.filter((x) => x.id !== id));
    if (id.startsWith('pending_')) {
      removePendingOp(id);
      return;
    }
    const { error } = await supabase.from('calendar_events').delete().eq('id', id);
    if (error) alert(`일정 삭제 실패: ${error.message}`);
    await loadMonth();
  };

  const addQuickCompany = async () => {
    if (!quickCompanyName.trim()) return;
    const { data } = await supabase.from('companies').insert({ name: quickCompanyName.trim() }).select('id, name').single();
    if (data) {
      setQuickCompanyName('');
      setShowQuickCompany(false);
      setCompanyId(data.id);
      setCompanySearch(data.name);
      loadCompanies();
    }
  };

  const handleWorkPhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setUploadingPhoto(true);
    try {
      const uploaded: PhotoItem[] = [];
      for (const f of files) uploaded.push(await uploadCompressedPhoto(f, 'work'));
      setWorkPhotos((prev) => [...prev, ...uploaded]);
    } catch {
      alert('사진 업로드 실패. 네트워크를 확인해 주세요.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handleEditWorkPhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setUploadingEditPhoto(true);
    try {
      const uploaded: PhotoItem[] = [];
      for (const f of files) uploaded.push(await uploadCompressedPhoto(f, 'work'));
      setEditRecPhotos((prev) => [...prev, ...uploaded]);
    } catch {
      alert('사진 업로드 실패. 네트워크를 확인해 주세요.');
    } finally {
      setUploadingEditPhoto(false);
    }
  };

  const uploadWorkImageFiles = async (files: File[], isEdit: boolean) => {
    if (files.length === 0) return;
    if (isEdit) setUploadingEditPhoto(true);
    else setUploadingPhoto(true);
    try {
      const uploaded: PhotoItem[] = [];
      for (const f of files) uploaded.push(await uploadCompressedPhoto(f, 'work'));
      if (isEdit) setEditRecPhotos((prev) => [...prev, ...uploaded]);
      else setWorkPhotos((prev) => [...prev, ...uploaded]);
    } catch {
      alert('사진 업로드 실패. 네트워크를 확인해 주세요.');
    } finally {
      if (isEdit) setUploadingEditPhoto(false);
      else setUploadingPhoto(false);
    }
  };

  const handlePasteWorkPhoto = async (isEdit: boolean) => {
    const res = await readImagesFromClipboard();
    if (res.error) { alert(res.error); return; }
    await uploadWorkImageFiles(res.files, isEdit);
  };

  const saveWorkRecordCore = async (alsoCopy: boolean) => {
    if (!workSummary.trim() && !companyId && workPhotos.length === 0) return;
    if (!companyId && parseSharedRouteText(workSummary)) {
      setRouteRawText(workSummary);
      setWorkSummary('');
      setRouteImportOpen(true);
      return;
    }
    const matchedCo = companies.find((c) => c.id === companyId);
    const storeName = matchedCo?.name || companySearch.trim();
    const dbPhone = getCompanyPrimaryPhone(matchedCo);
    const cleanPhone = workPhone.trim();
    const rawBody = workSummary.trim();
    const parsed = splitPhoneAndBody(rawBody, cleanPhone || dbPhone);
    // Custom phone (not matching company DB phone) is preserved on line 1 of summary
    const finalSummary =
      cleanPhone && cleanPhone !== dbPhone && !PHONE_LINE_RE.test((rawBody.split('\n')[0] || '').trim())
        ? (rawBody ? `${cleanPhone}\n${rawBody}` : cleanPhone)
        : rawBody;

    await safeInsert(
      'visit_logs',
      {
        visit_date: selected,
        company_id: companyId || null,
        work_type: workType,
        summary: finalSummary,
        photos: workPhotos
      },
      `업무기록(${selected}): ${(storeName || rawBody).slice(0, 20)}`
    );

    if (alsoCopy) {
      const copyText = formatWorkRecordForCopy(storeName, cleanPhone || parsed.phone || dbPhone, parsed.body);
      if (copyText) {
        await copyTextSafe(copyText);
        setSavedCopyToast(true);
        setTimeout(() => setSavedCopyToast(false), 1800);
      }
    }

    setWorkSummary('');
    setWorkPhone('');
    setCompanyId('');
    setCompanySearch('');
    setWorkPhotos([]);
    loadMonth();
  };

  const addWorkRecord = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveWorkRecordCore(false);
  };

  const copyWorkRecord = async (rec: WorkRecord) => {
    const storeName = rec.companies?.name || '';
    const dbPhone = getCompanyPrimaryPhone(rec.companies);
    const parsedTag = extractSummaryTag(rec.summary);
    const baseText = parsedTag.tag ? parsedTag.rest : (rec.summary || '');
    const { phone, body } = splitPhoneAndBody(baseText, dbPhone);
    const text = formatWorkRecordForCopy(storeName, phone, body);
    await copyTextSafe(text);
    setCopiedRecId(rec.id);
    setTimeout(() => setCopiedRecId((prev) => (prev === rec.id ? null : prev)), 1600);
  };

  const saveEditRecord = async (id: string) => {
    const { error } = await supabase
      .from('visit_logs')
      .update({
        work_type: editRecType,
        company_id: editRecCompanyId || null,
        summary: editRecSummary.trim(),
        photos: editRecPhotos
      })
      .eq('id', id);
    if (error) {
      alert(`업무기록 수정 실패: ${error.message}`);
      return;
    }
    setEditingRecId(null);
    await loadMonth();
  };

  const removeWorkRecord = async (id: string) => {
    const target = records.find((x) => x.id === id);
    const label = target?.companies?.name ? `${target.companies.name} 업무기록` : (target?.summary?.split('\n')[0]?.slice(0, 28) || '이 업무기록');
    if (!confirm(`'${label}'을(를) 삭제할까요?\n(삭제 후 최근 5개까지 상단 [복구]에서 되돌릴 수 있습니다)`)) return;
    if (target) {
      pushTrashItem('visit_logs', '업무기록', `${target.visit_date} · ${label}`, target as unknown as Record<string, unknown>);
    }
    setRecords((prev) => prev.filter((x) => x.id !== id));
    if (id.startsWith('pending_')) {
      removePendingOp(id);
      return;
    }
    const { error } = await supabase.from('visit_logs').delete().eq('id', id);
    if (error) alert(`업무기록 삭제 실패: ${error.message}`);
    await loadMonth();
  };

  const copyWeeklySummary = async () => {
    const { start, end } = getWeekRange(selected);
    const [evRes, recRes] = await Promise.all([
      supabase
        .from('calendar_events')
        .select('id, event_date, title, memo, done, event_kind, remind_time, repeat_rule')
        .order('event_date')
        .order('created_at'),
      supabase
        .from('visit_logs')
        .select('id, visit_date, work_type, summary, companies(name)')
        .gte('visit_date', start)
        .lte('visit_date', end)
        .order('visit_date')
        .order('created_at')
    ]);

    const dayNames = ['일', '월', '화', '수', '목', '금', '토'];
    const weekDates: string[] = [];
    const cur = new Date(`${start}T00:00:00`);
    for (let i = 0; i < 7; i++) {
      weekDates.push(fmt(cur.getFullYear(), cur.getMonth(), cur.getDate()));
      cur.setDate(cur.getDate() + 1);
    }

    const fetchedEvents = (evRes.data || []) as CalEvent[];
    const fetchedRecs = (recRes.data || []) as any[];

    const lines: string[] = [`[주간 업무 보고] ${start} (월) ~ ${end} (일)`, ''];
    let totalEv = 0;
    let doneEv = 0;
    let totalRec = 0;

    for (const ds of weekDates) {
      const dow = dayNames[new Date(`${ds}T00:00:00`).getDay()];
      const dayEvs = fetchedEvents.filter((ev) => matchesDate(ev, ds));
      const dayRecs = fetchedRecs.filter((r) => r.visit_date === ds);
      if (dayEvs.length === 0 && dayRecs.length === 0) continue;

      lines.push(`■ ${ds} (${dow})`);

      if (dayRecs.length > 0) {
        lines.push('  [업무 기록]');
        for (const r of dayRecs) {
          totalRec++;
          const wt = r.work_type ? `[${r.work_type}] ` : '';
          const comp = r.companies?.name ? `${r.companies.name}` : '일반 업무';
          const summaryLines = String(r.summary || '(내용 없음)').split(/\r?\n/);
          if (summaryLines.length === 1) {
            lines.push(`  - ${wt}${comp}: ${summaryLines[0]}`);
          } else {
            lines.push(`  - ${wt}${comp}`);
            for (const sl of summaryLines) {
              const trimmed = sl.trim();
              if (!trimmed) continue;
              // 값이 비어 있는 항목("특이사항 :", "메모 :" 등)은 보고서에서 깔끔하게 생략
              if (/^(?:특이사항|비고|메모)\s*[:：]\s*$/.test(trimmed)) continue;
              lines.push(`      ${trimmed}`);
            }
          }
        }
      }

      // 해당 날짜에 현장보고(업무기록)가 이미 있으면 중복되는 [방문 경로] 일정은 제외 (예정일 경로 및 일반 일정은 유지)
      const filteredDayEvs = dayRecs.length > 0
        ? dayEvs.filter((ev) => !ev.title.includes('[방문 경로]'))
        : dayEvs;

      if (filteredDayEvs.length > 0) {
        lines.push('  [일정 · 조치내역]');
        for (const ev of filteredDayEvs) {
          totalEv++;
          if (ev.done) doneEv++;
          const status = ev.done ? '[완료]' : '[예정]';
          const kind = ev.event_kind && ev.event_kind !== '일반' ? `[${ev.event_kind}] ` : '';
          const timeStr = ev.remind_time ? ` (${ev.remind_time})` : '';
          lines.push(`  - ${status} ${kind}${ev.title}${timeStr}`);
          if (ev.memo && ev.memo.trim()) {
            const memoLines = ev.memo.split(/\r?\n/);
            for (const ml of memoLines) {
              const trimmed = ml.trim();
              if (!trimmed || trimmed.startsWith('🗺️ http')) continue;
              lines.push(`      ${trimmed}`);
            }
          }
        }
      }

      lines.push('');
    }

    if (totalEv === 0 && totalRec === 0) {
      lines.push('등록된 주간 일정 및 업무 기록이 없습니다.');
    } else {
      lines.push(`총계: 업무기록 ${totalRec}건 / 일정 ${totalEv}건 (완료 ${doneEv}건)`);
    }

    await navigator.clipboard.writeText(lines.join('\n'));
    setCopiedWeekly(true);
    setTimeout(() => setCopiedWeekly(false), 2000);
  };

  const exportMonthExcel = async () => {
    setExportingExcel(true);
    try {
      const XLSX = await import('xlsx');
      const monthPrefix = `${year}-${String(month + 1).padStart(2, '0')}`;
      const recRows = records
        .slice()
        .sort((a, b) => a.visit_date.localeCompare(b.visit_date))
        .map((r) => ({
          날짜: r.visit_date,
          구분: r.work_type || '방문',
          가맹점명: r.companies?.name || '일반 업무',
          업무내용: r.summary || '',
          사진수: r.photos?.length || 0
        }));

      const monthEvents = allEvents
        .filter((ev) => ev.event_date.startsWith(monthPrefix))
        .sort((a, b) => a.event_date.localeCompare(b.event_date))
        .map((ev) => ({
          날짜: ev.event_date,
          구분: ev.event_kind || '일반',
          상태: ev.done ? '완료' : '예정',
          제목: ev.title,
          상세메모: ev.memo || ''
        }));

      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(recRows.length > 0 ? recRows : [{ 안내: '해당 월 업무기록 없음' }]),
        '업무기록'
      );
      XLSX.utils.book_append_sheet(
        wb,
        XLSX.utils.json_to_sheet(monthEvents.length > 0 ? monthEvents : [{ 안내: '해당 월 일정 없음' }]),
        '일정'
      );
      XLSX.writeFile(wb, `SideNote_${year}년${String(month + 1).padStart(2, '0')}월_업무기록.xlsx`);
    } catch {
      alert('엑셀 내보내기에 실패했습니다.');
    } finally {
      setExportingExcel(false);
    }
  };

  const today = todayStr();
  const upcomingBadges: { label: string; dday: number; date: string; kind: EventKind }[] = [];
  for (let offset = 0; offset <= 7; offset++) {
    const d = new Date(`${today}T00:00:00`);
    d.setDate(d.getDate() + offset);
    const ds = fmt(d.getFullYear(), d.getMonth(), d.getDate());
    for (const ev of allEvents) {
      if ((ev.event_kind === '기념일' || ev.event_kind === '중요') && matchesDate(ev, ds)) {
        upcomingBadges.push({ label: ev.title, dday: offset, date: ds, kind: ev.event_kind });
      }
    }
  }

  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = [
    ...Array(firstWeekday).fill(null),
    ...Array.from({ length: daysInMonth }, (_, i) => i + 1)
  ];

  const recordDateSet = new Set(records.map((r) => r.visit_date));
  const selectedEvents = allEvents.filter((ev) => matchesDate(ev, selected));
  const selectedRecords = records.filter((r) => r.visit_date === selected);

  // 이번 달 통계
  const monthVisitCnt = records.filter((r) => (r.work_type || '방문') === '방문').length;
  const monthCallCnt = records.filter((r) => r.work_type === '전화').length;
  const monthRemoteCnt = records.filter((r) => r.work_type === '원격').length;

  // 검색형 업체 선택 후보
  const cq = companySearch.trim().toLowerCase();
  const filteredCompanies = cq
    ? companies.filter((c) => c.name.toLowerCase().includes(cq) || (c.biz_no || '').includes(cq)).slice(0, 20)
    : companies.slice(0, 15);

  let selectedForecast: CachedDailyWeather | undefined;
  try {
    const raw = localStorage.getItem('dock_weather_daily_cache');
    if (raw) {
      const list: CachedDailyWeather[] = JSON.parse(raw);
      selectedForecast = list.find((d) => d.date === selected);
    }
  } catch {
    // ignore
  }

  const prevMonth = () => {
    if (month === 0) { setYear(year - 1); setMonth(11); } else setMonth(month - 1);
  };
  const nextMonth = () => {
    if (month === 11) { setYear(year + 1); setMonth(0); } else setMonth(month + 1);
  };
  const goToday = () => {
    const n = new Date();
    setYear(n.getFullYear());
    setMonth(n.getMonth());
    setSelected(today);
  };

  const normStoreKey = (raw: string) =>
    String(raw || '')
      .replace(/^\s*(?:\([A-Za-z0-9가-힣,.\s-]{1,8}\)\s*)+/, '')
      .replace(/\s*\(구\s*[,\s.][^)]*\)/g, '')
      .replace(/[^A-Za-z0-9가-힣]/g, '')
      .toLowerCase();

  const findCompanyForStore = (storeName: string, companyId?: string, bizNo?: string): Company | undefined => {
    // 1. DB 고유 ID 완전 일치 (동명 지점 오매칭 100% 차단)
    if (companyId) {
      const byId = companies.find((c) => c.id === companyId);
      if (byId) return byId;
    }
    // 2. 사업자번호 숫자 완전 일치
    const cleanBiz = String(bizNo || '').replace(/[^0-9]/g, '');
    if (cleanBiz.length >= 9) {
      const byBiz = companies.find((c) => String(c.biz_no || '').replace(/[^0-9]/g, '') === cleanBiz);
      if (byBiz) return byBiz;
    }
    const rawNorm = String(storeName || '').replace(/\s+/g, '').toLowerCase();
    const cleanNorm = normStoreKey(storeName);
    if (!rawNorm && !cleanNorm) return undefined;
    // 3. 원본 상호명 완전 일치 (지점명 괄호 포함)
    let hit = companies.find((c) => c.name.replace(/\s+/g, '').toLowerCase() === rawNorm);
    if (hit) return hit;
    // 4. 정규화 상호명 완전 일치
    hit = companies.find((c) => normStoreKey(c.name) === cleanNorm);
    if (hit) return hit;
    // 5. 부분 포함 일치 (레거시 메모 호환)
    if (cleanNorm.length >= 2) {
      hit = companies.find((c) => {
        const ck = normStoreKey(c.name);
        return ck.length >= 2 && (ck.includes(cleanNorm) || cleanNorm.includes(ck));
      });
    }
    return hit;
  };

  const fmtPhoneDisplay = (raw?: string | null) => {
    const d = String(raw || '').replace(/[^0-9]/g, '');
    if (!d) return '';
    if (d.length === 11) return `${d.slice(0, 3)}-${d.slice(3, 7)}-${d.slice(7)}`;
    if (d.length === 10 && d.startsWith('02')) return `${d.slice(0, 2)}-${d.slice(2, 6)}-${d.slice(6)}`;
    if (d.length === 10) return `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`;
    if (d.length === 9 && d.startsWith('02')) return `${d.slice(0, 2)}-${d.slice(2, 5)}-${d.slice(5)}`;
    return String(raw || '').trim();
  };

  const fmtBizNo = (raw?: string | null) => {
    const d = String(raw || '').replace(/[^0-9]/g, '');
    if (d.length === 10) return `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`;
    return String(raw || '').trim();
  };

  const copyBizNoInline = async (key: string, bizNo: string) => {
    try {
      await navigator.clipboard.writeText(bizNo);
      setCopiedBizKey(key);
      setTimeout(() => setCopiedBizKey((prev) => (prev === key ? null : prev)), 1400);
    } catch {
      // ignore
    }
  };

  const copyAddrInline = async (key: string, addr: string) => {
    try {
      await navigator.clipboard.writeText(addr);
      setCopiedAddrKey(key);
      setTimeout(() => setCopiedAddrKey((prev) => (prev === key ? null : prev)), 1400);
    } catch {
      // ignore
    }
  };

  const buildParkingQuery = (addr?: string | null, name?: string) => {
    const cleaned = String(addr || '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\b(?:지하|B)?\d+\s*층(?:\s*일부)?\b/g, ' ')
      .replace(/\b\d+\s*호(?:\s*일부)?\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const base = cleaned || String(name || '').trim();
    return base ? `${base} 주차장` : '주변 주차장';
  };

  const getStopNavUrls = (name: string, comp?: Company) => {
    const encName = encodeURIComponent(name || comp?.name || '목적지');
    const lat = comp?.lat;
    const lng = comp?.lng;
    const addr = (comp?.address || '').trim();
    const encParking = encodeURIComponent(buildParkingQuery(addr, name || comp?.name));
    if (lat != null && lng != null) {
      return {
        hasCoords: true,
        kakao: `https://map.kakao.com/link/to/${encName},${lat},${lng}`,
        naver: `https://map.naver.com/p/directions/-/${lng},${lat},${encName}/-/car`,
        tmap: `tmap://route?goalname=${encName}&goalx=${lng}&goaly=${lat}`,
        roadview: `https://map.kakao.com/link/roadview/${lat},${lng}`,
        parking: `https://map.naver.com/p/search/${encParking}`
      };
    }
    if (addr) {
      const encAddr = encodeURIComponent(addr);
      return {
        hasCoords: false,
        kakao: `https://map.kakao.com/link/search/${encAddr}`,
        naver: `https://map.naver.com/p/search/${encAddr}`,
        tmap: `tmap://search?name=${encAddr}`,
        roadview: `https://map.kakao.com/link/search/${encAddr}`,
        parking: `https://map.naver.com/p/search/${encParking}`
      };
    }
    return null;
  };

  const getEquipmentPrepRules = () => {
    const rules: { trigger: string; item: string }[] = [
      { trigger: 'T-1000', item: '6핀 to 4핀 멀티패드용 케이블' },
      { trigger: 'T1000', item: '6핀 to 4핀 멀티패드용 케이블' },
    ];
    // [장비] 탭 스펙메모에서 "준비물: ...", "필수: ...", "케이블: ..." 자동 연동
    for (const eq of equipments) {
      const memo = String(eq.spec_memo || '');
      if (!memo) continue;
      for (const line of memo.split(/\r?\n/)) {
        const m = line.trim().match(/^(?:준비물|필수|부품|케이블)\s*[:：]\s*(.+)$/);
        if (m && m[1]) {
          const item = m[1].trim();
          rules.push({ trigger: eq.model_code, item });
          for (const al of eq.aliases || []) {
            if (al) rules.push({ trigger: al, item });
          }
        }
      }
    }
    // [메모] 탭에서 "모델명 => 준비물" 또는 "모델명 -> 준비물" 형식 자동 연동
    for (const r of memoPrepRules) {
      rules.push(r);
    }
    return rules;
  };

  const getStorePrepDetails = (st: ParsedRouteStop, comp?: Company) => {
    const EQUIP_PATTERNS: [RegExp, string][] = [
      [/네이버\s*커넥트|npay\s*connect/i, '네이버 커넥트'],
      [/토스\s*프론트|토스\s*2|toss\s*front|toss\s*2/i, '토스 프론트/토스2'],
      [/토스\s*터미널/i, '토스 터미널'],
      [/멀티\s*패드/i, '멀티패드'],
      [/서명\s*패드/i, '서명패드'],
      [/NC-?8000/i, 'NC-8000'],
      [/NC-?7000/i, 'NC-7000'],
      [/NC-?5000/i, 'NC-5000'],
      [/K-?2000/i, 'K-2000'],
      [/K-?1000/i, 'K-1000'],
      [/JT-?2000/i, 'JT-2000'],
      [/KIS-?1421|KIS-?1000/i, 'KIS 단말기'],
      [/키오스크/i, '키오스크'],
      [/영수증\s*프린터|주방\s*프린터/i, '프린터'],
      [/무선\s*단말기/i, '무선단말기'],
    ];
    const DOC_PATTERNS: [RegExp, string][] = [
      [/신분증/, '신분증 촬영'],
      [/매장\s*내[·.,\s]*외부\s*사진|내외부\s*사진/, '매장 내·외부사진'],
      [/사업자\s*등록증/, '사업자등록증'],
      [/통장\s*사본/, '통장사본'],
    ];
    const fullNote = st.note || '';
    const targetPart = fullNote.replace(/\([^)]*\)/g, ' ');
    const packItems: string[] = [];
    for (const [re, label] of EQUIP_PATTERNS) {
      if (re.test(targetPart) && !packItems.includes(label)) packItems.push(label);
    }
    if ((/회수|폐업|철거/.test(st.workType || '') || /회수/.test(targetPart)) && !packItems.includes('장비 회수 확인')) {
      packItems.push('장비 회수 확인');
    }
    for (const [re, label] of DOC_PATTERNS) {
      if (re.test(fullNote) && !packItems.includes(label)) packItems.push(label);
    }

    // 기존 설치장비 + 메모 전체에서 연계 부품/케이블 규칙 매칭 (예: T-1000 -> 6핀 to 4핀 멀티패드용 케이블)
    const installedText = (comp?.installed_equipments || []).map((e) => e.name).join(' ');
    const matchTarget = `${fullNote} ${installedText}`.replace(/[-\s]/g, '').toLowerCase();
    const extraParts: string[] = [];
    for (const rule of getEquipmentPrepRules()) {
      const key = rule.trigger.replace(/[-\s]/g, '').toLowerCase();
      if (key.length >= 2 && matchTarget.includes(key)) {
        const tag = `${rule.item} (${rule.trigger})`;
        if (!extraParts.some((x) => x.startsWith(rule.item))) {
          extraParts.push(tag);
        }
      }
    }
    return { packItems, extraParts };
  };

  const buildPrepChecklist = (enriched: { st: ParsedRouteStop; matchedComp?: Company }[]) => {
    const counts = new Map<string, number>();
    const addCount = (label: string) => counts.set(label, (counts.get(label) || 0) + 1);
    const byStore: { order: number; name: string; packItems: string[]; extraParts: string[] }[] = [];
    for (const item of enriched) {
      const { packItems, extraParts } = getStorePrepDetails(item.st, item.matchedComp);
      for (const p of packItems) addCount(p);
      for (const e of extraParts) addCount(`🔌 ${e}`);
      if (packItems.length > 0 || extraParts.length > 0) {
        byStore.push({ order: item.st.order, name: item.st.name, packItems, extraParts });
      }
    }
    return {
      totals: Array.from(counts.entries()).map(([label, count]) => ({ label, count })),
      byStore
    };
  };

  const moveRouteStopOrder = async (ev: CalEvent, fromOrder: number, delta: -1 | 1) => {
    const memoLines = String(ev.memo || '').split(/\r?\n/);
    const stopLineIndices: number[] = [];
    memoLines.forEach((line, idx) => {
      if (/^\d+\.\s*/.test(line.trim())) stopLineIndices.push(idx);
    });
    const pos = fromOrder - 1;
    const targetPos = pos + delta;
    if (pos < 0 || targetPos < 0 || pos >= stopLineIndices.length || targetPos >= stopLineIndices.length) return;

    const idxA = stopLineIndices[pos];
    const idxB = stopLineIndices[targetPos];
    const nextLines = [...memoLines];
    const bodyA = nextLines[idxA].replace(/^\s*\d+\.\s*/, '');
    const bodyB = nextLines[idxB].replace(/^\s*\d+\.\s*/, '');
    nextLines[idxA] = `${pos + 1}. ${bodyB}`;
    nextLines[idxB] = `${targetPos + 1}. ${bodyA}`;
    const nextMemo = nextLines.join('\n');

    // Optimistic UI update + immediate Supabase DB save
    setAllEvents((prev) => prev.map((x) => (x.id === ev.id ? { ...x, memo: nextMemo } : x)));
    try {
      await supabase.from('calendar_events').update({ memo: nextMemo }).eq('id', ev.id);
    } catch {
      // ignore offline
    }
  };

  const openMapFromCalendar = (baseUrl: string, evId: string, evDate: string) => {
    const sep = baseUrl.includes('?') ? '&' : '?';
    const fullUrl = `${baseUrl}${sep}evId=${encodeURIComponent(evId)}&date=${encodeURIComponent(evDate)}`;
    const api = (window as any).electronAPI;
    if (api?.openMapWindow) {
      api.openMapWindow(fullUrl);
    } else {
      window.open(fullUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const copyPrepChecklist = async (
    evId: string,
    dateStr: string,
    prepData: { totals: { label: string; count: number }[]; byStore: { order: number; name: string; packItems: string[]; extraParts: string[] }[] }
  ) => {
    if (prepData.totals.length === 0 && prepData.byStore.length === 0) return;
    const lines = [`[${dateStr} 출발 전 준비물 (업체별)]`, ''];
    for (const s of prepData.byStore) {
      lines.push(`${s.order}. ${s.name}`);
      if (s.packItems.length > 0) lines.push(`   - 준비물: ${s.packItems.join(', ')}`);
      if (s.extraParts.length > 0) lines.push(`   - 🔌 필수부품: ${s.extraParts.join(', ')}`);
    }
    if (prepData.totals.length > 0) {
      lines.push('', '[총 합산]');
      for (const it of prepData.totals) {
        lines.push(`☐ ${it.label} ×${it.count}`);
      }
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedPrepEvId(evId);
      setTimeout(() => setCopiedPrepEvId((prev) => (prev === evId ? null : prev)), 1500);
    } catch {
      // ignore
    }
  };

  const openFieldReportForEdit = (rec: WorkRecord) => {
    setFieldReportInit({
      companyId: rec.company_id || '',
      companyName: rec.companies?.name || '',
      taskKind: inferTaskKind(rec.work_type, rec.summary),
      note: '',
      editingLog: {
        id: rec.id,
        visit_date: rec.visit_date,
        company_id: rec.company_id,
        company_name: rec.companies?.name || '',
        work_type: rec.work_type,
        summary: rec.summary,
        photos: rec.photos || []
      }
    });
  };

  const openFieldReportForStore = (storeName: string, explicitCompanyId?: string | null, workTypeHint?: string, noteHint?: string) => {
    let cid = explicitCompanyId || '';
    if (!cid && storeName) {
      const norm = storeName.replace(/\s+/g, '').toLowerCase();
      const matched = companies.find((c) => {
        const cn = c.name.replace(/\s+/g, '').toLowerCase();
        return cn === norm || cn.includes(norm) || norm.includes(cn);
      });
      if (matched) cid = matched.id;
    }
    const cleanedNote = (noteHint || '')
      .replace(/⏰\s*\d{1,2}:\d{2}\s*~\s*\d{1,2}:\d{2}(?:\s*\((?:오전|오후)\))?\s*(?:\/\s*)?/g, '')
      .trim();
    setFieldReportInit({
      companyId: cid,
      companyName: storeName,
      taskKind: inferTaskKind(workTypeHint, cleanedNote),
      note: cleanedNote
    });
  };

  const slotLabel = (s?: AlertSlot) => (s === 'pm' ? '오후' : s === 'both' ? '오전·오후' : '오전');

  return (
    <div className="panel">
      {upcomingBadges.length > 0 && (
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          {upcomingBadges.slice(0, 4).map((b, i) => (
            <button
              key={`${b.date}-${i}`}
              onClick={() => setSelected(b.date)}
              style={{
                fontSize: 11,
                padding: '4px 9px',
                borderRadius: 999,
                background: b.kind === '기념일' ? '#fdf2f8' : '#fffbeb',
                color: b.kind === '기념일' ? '#be185d' : '#b45309',
                border: `1px solid ${b.kind === '기념일' ? '#fbcfe8' : '#fde68a'}`,
                fontWeight: 600
              }}
            >
              {b.kind === '기념일' ? '🎂' : '📌'} {b.dday === 0 ? 'D-Day' : `D-${b.dday}`} {b.label}
            </button>
          ))}
        </div>
      )}

      <div className="card">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8, gap: 4 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
            <button className="btn-ghost" onClick={prevMonth} style={{ padding: 4 }}><ChevronLeft size={16} /></button>
            <strong style={{ fontSize: 14, minWidth: 82, textAlign: 'center' }}>{year}년 {month + 1}월</strong>
            <button className="btn-ghost" onClick={nextMonth} style={{ padding: 4 }}><ChevronRight size={16} /></button>
            <button className="btn-ghost" onClick={goToday} style={{ color: 'var(--accent)', fontWeight: 700, fontSize: 11 }}>오늘</button>
          </div>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              onClick={exportMonthExcel}
              disabled={exportingExcel}
              title="이번 달 업무기록·일정 엑셀 다운로드"
              style={{ fontSize: 11, padding: '5px 7px', borderRadius: 7, background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 3 }}
            >
              <Download size={12} /> {exportingExcel ? '...' : '엑셀'}
            </button>
            <button className="btn-primary" onClick={copyWeeklySummary} style={{ fontSize: 11, padding: '5px 8px', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              {copiedWeekly ? <Check size={12} /> : <Copy size={12} />}
              {copiedWeekly ? '복사됨' : '주간요약'}
            </button>
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', textAlign: 'center', fontSize: 11, color: '#6b7280', marginBottom: 4 }}>
          {['일', '월', '화', '수', '목', '금', '토'].map((w) => <div key={w}>{w}</div>)}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
          {cells.map((day, idx) => {
            if (!day) return <div key={`empty-${idx}`} />;
            const ds = fmt(year, month, day);
            const isSel = ds === selected;
            const isToday = ds === today;
            const dayEvs = allEvents.filter((ev) => matchesDate(ev, ds));
            const hasAnniv = dayEvs.some((ev) => ev.event_kind === '기념일');
            const hasImportant = dayEvs.some((ev) => ev.event_kind === '중요');
            const hasNormalEv = dayEvs.some((ev) => ev.event_kind !== '기념일' && ev.event_kind !== '중요');
            const hasRec = recordDateSet.has(ds);
            return (
              <button
                key={ds}
                onClick={() => setSelected(ds)}
                style={{
                  padding: '6px 0',
                  borderRadius: 8,
                  fontSize: 12,
                  fontWeight: isToday || isSel ? 700 : 400,
                  background: isSel ? 'var(--accent)' : isToday ? 'var(--accent-soft)' : 'transparent',
                  color: isSel ? '#ffffff' : isToday ? 'var(--accent)' : '#111827',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 2
                }}
              >
                <span>{day}</span>
                <span style={{ display: 'flex', gap: 2, height: 6, alignItems: 'center' }}>
                  {hasAnniv && <span title="기념일" style={{ width: 5, height: 5, borderRadius: '50%', background: isSel ? '#fbcfe8' : '#ec4899' }} />}
                  {hasImportant && <span title="중요 일정" style={{ width: 5, height: 5, borderRadius: '50%', background: isSel ? '#ddd6fe' : '#8b5cf6' }} />}
                  {hasNormalEv && <span title="일정" style={{ width: 5, height: 5, borderRadius: '50%', background: isSel ? '#ffffff' : '#2563eb' }} />}
                  {hasRec && <span title="업무기록" style={{ width: 5, height: 5, borderRadius: '50%', background: isSel ? '#fde68a' : '#f59e0b' }} />}
                </span>
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 10, color: '#6b7280', marginTop: 6, paddingTop: 6, borderTop: '1px solid #f3f4f6' }}>
          <span style={{ fontWeight: 600, color: '#374151' }}>
            이번 달 기록 {records.length}건 (방문 {monthVisitCnt} · 전화 {monthCallCnt} · 원격 {monthRemoteCnt})
          </span>
          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap' }}>
            <span style={{ color: '#ec4899', fontWeight: 700 }}>● 기념일</span>
            <span style={{ color: '#8b5cf6', fontWeight: 700 }}>● 중요</span>
            <span style={{ color: '#2563eb', fontWeight: 700 }}>● 일정</span>
            <span style={{ color: '#f59e0b', fontWeight: 700 }}>● 업무기록</span>
          </div>
        </div>
      </div>

      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 13 }}>{selected} 기록</strong>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            {selectedForecast && (
              <span style={{ fontSize: 11, color: 'var(--accent)', background: 'var(--accent-soft)', padding: '2px 7px', borderRadius: 999 }}>
                {selectedForecast.tMin}°/{selectedForecast.tMax}°
              </span>
            )}
            <button
              type="button"
              onClick={() => setFieldReportInit({})}
              style={{ fontSize: 11, padding: '3px 9px', borderRadius: 999, background: '#fef08a', color: '#713f12', border: '1px solid #facc15', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 3 }}
            >
              <ClipboardList size={11} /> 현장보고
            </button>
            <button
              type="button"
              onClick={openRouteImporter}
              style={{ fontSize: 11, padding: '3px 8px', borderRadius: 999, background: routeImportOpen ? 'var(--accent)' : 'var(--accent-soft)', color: routeImportOpen ? '#fff' : 'var(--accent)', border: '1px solid var(--accent-border)', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 3 }}
            >
              <MapPin size={11} /> 경로 붙여넣기
            </button>
          </div>
        </div>

        {routeImportOpen && (
          <div style={{ padding: 9, borderRadius: 9, background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)' }}>🗺️ 카톡/지도 공유 경로 자동 정리</span>
              <button type="button" className="btn-ghost" onClick={() => setRouteImportOpen(false)} style={{ padding: 2 }}><X size={13} /></button>
            </div>
            <textarea
              rows={3}
              value={routeRawText}
              onChange={(e) => setRouteRawText(e.target.value)}
              placeholder="지도에서 복사한 경로 텍스트(🗺️ [방문 경로]...)를 붙여넣으세요"
              style={{ fontSize: 11, background: '#fff' }}
            />
            {parsedRoute && (
              <div style={{ background: '#fff', borderRadius: 7, padding: 8, fontSize: 11, display: 'flex', flexDirection: 'column', gap: 4 }}>
                <strong style={{ color: '#111827' }}>{parsedRoute.title}</strong>
                {parsedRoute.routeMemo && <div style={{ color: '#b45309' }}>📝 {parsedRoute.routeMemo}</div>}
                {parsedRoute.stops.map((s) => (
                  <div key={s.order} style={{ color: '#374151' }}>
                    {s.order}. {s.workType ? `[${s.workType}] ` : ''}<strong>{s.name}</strong>{s.note ? ` · ${s.note}` : ''}
                  </div>
                ))}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginTop: 4 }}>
                  <button
                    type="button"
                    onClick={() => setRouteImportMode('single')}
                    style={{ fontSize: 11, padding: '5px 6px', borderRadius: 6, fontWeight: 700, background: routeImportMode === 'single' ? 'var(--accent)' : '#f3f4f6', color: routeImportMode === 'single' ? '#fff' : '#374151' }}
                  >
                    일정 1건으로 등록 (기본)
                  </button>
                  <button
                    type="button"
                    onClick={() => setRouteImportMode('split')}
                    style={{ fontSize: 11, padding: '5px 6px', borderRadius: 6, fontWeight: 700, background: routeImportMode === 'split' ? 'var(--accent)' : '#f3f4f6', color: routeImportMode === 'split' ? '#fff' : '#374151' }}
                  >
                    업체별 기록 ({parsedRoute.stops.length || 1}건)
                  </button>
                </div>
                <button type="button" className="btn-primary" onClick={handleImportRoute} style={{ marginTop: 3, padding: '6px 0', fontSize: 12 }}>
                  {selected}에 등록하기
                </button>
              </div>
            )}
            {routeImportMsg && <div style={{ fontSize: 11, color: '#059669', fontWeight: 700 }}>{routeImportMsg}</div>}
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, background: '#f3f4f6', padding: 3, borderRadius: 9 }}>
          <button type="button" onClick={() => setAddMode('work')} style={{ padding: '6px 0', borderRadius: 7, fontSize: 12, fontWeight: 700, background: addMode === 'work' ? '#ffffff' : 'transparent', color: addMode === 'work' ? 'var(--accent)' : '#4b5563' }}>
            + 업무기록 추가
          </button>
          <button type="button" onClick={() => setAddMode('event')} style={{ padding: '6px 0', borderRadius: 7, fontSize: 12, fontWeight: 700, background: addMode === 'event' ? '#ffffff' : 'transparent', color: addMode === 'event' ? 'var(--accent)' : '#4b5563' }}>
            + 일정 · 기념일
          </button>
        </div>

        {addMode === 'work' ? (
          <form onSubmit={addWorkRecord} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', gap: 4 }}>
              {WORK_TYPES.map((t) => (
                <button key={t} type="button" onClick={() => setWorkType(t)} style={{ flex: 1, fontSize: 11, padding: '4px 0', borderRadius: 7, fontWeight: 600, background: workType === t ? 'var(--accent)' : '#f3f4f6', color: workType === t ? '#fff' : '#4b5563' }}>
                  {t}
                </button>
              ))}
            </div>

            {/* 검색형 업체 선택 (전체 1,600+ 가맹점 지원) */}
            <div style={{ display: 'flex', gap: 5, position: 'relative' }}>
              <div style={{ flex: 1, position: 'relative' }}>
                <input
                  value={companySearch}
                  onFocus={() => setShowCompanyPick(true)}
                  onBlur={() => setTimeout(() => setShowCompanyPick(false), 160)}
                  onChange={(e) => {
                    setCompanySearch(e.target.value);
                    setCompanyId('');
                    setShowCompanyPick(true);
                  }}
                  placeholder={`방문업체 검색 (${companies.length}곳 중 선택, 비우면 일반업무)`}
                  style={{ width: '100%', fontSize: 12, padding: '6px 26px 6px 8px', borderColor: companyId ? 'var(--accent)' : undefined }}
                />
                {(companySearch || companyId) && (
                  <button
                    type="button"
                    onClick={() => { setCompanyId(''); setCompanySearch(''); setWorkPhone(''); }}
                    style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', padding: 2 }}
                  >
                    <X size={12} />
                  </button>
                )}
                {showCompanyPick && filteredCompanies.length > 0 && (
                  <div style={{ position: 'absolute', left: 0, right: 0, top: '100%', marginTop: 2, background: '#fff', border: '1px solid #d1d5db', borderRadius: 8, boxShadow: '0 6px 18px rgba(0,0,0,0.12)', maxHeight: 180, overflowY: 'auto', zIndex: 30 }}>
                    {filteredCompanies.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        onMouseDown={(ev) => {
                          ev.preventDefault();
                          setCompanyId(c.id);
                          setCompanySearch(c.name);
                          setWorkPhone(getCompanyPrimaryPhone(c));
                          setShowCompanyPick(false);
                        }}
                        style={{ width: '100%', textAlign: 'left', padding: '6px 9px', fontSize: 12, borderBottom: '1px solid #f3f4f6', display: 'flex', justifyContent: 'space-between', alignItems: 'center', background: companyId === c.id ? 'var(--accent-soft)' : '#fff' }}
                      >
                        <span style={{ fontWeight: 600 }}>{c.name}</span>
                        <span style={{ fontSize: 10, color: '#6b7280' }}>{getCompanyPrimaryPhone(c) || c.biz_no || ''}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button type="button" className="btn-ghost" onClick={() => setShowQuickCompany((v) => !v)} style={{ color: 'var(--accent)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                + 업체
              </button>
            </div>

            {showQuickCompany && (
              <div style={{ display: 'flex', gap: 5 }}>
                <input value={quickCompanyName} onChange={(e) => setQuickCompanyName(e.target.value)} placeholder="새 업체 상호명..." style={{ flex: 1, fontSize: 12, padding: '5px 8px' }} />
                <button type="button" className="btn-primary" onClick={addQuickCompany}>등록</button>
              </div>
            )}

            {(() => {
              const selCo = companies.find((c) => c.id === companyId);
              const altTel = selCo?.mobile && selCo?.tel && selCo.mobile !== selCo.tel ? [selCo.mobile, selCo.tel] : [];
              return (
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                  <input
                    value={workPhone}
                    onChange={(e) => setWorkPhone(e.target.value)}
                    placeholder="연락처 (업체 선택 시 자동 입력 · 직접 수정 가능)"
                    style={{ flex: 1, minWidth: 160, fontSize: 12, padding: '5px 8px', background: workPhone ? '#f0fdf4' : '#fff', borderColor: workPhone ? '#86efac' : undefined }}
                  />
                  {altTel.map((num) => (
                    <button
                      key={num}
                      type="button"
                      onClick={() => setWorkPhone(num)}
                      style={{ fontSize: 10, padding: '3px 7px', borderRadius: 999, background: workPhone === num ? 'var(--accent)' : '#f3f4f6', color: workPhone === num ? '#fff' : '#374151', fontWeight: 700 }}
                    >
                      {num}
                    </button>
                  ))}
                </div>
              );
            })()}

            <textarea
              rows={2}
              value={workSummary}
              onChange={(e) => setWorkSummary(e.target.value)}
              onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') addWorkRecord(e); }}
              onPaste={(e) => {
                const imgs = extractImagesFromClipboardEvent(e);
                if (imgs.length > 0) { e.preventDefault(); uploadWorkImageFiles(imgs, false); }
              }}
              placeholder="작업내용 입력... (Ctrl+Enter 등록 / 사진 Ctrl+V 붙여넣기)"
              style={{ fontSize: 12 }}
            />

            <PhotoStrip photos={workPhotos} onRemove={(idx) => setWorkPhotos((prev) => prev.filter((_, i) => i !== idx))} />

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', gap: 4 }}>
                <button type="button" className="btn-ghost" onClick={() => workFileRef.current?.click()} disabled={uploadingPhoto} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, border: '1px solid #d1d5db' }}>
                  <Camera size={13} /> {uploadingPhoto ? '압축중...' : '사진 첨부'}
                </button>
                <button type="button" className="btn-ghost" onClick={() => handlePasteWorkPhoto(false)} disabled={uploadingPhoto} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, border: '1px solid #d1d5db', fontSize: 11 }} title="복사한 사진 붙여넣기 (Ctrl+V)">
                  📋 붙여넣기
                </button>
              </div>
              <input ref={workFileRef} type="file" accept="image/*" multiple onChange={handleWorkPhotoPick} style={{ display: 'none' }} />
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  onClick={() => saveWorkRecordCore(true)}
                  style={{ fontSize: 11.5, padding: '6px 9px', borderRadius: 8, background: '#fef08a', color: '#713f12', border: '1px solid #facc15', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 3 }}
                  title="저장하면서 카톡 양식(업체명/전화번호/내용)으로 바로 복사"
                >
                  {savedCopyToast ? <Check size={12} /> : <Copy size={12} />}
                  {savedCopyToast ? '저장+복사됨' : '저장+복사'}
                </button>
                <button className="btn-primary" type="submit">저장</button>
              </div>
            </div>
          </form>
        ) : (
          <form onSubmit={addEvent} style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
            <div style={{ display: 'flex', gap: 4 }}>
              {(['일반', '중요', '기념일'] as EventKind[]).map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => {
                    setEventKind(k);
                    if (k === '기념일') { setRepeatRule('yearly'); setAlertDays([7, 3, 1]); }
                    else if (k === '중요') { setAlertDays([3, 1]); }
                  }}
                  style={{
                    flex: 1,
                    fontSize: 11,
                    padding: '4px 0',
                    borderRadius: 7,
                    fontWeight: 600,
                    background: eventKind === k ? (k === '기념일' ? '#e11d48' : k === '중요' ? '#d97706' : 'var(--accent)') : '#f3f4f6',
                    color: eventKind === k ? '#fff' : '#4b5563'
                  }}
                >
                  {k === '기념일' ? '🎂 기념일' : k === '중요' ? '📌 중요(설치 등)' : '일반 일정'}
                </button>
              ))}
            </div>

            <div style={{ display: 'flex', gap: 5 }}>
              <input value={eventTitle} onChange={(e) => setEventTitle(e.target.value)} placeholder="일정 또는 기념일 제목..." style={{ flex: 1, fontSize: 12, minWidth: 0 }} />
              <button className="btn-primary" type="submit" style={{ padding: '6px 10px' }}><Plus size={14} /></button>
            </div>
            <textarea
              rows={2}
              value={eventMemo}
              onChange={(e) => setEventMemo(e.target.value)}
              placeholder="상세 메모 / 조치내역 (선택)"
              style={{ fontSize: 12 }}
            />

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <select value={repeatRule} onChange={(e) => setRepeatRule(e.target.value as RepeatRule)} style={{ fontSize: 11, padding: '5px 7px' }}>
                <option value="none">반복 안 함</option>
                <option value="weekly">매주 반복</option>
                <option value="monthly">매월 반복</option>
                <option value="yearly">매년 반복</option>
              </select>
              <input type="time" value={eventRemind} onChange={(e) => setEventRemind(e.target.value)} title="당일 알림 시간" style={{ fontSize: 11, padding: '4px 6px' }} />
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', padding: '6px 8px', background: '#f9fafb', borderRadius: 8 }}>
              <div style={{ display: 'flex', gap: 4 }}>
                {ALERT_DAY_OPTIONS.map((d) => {
                  const on = alertDays.includes(d);
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => toggleAlertDay(d)}
                      style={{
                        fontSize: 11,
                        padding: '3px 7px',
                        borderRadius: 999,
                        fontWeight: 600,
                        background: on ? 'var(--accent)' : '#e5e7eb',
                        color: on ? '#fff' : '#4b5563'
                      }}
                    >
                      {d}일 전
                    </button>
                  );
                })}
              </div>

              <select value={alertSlot} onChange={(e) => setAlertSlot(e.target.value as AlertSlot)} style={{ fontSize: 11, padding: '3px 6px' }}>
                <option value="am">오전 (10시)</option>
                <option value="pm">오후 (4시)</option>
                <option value="both">오전·오후</option>
              </select>
            </div>
          </form>
        )}

        <div style={{ borderTop: '1px solid #e5e7eb', paddingTop: 8 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#6b7280', marginBottom: 4 }}>일정 · 기념일 ({selectedEvents.length})</div>
          {selectedEvents.map((ev) => {
            const mapLink = ev.memo ? extractHaramMapUrl(ev.memo) : null;
            const memoBody = ev.memo
              ? ev.memo.split('\n').filter((line) => !line.includes('http://') && !line.includes('https://')).join('\n').trim()
              : '';
            return (
              <div key={ev.id} style={{ padding: '6px 2px', borderTop: '1px solid #f3f4f6' }}>
                {editingEvId === ev.id ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, borderRadius: 8, background: '#f9fafb', border: '1px solid var(--accent-border)' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 4 }}>
                      {(['일반', '중요', '기념일'] as EventKind[]).map((k) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => setEditEvKind(k)}
                          style={{
                            fontSize: 11,
                            padding: '4px 0',
                            borderRadius: 6,
                            fontWeight: 600,
                            background: editEvKind === k ? (k === '기념일' ? '#e11d48' : k === '중요' ? '#d97706' : 'var(--accent)') : '#e5e7eb',
                            color: editEvKind === k ? '#fff' : '#374151'
                          }}
                        >
                          {k}
                        </button>
                      ))}
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                      <input type="date" value={editEvDate} onChange={(e) => setEditEvDate(e.target.value)} style={{ fontSize: 11, padding: '4px 6px' }} />
                      <input type="time" value={editEvRemind} onChange={(e) => setEditEvRemind(e.target.value)} title="당일 알림 시간" style={{ fontSize: 11, padding: '4px 6px' }} />
                    </div>
                    <input value={editEvTitle} onChange={(e) => setEditEvTitle(e.target.value)} placeholder="일정 제목" style={{ fontSize: 12, padding: '5px 8px', background: '#fff' }} />
                    <textarea
                      rows={5}
                      value={editEvMemo}
                      onChange={(e) => setEditEvMemo(e.target.value)}
                      placeholder="조치내역, 방문 결과, 메모 등을 자유롭게 수정·추가하세요..."
                      style={{ fontSize: 12, lineHeight: 1.45, background: '#fff' }}
                    />
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 5 }}>
                      <button type="button" className="btn-ghost" onClick={() => setEditingEvId(null)} style={{ fontSize: 11, padding: '4px 9px' }}>취소</button>
                      <button type="button" className="btn-primary" onClick={() => saveEditEvent(ev.id)} style={{ fontSize: 11, padding: '4px 10px', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                        <Check size={12} /> 수정 저장
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                      <button
                        onClick={() => toggleEventDone(ev)}
                        style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, textAlign: 'left', fontSize: 12, textDecoration: ev.done ? 'line-through' : 'none', color: ev.done ? '#9ca3af' : '#111827', flexWrap: 'wrap' }}
                      >
                        {ev.done ? <CheckSquare size={14} color="var(--accent)" /> : <Square size={14} color="#9ca3af" />}
                        {ev.event_kind === '기념일' && <span style={{ fontSize: 11 }}>🎂</span>}
                        {ev.event_kind === '중요' && <span style={{ fontSize: 11 }}>📌</span>}
                        <span>{ev.title}</span>
                        {ev.repeat_rule && ev.repeat_rule !== 'none' && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 10, color: '#6b7280' }}>
                            <Repeat size={10} /> {ev.repeat_rule === 'weekly' ? '매주' : ev.repeat_rule === 'monthly' ? '매월' : '매년'}
                          </span>
                        )}
                        {((ev.alert_days && ev.alert_days.length > 0) || ev.remind_time) && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 10, padding: '1px 5px', borderRadius: 999, background: 'var(--accent-soft)', color: 'var(--accent)' }}>
                            <Bell size={10} />
                            {[
                              ev.alert_days && ev.alert_days.length > 0 ? `${ev.alert_days.join('·')}일전(${slotLabel(ev.alert_slot)})` : '',
                              ev.remind_time || ''
                            ].filter(Boolean).join(' / ')}
                          </span>
                        )}
                      </button>
                      <div style={{ display: 'flex', gap: 1, flexShrink: 0 }}>
                        <button className="btn-ghost" title="일정·조치내역 수정" onClick={() => startEditEvent(ev)}><Pencil size={12} /></button>
                        <button className="btn-ghost" title="삭제" onClick={() => removeEvent(ev.id)}><Trash2 size={13} /></button>
                      </div>
                    </div>
                    <div style={{ marginLeft: 20 }}>
                      <EquipmentPreviewBar text={`${ev.title}\n${ev.memo || ''}`} equipments={equipments} onUpdated={loadEquipments} />
                    </div>
                    {(memoBody || mapLink) && (() => {
                      const stops = parseMemoStops(memoBody);
                      const nonStopLines = stops.length > 0
                        ? memoBody
                            .split(/\r?\n/)
                            .filter((l) => l.trim().startsWith('📝'))
                            .map((l) => l.replace(/\s*\{\{[^}]+\}\}\s*/g, '').trim())
                            .filter(Boolean)
                            .join('\n')
                            .trim()
                        : memoBody.replace(/\s*\{\{[^}]+\}\}\s*/g, '').trim();
                      return (
                        <div style={{ marginLeft: 20, marginTop: 4, padding: '6px 8px', borderRadius: 7, background: '#f9fafb', fontSize: 11, color: '#374151', whiteSpace: 'pre-wrap', lineHeight: 1.45, wordBreak: 'break-word', display: 'flex', flexDirection: 'column', gap: 5 }}>
                          {nonStopLines && <div>{nonStopLines}</div>}
                          {stops.length > 0 && (() => {
                            const enrichedStops = stops.map((st) => {
                              const matchedComp = findCompanyForStore(st.name, st.companyId, st.bizNo);
                              const normSt = (matchedComp?.name || st.name).replace(/\s+/g, '').toLowerCase();
                              const matchedRecs = selectedRecords.filter((rec) => {
                                if (matchedComp?.id && rec.company_id) {
                                  return rec.company_id === matchedComp.id;
                                }
                                const rn = (rec.companies?.name || '').replace(/\s+/g, '').toLowerCase();
                                const sum = (rec.summary || '').replace(/\s+/g, '').toLowerCase();
                                return (rn && (rn === normSt || rn.includes(normSt) || normSt.includes(rn))) || (normSt.length >= 2 && sum.includes(normSt));
                              });
                              const isDone = matchedRecs.length > 0;
                              const primaryPhone = fmtPhoneDisplay(matchedComp?.mobile || matchedComp?.tel || '');
                              const secondaryPhone = fmtPhoneDisplay(matchedComp?.mobile && matchedComp?.tel && matchedComp.mobile !== matchedComp.tel ? matchedComp.tel : '');
                              return { st, matchedRecs, isDone, matchedComp, primaryPhone, secondaryPhone };
                            });
                            const doneCount = enrichedStops.filter((x) => x.isDone).length;
                            const totalCount = enrichedStops.length;
                            const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
                            const nextOrder = enrichedStops.find((x) => !x.isDone)?.st.order ?? null;
                            const prepData = buildPrepChecklist(enrichedStops);
                            const smsDay = ev.event_date === today ? '오늘' : '내일';
                            const openBatchSms = () => {
                              const q: SmsQueueItem[] = enrichedStops.map((x) => ({
                                rawStoreName: x.matchedComp?.name || x.st.name,
                                phone: x.primaryPhone,
                                altPhone: x.secondaryPhone,
                                workType: x.st.workType,
                                note: x.st.note
                              }));
                              if (q.length === 0) return;
                              setSmsTarget({
                                rawStoreName: q[0].rawStoreName,
                                phone: q[0].phone,
                                altPhone: q[0].altPhone,
                                workType: q[0].workType,
                                note: q[0].note,
                                defaultDay: smsDay,
                                eventDate: ev.event_date,
                                queue: q,
                                initialQueueIndex: 0
                              });
                            };
                            const isPrepOpen = !!prepOpenEv[ev.id];
                            return (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                              {/* 압축된 1줄 경로 툴바 (진행률 + 준비물 접기/펼치기 + 연속문자) */}
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, padding: '7px 9px', borderRadius: 9, background: '#fff', border: '1px solid #e2e8f0' }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
                                  <span style={{ fontSize: 11.5, fontWeight: 800, color: doneCount === totalCount ? '#15803d' : '#1e3a8a' }}>
                                    {doneCount === totalCount ? '🎉 전체 완료' : `🚗 ${doneCount}/${totalCount} 완료 (${pct}%)`}
                                  </span>
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                                    {prepData.totals.length > 0 && (
                                      <button
                                        type="button"
                                        onClick={() => setPrepOpenEv((prev) => ({ ...prev, [ev.id]: !prev[ev.id] }))}
                                        style={{ fontSize: 10.5, padding: '3px 8px', borderRadius: 999, background: isPrepOpen ? '#fef3c7' : '#fffbeb', color: '#92400e', border: '1px solid #fcd34d', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 3, cursor: 'pointer' }}
                                      >
                                        <Package size={11} /> 준비물({prepData.totals.length}) {isPrepOpen ? '▴' : '▾'}
                                      </button>
                                    )}
                                    {totalCount > 1 && (
                                      <button
                                        type="button"
                                        onClick={openBatchSms}
                                        style={{ fontSize: 10.5, padding: '3px 8px', borderRadius: 999, background: '#2563eb', color: '#fff', border: 'none', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 3, cursor: 'pointer' }}
                                        title="이 방문 경로의 모든 매장에 연속으로 문자 보내기"
                                      >
                                        <MessageSquare size={10} /> 연속문자({totalCount})
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <div style={{ width: '100%', height: 5, borderRadius: 999, background: '#e2e8f0', overflow: 'hidden' }}>
                                  <div style={{ width: `${pct}%`, height: '100%', background: doneCount === totalCount ? '#16a34a' : '#2563eb', transition: 'width 0.25s ease' }} />
                                </div>
                                {isPrepOpen && prepData.totals.length > 0 && (
                                  <div style={{ marginTop: 3, paddingTop: 6, borderTop: '1px dashed #fde68a', display: 'flex', flexDirection: 'column', gap: 5 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6 }}>
                                      <span style={{ fontSize: 10.5, fontWeight: 700, color: '#92400e' }}>출발 전 체크 (클릭해 체크)</span>
                                      <button
                                        type="button"
                                        onClick={() => copyPrepChecklist(ev.id, ev.event_date, prepData)}
                                        style={{ fontSize: 10, padding: '2px 7px', borderRadius: 999, background: copiedPrepEvId === ev.id ? '#dcfce7' : '#fff', color: copiedPrepEvId === ev.id ? '#15803d' : '#92400e', border: '1px solid #fcd34d', fontWeight: 700, cursor: 'pointer' }}
                                      >
                                        {copiedPrepEvId === ev.id ? '✓ 업체별 복사됨' : '📋 업체별 복사'}
                                      </button>
                                    </div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                      {prepData.totals.map((it) => {
                                        const pk = `${ev.id}-${it.label}`;
                                        const checked = !!prepChecked[pk];
                                        return (
                                          <button
                                            key={pk}
                                            type="button"
                                            onClick={() => setPrepChecked((prev) => ({ ...prev, [pk]: !prev[pk] }))}
                                            style={{
                                              fontSize: 10.5,
                                              padding: '2px 7px',
                                              borderRadius: 6,
                                              border: `1px solid ${checked ? '#86efac' : '#fcd34d'}`,
                                              background: checked ? '#dcfce7' : '#fff',
                                              color: checked ? '#15803d' : '#78350f',
                                              textDecoration: checked ? 'line-through' : 'none',
                                              fontWeight: 700,
                                              cursor: 'pointer'
                                            }}
                                          >
                                            {checked ? '☑' : '☐'} {it.label} ×{it.count}
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </div>

                              {enrichedStops.map(({ st, matchedRecs, isDone, matchedComp, primaryPhone, secondaryPhone }) => {
                                const bizDisplay = fmtBizNo(matchedComp?.biz_no || '');
                                const bizKey = `${ev.id}-st-${st.order}`;
                                const isNext = !isDone && nextOrder === st.order;
                                const eqList = matchedComp?.installed_equipments || [];
                                const asList = matchedComp?.support_history || [];
                                const hasDetailInfo = eqList.length > 0 || asList.length > 0;
                                const storeExtraParts = getStorePrepDetails(st, matchedComp).extraParts;
                                const isDetailOpen = !!expandedStopInfo[bizKey];
                                return (
                                  <div
                                    key={bizKey}
                                    style={{
                                      display: 'flex',
                                      flexDirection: 'column',
                                      gap: 6,
                                      padding: '9px 10px',
                                      borderRadius: 10,
                                      background: isDone ? '#f0fdf4' : isNext ? '#f0f7ff' : '#fff',
                                      border: isDone ? '1px solid #86efac' : isNext ? '1.5px solid #2563eb' : '1px solid #e2e8f0',
                                      boxShadow: '0 1px 2px rgba(15,23,42,0.04)'
                                    }}
                                  >
                                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 6 }}>
                                      <div style={{ minWidth: 0, flex: 1 }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                                          <span style={{ fontSize: 12.5, fontWeight: 900, color: isDone ? '#15803d' : '#1d4ed8' }}>{st.order}.</span>
                                          {isNext && (
                                            <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 6px', borderRadius: 999, background: '#2563eb', color: '#fff' }}>
                                              다음
                                            </span>
                                          )}
                                          {st.workType && (() => { const ts = getWorkTagStyle(st.workType); return <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 5px', borderRadius: 5, background: ts.bg, color: ts.color, border: `1px solid ${ts.border}` }}>{st.workType}</span>; })()}
                                          <strong style={{ fontSize: 13, color: '#0f172a' }}>{st.name}</strong>
                                          {isDone && (
                                            <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 6px', borderRadius: 999, background: '#16a34a', color: '#fff' }}>
                                              ✓ 완료
                                            </span>
                                          )}
                                        </div>
                                        {st.note && (
                                          <div style={{ fontSize: 11.5, color: '#475569', marginTop: 3, lineHeight: 1.45 }}>
                                            {st.note}
                                          </div>
                                        )}
                                      </div>
                                      <div style={{ flexShrink: 0, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                        {totalCount > 1 && (
                                          <div style={{ display: 'inline-flex', flexDirection: 'column', gap: 1, marginRight: 2 }}>
                                            <button
                                              type="button"
                                              disabled={st.order <= 1}
                                              onClick={() => moveRouteStopOrder(ev, st.order, -1)}
                                              title="순서 위로 (즉시 저장)"
                                              style={{ fontSize: 9, lineHeight: 1, padding: '1px 4px', borderRadius: 3, border: '1px solid #cbd5e1', background: st.order <= 1 ? '#f8fafc' : '#fff', color: st.order <= 1 ? '#cbd5e1' : '#334155', cursor: st.order <= 1 ? 'default' : 'pointer' }}
                                            >
                                              ▲
                                            </button>
                                            <button
                                              type="button"
                                              disabled={st.order >= totalCount}
                                              onClick={() => moveRouteStopOrder(ev, st.order, 1)}
                                              title="순서 아래로 (즉시 저장)"
                                              style={{ fontSize: 9, lineHeight: 1, padding: '1px 4px', borderRadius: 3, border: '1px solid #cbd5e1', background: st.order >= totalCount ? '#f8fafc' : '#fff', color: st.order >= totalCount ? '#cbd5e1' : '#334155', cursor: st.order >= totalCount ? 'default' : 'pointer' }}
                                            >
                                              ▼
                                            </button>
                                          </div>
                                        )}
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setSmsTarget({
                                              rawStoreName: matchedComp?.name || st.name,
                                              phone: primaryPhone,
                                              altPhone: secondaryPhone,
                                              workType: st.workType,
                                              note: st.note,
                                              defaultDay: smsDay,
                                              eventDate: ev.event_date
                                            })
                                          }
                                          style={{ fontSize: 10, padding: '3px 7px', borderRadius: 999, background: '#eff6ff', color: '#1d4ed8', border: '1px solid #93c5fd', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 3 }}
                                          title="문자 초안 열기"
                                        >
                                          <MessageSquare size={10} /> 문자
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            if (isDone && matchedRecs.length > 0) {
                                              openFieldReportForEdit(matchedRecs[0]);
                                            } else {
                                              openFieldReportForStore(st.name, matchedComp?.id || null, st.workType, st.note);
                                            }
                                          }}
                                          title={isDone ? '작성한 현장보고 수정 (사진 추가·내용 수정)' : '현장보고 작성'}
                                          style={{ fontSize: 10, padding: '3px 7px', borderRadius: 999, background: isDone ? '#dcfce7' : '#fef08a', color: isDone ? '#166534' : '#713f12', border: `1px solid ${isDone ? '#86efac' : '#facc15'}`, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 3 }}
                                        >
                                          <ClipboardList size={10} /> {isDone ? '보고수정' : '현장보고'}
                                        </button>
                                      </div>
                                    </div>
                                    {(primaryPhone || bizDisplay || matchedComp?.owner_name || matchedComp?.van) && (
                                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 7, fontSize: 11, color: '#475569', paddingLeft: 14 }}>
                                        {primaryPhone && (
                                          <a
                                            href={`tel:${primaryPhone.replace(/[^0-9+]/g, '')}`}
                                            style={{ display: 'inline-flex', alignItems: 'center', gap: 3, color: '#1d4ed8', fontWeight: 700, textDecoration: 'none' }}
                                            title="전화 걸기"
                                          >
                                            <Phone size={10} /> {primaryPhone}
                                          </a>
                                        )}
                                        {secondaryPhone && (
                                          <a
                                            href={`tel:${secondaryPhone.replace(/[^0-9+]/g, '')}`}
                                            style={{ display: 'inline-flex', alignItems: 'center', gap: 2, color: '#64748b', textDecoration: 'none' }}
                                          >
                                            ({secondaryPhone})
                                          </a>
                                        )}
                                        {matchedComp?.owner_name && (
                                          <span style={{ fontSize: 11, color: '#334155', fontWeight: 600 }}>
                                            👤 {matchedComp.owner_name}
                                          </span>
                                        )}
                                        {bizDisplay && (
                                          <button
                                            type="button"
                                            onClick={() => copyBizNoInline(bizKey, bizDisplay)}
                                            style={{
                                              display: 'inline-flex',
                                              alignItems: 'center',
                                              gap: 3,
                                              fontSize: 11,
                                              padding: '1px 6px',
                                              borderRadius: 5,
                                              background: copiedBizKey === bizKey ? '#dcfce7' : '#f1f5f9',
                                              color: copiedBizKey === bizKey ? '#15803d' : '#334155',
                                              border: '1px solid #e2e8f0',
                                              fontWeight: 600,
                                              cursor: 'pointer'
                                            }}
                                            title="사업자번호 복사"
                                          >
                                            <Building2 size={10} /> {copiedBizKey === bizKey ? '✓ 복사됨' : bizDisplay}
                                          </button>
                                        )}
                                        {matchedComp?.van && (
                                          <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 4, background: '#eef2ff', color: '#4338ca', fontWeight: 700 }}>
                                            {matchedComp.van}
                                          </span>
                                        )}
                                      </div>
                                    )}
                                    {matchedComp?.address && (
                                      <div style={{ paddingLeft: 14 }}>
                                        <button
                                          type="button"
                                          onClick={() => copyAddrInline(bizKey, matchedComp.address || '')}
                                          style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: 3,
                                            fontSize: 10.5,
                                            color: copiedAddrKey === bizKey ? '#15803d' : '#64748b',
                                            background: copiedAddrKey === bizKey ? '#dcfce7' : 'transparent',
                                            border: 'none',
                                            padding: copiedAddrKey === bizKey ? '1px 6px' : 0,
                                            borderRadius: 4,
                                            cursor: 'pointer',
                                            textAlign: 'left'
                                          }}
                                          title="주소 복사"
                                        >
                                          <MapPin size={10} style={{ flexShrink: 0 }} />
                                          <span>{copiedAddrKey === bizKey ? '✓ 주소 복사됨' : matchedComp.address}</span>
                                        </button>
                                      </div>
                                    )}
                                    {(() => {
                                      const nav = getStopNavUrls(st.name, matchedComp);
                                      if (!nav) return null;
                                      return (
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, paddingLeft: 14, marginTop: 1 }}>
                                          <a
                                            href={nav.tmap}
                                            style={{ fontSize: 10.5, fontWeight: 800, padding: '3px 8px', borderRadius: 6, background: '#2563eb', color: '#fff', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                                          >
                                            티맵
                                          </a>
                                          <a
                                            href={nav.kakao}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            style={{ fontSize: 10.5, fontWeight: 800, padding: '3px 8px', borderRadius: 6, background: '#fee500', color: '#191919', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                                          >
                                            카카오 길찾기
                                          </a>
                                          <a
                                            href={nav.naver}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            style={{ fontSize: 10.5, fontWeight: 800, padding: '3px 8px', borderRadius: 6, background: '#03c75a', color: '#fff', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                                          >
                                            네이버 길찾기
                                          </a>
                                          {nav.roadview && (
                                            <a
                                              href={nav.roadview}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 8px', borderRadius: 6, background: '#f1f5f9', color: '#334155', border: '1px solid #cbd5e1', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                                            >
                                              👁️ 로드뷰
                                            </a>
                                          )}
                                          {nav.parking && (
                                            <a
                                              href={nav.parking}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              title="매장 주소 주변 건물·공영 주차장 검색"
                                              style={{ fontSize: 10.5, fontWeight: 700, padding: '3px 8px', borderRadius: 6, background: '#f0fdfa', color: '#0f766e', border: '1px solid #99f6e4', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3, whiteSpace: 'nowrap' }}
                                            >
                                              🅿️ 주변주차
                                            </a>
                                          )}
                                        </div>
                                      );
                                    })()}
                                    {storeExtraParts.length > 0 && (
                                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, paddingLeft: 14 }}>
                                        {storeExtraParts.map((ep, epi) => (
                                          <span key={epi} style={{ fontSize: 10.5, fontWeight: 800, padding: '2px 7px', borderRadius: 6, background: '#fff7ed', color: '#c2410c', border: '1px solid #fdba74' }}>
                                            🔌 필수부품: {ep}
                                          </span>
                                        ))}
                                      </div>
                                    )}
                                    {/* 3) 기존 설치장비 · 최근 A/S 이력 바로 펼치기 */}
                                    {hasDetailInfo && (
                                      <div style={{ paddingLeft: 14, marginTop: 1 }}>
                                        <button
                                          type="button"
                                          onClick={() => setExpandedStopInfo((prev) => ({ ...prev, [bizKey]: !prev[bizKey] }))}
                                          style={{
                                            fontSize: 10.5,
                                            padding: '2px 7px',
                                            borderRadius: 6,
                                            background: isDetailOpen ? '#e0e7ff' : '#f8fafc',
                                            color: '#3730a3',
                                            border: '1px solid #c7d2fe',
                                            fontWeight: 700,
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: 3,
                                            cursor: 'pointer'
                                          }}
                                        >
                                          <Wrench size={10} />
                                          설치장비({eqList.length}) · A/S({asList.length})
                                          {isDetailOpen ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                                        </button>
                                        {isDetailOpen && (
                                          <div style={{ marginTop: 5, padding: '6px 8px', borderRadius: 7, background: '#fff', border: '1px solid #c7d2fe', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 10.5 }}>
                                            {eqList.length > 0 && (
                                              <div>
                                                <div style={{ fontWeight: 800, color: '#312e81', marginBottom: 3 }}>📦 기존 설치장비</div>
                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                                                  {eqList.map((eq, ei) => (
                                                    <span
                                                      key={ei}
                                                      style={{
                                                        padding: '1px 6px',
                                                        borderRadius: 5,
                                                        background: eq.old ? '#fef2f2' : '#f1f5f9',
                                                        color: eq.old ? '#b91c1c' : '#1e293b',
                                                        border: `1px solid ${eq.old ? '#fecaca' : '#cbd5e1'}`,
                                                        fontWeight: 600
                                                      }}
                                                    >
                                                      {eq.name}{eq.qty && eq.qty > 1 ? ` ×${eq.qty}` : ''}{eq.old ? ' (구형)' : ''}
                                                    </span>
                                                  ))}
                                                </div>
                                              </div>
                                            )}
                                            {asList.length > 0 && (
                                              <div>
                                                <div style={{ fontWeight: 800, color: '#312e81', marginBottom: 3 }}>🛠️ 최근 A/S 이력 (최근 {Math.min(asList.length, 5)}건)</div>
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                                                  {asList.slice(0, 5).map((h, hi) => (
                                                    <div key={hi} style={{ padding: '3px 5px', borderRadius: 5, background: '#f8fafc', border: '1px solid #e2e8f0', lineHeight: 1.35 }}>
                                                      <span style={{ fontWeight: 700, color: '#475569', marginRight: 4 }}>{h.date || '-'}</span>
                                                      {h.type && <span style={{ fontSize: 9.5, padding: '0 4px', borderRadius: 4, background: '#e0e7ff', color: '#3730a3', fontWeight: 700, marginRight: 4 }}>{h.type}</span>}
                                                      <span style={{ color: '#1f2937' }}>{h.summary || '(내용 없음)'}</span>
                                                    </div>
                                                  ))}
                                                </div>
                                              </div>
                                            )}
                                          </div>
                                        )}
                                      </div>
                                    )}
                                    {matchedRecs.length > 0 && (
                                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 2, paddingTop: 4, borderTop: '1px dashed #bbf7d0' }}>
                                        {matchedRecs.map((mr) => {
                                          const parsedMr = extractSummaryTag(mr.summary);
                                          const mrTagStyle = parsedMr.tag ? getWorkTagStyle(parsedMr.tag) : null;
                                          return (
                                          <div key={mr.id} style={{ background: '#fff', border: '1px solid #dcfce7', borderRadius: 6, padding: '5px 7px', fontSize: 11 }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 4 }}>
                                              <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.4, color: '#1f2937', flex: 1 }}>
                                                {parsedMr.tag && mrTagStyle && (
                                                  <span style={{ display: 'inline-block', fontSize: 10, fontWeight: 800, padding: '1px 6px', borderRadius: 5, marginRight: 5, marginBottom: 2, background: mrTagStyle.bg, color: mrTagStyle.color, border: `1px solid ${mrTagStyle.border}` }}>
                                                    {parsedMr.tag}
                                                  </span>
                                                )}
                                                {parsedMr.rest || mr.summary}
                                              </div>
                                              <button type="button" className="btn-ghost" title="이 보고 삭제" onClick={() => removeWorkRecord(mr.id)} style={{ padding: 2 }}>
                                                <Trash2 size={11} />
                                              </button>
                                            </div>
                                            <PhotoStrip photos={mr.photos} />
                                          </div>
                                          );
                                        })}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                            );
                          })()}
                          {mapLink && (
                            <div>
                              <button
                                type="button"
                                onClick={() => openMapFromCalendar(mapLink, ev.id, ev.event_date)}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, fontWeight: 700, color: 'var(--accent)', background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', padding: '4px 9px', borderRadius: 7, cursor: 'pointer' }}
                              >
                                <ExternalLink size={11} /> 지도에서 경로 수정·열기
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </>
                )}
              </div>
            );
          })}
          {selectedEvents.length === 0 && <div style={{ fontSize: 12, color: '#9ca3af' }}>등록된 일정 없음</div>}
        </div>

        <div style={{ borderTop: '1px solid #e5e7eb', paddingTop: 8 }}>
          <div style={{ fontSize: 11, fontWeight: 700, color: '#6b7280', marginBottom: 4 }}>업무기록 ({selectedRecords.length})</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {selectedRecords.map((rec) => (
                <div key={rec.id} style={{ padding: 8, borderRadius: 9, background: '#f9fafb', border: '1px solid #f3f4f6' }}>
                  {editingRecId === rec.id ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                      <div style={{ display: 'flex', gap: 4 }}>
                        {WORK_TYPES.map((t) => (
                          <button key={t} type="button" onClick={() => setEditRecType(t)} style={{ flex: 1, fontSize: 11, padding: '3px 0', borderRadius: 6, background: editRecType === t ? 'var(--accent)' : '#e5e7eb', color: editRecType === t ? '#fff' : '#374151' }}>{t}</button>
                        ))}
                      </div>
                      <select value={editRecCompanyId} onChange={(e) => setEditRecCompanyId(e.target.value)} style={{ fontSize: 12, padding: '5px 7px' }}>
                        <option value="">방문업체 없음 (일반 업무)</option>
                        {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                      <textarea rows={3} value={editRecSummary} onChange={(e) => setEditRecSummary(e.target.value)} onPaste={(e) => { const imgs = extractImagesFromClipboardEvent(e); if (imgs.length > 0) { e.preventDefault(); uploadWorkImageFiles(imgs, true); } }} style={{ fontSize: 12 }} />
                      <PhotoStrip
                        photos={editRecPhotos}
                        onRemove={(idx) => setEditRecPhotos((prev) => prev.filter((_, i) => i !== idx))}
                      />
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button
                            type="button"
                            className="btn-ghost"
                            onClick={() => editWorkFileRef.current?.click()}
                            disabled={uploadingEditPhoto}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 4, border: '1px solid #d1d5db', fontSize: 11 }}
                          >
                            <Camera size={12} /> {uploadingEditPhoto ? '압축중...' : '사진'}
                          </button>
                          <button
                            type="button"
                            className="btn-ghost"
                            onClick={() => handlePasteWorkPhoto(true)}
                            disabled={uploadingEditPhoto}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 2, border: '1px solid #d1d5db', fontSize: 11 }}
                          >
                            📋 붙여넣기
                          </button>
                        </div>
                        <input ref={editWorkFileRef} type="file" accept="image/*" multiple onChange={handleEditWorkPhotoPick} style={{ display: 'none' }} />
                        <div style={{ display: 'flex', gap: 4 }}>
                          <button type="button" className="btn-ghost" onClick={() => setEditingRecId(null)}><X size={13} /></button>
                          <button type="button" className="btn-primary" onClick={() => saveEditRecord(rec.id)} style={{ padding: '4px 10px' }}><Check size={13} /></button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                        <div style={{ fontSize: 12, lineHeight: 1.5, whiteSpace: 'pre-wrap', flex: 1, minWidth: 0 }}>
                          {(() => {
                            const wtStyle = getWorkTagStyle(rec.work_type || '방문');
                            const parsedRec = extractSummaryTag(rec.summary);
                            const tagStyle = parsedRec.tag ? getWorkTagStyle(parsedRec.tag) : null;
                            const rawBody = parsedRec.tag ? parsedRec.rest : (rec.summary || '');
                            const { phone, body } = splitPhoneAndBody(rawBody, getCompanyPrimaryPhone(rec.companies));
                            return (
                              <>
                                <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 4, marginBottom: 3 }}>
                                  <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 6px', borderRadius: 6, background: wtStyle.bg, color: wtStyle.color, border: `1px solid ${wtStyle.border}` }}>
                                    {rec.work_type || '방문'}
                                  </span>
                                  {parsedRec.tag && tagStyle && (
                                    <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 6px', borderRadius: 6, background: tagStyle.bg, color: tagStyle.color, border: `1px solid ${tagStyle.border}` }}>
                                      {parsedRec.tag}
                                    </span>
                                  )}
                                  {rec.companies?.name && (
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 700, color: 'var(--accent)', background: 'var(--accent-soft)', padding: '1px 6px', borderRadius: 6, fontSize: 11 }}>
                                      <Building2 size={11} /> {rec.companies.name}
                                    </span>
                                  )}
                                </div>
                                {phone && (
                                  <div style={{ marginBottom: 3 }}>
                                    <a href={`tel:${phone.replace(/[^0-9+]/g, '')}`} style={{ fontSize: 11.5, fontWeight: 700, color: '#0369a1', textDecoration: 'none' }}>
                                      📞 {phone}
                                    </a>
                                  </div>
                                )}
                                <div style={{ color: '#1f2937' }}>{body || '(기록)'}</div>
                              </>
                            );
                          })()}
                        </div>
                        <div style={{ display: 'flex', gap: 2, flexShrink: 0, alignItems: 'center' }}>
                          <button
                            type="button"
                            title="업체명 / 전화번호 / 내용 양식으로 복사"
                            onClick={() => copyWorkRecord(rec)}
                            style={{ fontSize: 10, padding: '2px 6px', borderRadius: 999, background: copiedRecId === rec.id ? '#dcfce7' : '#eff6ff', color: copiedRecId === rec.id ? '#15803d' : '#1d4ed8', border: `1px solid ${copiedRecId === rec.id ? '#86efac' : '#bfdbfe'}`, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 2 }}
                          >
                            {copiedRecId === rec.id ? <Check size={10} /> : <Copy size={10} />}
                            {copiedRecId === rec.id ? '복사됨' : '복사'}
                          </button>
                          <button
                            type="button"
                            title="현장보고 양식으로 수정 (사진 추가·삭제·워터마크·카톡공유)"
                            onClick={() => openFieldReportForEdit(rec)}
                            style={{ fontSize: 10, padding: '2px 6px', borderRadius: 999, background: '#fef08a', color: '#713f12', border: '1px solid #facc15', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 2 }}
                          >
                            <ClipboardList size={10} /> 보고수정
                          </button>
                          <button
                            className="btn-ghost"
                            onClick={() => {
                              setEditingRecId(rec.id);
                              setEditRecType(rec.work_type || '방문');
                              setEditRecCompanyId(rec.company_id || '');
                              setEditRecSummary(rec.summary || '');
                              setEditRecPhotos(rec.photos || []);
                            }}
                          >
                            <Pencil size={12} />
                          </button>
                          <button className="btn-ghost" onClick={() => removeWorkRecord(rec.id)}><Trash2 size={12} /></button>
                        </div>
                      </div>
                      <EquipmentPreviewBar text={rec.summary || ''} equipments={equipments} onUpdated={loadEquipments} />
                      <PhotoStrip photos={rec.photos} />
                    </>
                  )}
                </div>
            ))}
            {selectedRecords.length === 0 && <div style={{ fontSize: 12, color: '#9ca3af' }}>등록된 업무기록 없음</div>}
          </div>
        </div>
      </div>

      {smsTarget && (
        <SmsModal
          rawStoreName={smsTarget.rawStoreName}
          phone={smsTarget.phone}
          altPhone={smsTarget.altPhone}
          workType={smsTarget.workType}
          note={smsTarget.note}
          defaultDay={smsTarget.defaultDay}
          eventDate={smsTarget.eventDate}
          queue={smsTarget.queue}
          initialQueueIndex={smsTarget.initialQueueIndex}
          onClose={() => setSmsTarget(null)}
        />
      )}

      {fieldReportInit && (
        <FieldReportModal
          defaultDate={fieldReportInit.editingLog?.visit_date || selected}
          initialCompanyId={fieldReportInit.companyId || ''}
          initialCompanyName={fieldReportInit.companyName || ''}
          initialTaskKind={fieldReportInit.taskKind || 'AS/교체'}
          initialNote={fieldReportInit.note || ''}
          editingLog={fieldReportInit.editingLog}
          onSaved={async () => {
            await loadMonth();
          }}
          onClose={() => setFieldReportInit(null)}
        />
      )}
    </div>
  );
}
