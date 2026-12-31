import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Bell, FileJson, FolderOpen, HardDrive, LogOut, Monitor, RefreshCw, X } from 'lucide-react';
import { EXE_TARGET_VERSION, FontOption, SQL_VERSION, TAB_META, THEME_PRESETS, TabId, UserPrefs, WEB_VERSION } from '../lib/theme';
import { getSavedGeminiKey, getSavedKakaoKey, saveGeminiKey, saveGeminiKeyCloud, saveKakaoKey, saveKakaoKeyCloud } from '../lib/serialOcr';
import { supabase } from '../lib/supabase';
import { disableWebPush, enableWebPush, getCurrentPushSubscription, isPushSupported, sendTestWebPush } from '../lib/pushClient';

type DisplayInfo = { id: number; label: string };
type BackupPreview = {
  exportedAt?: string;
  companies?: any[];
  calendar_events?: any[];
  visit_logs?: any[];
  memos?: any[];
  equipments?: any[];
};

export function SettingsModal({
  prefs,
  onChange,
  onClose,
  isLoggedIn,
  onLogout,
  onRunBackupNow,
  exeVersion
}: {
  prefs: UserPrefs;
  onChange: (next: UserPrefs) => void;
  onClose: () => void;
  isLoggedIn: boolean;
  onLogout: () => void;
  onRunBackupNow?: () => Promise<string>;
  exeVersion?: string;
}) {
  const isDesktop = Boolean(window.electronAPI?.isDesktop);
  const [displays, setDisplays] = useState<DisplayInfo[]>([]);
  const [displayId, setDisplayId] = useState<number | null>(null);
  const [side, setSide] = useState<'left' | 'right'>('right');
  const [backupMsg, setBackupMsg] = useState('');
  const [pushOn, setPushOn] = useState(false);
  const [pushMsg, setPushMsg] = useState('');
  const [geminiKey, setGeminiKey] = useState(() => getSavedGeminiKey());
  const [geminiSaved, setGeminiSaved] = useState(false);
  const [geminiStatus, setGeminiStatus] = useState('');
  const [kakaoKey, setKakaoKey] = useState(() => getSavedKakaoKey());
  const [kakaoSaved, setKakaoSaved] = useState(false);
  const [kakaoStatus, setKakaoStatus] = useState('');
  const [backupView, setBackupView] = useState<BackupPreview | null>(null);
  const [backupQuery, setBackupQuery] = useState('');
  const backupFileRef = useRef<HTMLInputElement | null>(null);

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
    setGeminiKey(getSavedGeminiKey());
    setKakaoKey(getSavedKakaoKey());
  }, [isDesktop, isLoggedIn]);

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

  const handleOpenBackupFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text()) as BackupPreview;
      setBackupView(parsed);
      setBackupQuery('');
    } catch {
      alert('올바른 SideNote 백업 JSON 파일이 아닙니다.');
    }
  };

  const bq = backupQuery.trim().toLowerCase();

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(17, 24, 39, 0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 12 }}>
      <div className="card" style={{ width: '100%', maxWidth: 400, maxHeight: '90vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ position: 'sticky', top: -12, zIndex: 25, background: '#fff', margin: '-12px -12px 0 -12px', padding: '12px 12px 10px 12px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
            SideNote 설정
            <span style={{ fontSize: 10, color: '#1d4ed8', background: '#eff6ff', border: '1px solid #dbeafe', padding: '1px 6px', borderRadius: 4, fontWeight: 700 }}>웹 {WEB_VERSION}</span>
            {isDesktop && (
              <span style={{ fontSize: 10, color: exeVersion && exeVersion !== EXE_TARGET_VERSION ? '#b45309' : '#047857', background: exeVersion && exeVersion !== EXE_TARGET_VERSION ? '#fef3c7' : '#ecfdf5', border: `1px solid ${exeVersion && exeVersion !== EXE_TARGET_VERSION ? '#fde68a' : '#a7f3d0'}`, padding: '1px 6px', borderRadius: 4, fontWeight: 700 }}>
                EXE {exeVersion || '확인중'}
              </span>
            )}
            <span style={{ fontSize: 10, color: '#4338ca', background: '#eef2ff', border: '1px solid #e0e7ff', padding: '1px 6px', borderRadius: 4, fontWeight: 700 }}>SQL {SQL_VERSION}</span>
          </strong>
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
                  onClick={async () => setPushMsg(await sendTestWebPush())}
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

        {/* 로컬 백업 & PC 앱 업데이트 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 10, borderRadius: 10, background: '#f9fafb', border: '1px solid #e5e7eb' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: 12, fontWeight: 700 }}>로컬 백업 (영구 보관)</span>
            <span style={{ fontSize: 10, padding: '2px 6px', borderRadius: 999, background: '#ecfdf5', color: '#047857', fontWeight: 700 }}>자동 삭제 안 함</span>
          </div>
          <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
            {isDesktop && isLoggedIn && (
              <>
                <button type="button" className="btn-ghost" onClick={async () => { if (!onRunBackupNow) return; setBackupMsg('전체 백업 중...'); setBackupMsg(await onRunBackupNow()); }} style={{ flex: 1, border: '1px solid #d1d5db', background: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '6px 8px', fontSize: 11 }}>
                  <HardDrive size={12} /> 지금 백업
                </button>
                <button type="button" className="btn-ghost" onClick={() => window.electronAPI?.openBackupDir?.()} style={{ flex: 1, border: '1px solid #d1d5db', background: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '6px 8px', fontSize: 11 }}>
                  <FolderOpen size={12} /> 백업 폴더
                </button>
              </>
            )}
            <button type="button" className="btn-ghost" onClick={() => backupFileRef.current?.click()} style={{ width: '100%', border: '1px solid #d1d5db', background: '#fff', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '6px 8px', fontSize: 11, fontWeight: 600 }}>
              <FileJson size={12} /> 백업 JSON 파일 열어보기 (오프라인 뷰어)
            </button>
            <input ref={backupFileRef} type="file" accept=".json" onChange={handleOpenBackupFile} style={{ display: 'none' }} />
            {isDesktop && (
              <>
                <div style={{ width: '100%', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 11, padding: '6px 8px', borderRadius: 7, background: '#fff', border: '1px solid #e5e7eb' }}>
                  <span style={{ color: '#374151' }}>웹 <strong>{WEB_VERSION}</strong> · EXE <strong>{exeVersion || '-'}</strong> · SQL <strong>{SQL_VERSION}</strong></span>
                  <span style={{ fontSize: 10, fontWeight: 700, color: exeVersion === EXE_TARGET_VERSION ? '#047857' : '#b45309' }}>
                    {exeVersion === EXE_TARGET_VERSION ? 'EXE 최신 ✓' : `EXE ${EXE_TARGET_VERSION} 권장`}
                  </span>
                </div>
                <button type="button" className="btn-ghost" onClick={() => window.electronAPI?.checkForUpdates?.()} style={{ width: '100%', border: '1px solid var(--accent-border)', background: 'var(--accent-soft)', color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, padding: '6px 8px', fontSize: 11, fontWeight: 700 }}>
                  <RefreshCw size={12} /> PC 앱(.exe) 업데이트 확인
                </button>
              </>
            )}
          </div>
          {backupMsg && <div style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 600 }}>{backupMsg}</div>}
        </div>

        {/* 오프라인 백업 뷰어 */}
        {backupView && (
          <div style={{ padding: 9, borderRadius: 9, background: '#fffbeb', border: '1px solid #fde68a', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 11, color: '#92400e' }}>
                백업 열람 ({backupView.exportedAt?.slice(0, 10) || ''}) · 업체 {backupView.companies?.length || 0} / 기록 {backupView.visit_logs?.length || 0} / 일정 {backupView.calendar_events?.length || 0} / 장비 {backupView.equipments?.length || 0}
              </strong>
              <button type="button" className="btn-ghost" onClick={() => setBackupView(null)} style={{ padding: 2 }}><X size={13} /></button>
            </div>
            <input value={backupQuery} onChange={(e) => setBackupQuery(e.target.value)} placeholder="백업 내 상호·일정·메모 검색..." style={{ fontSize: 11, padding: '5px 7px', background: '#fff' }} />
            <div style={{ maxHeight: 180, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 4, fontSize: 11 }}>
              {(backupView.companies || [])
                .filter((c) => !bq || `${c.name} ${c.biz_no} ${c.address} ${c.mobile} ${c.tel}`.toLowerCase().includes(bq))
                .slice(0, 20)
                .map((c, i) => (
                  <div key={`bc-${i}`} style={{ padding: '4px 6px', background: '#fff', borderRadius: 6 }}>
                    <strong>[업체] {c.name}</strong> · {c.mobile || c.tel || '-'}<br />
                    <span style={{ color: '#6b7280' }}>{c.address || ''}</span>
                  </div>
                ))}
              {(backupView.visit_logs || [])
                .filter((r) => !bq || `${r.visit_date} ${r.summary}`.toLowerCase().includes(bq))
                .slice(0, 15)
                .map((r, i) => (
                  <div key={`br-${i}`} style={{ padding: '4px 6px', background: '#fff', borderRadius: 6 }}>
                    <strong>[기록] {r.visit_date}</strong> {r.summary}
                  </div>
                ))}
            </div>
          </div>
        )}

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

        <div style={{ padding: 10, borderRadius: 10, background: '#eef2ff', border: '1px solid #c7d2fe', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <strong style={{ fontSize: 12, color: '#3730a3' }}>🤖 AI 기능 (라벨 OCR · A/S 대응 분석 · 무료 Gemini 키)</strong>
          <div style={{ fontSize: 11, color: '#4338ca', lineHeight: 1.45 }}>
            무료 Gemini API 키 1개로 흐린 라벨 정밀 OCR과 [장비 → A/S 대응 → AI 분석]을 사용합니다. 저장 시 계정 클라우드에 동기화되어 PC 독·웹·모바일에서 자동 공유됩니다.
          </div>
          <div style={{ display: 'flex', gap: 5 }}>
            <input
              type="password"
              value={geminiKey}
              onChange={(e) => { setGeminiKey(e.target.value); setGeminiSaved(false); setGeminiStatus(''); }}
              placeholder="AIza... (비워두면 로컬 OCR 사용)"
              style={{ flex: 1, fontSize: 11, padding: '5px 8px', background: '#fff' }}
            />
            <button
              type="button"
              className="btn-primary"
              onClick={async () => {
                if (isLoggedIn) {
                  setGeminiStatus('동기화 중...');
                  const res = await saveGeminiKeyCloud(geminiKey, supabase);
                  setGeminiSaved(true);
                  setGeminiStatus(res.synced ? 'PC 독·웹·모바일 클라우드 동기화 완료 ✓' : `이 기기 저장됨 (클라우드 실패: ${res.error || '오프라인'})`);
                } else {
                  saveGeminiKey(geminiKey);
                  setGeminiSaved(true);
                  setGeminiStatus('이 기기에 저장됨 (로그인 시 자동 동기화)');
                }
              }}
              style={{ fontSize: 11, padding: '5px 10px' }}
            >
              {geminiSaved ? '저장됨 ✓' : '저장'}
            </button>
          </div>
          {geminiStatus && <div style={{ fontSize: 10, color: '#3730a3', fontWeight: 600 }}>{geminiStatus}</div>}
        </div>

        <div style={{ padding: 10, borderRadius: 10, background: '#fefce8', border: '1px solid #fde047', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <strong style={{ fontSize: 12, color: '#854d0e' }}>🗺️ 카카오 로컬 REST API 키 (지도 자동 좌표변환 100%)</strong>
          <div style={{ fontSize: 11, color: '#a16207', lineHeight: 1.45 }}>
            무료 카카오 REST API 키를 한 번 넣으면 신규·수기 등록 업체 주소가 건물 단위로 100% 자동 핀 생성되며 PC 독·웹·모바일에 자동 공유됩니다.
          </div>
          <div style={{ display: 'flex', gap: 5 }}>
            <input
              type="password"
              value={kakaoKey}
              onChange={(e) => { setKakaoKey(e.target.value); setKakaoSaved(false); setKakaoStatus(''); }}
              placeholder="카카오 REST API 키 입력..."
              style={{ flex: 1, fontSize: 11, padding: '5px 8px', background: '#fff' }}
            />
            <button
              type="button"
              className="btn-primary"
              onClick={async () => {
                if (isLoggedIn) {
                  setKakaoStatus('동기화 중...');
                  const res = await saveKakaoKeyCloud(kakaoKey, supabase);
                  setKakaoSaved(true);
                  setKakaoStatus(res.synced ? 'PC 독·웹·모바일 클라우드 동기화 완료 ✓' : `이 기기 저장됨 (${res.error || '오프라인'})`);
                } else {
                  saveKakaoKey(kakaoKey);
                  setKakaoSaved(true);
                  setKakaoStatus('이 기기에 저장됨 (로그인 시 자동 동기화)');
                }
              }}
              style={{ fontSize: 11, padding: '5px 10px' }}
            >
              {kakaoSaved ? '저장됨 ✓' : '저장'}
            </button>
          </div>
          {kakaoStatus && <div style={{ fontSize: 10, color: '#854d0e', fontWeight: 600 }}>{kakaoStatus}</div>}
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
