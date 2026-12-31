import { useEffect, useRef, useState } from 'react';
import {
  Building2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CloudSun,
  Cpu,
  Globe,
  MapPin,
  Pin,
  Power,
  RefreshCw,
  Search,
  Settings,
  StickyNote,
  RotateCcw,
  Trash2,
  WifiOff,
  X
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './lib/supabase';
import { fetchAllRows } from './lib/fetchAll';
import { EXE_TARGET_VERSION, SQL_VERSION, WEB_VERSION, applyThemePrefs, loadPrefs, savePrefs, TAB_META, TabId, UserPrefs } from './lib/theme';
import { syncGeminiKeyFromSession } from './lib/serialOcr';
import { flushPendingQueue, getPendingQueue, initOfflineQueue, onQueueChange, PendingOp } from './lib/offlineQueue';
import { clearTrashStack, getTrashStack, onTrashChange, removeTrashItem, restoreTrashItem, TrashItem } from './lib/trashStack';
import { AuthGate } from './components/AuthGate';
import { useWeatherData, WeatherRailBadge, WeatherTab } from './components/WeatherWidget';
import { MemoTab } from './components/MemoTab';
import { CalendarTab } from './components/CalendarTab';
import { CompanyTab } from './components/CompanyTab';
import { EquipmentTab } from './components/EquipmentTab';
import { SettingsModal } from './components/SettingsModal';
import { SearchModal } from './components/SearchModal';
import { DEFAULT_MAP_URL, extractHaramMapUrl, isRouteSpecificUrl, MapRouteModal } from './components/MapRouteModal';

declare global {
  interface Window {
    electronAPI?: {
      isDesktop: boolean;
      setExpanded: (expanded: boolean) => Promise<boolean>;
      getPin: () => Promise<boolean>;
      setPin: (pinned: boolean) => Promise<boolean>;
      getAutoStart: () => Promise<boolean>;
      setAutoStart: (enable: boolean) => Promise<boolean>;
      getDisplays: () => Promise<{ currentDisplayId: number; side: 'left' | 'right'; displays: { id: number; label: string }[] }>;
      getHadLogin?: () => Promise<boolean>;
      setHadLogin?: (val: boolean) => Promise<boolean>;
      setPlacement: (opts: { displayId?: number; side?: 'left' | 'right' }) => Promise<unknown>;
      saveBackup: (payload: unknown, retentionDays: number) => Promise<{ filePath: string; deleted: number; totalFiles: number }>;
      openBackupDir: () => Promise<string>;
      reloadApp: () => Promise<void>;
      getAppVersion?: () => Promise<string>;
      checkForUpdates?: () => Promise<unknown>;
      openMapWindow?: (url: string) => Promise<boolean>;
      openVzonSync?: (opts?: { existingKeys?: { bizNos: string[]; vzonIds: string[]; names: string[] } }) => Promise<boolean>;
      onVzonSyncData?: (cb: (payload: any) => void) => () => void;
      openExternal?: (url: string) => Promise<boolean>;
      notify: (title: string, body: string) => Promise<void>;
      closeApp: () => Promise<void>;
      onExpandedChanged: (cb: (expanded: boolean) => void) => () => void;
    };
  }
}

function TabIcon({ id, size = 17 }: { id: TabId; size?: number }) {
  if (id === 'calendar') return <CalendarDays size={size} />;
  if (id === 'memo') return <StickyNote size={size} />;
  if (id === 'company') return <Building2 size={size} />;
  if (id === 'equipment') return <Cpu size={size} />;
  return <CloudSun size={size} />;
}

function fmtDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export default function App() {
  const isDesktop = Boolean(window.electronAPI?.isDesktop);
  const [prefs, setPrefs] = useState<UserPrefs>(() => loadPrefs());
  const [session, setSession] = useState<Session | null>(null);
  const [exeVersion, setExeVersion] = useState<string>('');
  const [expanded, setExpanded] = useState(!isDesktop || window.innerWidth > 120);
  const [pinned, setPinned] = useState(true);
  const [autoStart, setAutoStartState] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [trashItems, setTrashItems] = useState<TrashItem[]>(() => getTrashStack());
  const [showTrash, setShowTrash] = useState(false);
  const [undoToast, setUndoToast] = useState<TrashItem | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [copiedMapUrl, setCopiedMapUrl] = useState<string | null>(null);
  const [showMapModal, setShowMapModal] = useState(false);
  const [dismissedUrl, setDismissedUrl] = useState<string>('');
  const [pendingOps, setPendingOps] = useState<PendingOp[]>(() => getPendingQueue());
  const [isOnline, setIsOnline] = useState<boolean>(() => navigator.onLine);
  const [hadLogin, setHadLogin] = useState<boolean>(() => localStorage.getItem('sidenote_had_login') === '1');
  const [retrying, setRetrying] = useState(false);
  const [tab, setTab] = useState<TabId>(() => {
    const p = loadPrefs();
    if (!isDesktop && p.defaultTab === 'weather' && !p.showWeatherOnMobile) return 'calendar';
    return p.defaultTab;
  });
  const [focusDate, setFocusDate] = useState<string | undefined>(undefined);
  const [focusCompany, setFocusCompany] = useState<{ id?: string; name?: string; bizNo?: string; ts: number } | null>(null);
  const notifiedIds = useRef<Set<string>>(new Set());

  const { loc, current, daily, hourly, updateLoc } = useWeatherData();

  useEffect(() => {
    applyThemePrefs(prefs);
    savePrefs(prefs);
  }, [prefs]);

  useEffect(() => {
    initOfflineQueue().then(setPendingOps);
    window.electronAPI?.getHadLogin?.().then((v) => { if (v) setHadLogin(true); });
    const unsubQueue = onQueueChange(setPendingOps);
    const unsubTrash = onTrashChange(setTrashItems);
    let toastTimer: number | undefined;
    const onTrashed = (ev: Event) => {
      const detail = (ev as CustomEvent<TrashItem>).detail;
      if (detail) {
        setUndoToast(detail);
        if (toastTimer) window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => setUndoToast(null), 6500);
      }
    };
    window.addEventListener('sidenote:trashed', onTrashed);
    const handleOnline = async () => {
      setIsOnline(true);
      if (window.location.protocol === 'file:' && window.electronAPI?.reloadApp) {
        window.electronAPI.reloadApp();
        return;
      }
      if (getPendingQueue().length > 0) await flushPendingQueue();
    };
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      unsubQueue();
      unsubTrash();
      window.removeEventListener('sidenote:trashed', onTrashed);
      if (toastTimer) window.clearTimeout(toastTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    const markLogin = (s: Session | null) => {
      setSession(s);
      if (s) {
        setHadLogin(true);
        localStorage.setItem('sidenote_had_login', '1');
        window.electronAPI?.setHadLogin?.(true);
        syncGeminiKeyFromSession(s, supabase);
        initOfflineQueue().then((q) => { if (q.length > 0 && navigator.onLine) flushPendingQueue(); });
      }
    };
    supabase.auth.getSession().then(({ data }) => markLogin(data.session));
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => markLogin(next));
    const unsub = window.electronAPI?.onExpandedChanged((nextExpanded) => {
      setExpanded(nextExpanded);
      if (!nextExpanded) {
        setShowSettings(false);
        setShowSearch(false);
      }
    });
    window.electronAPI?.getAutoStart?.().then(setAutoStartState);
    window.electronAPI?.getPin?.().then(setPinned);
    if (window.electronAPI?.isDesktop) {
      if (window.electronAPI.getAppVersion) {
        window.electronAPI.getAppVersion()
          .then((v) => setExeVersion(v ? (v.startsWith('v') ? v : `v${v}`) : '구버전'))
          .catch(() => setExeVersion('구버전'));
      } else {
        setExeVersion('구버전');
      }
    }

    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowSearch((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      listener.subscription.unsubscribe();
      unsub?.();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const runLocalBackup = async (): Promise<string> => {
    if (!isDesktop || !window.electronAPI?.saveBackup) return 'PC 전용 기능입니다.';
    const [memos, events, companies, visits, equipments] = await Promise.all([
      fetchAllRows<Record<string, unknown>>('memos', '*', 'updated_at', false),
      fetchAllRows<Record<string, unknown>>('calendar_events', '*', 'event_date', false),
      fetchAllRows<Record<string, unknown>>('companies', '*', 'name', true),
      fetchAllRows<Record<string, unknown>>('visit_logs', '*', 'visit_date', false),
      fetchAllRows<Record<string, unknown>>('equipments', '*', 'created_at', false)
    ]);
    const payload = {
      exportedAt: new Date().toISOString(),
      memos,
      calendar_events: events,
      companies,
      visit_logs: visits,
      equipments
    };
    const res = await window.electronAPI.saveBackup(payload, prefs.backupRetentionDays);
    localStorage.setItem('sidenote_last_backup_date', fmtDate(new Date()));
    return `백업 완료 (업체 ${companies.length}곳 · 장비 ${equipments.length}건 · 총 보관 ${res.totalFiles}개)`;
  };

  useEffect(() => {
    if (!session || !isDesktop) return;
    const today = fmtDate(new Date());
    if (localStorage.getItem('sidenote_last_backup_date') !== today) {
      runLocalBackup().catch(() => {});
    }
  }, [session, isDesktop]);

  // PC 알림 체크: 당일 지정 시간 + 7일/3일/1일 전 오전(10:00) 또는 오후(16:00)
  useEffect(() => {
    if (!session) return;
    const fire = (key: string, title: string, body: string) => {
      if (notifiedIds.current.has(key)) return;
      notifiedIds.current.add(key);
      if (window.electronAPI?.notify) {
        window.electronAPI.notify(title, body);
      } else if ('Notification' in window && Notification.permission === 'granted') {
        new Notification(title, { body });
      }
    };

    const checkReminders = async () => {
      const now = new Date();
      const today = fmtDate(now);
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

      const { data } = await supabase
        .from('calendar_events')
        .select('id, event_date, title, done, remind_time, repeat_rule, alert_days, alert_slot')
        .eq('done', false);

      const matches = (ev: any, targetStr: string) => {
        if (ev.event_date === targetStr) return true;
        const rule = ev.repeat_rule || 'none';
        if (rule === 'none' || targetStr < ev.event_date) return false;
        const o = new Date(`${ev.event_date}T00:00:00`);
        const t = new Date(`${targetStr}T00:00:00`);
        if (rule === 'weekly') return o.getDay() === t.getDay();
        if (rule === 'monthly') return o.getDate() === t.getDate();
        if (rule === 'yearly') return o.getMonth() === t.getMonth() && o.getDate() === t.getDate();
        return false;
      };

      const slotNow = hhmm === '10:00' ? 'am' : hhmm === '16:00' ? 'pm' : null;

      for (const ev of data || []) {
        if (ev.remind_time === hhmm && matches(ev, today)) {
          fire(`today_${ev.id}_${today}_${hhmm}`, 'SideNote 일정 알림', `${hhmm} — ${ev.title}`);
        }
        if (slotNow && Array.isArray(ev.alert_days) && ev.alert_days.length > 0) {
          const evSlot = ev.alert_slot || 'am';
          if (evSlot === 'both' || evSlot === slotNow) {
            for (const offset of [7, 3, 1]) {
              if (!ev.alert_days.includes(offset)) continue;
              const future = new Date(now);
              future.setDate(future.getDate() + offset);
              const fStr = fmtDate(future);
              if (matches(ev, fStr)) {
                const label = offset === 1 ? '내일' : `${offset}일 후`;
                fire(`pre_${ev.id}_${offset}_${slotNow}_${fStr}`, `SideNote 일정 알림 (${label})`, `${fStr} — ${ev.title}`);
              }
            }
          }
        }
      }
    };

    checkReminders();
    const timer = setInterval(checkReminders, 30 * 1000);
    return () => clearInterval(timer);
  }, [session]);

  const openTab = async (next: TabId) => {
    setTab(next);
    if (isDesktop && !expanded) {
      await window.electronAPI?.setExpanded(true);
      setExpanded(true);
    }
  };

  const toggleExpand = async () => {
    if (!isDesktop) return;
    const next = !expanded;
    if (!next) {
      setShowSettings(false);
      setShowSearch(false);
    }
    await window.electronAPI?.setExpanded(next);
    setExpanded(next);
  };

  const togglePin = async () => {
    if (!isDesktop) return;
    const next = await window.electronAPI?.setPin(!pinned);
    if (typeof next === 'boolean') setPinned(next);
  };

  const toggleAutoStart = async () => {
    if (!isDesktop || !window.electronAPI?.setAutoStart) return;
    const next = await window.electronAPI.setAutoStart(!autoStart);
    setAutoStartState(next);
  };

  const handleReload = () => {
    if (window.electronAPI?.reloadApp) window.electronAPI.reloadApp();
    else window.location.reload();
  };

  const handleRetryQueue = async () => {
    setRetrying(true);
    await flushPendingQueue();
    setRetrying(false);
  };

  const openMapUrl = (url: string) => {
    if (isRouteSpecificUrl(url)) {
      localStorage.setItem('sidenote_recent_map_url', url);
    }
    if (window.electronAPI?.openMapWindow) {
      window.electronAPI.openMapWindow(url);
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const openWebSideNote = () => {
    const webUrl = 'https://work-dock-phi.vercel.app';
    if (window.electronAPI?.openExternal) {
      window.electronAPI.openExternal(webUrl);
    } else {
      window.open(webUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleMapButtonClick = async () => {
    try {
      if (navigator.clipboard?.readText) {
        const text = await navigator.clipboard.readText();
        const found = extractHaramMapUrl(text);
        if (found && isRouteSpecificUrl(found)) {
          setCopiedMapUrl(found);
          setShowMapModal(true);
          return;
        }
      }
    } catch {
      // 클립보드 권한 거부 시 기본 지도 바로 열기
    }
    openMapUrl(DEFAULT_MAP_URL);
  };

  // PC 포커스 시 복사된 경로 링크 자동 감지 배너
  useEffect(() => {
    const checkClipboard = async () => {
      try {
        if (!navigator.clipboard?.readText) return;
        const text = await navigator.clipboard.readText();
        const found = extractHaramMapUrl(text);
        if (found && isRouteSpecificUrl(found) && found !== dismissedUrl) {
          setCopiedMapUrl(found);
        }
      } catch {
        // ignore
      }
    };
    window.addEventListener('focus', checkClipboard);
    return () => window.removeEventListener('focus', checkClipboard);
  }, [dismissedUrl]);

  const openDateInCalendar = (date: string) => {
    setFocusDate(date);
    setTab('calendar');
  };

  const openCompanyInTab = (target: { id?: string; name?: string; bizNo?: string }) => {
    setFocusCompany({ ...target, ts: Date.now() });
    openTab('company');
  };

  // 지도(map.html)에서 업체명 클릭 시 URL 파라미터 / BroadcastChannel / storage로 업체정보 바로 이동
  useEffect(() => {
    const applyJump = (payload: { id?: string; name?: string; bizNo?: string } | null) => {
      if (!payload || (!payload.id && !payload.name && !payload.bizNo)) return;
      setFocusCompany({ id: payload.id, name: payload.name, bizNo: payload.bizNo, ts: Date.now() });
      setTab('company');
      if (isDesktop) {
        window.electronAPI?.setExpanded(true).then(() => setExpanded(true)).catch(() => {});
      }
    };

    try {
      const params = new URLSearchParams(window.location.search);
      const qTab = params.get('tab');
      const qComp = params.get('company') || '';
      const qId = params.get('companyId') || '';
      const qBiz = params.get('bizNo') || '';
      if (qTab === 'company' || qComp || qId || qBiz) {
        applyJump({ id: qId || undefined, name: qComp || undefined, bizNo: qBiz || undefined });
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch {
      // ignore
    }

    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel('sidenote_bridge');
        bc.onmessage = (ev) => {
          const msg = ev.data;
          if (msg && msg.type === 'open_company') {
            applyJump({ id: msg.id, name: msg.name, bizNo: msg.bizNo });
          }
        };
      }
    } catch {
      // ignore
    }

    const onStorage = (ev: StorageEvent) => {
      if (ev.key !== 'sidenote_jump_company' || !ev.newValue) return;
      try {
        const parsed = JSON.parse(ev.newValue);
        applyJump({ id: parsed.id, name: parsed.name, bizNo: parsed.bizNo });
      } catch {
        // ignore
      }
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      bc?.close();
    };
  }, [isDesktop]);

  const canUseApp = Boolean(session) || (!isOnline && hadLogin);

  const pendingBanner = (!isOnline || pendingOps.length > 0) && (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '7px 12px', background: '#fffbeb', borderBottom: '1px solid #fde68a', color: '#92400e', fontSize: 11, fontWeight: 600 }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
        <WifiOff size={13} /> {!isOnline ? `오프라인 모드 · 대기 ${pendingOps.length}건` : `저장 대기 ${pendingOps.length}건 (임시 보관됨)`}
      </span>
      {pendingOps.length > 0 && isOnline && (
        <button onClick={handleRetryQueue} disabled={retrying} style={{ padding: '3px 8px', borderRadius: 6, background: '#d97706', color: '#fff', fontSize: 11, fontWeight: 700 }}>
          {retrying ? '전송 중...' : '다시 올리기'}
        </button>
      )}
    </div>
  );

  const mapClipBanner = copiedMapUrl && copiedMapUrl !== dismissedUrl && (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, padding: '7px 12px', background: 'var(--accent-soft)', borderBottom: '1px solid var(--accent-border)', color: 'var(--accent)', fontSize: 11, fontWeight: 600 }}>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        <MapPin size={13} /> 복사한 경로를 불러올까요?
      </span>
      <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
        <button
          onClick={() => {
            openMapUrl(copiedMapUrl);
            setDismissedUrl(copiedMapUrl);
          }}
          style={{ padding: '3px 8px', borderRadius: 6, background: 'var(--accent)', color: '#fff', fontSize: 11, fontWeight: 700 }}
        >
          불러오기
        </button>
        <button
          onClick={() => setDismissedUrl(copiedMapUrl)}
          style={{ padding: '3px 6px', borderRadius: 6, background: '#e5e7eb', color: '#374151', fontSize: 11 }}
        >
          닫기
        </button>
      </div>
    </div>
  );

  const handleRestoreTrash = async (trashId: string) => {
    setRestoringId(trashId);
    const res = await restoreTrashItem(trashId);
    setRestoringId(null);
    if (!res.ok) {
      alert(`복구 실패: ${res.errorMsg || '오류'}`);
      return;
    }
    if (undoToast?.trashId === trashId) setUndoToast(null);
  };

  const undoToastBanner = undoToast && (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '7px 12px', background: '#111827', color: '#f9fafb', fontSize: 12 }}>
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        🗑️ <strong>[{undoToast.kindLabel}]</strong> {undoToast.title} 삭제됨
      </span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
        <button
          type="button"
          onClick={() => handleRestoreTrash(undoToast.trashId)}
          disabled={restoringId === undoToast.trashId}
          style={{ padding: '3px 9px', borderRadius: 999, background: '#10b981', color: '#fff', fontSize: 11, fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: 3 }}
        >
          <RotateCcw size={11} /> 되돌리기
        </button>
        <button type="button" onClick={() => setUndoToast(null)} style={{ color: '#9ca3af', padding: 2 }}>
          <X size={13} />
        </button>
      </div>
    </div>
  );

  const trashModal = showTrash && (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 14, zIndex: 9998 }} onClick={() => setShowTrash(false)}>
      <div className="card" style={{ width: '100%', maxWidth: 400, maxHeight: '78vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }} onClick={(e) => e.stopPropagation()}>
        <div style={{ position: 'sticky', top: -12, zIndex: 25, background: '#fff', margin: '-12px -12px 0 -12px', padding: '12px 12px 10px 12px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <RotateCcw size={15} color="var(--accent)" /> 최근 삭제 복구 ({trashItems.length}/5)
          </strong>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {trashItems.length > 0 && (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => { if (confirm('최근 삭제 목록을 모두 비울까요?')) clearTrashStack(); }}
                style={{ fontSize: 11, color: '#dc2626' }}
              >
                비우기
              </button>
            )}
            <button type="button" className="btn-ghost" onClick={() => setShowTrash(false)}><X size={16} /></button>
          </div>
        </div>
        <div style={{ fontSize: 11, color: '#6b7280' }}>
          최근 삭제한 최대 5개 항목이 자동 보관됩니다. 언제든 [복구]를 누르면 원래 탭으로 되돌아갑니다.
        </div>
        {trashItems.length === 0 ? (
          <div style={{ padding: '18px 0', textAlign: 'center', fontSize: 12, color: '#9ca3af' }}>보관된 삭제 항목이 없습니다.</div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {trashItems.map((it) => (
              <div key={it.trashId} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: '8px 10px', borderRadius: 9, background: '#f9fafb', border: '1px solid #e5e7eb' }}>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 2 }}>
                    <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 6px', borderRadius: 999, background: 'var(--accent-soft)', color: 'var(--accent)' }}>{it.kindLabel}</span>
                    <span style={{ fontSize: 10, color: '#9ca3af' }}>
                      {new Date(it.deletedAt).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: '#111827', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.title}</div>
                </div>
                <div style={{ display: 'flex', gap: 4, flexShrink: 0 }}>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={restoringId === it.trashId}
                    onClick={() => handleRestoreTrash(it.trashId)}
                    style={{ fontSize: 11, padding: '4px 9px', display: 'inline-flex', alignItems: 'center', gap: 3 }}
                  >
                    <RotateCcw size={11} /> {restoringId === it.trashId ? '복구중...' : '복구'}
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    title="목록에서 제거"
                    onClick={() => removeTrashItem(it.trashId)}
                    style={{ padding: 4 }}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );

  const content =
    tab === 'weather' ? (
      <WeatherTab loc={loc} current={current} daily={daily} hourly={hourly} onChangeLoc={updateLoc} />
    ) : !canUseApp ? (
      <AuthGate />
    ) : tab === 'calendar' ? (
      <CalendarTab initialDate={focusDate} />
    ) : tab === 'memo' ? (
      <MemoTab />
    ) : tab === 'equipment' ? (
      <EquipmentTab onOpenCompany={openCompanyInTab} />
    ) : (
      <CompanyTab onOpenDay={openDateInCalendar} staleDays={prefs.staleDays} focusCompany={focusCompany} />
    );

  const visibleMobileTabs = prefs.tabOrder.filter((t) => prefs.showWeatherOnMobile || t !== 'weather');

  if (!isDesktop) {
    return (
      <div className="mobile-shell">
        <header className="mobile-header">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, whiteSpace: 'nowrap', minWidth: 0 }}>
            SideNote
            <small style={{ fontSize: 9.5, fontWeight: 700, background: 'rgba(255,255,255,0.14)', padding: '1px 5px', borderRadius: 4, whiteSpace: 'nowrap' }}>웹 {WEB_VERSION}</small>
            <small style={{ fontSize: 9.5, fontWeight: 700, background: 'rgba(129,140,248,0.22)', color: '#c7d2fe', padding: '1px 5px', borderRadius: 4, whiteSpace: 'nowrap' }}>SQL {SQL_VERSION}</small>
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
            {session && (
              <button onClick={() => setShowTrash(true)} style={{ color: trashItems.length > 0 ? '#fde047' : '#9ca3af', display: 'inline-flex', alignItems: 'center', gap: 2, fontSize: 11, fontWeight: 700 }} title="최근 삭제 복구 (최대 5개)">
                <RotateCcw size={15} />{trashItems.length > 0 ? trashItems.length : ''}
              </button>
            )}
            <button onClick={handleReload} style={{ color: '#e5e7eb' }} title="새로고침">
              <RefreshCw size={16} />
            </button>
            {session && (
              <button onClick={() => setShowSearch(true)} style={{ color: '#e5e7eb' }} title="통합 검색">
                <Search size={18} />
              </button>
            )}
            <button onClick={() => setShowSettings(true)} style={{ color: '#e5e7eb' }} title="설정">
              <Settings size={18} />
            </button>
          </div>
        </header>
        {undoToastBanner}
        {pendingBanner}
        {mapClipBanner}
        {content}
        {canUseApp && (
          <nav className="mobile-nav">
            {visibleMobileTabs.map((t) => (
              <button key={t} className={tab === t ? 'active' : ''} onClick={() => setTab(t)}>
                <TabIcon id={t} size={17} />
                <span>{TAB_META[t].label}</span>
              </button>
            ))}
            <button onClick={handleMapButtonClick}>
              <MapPin size={17} />
              <span>지도</span>
            </button>
          </nav>
        )}
        {trashModal}
        {showSearch && <SearchModal onOpenDate={openDateInCalendar} onClose={() => setShowSearch(false)} />}
        {showMapModal && (
          <MapRouteModal
            copiedUrl={copiedMapUrl}
            recentUrl={localStorage.getItem('sidenote_recent_map_url')}
            onOpenUrl={(u) => {
              openMapUrl(u);
              if (copiedMapUrl) setDismissedUrl(copiedMapUrl);
            }}
            onClose={() => setShowMapModal(false)}
          />
        )}
        {showSettings && (
          <SettingsModal
            prefs={prefs}
            onChange={setPrefs}
            onClose={() => setShowSettings(false)}
            isLoggedIn={Boolean(session)}
            onLogout={() => supabase.auth.signOut()}
          />
        )}
      </div>
    );
  }

  return (
    <div className="dock-shell desktop">
      <aside className="dock-rail">
        <WeatherRailBadge loc={loc} current={current} onClick={() => openTab('weather')} />

        {prefs.tabOrder.map((t) => (
          <button key={t} className={`rail-btn ${tab === t && expanded ? 'active' : ''}`} onClick={() => openTab(t)}>
            <TabIcon id={t} />
            <span>{TAB_META[t].label}</span>
          </button>
        ))}

        <button className="rail-btn" onClick={handleMapButtonClick} title="업체지도 열기">
          <MapPin size={17} />
          <span>지도</span>
        </button>

        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <button className="rail-btn" onClick={openWebSideNote} title="웹 브라우저에서 SideNote 열기">
            <Globe size={15} />
            <span>웹</span>
          </button>

          {expanded && (
            <button className="rail-btn" onClick={() => setShowSettings(true)} title="설정 · 모니터 · 백업">
              <Settings size={15} />
              <span>설정</span>
            </button>
          )}

          <button className="rail-btn" onClick={toggleAutoStart} title="Windows 시작 시 자동 실행">
            <Power size={15} color={autoStart ? '#34d399' : '#6b7280'} />
            <span>{autoStart ? '자동ON' : '자동OFF'}</span>
          </button>

          <button className="rail-btn" onClick={togglePin} title={pinned ? '항상 위 해제' : '항상 위 고정'}>
            <Pin size={15} color={pinned ? '#60a5fa' : '#6b7280'} />
            <span>{pinned ? '고정' : '해제'}</span>
          </button>

          <button className="rail-btn" onClick={toggleExpand} title="접기/펼치기 (Ctrl+Shift+Space)">
            {expanded ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
          </button>
        </div>
      </aside>

      {expanded && (
        <main className="dock-main">
          {session && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, padding: '8px 12px', background: '#ffffff', borderBottom: '1px solid #e5e7eb' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                <strong style={{ fontSize: 13.5, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  SideNote <span style={{ color: '#9ca3af', fontWeight: 500 }}>·</span> {TAB_META[tab].label}
                </strong>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                  <small style={{ fontSize: 9.5, fontWeight: 700, color: '#1d4ed8', background: '#eff6ff', border: '1px solid #dbeafe', padding: '1px 5px', borderRadius: 4, whiteSpace: 'nowrap' }}>웹 {WEB_VERSION}</small>
                  {exeVersion && (
                    <small
                      title={exeVersion !== EXE_TARGET_VERSION ? `PC 앱(.exe) 버전이 다릅니다 (현재 ${exeVersion} / 권장 ${EXE_TARGET_VERSION}). 설정에서 업데이트하거나 최신 설치파일을 실행해 주세요.` : `PC 앱(.exe) 최신 버전 (${exeVersion})`}
                      style={{
                        fontSize: 9.5,
                        fontWeight: 700,
                        color: exeVersion !== EXE_TARGET_VERSION ? '#b45309' : '#047857',
                        background: exeVersion !== EXE_TARGET_VERSION ? '#fef3c7' : '#ecfdf5',
                        border: `1px solid ${exeVersion !== EXE_TARGET_VERSION ? '#fde68a' : '#a7f3d0'}`,
                        padding: '1px 5px',
                        borderRadius: 4,
                        whiteSpace: 'nowrap'
                      }}
                    >
                      EXE {exeVersion}
                    </small>
                  )}
                  <small style={{ fontSize: 9.5, fontWeight: 700, color: '#4338ca', background: '#eef2ff', border: '1px solid #e0e7ff', padding: '1px 5px', borderRadius: 4, whiteSpace: 'nowrap' }}>SQL {SQL_VERSION}</small>
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexShrink: 0 }}>
                <button
                  className="btn-ghost"
                  onClick={() => setShowTrash(true)}
                  title="최근 삭제 복구 (최대 5개)"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0, padding: '5px 7px', color: trashItems.length > 0 ? '#b45309' : '#6b7280', background: trashItems.length > 0 ? '#fef3c7' : undefined }}
                >
                  <RotateCcw size={12} /> 복구{trashItems.length > 0 ? `(${trashItems.length})` : ''}
                </button>
                <button className="btn-ghost" onClick={handleReload} title="최신 버전 새로고침" style={{ padding: '5px 6px', flexShrink: 0 }}>
                  <RefreshCw size={13} />
                </button>
                <button className="btn-ghost" onClick={() => setShowSearch(true)} title="통합 검색 (Ctrl+K)" style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0, padding: '5px 7px' }}>
                  <Search size={13} /> 검색
                </button>
              </div>
            </div>
          )}
          {undoToastBanner}
          {pendingBanner}
          {mapClipBanner}
          {content}
        </main>
      )}

      {expanded && trashModal}
      {expanded && showSearch && <SearchModal onOpenDate={openDateInCalendar} onClose={() => setShowSearch(false)} />}
      {showMapModal && (
          <MapRouteModal
            copiedUrl={copiedMapUrl}
            recentUrl={localStorage.getItem('sidenote_recent_map_url')}
            onOpenUrl={(u) => {
              openMapUrl(u);
              if (copiedMapUrl) setDismissedUrl(copiedMapUrl);
            }}
            onClose={() => setShowMapModal(false)}
          />
        )}
      {expanded && showSettings && (
        <SettingsModal
          prefs={prefs}
          onChange={setPrefs}
          onClose={() => setShowSettings(false)}
          isLoggedIn={Boolean(session)}
          onLogout={() => supabase.auth.signOut()}
          onRunBackupNow={runLocalBackup}
          exeVersion={exeVersion}
        />
      )}
    </div>
  );
}
