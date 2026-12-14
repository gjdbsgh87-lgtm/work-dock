import { useEffect, useState } from 'react';
import { Check, Cloud, CloudOff, Copy, MessageSquare, Plus, Trash2, X } from 'lucide-react';
import { supabase } from '../lib/supabase';

export type CustomSmsTemplate = {
  id: string;
  name: string;
  body: string;
};

export const CUSTOM_SMS_STORAGE_KEY = 'sidenote_custom_sms_templates_v1';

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

function inferDefaultTplKey(workType?: string, note?: string): string {
  const s = `${workType || ''} ${note || ''}`;
  if (/폐업|회수|해지|철거/.test(s)) return '폐업회수';
  if (/추가|교체|커넥트|프론트/.test(s)) return '추가설치';
  if (/신규/.test(s)) return '신규설치';
  if (/AS|점검|수리|고장|오류/i.test(s)) return 'AS';
  return '기본';
}

function buildBuiltinSmsText(tplKey: string, storeName: string, dayWord: string, timeWord: string): string {
  const name = storeName.trim() || '가맹점';
  if (tplKey === '폐업회수') {
    return [
      `${name} 대표님 하람아이앤씨입니다`,
      `${dayWord} 장비회수 진행하도록 하겠습니다`,
      `${timeWord} 방문 예정입니다.`,
      `감사합니다.`
    ].join('\n');
  }
  if (tplKey === '추가설치') {
    return [
      `${name} 대표님 하람아이앤씨입니다`,
      `${dayWord} 멀티패드 회수 및 최신기기 교체건으로`,
      `${timeWord} 방문하도록 하겠습니다.`,
      `감사합니다.`
    ].join('\n');
  }
  if (tplKey === '신규설치') {
    return [
      `${name} 대표님 하람아이앤씨입니다`,
      `${dayWord} 신규 장비 설치 진행하도록 하겠습니다`,
      `${timeWord} 방문 예정입니다.`,
      `감사합니다.`
    ].join('\n');
  }
  if (tplKey === 'AS') {
    return [
      `${name} 대표님 하람아이앤씨입니다`,
      `${dayWord} 장비 점검(AS) 진행하도록 하겠습니다`,
      `${timeWord} 방문 예정입니다.`,
      `감사합니다.`
    ].join('\n');
  }
  return [
    `${name} 대표님 하람아이앤씨입니다`,
    `${dayWord} 매장 방문 진행하도록 하겠습니다`,
    `${timeWord} 방문 예정입니다.`,
    `감사합니다.`
  ].join('\n');
}

function applyTemplateVars(body: string, storeName: string, dayWord: string, timeWord: string): string {
  return body
    .replace(/\{상호\}/g, storeName.trim() || '가맹점')
    .replace(/\{날짜\}/g, dayWord)
    .replace(/\{시간\}/g, timeWord);
}

const BUILTIN_TPLS = [
  { key: '폐업회수', label: '장비회수' },
  { key: '추가설치', label: '교체/추가설치' },
  { key: '신규설치', label: '신규설치' },
  { key: 'AS', label: 'AS/점검' },
  { key: '기본', label: '일반방문' }
];

const SPECIFIC_TIMES = ['10시경', '11시경', '12시경', '13시경', '14시경', '15시경', '16시경', '17시경'];

