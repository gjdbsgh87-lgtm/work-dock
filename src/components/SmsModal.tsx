import { useEffect, useState } from 'react';
import { Check, Copy, MessageSquare, RotateCcw, Send, X } from 'lucide-react';

export type SmsTemplateKey = '폐업회수' | '추가설치' | '신규설치' | 'AS' | '기본';

export function cleanStoreNameForSms(rawName: string): string {
  const original = String(rawName || '').trim();
  if (!original) return '';
  let s = original;
  s = s.replace(/^(\s*[(\[\{【<][^)\]\}>】]*[)\]\}>】]\s*)+/g, '');
  s = s.replace(/^(주식회사|유한회사|합자회사|합명회사|사단법인|재단법인|농업회사법인|영농조합법인|㈜|㈲)\s*/g, '');
  s = s.replace(/(\s*[(\[\{【<][^)\]\}>】]*[)\]\}>】]\s*)+$/g, '');
  s = s.replace(/\s*(주식회사|유한회사|㈜|㈲)$/g, '');
  s = s.replace(/\s*[-_/]\s*(폐업|회수|신규|이관|철거|보류|중지|N|T|K)$/i, '');
  s = s.replace(/\s+/g, ' ').trim();
  if (!s) s = original.replace(/^[(\[\{【<]+|[)\]\}>】]+$/g, '').trim();
  return s || original;
}

function buildSmsText(storeName: string, tplKey: SmsTemplateKey, dayWord: string, timeWord: string): string {
  const name = storeName.trim() || '가맹점';
  if (tplKey === '폐업회수') {
    return `${name} 대표님 하람아이앤씨입니다\n${dayWord} 장비회수 진행하도록 하겠습니다\n${timeWord} 방문 예정입니다.\n감사합니다.`;
  }
  if (tplKey === '추가설치') {
    return `${name} 대표님 하람아이앤씨입니다\n${dayWord} 멀티패드 회수 및 최신기기 교체건으로\n${timeWord} 방문하도록 하겠습니다.\n감사합니다.`;
  }
  if (tplKey === '신규설치') {
    return `${name} 대표님 하람아이앤씨입니다\n${dayWord} 신규 장비 설치 진행하도록 하겠습니다\n${timeWord} 방문 예정입니다.\n감사합니다.`;
  }
  if (tplKey === 'AS') {
    return `${name} 대표님 하람아이앤씨입니다\n${dayWord} 장비 점검(AS) 진행하도록 하겠습니다\n${timeWord} 방문 예정입니다.\n감사합니다.`;
  }
  return `${name} 대표님 하람아이앤씨입니다\n${dayWord} 매장 방문 진행하도록 하겠습니다\n${timeWord} 방문 예정입니다.\n감사합니다.`;
}

const TEMPLATES: { key: SmsTemplateKey; label: string }[] = [
  { key: '폐업회수', label: '장비회수' },
  { key: '추가설치', label: '교체/추가설치' },
  { key: '신규설치', label: '신규설치' },
  { key: 'AS', label: 'AS/점검' },
  { key: '기본', label: '일반방문' }
];

const SPECIFIC_TIMES = ['10시경', '11시경', '12시경', '13시경', '14시경', '15시경', '16시경', '17시경'];

