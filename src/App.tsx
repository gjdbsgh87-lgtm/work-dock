import { useEffect, useRef, useState } from 'react';
import {
  Building2,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  CloudSun,
  Cpu,
  MapPin,
  Pin,
  Power,
  RefreshCw,
  Search,
  Settings,
  StickyNote,
  WifiOff
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './lib/supabase';
import { fetchAllRows } from './lib/fetchAll';
import { APP_VERSION, applyThemePrefs, loadPrefs, savePrefs, TAB_META, TabId, UserPrefs } from './lib/theme';
import { flushPendingQueue, getPendingQueue, initOfflineQueue, onQueueChange, PendingOp } from './lib/offlineQueue';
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
      checkForUpdates?: () => Promise<unknown>;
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
  const [expanded, setExpanded] = useState(!isDesktop || window.innerWidth > 120);
  const [pinned, setPinned] = useState(true);
  const [autoStart, setAutoStartState] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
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
    window.open(url, '_blank', 'noopener,noreferrer');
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
      <EquipmentTab />
    ) : (
      <CompanyTab onOpenDay={openDateInCalendar} staleDays={prefs.staleDays} />
    );

  const visibleMobileTabs = prefs.tabOrder.filter((t) => prefs.showWeatherOnMobile || t !== 'weather');

  if (!isDesktop) {
    return (
      <div className="mobile-shell">
        <header className="mobile-header">
          <span>SideNote <small style={{ fontSize: 11, fontWeight: 500, opacity: 0.7 }}>{APP_VERSION}</small></span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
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
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 14px', background: '#ffffff', borderBottom: '1px solid #e5e7eb' }}>
              <strong style={{ fontSize: 13 }}>SideNote <small style={{ fontSize: 11, fontWeight: 500, color: '#9ca3af' }}>{APP_VERSION}</small> · {TAB_META[tab].label}</strong>
              <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                <button className="btn-ghost" onClick={handleReload} title="최신 버전 새로고침">
                  <RefreshCw size={13} />
                </button>
                <button className="btn-ghost" onClick={() => setShowSearch(true)} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}>
                  <Search size={13} /> 통합 검색 (Ctrl+K)
                </button>
              </div>
            </div>
          )}
          {pendingBanner}
          {mapClipBanner}
          {content}
        </main>
      )}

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
        />
      )}
    </div>
  );
}