export type SmsModalProps = {
  rawStoreName: string;
  phone?: string;
  initialPhone?: string;
  altPhone?: string;
  workType?: string;
  note?: string;
  defaultDay?: '오늘' | '내일';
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
  onClose
}: SmsModalProps) {
  const mainPhone = phone || initialPhone || '';
  const cleanedName = cleanStoreNameForSms(rawStoreName);
  const [phoneInput, setPhoneInput] = useState(mainPhone || altPhone || '');
  const [storeName, setStoreName] = useState(cleanedName);
  const [tplKey, setTplKey] = useState(() => inferDefaultTplKey(workType, note));
  const [activeCustomId, setActiveCustomId] = useState<string | null>(null);
  const [dayWord, setDayWord] = useState<'오늘' | '내일'>(defaultDay);
  const [timeMode, setTimeMode] = useState<'오전 중' | '오후 중' | '특정시간'>('오후 중');
  const [specificTime, setSpecificTime] = useState('11시경');
  const [body, setBody] = useState(() =>
    buildBuiltinSmsText(inferDefaultTplKey(workType, note), cleanedName, defaultDay, '오후 중')
  );
  const [customTemplates, setCustomTemplates] = useState<CustomSmsTemplate[]>(() => loadCustomSmsTemplates());
  const [dbSynced, setDbSynced] = useState<'loading' | 'synced' | 'missing_table' | 'offline'>('loading');
  const [savingTplOpen, setSavingTplOpen] = useState(false);
  const [savingBusy, setSavingBusy] = useState(false);
  const [newTplName, setNewTplName] = useState('');
  const [copied, setCopied] = useState(false);

  const activeTimeWord = timeMode === '특정시간' ? (specificTime.trim() || '11시경') : timeMode;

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
          .select('id, name, body')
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
            body: String(r.body)
          }));
          setCustomTemplates(rows);
          saveCustomSmsTemplates(rows);
          setDbSynced('synced');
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
    nextDay: '오늘' | '내일',
    nextTime: string
  ) => {
    if (nextCustomId) {
      const found = customTemplates.find((t) => t.id === nextCustomId);
      if (found) {
        setBody(applyTemplateVars(found.body, nextStore, nextDay, nextTime));
        return;
      }
    }
    setBody(buildBuiltinSmsText(nextTplKey, nextStore, nextDay, nextTime));
  };

  const handleSelectBuiltin = (key: string) => {
    setTplKey(key);
    setActiveCustomId(null);
    rebuildBody(key, null, storeName, dayWord, activeTimeWord);
  };

  const handleSelectCustom = (tpl: CustomSmsTemplate) => {
    setActiveCustomId(tpl.id);
    setBody(applyTemplateVars(tpl.body, storeName, dayWord, activeTimeWord));
  };

  const handleSaveCustomTemplate = async () => {
    const name = newTplName.trim();
    const text = body.trim();
    if (!name) {
      alert('템플릿 이름을 입력해 주세요. (예: 도착 10분전, 서류 안내)');
      return;
    }
    if (!text) {
      alert('저장할 문자 내용을 입력해 주세요.');
      return;
    }
    const reusableBody = storeName.trim()
      ? text.split(storeName.trim()).join('{상호}')
      : text;

    setSavingBusy(true);
    try {
      let savedRow: CustomSmsTemplate | null = null;
      if (navigator.onLine && dbSynced !== 'missing_table') {
        const { data, error } = await supabase
          .from('sms_templates')
          .upsert({ name, body: reusableBody, updated_at: new Date().toISOString() }, { onConflict: 'name' })
          .select('id, name, body')
          .single();
        if (!error && data) {
          savedRow = { id: String(data.id), name: String(data.name), body: String(data.body) };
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
        body: reusableBody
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

  const handleDeleteCustomTemplate = async (tpl: CustomSmsTemplate) => {
    const next = customTemplates.filter((t) => t.id !== tpl.id);
    setCustomTemplates(next);
    saveCustomSmsTemplates(next);
    if (activeCustomId === tpl.id) setActiveCustomId(null);

    if (navigator.onLine && dbSynced === 'synced') {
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
          maxWidth: 440,
          maxHeight: '90vh',
          overflowY: 'auto',
          background: '#fff',
          borderRadius: 14,
          boxShadow: '0 20px 50px rgba(0,0,0,0.28)',
          display: 'flex',
          flexDirection: 'column'
        }}
      >
        {/* Header */}
        <div
          style={{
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
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 14, color: '#0f172a' }}>
            <MessageSquare size={15} color="#2563eb" />
            <span>문자 초안 · {storeName}</span>
          </div>
          <button type="button" className="btn-ghost" onClick={onClose} style={{ padding: 4 }}>
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div style={{ padding: 13, display: 'flex', flexDirection: 'column', gap: 10 }}>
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
            {mainPhone && altPhone && mainPhone !== altPhone && (
              <button
                type="button"
                onClick={() => setPhoneInput(phoneInput === mainPhone ? altPhone : mainPhone)}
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
                rebuildBody(tplKey, activeCustomId, v, dayWord, activeTimeWord);
              }}
              placeholder="문자 호칭용 상호명"
              style={{ flex: 1, fontSize: 12, padding: '5px 8px' }}
            />
            <button
              type="button"
              onClick={() => {
                const next = storeName === cleanedName ? rawStoreName : cleanedName;
                setStoreName(next);
                rebuildBody(tplKey, activeCustomId, next, dayWord, activeTimeWord);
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

          {/* ★ 내 저장 템플릿 (DB 동기화) */}
          <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 9, padding: '8px 9px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 5 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#334155', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                ★ 내 저장 템플릿 ({customTemplates.length}개)
                {dbSynced === 'synced' ? (
                  <span style={{ fontSize: 10, color: '#059669', display: 'inline-flex', alignItems: 'center', gap: 2 }} title="PC·휴대폰 DB 자동 동기화 중">
                    <Cloud size={11} /> 동기화
                  </span>
                ) : dbSynced === 'missing_table' ? (
                  <span style={{ fontSize: 10, color: '#d97706', display: 'inline-flex', alignItems: 'center', gap: 2 }} title="Supabase에서 sms_templates SQL 실행 필요">
                    <CloudOff size={11} /> SQL 필요
                  </span>
                ) : null}
              </span>
              <button
                type="button"
                onClick={() => setSavingTplOpen((v) => !v)}
                style={{
                  fontSize: 10,
                  padding: '2px 7px',
                  borderRadius: 999,
                  background: savingTplOpen ? '#1e293b' : '#eff6ff',
                  color: savingTplOpen ? '#fff' : '#1d4ed8',
                  border: '1px solid #bfdbfe',
                  fontWeight: 700,
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 3
                }}
              >
                <Plus size={10} /> 현재 문구 저장
              </button>
            </div>

            {savingTplOpen && (
              <div style={{ display: 'flex', gap: 5, marginBottom: 7 }}>
                <input
                  type="text"
                  value={newTplName}
                  onChange={(e) => setNewTplName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveCustomTemplate();
                  }}
                  placeholder="템플릿 이름 (예: 도착 10분전, 커넥트 안내)"
                  style={{ flex: 1, fontSize: 11, padding: '4px 7px' }}
                  autoFocus
                />
                <button
                  type="button"
                  className="btn-primary"
                  disabled={savingBusy}
                  onClick={handleSaveCustomTemplate}
                  style={{ fontSize: 11, padding: '4px 9px' }}
                >
                  {savingBusy ? '...' : '저장'}
                </button>
              </div>
            )}

            {customTemplates.length === 0 ? (
              <div style={{ fontSize: 11, color: '#94a3b8' }}>
                아래 문구를 수정한 뒤 [현재 문구 저장]을 누르면 PC·휴대폰 어디서나 꺼내 쓸 수 있습니다.
              </div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                {customTemplates.map((tpl) => {
                  const isAct = activeCustomId === tpl.id;
                  return (
                    <span
                      key={tpl.id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 3,
                        borderRadius: 999,
                        padding: '3px 7px 3px 9px',
                        fontSize: 11,
                        fontWeight: isAct ? 700 : 600,
                        background: isAct ? '#0f766e' : '#fff',
                        color: isAct ? '#fff' : '#0f172a',
                        border: `1px solid ${isAct ? '#0f766e' : '#cbd5e1'}`
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => handleSelectCustom(tpl)}
                        style={{ background: 'transparent', border: 'none', padding: 0, color: 'inherit', font: 'inherit', cursor: 'pointer' }}
                      >
                        {tpl.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomTemplate(tpl)}
                        title="템플릿 삭제"
                        style={{
                          background: 'transparent',
                          border: 'none',
                          padding: 1,
                          color: isAct ? '#ccfbf1' : '#94a3b8',
                          cursor: 'pointer',
                          display: 'inline-flex'
                        }}
                      >
                        <Trash2 size={10} />
                      </button>
                    </span>
                  );
                })}
              </div>
            )}
          </div>

          {/* 2) 날짜 & 3) 시간 */}
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <div>
              <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 4, fontWeight: 600 }}>2) 방문 날짜</div>
              <div style={{ display: 'flex', gap: 4 }}>
                {(['오늘', '내일'] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => {
                      setDayWord(d);
                      rebuildBody(tplKey, activeCustomId, storeName, d, activeTimeWord);
                    }}
                    style={chipStyle(dayWord === d)}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>

            <div style={{ flex: 1, minWidth: 170 }}>
              <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 4, fontWeight: 600 }}>3) 방문 시간</div>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {(['오전 중', '오후 중', '특정시간'] as const).map((tm) => (
                  <button
                    key={tm}
                    type="button"
                    onClick={() => {
                      setTimeMode(tm);
                      const tw = tm === '특정시간' ? (specificTime.trim() || '11시경') : tm;
                      rebuildBody(tplKey, activeCustomId, storeName, dayWord, tw);
                    }}
                    style={chipStyle(timeMode === tm)}
                  >
                    {tm}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {timeMode === '특정시간' && (
            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: 8, padding: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {SPECIFIC_TIMES.map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      setSpecificTime(st);
                      rebuildBody(tplKey, activeCustomId, storeName, dayWord, st);
                    }}
                    style={chipStyle(specificTime === st)}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={specificTime}
                onChange={(e) => {
                  const v = e.target.value;
                  setSpecificTime(v);
                  rebuildBody(tplKey, activeCustomId, storeName, dayWord, v.trim() || '11시경');
                }}
                placeholder="직접 입력 (예: 11시 30분경, 15시)"
                style={{ fontSize: 12, padding: '4px 8px' }}
              />
            </div>
          )}

          {/* 4) 문자 내용 */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <span style={{ fontSize: 11, color: '#6b7280', fontWeight: 600 }}>4) 문자 내용 확인 및 수정</span>
              <span style={{ fontSize: 10, color: '#94a3b8' }}>변수: {'{상호} {날짜} {시간}'}</span>
            </div>
            <textarea
              rows={5}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              style={{ width: '100%', fontSize: 12.5, lineHeight: 1.5, padding: '8px 9px', borderRadius: 8, border: '1px solid #cbd5e1', resize: 'vertical' }}
            />
          </div>
        </div>

        {/* Footer */}
        <div style={{ display: 'flex', gap: 8, padding: '10px 13px', borderTop: '1px solid #e5e7eb', background: '#f8fafc', borderBottomLeftRadius: 14, borderBottomRightRadius: 14 }}>
          <button
            type="button"
            onClick={handleCopy}
            style={{
              flex: 1,
              padding: '8px 10px',
              borderRadius: 8,
              border: '1px solid #cbd5e1',
              background: '#fff',
              color: '#0f172a',
              fontWeight: 700,
              fontSize: 12,
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 5
            }}
          >
            {copied ? <Check size={13} color="#16a34a" /> : <Copy size={13} />}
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
            <MessageSquare size={13} /> 문자앱 열기
          </button>
        </div>
      </div>
    </div>
  );
}