export function SmsModal({
  rawStoreName,
  initialPhone,
  initialTpl = '기본',
  onClose
}: {
  rawStoreName: string;
  initialPhone: string;
  initialTpl?: SmsTemplateKey;
  onClose: () => void;
}) {
  const cleaned = cleanStoreNameForSms(rawStoreName);
  const [phone, setPhone] = useState(initialPhone || '');
  const [storeName, setStoreName] = useState(cleaned);
  const [tplKey, setTplKey] = useState<SmsTemplateKey>(initialTpl);
  const [dayWord, setDayWord] = useState<'내일' | '오늘'>('내일');
  const [timeMode, setTimeMode] = useState<'오전 중' | '오후 중' | '특정시간'>('오후 중');
  const [specificTime, setSpecificTime] = useState('11시경');
  const [body, setBody] = useState(() => buildSmsText(cleaned, initialTpl, '내일', '오후 중'));
  const [copied, setCopied] = useState(false);

  const activeTimeWord = timeMode === '특정시간' ? (specificTime.trim() || '11시경') : timeMode;

  useEffect(() => {
    setBody(buildSmsText(storeName, tplKey, dayWord, activeTimeWord));
  }, [storeName, tplKey, dayWord, activeTimeWord]);

  const toggleRawName = () => {
    setStoreName((cur) => (cur.trim() === cleaned ? rawStoreName : cleaned));
  };

  const handleCopy = async () => {
    if (!body.trim()) return;
    await navigator.clipboard.writeText(body);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleOpenSms = () => {
    const cleanNum = phone.replace(/[^0-9+*#]/g, '');
    const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent);
    const sep = isIOS ? '&' : '?';
    window.location.href = `sms:${cleanNum}${sep}body=${encodeURIComponent(body)}`;
  };

  return (
    <div
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 80, padding: 12 }}
    >
      <div
        className="card"
        onClick={(e) => e.stopPropagation()}
        style={{ width: '100%', maxWidth: 400, maxHeight: '90vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 9 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 13, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <MessageSquare size={14} color="var(--accent)" /> 방문 안내 문자 · {storeName || rawStoreName}
          </strong>
          <button type="button" className="btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
          <span style={{ fontSize: 11, color: '#6b7280', width: 48, flexShrink: 0 }}>받는번호</span>
          <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="010-1234-5678" style={{ flex: 1, fontSize: 12, padding: '5px 8px' }} />
        </div>

        <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
          <span style={{ fontSize: 11, color: '#6b7280', width: 48, flexShrink: 0 }}>표시상호</span>
          <input value={storeName} onChange={(e) => setStoreName(e.target.value)} placeholder="문자 호칭용 상호명" style={{ flex: 1, fontSize: 12, padding: '5px 8px' }} />
          <button type="button" className="btn-ghost" onClick={toggleRawName} title="DB 원본 상호명으로 토글" style={{ fontSize: 11, border: '1px solid #d1d5db', padding: '4px 7px', display: 'inline-flex', alignItems: 'center', gap: 3 }}>
            <RotateCcw size={11} /> 원본
          </button>
        </div>

        <div>
          <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 4 }}>1) 업무 문구</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
            {TEMPLATES.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTplKey(t.key)}
                style={{
                  fontSize: 11, padding: '4px 8px', borderRadius: 7, fontWeight: 600,
                  background: tplKey === t.key ? 'var(--accent)' : '#f3f4f6',
                  color: tplKey === t.key ? '#fff' : '#374151'
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <div>
            <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 4 }}>2) 날짜</div>
            <div style={{ display: 'flex', gap: 4 }}>
              {(['내일', '오늘'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDayWord(d)}
                  style={{
                    fontSize: 11, padding: '4px 9px', borderRadius: 7, fontWeight: 600,
                    background: dayWord === d ? 'var(--accent)' : '#f3f4f6',
                    color: dayWord === d ? '#fff' : '#374151'
                  }}
                >
                  {d}
                </button>
              ))}
            </div>
          </div>

          <div style={{ flex: 1, minWidth: 160 }}>
            <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 4 }}>3) 방문 시간</div>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {(['오전 중', '오후 중', '특정시간'] as const).map((tm) => (
                <button
                  key={tm}
                  type="button"
                  onClick={() => setTimeMode(tm)}
                  style={{
                    fontSize: 11, padding: '4px 8px', borderRadius: 7, fontWeight: 600,
                    background: timeMode === tm ? 'var(--accent)' : '#f3f4f6',
                    color: timeMode === tm ? '#fff' : '#374151'
                  }}
                >
                  {tm}
                </button>
              ))}
            </div>
          </div>
        </div>

        {timeMode === '특정시간' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5, background: '#f9fafb', padding: 7, borderRadius: 8 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {SPECIFIC_TIMES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setSpecificTime(st)}
                  style={{
                    fontSize: 11, padding: '3px 7px', borderRadius: 6, fontWeight: 600,
                    background: specificTime === st ? 'var(--accent)' : '#e5e7eb',
                    color: specificTime === st ? '#fff' : '#374151'
                  }}
                >
                  {st}
                </button>
              ))}
            </div>
            <input value={specificTime} onChange={(e) => setSpecificTime(e.target.value)} placeholder="직접 입력 (예: 11시 30분경)" style={{ fontSize: 12, padding: '4px 7px' }} />
          </div>
        )}

        <div>
          <div style={{ fontSize: 11, color: '#6b7280', marginBottom: 4 }}>4) 문자 내용 (자동 발송되지 않습니다)</div>
          <textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} style={{ width: '100%', fontSize: 12, lineHeight: 1.5 }} />
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="btn-ghost" onClick={handleCopy} style={{ flex: 1, border: '1px solid #d1d5db', padding: '7px 0', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, fontWeight: 600 }}>
            {copied ? <Check size={13} color="#059669" /> : <Copy size={13} />} {copied ? '복사됨' : '문구 복사'}
          </button>
          <button type="button" className="btn-primary" onClick={handleOpenSms} style={{ flex: 1.3, padding: '7px 0', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
            <Send size={13} /> 문자앱 열기
          </button>
        </div>
      </div>
    </div>
  );
}
