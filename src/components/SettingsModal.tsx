import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Bell, FolderOpen, HardDrive, LogOut, Monitor, X } from 'lucide-react';
import { APP_VERSION, FontOption, TAB_META, THEME_PRESETS, TabId, UserPrefs } from '../lib/theme';
import { disableWebPush, enableWebPush, getCurrentPushSubscription, isPushSupported, sendTestWebPush } from '../lib/pushClient';

type DisplayInfo = { id: number; label: string };

export function SettingsModal({
  prefs,
  onChange,
  onClose,
  isLoggedIn,
  onLogout,
  onRunBackupNow
}: {
  prefs: UserPrefs;
  onChange: (next: UserPrefs) => void;
  onClose: () => void;
  isLoggedIn: boolean;
  onLogout: () => void;
  onRunBackupNow?: () => Promise<string>;
}) {
  const isDesktop = Boolean(window.electronAPI?.isDesktop);
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [displayId, setDisplayId] = useState<number | null>(null);
  const [side, setSide] = useState<'left' | 'right'>('right');
  const [backupMsg, setBackupMsg] = useState('');
  const [pushOn, setPushOn] = useState(false);
  const [pushMsg, setPushMsg] = useState('');

  useEffect(() => {
    if (isDesktop && window.electronAPI?.getDisplays) {
      window.electronAPI.getDisplays().then((info) => {
        setDisplays(info.displays);
        setDisplayId(info.currentDisplayId);
        setSide(info.side);
      });
    }
    if (!isDesktop && isPushSupported()) {
      getCurrentPushSubscription().then((s) => setPushOn(Boolean(s)));
    }
  }, [isDesktop]);

  const moveTab = (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= prefs.tabOrder.length) return;
    const copy = [...prefs.tabOrder];
    const [item] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, item);
    onChange({ ...prefs, tabOrder: copy });
  };

  const updatePlacement = async (nextDisplayId: number | null, nextSide: 'left' | 'right') => {
    setDisplayId(nextDisplayId);
    setSide(nextSide);
    await window.electronAPI?.setPlacement?.({
      ...(nextDisplayId !== null ? { displayId: nextDisplayId } : {}),
      side: nextSide
    });
  };

  const toggleMobilePush = async () => {
    setPushMsg('처리 중...');
    if (pushOn) {
      const msg = await disableWebPush();
      setPushOn(false);
      setPushMsg(msg);
    } else {
      const msg = await enableWebPush();
      const sub = await getCurrentPushSubscription();
      setPushOn(Boolean(sub));
      setPushMsg(msg);
    }
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(17, 24, 39, 0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 12 }}>
      <div className="card" style={{ width: '100%', maxWidth: 390, maxHeight: '90vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 13 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14 }}>SideNote 설정 <span style={{ fontSize: 11, color: '#9ca3af', fontWeight: 500 }}>{APP_VERSION}</span></strong>
          <button className="btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        {/* 모바일 Web Push 알림 설정 */}
        {!isDesktop && isLoggedIn && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 10, borderRadius: 10, background: 'var(--accent-soft)', border: '1px solid var(--accent-border)' }}>
            <div style={{ fontSize: 12, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Bell size={13} color="var(--accent)" /> 모바일 푸시 알림 (아이폰/안드로이드)
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              <button type="button" className="btn-primary" onClick={toggleMobilePush} style={{ flex: 1 }}>
                {pushOn ? '푸시 알림 끄기' : '푸시 알림 켜기'}
              </button>
              {pushOn && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={async () => { setPushMsg("\uBC1C\uC1A1 \uC911..."); setPushMsg(await sendTestWebPush()); }}
                  style={{ border: '1px solid var(--accent-border)', background: '#fff', color: 'var(--accent)', fontWeight: 600 }}
                >
                  테스트 발송
                </button>
              )}
            </div>
            {pushMsg && <div style={{ fontSize: 11, color: '#374151' }}>{pushMsg}</div>}
          </div>
        )}

        {/* 듀얼 모니터 & 독 위치 */}
        {isDesktop && displays.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 10, borderRadius: 10, background: '#f9fafb', border: '1px solid #e5e7eb' }}>
            <label style={{ fontSize: 12, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Monitor size={13} /> 모니터 및 독 위치
            </label>
            <select value={displayId ?? ''} onChange={(e) => updatePlacement(Number(e.target.value), side)} style={{ fontSize: 12, padding: '5px 8px' }}>
              {displays.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
            </select>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
              <button type="button" onClick={() => updatePlacement(displayId, 'left')} style={{ fontSize: 12, padding: '5px 0', borderRadius: 7, fontWeight: 600, background: side === 'left' ? 'var(--accent)' : '#e5e7eb', color: side === 'left' ? '#fff' : '#374151' }}>화면 왼쪽</button>
              <button type="button" onClick={() => updatePlacement(displayId, 'right')} style={{ fontSize: 12, padding: '5px 0', borderRadius: 7, fontWeight: 600, background: side === 'right' ? 'var(--accent)' : '#e5e7eb', color: side === 'right' ? '#fff' : '#374151' }}>화면 오른쪽</button>
            </div>
          </div>
        )}

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label style={{ fontSize: 12, fontWeight: 700 }}>미연락 업체 기준</label>
            <select value={prefs.staleDays} onChange={(e) => onChange({ ...prefs, staleDays: Number(e.target.value) })} style={{ fontSize: 12, padding: '6px 8px' }}>
              <option value={7}>7일 이상</option>
              <option value={14}>14일 이상</option>
              <option value={30}>30일 이상</option>
              <option value={60}>60일 이상</option>
            </select>
          </div>
          {isDesktop && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <label style={{ fontSize: 12, fontWeight: 700 }}>로컬 백업 보관</label>
              <select value={prefs.backupRetentionDays} onChange={(e) => onChange({ ...prefs, backupRetentionDays: Number(e.target.value) })} style={{ fontSize: 12, padding: '6px 8px' }}>
                <option value={7}>7일 (자동 정리)</option>
                <option value={14}>14일 (자동 정리)</option>
                <option value={30}>30일 (자동 정리)</option>
                <option value={60}>60일 (자동 정리)</option>
                <option value={90}>90일 (자동 정리)</option>
              </select>
            </div>
          )}
        </div>

        {isDesktop && isLoggedIn && (
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn-ghost" onClick={async () => { if (!onRunBackupNow) return; setBackupMsg('백업 중...'); setBackupMsg(await onRunBackupNow()); }} style={{ flex: 1, border: '1px solid #d1d5db', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '6px 8px' }}>
              <HardDrive size={13} /> 지금 백업
            </button>
            <button type="button" className="btn-ghost" onClick={() => window.electronAPI?.openBackupDir?.()} style={{ flex: 1, border: '1px solid #d1d5db', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '6px 8px' }}>
              <FolderOpen size={13} /> 백업 폴더
            </button>
          </div>
        )}
        {backupMsg && <div style={{ fontSize: 11, color: 'var(--accent)' }}>{backupMsg}</div>}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ fontSize: 12, fontWeight: 700 }}>컬러 테마 (유사색 자동 조합)</label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            {THEME_PRESETS.map((t) => (
              <button key={t.hex} onClick={() => onChange({ ...prefs, accentHex: t.hex })} title={t.name} style={{ width: 26, height: 26, borderRadius: '50%', background: t.hex, border: prefs.accentHex === t.hex ? '3px solid #111827' : '2px solid #e5e7eb' }} />
            ))}
            <input type="color" value={prefs.accentHex} onChange={(e) => onChange({ ...prefs, accentHex: e.target.value })} style={{ width: 32, height: 28, padding: 2, borderRadius: 6 }} />
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 100px', gap: 8 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label style={{ fontSize: 12, fontWeight: 700 }}>폰트</label>
            <select value={prefs.font} onChange={(e) => onChange({ ...prefs, font: e.target.value as FontOption })} style={{ fontSize: 12, padding: '6px 8px' }}>
              <option value="pretendard">기본 (Pretendard)</option>
              <option value="malgun">맑은 고딕</option>
              <option value="noto">노토 산스</option>
              <option value="mono">고정폭</option>
            </select>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label style={{ fontSize: 12, fontWeight: 700 }}>글자 크기</label>
            <select value={prefs.fontSize} onChange={(e) => onChange({ ...prefs, fontSize: Number(e.target.value) })} style={{ fontSize: 12, padding: '6px 8px' }}>
              <option value={12}>작게</option>
              <option value={13}>보통</option>
              <option value={14}>크게</option>
            </select>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label style={{ fontSize: 12, fontWeight: 700 }}>기본 시작 페이지</label>
          <select value={prefs.defaultTab} onChange={(e) => onChange({ ...prefs, defaultTab: e.target.value as TabId })} style={{ fontSize: 12, padding: '6px 8px' }}>
            {prefs.tabOrder.map((t) => <option key={t} value={t}>{TAB_META[t].label}</option>)}
          </select>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
          <label style={{ fontSize: 12, fontWeight: 700 }}>메뉴 순서 조절</label>
          {prefs.tabOrder.map((t, idx) => (
            <div key={t} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '5px 10px', background: '#f9fafb', borderRadius: 8, fontSize: 12 }}>
              <span>{idx + 1}. {TAB_META[t].label}</span>
              <div style={{ display: 'flex', gap: 4 }}>
                <button className="btn-ghost" onClick={() => moveTab(idx, -1)} disabled={idx === 0}><ArrowUp size={13} /></button>
                <button className="btn-ghost" onClick={() => moveTab(idx, 1)} disabled={idx === prefs.tabOrder.length - 1}><ArrowDown size={13} /></button>
              </div>
            </div>
          ))}
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, cursor: 'pointer' }}>
          <input type="checkbox" checked={prefs.showWeatherOnMobile} onChange={(e) => onChange({ ...prefs, showWeatherOnMobile: e.target.checked })} />
          모바일 웹에서도 날씨 탭 표시하기
        </label>

        <button className="btn-primary" onClick={onClose}>적용 완료</button>

        {isLoggedIn && (
          <div style={{ borderTop: '1px solid #e5e7eb', paddingTop: 10 }}>
            <button onClick={() => { onLogout(); onClose(); }} style={{ width: '100%', padding: '8px 12px', borderRadius: 8, border: '1px solid #fecaca', background: '#fef2f2', color: '#dc2626', fontSize: 12, fontWeight: 600, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
              <LogOut size={14} /> 계정 로그아웃 (나가기)
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
