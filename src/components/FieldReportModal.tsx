import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Copy, Download, Share2, X } from 'lucide-react';
import { fetchAllRows } from '../lib/fetchAll';
import { createWatermarkedFile, PhotoItem, uploadCompressedPhoto, WatermarkCorner } from '../lib/imageUpload';
import { loadReadCache, safeInsert, saveReadCache } from '../lib/offlineQueue';
import { PhotoStrip } from './PhotoStrip';

type LiteCompany = { id: string; name: string; biz_no?: string };

export type FieldTaskKind =
  | 'AS/교체'
  | '네이버커넥트설치'
  | '토스프론트설치'
  | '입고/출고'
  | '시리얼공유';

const TASK_KINDS: FieldTaskKind[] = [
  'AS/교체',
  '네이버커넥트설치',
  '토스프론트설치',
  '입고/출고',
  '시리얼공유'
];

const PHOTO_SLOTS: Record<FieldTaskKind, string[]> = {
  'AS/교체': ['기존/AS장비', '교체/조치후', '테스트완료', '시리얼(S/N)'],
  '네이버커넥트설치': ['신분증', '매장외부', '매장내부', '설치/테스트', '시리얼(S/N)'],
  '토스프론트설치': ['신분증', '매장외부', '매장내부', '설치/테스트', '시리얼(S/N)'],
  '입고/출고': ['시리얼(S/N)'],
  '시리얼공유': ['시리얼(S/N)']
};

const KAKAO_ROOMS = ['영업방', '입출고방', '시리얼방', '커넥트서류'] as const;

const CORNERS: { id: WatermarkCorner; label: string }[] = [
  { id: 'tl', label: '↖ 좌상' },
  { id: 'tr', label: '↗ 우상' },
  { id: 'bl', label: '↙ 좌하' },
  { id: 'br', label: '↘ 우하' }
];

const INOUT_MODES = ['입고', '출고', '차량재고 입고', '차량재고 출고'] as const;
const SERIAL_EQUIPS = ['포스', '단말기', '네이버커넥트', '토스프론트', '서명패드'] as const;
const MET_OPTIONS = ['사장님', '직원', '부재중'] as const;

const KAKAO_CHECK_STORAGE = 'sidenote_kakao_room_checks_v1';

export function loadKakaoChecksMap(): Record<string, string[]> {
  try {
    return JSON.parse(localStorage.getItem(KAKAO_CHECK_STORAGE) || '{}');
  } catch {
    return {};
  }
}

export function saveKakaoChecksForRecord(recordId: string, rooms: string[]) {
  try {
    const map = loadKakaoChecksMap();
    map[recordId] = rooms;
    localStorage.setItem(KAKAO_CHECK_STORAGE, JSON.stringify(map));
  } catch {
    // ignore
  }
}

function todayDateStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function FieldReportModal({
  defaultDate,
  initialCompanyId = '',
  initialCompanyName = '',
  onSaved,
  onClose
}: {
  defaultDate?: string;
  initialCompanyId?: string;
  initialCompanyName?: string;
  onSaved?: () => void;
  onClose: () => void;
}) {
  const visitDate = defaultDate || todayDateStr();
  const [companies, setCompanies] = useState<LiteCompany[]>([]);
  const [companyId, setCompanyId] = useState(initialCompanyId);
  const [storeQuery, setStoreQuery] = useState(initialCompanyName);
  const [showDropdown, setShowDropdown] = useState(false);

  const [taskKind, setTaskKind] = useState<FieldTaskKind>('AS/교체');
  const [inOutMode, setInOutMode] = useState<string>('입고');
  const [serialEquip, setSerialEquip] = useState<string>('포스');
  const [serialNo, setSerialNo] = useState('');

  // 방문 보고 양식
  const [metPerson, setMetPerson] = useState<string>('사장님');
  const [symptom, setSymptom] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [payTest, setPayTest] = useState('테스트 완료');
  const [stickerDone, setStickerDone] = useState('스티커 부착 완료');
  const [specialNote, setSpecialNote] = useState('');

  // 워터마크 설정
  const [wmEnabled, setWmEnabled] = useState(true);
  const [wmCorner, setWmCorner] = useState<WatermarkCorner>('bl');

  // 사진 (업로드된 PhotoItem + 공유/다운로드용 로컬 File)
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [localFiles, setLocalFiles] = useState<File[]>([]);
  const [activeSlot, setActiveSlot] = useState<string>('기존/AS장비');
  const [uploading, setUploading] = useState(false);

  // 카톡방 전송 체크
  const [checkedRooms, setCheckedRooms] = useState<string[]>([]);
  const [toast, setToast] = useState('');
  const [saving, setSaving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    (async () => {
      try {
        if (!navigator.onLine) throw new Error('offline');
        const list = await fetchAllRows<LiteCompany>('companies', 'id, name, biz_no', 'name', true);
        saveReadCache('companies_lite_all', list);
        setCompanies(list);
      } catch {
        setCompanies(await loadReadCache<LiteCompany[]>('companies_lite_all', []));
      }
    })();
  }, []);

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2400);
  };

  const storeName = storeQuery.trim() || '매장명';
  const slots = PHOTO_SLOTS[taskKind];

  const isInOutOrSerial = taskKind === '입고/출고' || taskKind === '시리얼공유';

  // 카톡 답글 문구 자동 생성
  const replyText =
    taskKind === '입고/출고'
      ? `${storeName} ${inOutMode}${serialNo.trim() ? ` (${serialNo.trim()})` : ''}`
      : taskKind === '시리얼공유'
      ? `${storeName} ${serialEquip} 시리얼번호${serialNo.trim() ? ` (${serialNo.trim()})` : ''}`
      : `${storeName} 처리완료`;

  // 카톡 보고서 전체 문구 자동 생성
  const buildReportText = () => {
    if (isInOutOrSerial) {
      const lines = [replyText];
      if (specialNote.trim()) lines.push(`비고 : ${specialNote.trim()}`);
      return lines.join('\n');
    }
    const lines = [
      `[${storeName}] ${taskKind} 처리완료`,
      `만난사람 : ${metPerson}`,
      `증상 : ${symptom.trim() || '-'}`,
      `조치내용 : ${actionTaken.trim() || '-'}`,
      `결제 테스트 : ${payTest.trim() || '테스트 완료'}`,
      `스티커 부착여부 : ${stickerDone.trim() || '스티커 부착 완료'}`
    ];
    if (serialNo.trim()) lines.push(`시리얼(S/N) : ${serialNo.trim()}`);
    if (specialNote.trim()) lines.push(`특이사항 : ${specialNote.trim()}`);
    return lines.join('\n');
  };

  const buildWatermarkText = (slotLabel: string) => {
    const sub = taskKind === '입고/출고' ? inOutMode : slotLabel;
    return `${storeName} · ${sub} · ${visitDate}`;
  };

  const triggerSlotCamera = (slot: string) => {
    setActiveSlot(slot);
    setTimeout(() => fileInputRef.current?.click(), 0);
  };

  const handleFilesPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;

    setUploading(true);
    try {
      const wm = wmEnabled ? { text: buildWatermarkText(activeSlot), corner: wmCorner } : undefined;
      const uploadedItems: PhotoItem[] = [];
      const preparedFiles: File[] = [];

      for (const f of picked) {
        const shareFile = await createWatermarkedFile(f, wm, `${storeName}_${activeSlot}`);
        preparedFiles.push(shareFile);
        if (navigator.onLine) {
          const item = await uploadCompressedPhoto(f, 'work', activeSlot, wm);
          uploadedItems.push(item);
        }
      }

      setLocalFiles((prev) => [...prev, ...preparedFiles]);
      if (uploadedItems.length > 0) {
        setPhotos((prev) => [...prev, ...uploadedItems]);
      }
      flashToast(`사진 ${picked.length}장 [${activeSlot}] 추가 완료!`);
    } catch {
      flashToast('사진 처리 중 오류가 발생했습니다.');
    } finally {
      setUploading(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    await navigator.clipboard.writeText(text);
    flashToast(`${label} 복사 완료! 카톡방에 바로 붙여넣으세요.`);
  };

  const handleShareOrDownload = async () => {
    const text = buildReportText();
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // ignore
    }

    const nav = navigator as any;
    if (localFiles.length > 0 && nav.share && nav.canShare && nav.canShare({ files: localFiles })) {
      try {
        await nav.share({ files: localFiles, text });
        flashToast('공유 창을 열었습니다!');
        return;
      } catch {
        // 사용자 취소 시 무시
        return;
      }
    }

    // PC fallback: 워터마크 사진 일괄 다운로드 + 문구 클립보드 복사
    if (localFiles.length > 0) {
      for (const f of localFiles) {
        const url = URL.createObjectURL(f);
        const a = document.createElement('a');
        a.href = url;
        a.download = f.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      flashToast(`사진 ${localFiles.length}장 저장 + 보고서 문구 복사 완료!`);
    } else {
      flashToast('보고서 문구가 복사되었습니다.');
    }
  };

  const toggleRoom = (room: string) => {
    setCheckedRooms((prev) => (prev.includes(room) ? prev.filter((r) => r !== room) : [...prev, room]));
  };

  const handleSaveToCalendar = async () => {
    setSaving(true);
    try {
      const reportBody = buildReportText();
      const summary = checkedRooms.length > 0
        ? `${reportBody}\n[카톡공유: ${checkedRooms.join(', ')}]`
        : reportBody;

      await safeInsert(
        'visit_logs',
        {
          visit_date: visitDate,
          company_id: companyId || null,
          work_type: isInOutOrSerial ? '기타' : '방문',
          summary,
          photos
        },
        `현장보고(${visitDate}): ${storeName}`
      );
      try {
        await navigator.clipboard.writeText(reportBody);
      } catch {
        // ignore
      }
      onSaved?.();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  const filteredCompanies = storeQuery.trim()
    ? companies.filter((c) => {
        const q = storeQuery.trim().toLowerCase();
        return c.name.toLowerCase().includes(q) || (c.biz_no || '').includes(q);
      }).slice(0, 12)
    : [];

  return (
    <div
      onClick={onClose}
      style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 85, padding: 10 }}
    >
      <div
        className="card"
        onClick={(e) => e.stopPropagation()}
        style={{ width: '100%', maxWidth: 440, maxHeight: '92vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 9 }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14 }}>📋 현장 보고 · 입출고 / 시리얼 ({visitDate})</strong>
          <button type="button" className="btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        {/* 1) 업무 유형 */}
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {TASK_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                setTaskKind(k);
                setActiveSlot(PHOTO_SLOTS[k][0]);
              }}
              style={{
                fontSize: 11,
                padding: '4px 8px',
                borderRadius: 999,
                fontWeight: 700,
                background: taskKind === k ? 'var(--accent)' : '#f3f4f6',
                color: taskKind === k ? '#fff' : '#374151'
              }}
            >
              {k}
            </button>
          ))}
        </div>

        {/* 2) 업체 키워드 검색 콤보박스 */}
        <div style={{ position: 'relative' }}>
          <input
            value={storeQuery}
            onChange={(e) => {
              setStoreQuery(e.target.value);
              setCompanyId('');
              setShowDropdown(true);
            }}
            onFocus={() => setShowDropdown(true)}
            placeholder="가맹점 상호 또는 사업자번호 검색 (직접 입력 가능)..."
            style={{ width: '100%', fontSize: 12, padding: '6px 9px' }}
          />
          {showDropdown && filteredCompanies.length > 0 && (
            <div style={{ position: 'absolute', left: 0, right: 0, top: '100%', zIndex: 30, background: '#fff', border: '1px solid #d1d5db', borderRadius: 8, boxShadow: '0 6px 18px rgba(0,0,0,0.12)', maxHeight: 160, overflowY: 'auto', marginTop: 2 }}>
              {filteredCompanies.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setCompanyId(c.id);
                    setStoreQuery(c.name);
                    setShowDropdown(false);
                  }}
                  style={{ width: '100%', textAlign: 'left', padding: '6px 9px', fontSize: 12, background: '#fff', borderBottom: '1px solid #f3f4f6', color: '#111827' }}
                >
                  <strong>{c.name}</strong> {c.biz_no ? <span style={{ fontSize: 10, color: '#6b7280' }}>({c.biz_no})</span> : null}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 3) 업무 유형별 입력 영역 */}
        {taskKind === '입고/출고' && (
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {INOUT_MODES.map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setInOutMode(m)}
                style={{
                  fontSize: 11,
                  padding: '4px 9px',
                  borderRadius: 7,
                  fontWeight: 700,
                  background: inOutMode === m ? '#059669' : '#f3f4f6',
                  color: inOutMode === m ? '#fff' : '#374151'
                }}
              >
                {m}
              </button>
            ))}
          </div>
        )}

        {taskKind === '시리얼공유' && (
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {SERIAL_EQUIPS.map((eq) => (
              <button
                key={eq}
                type="button"
                onClick={() => setSerialEquip(eq)}
                style={{
                  fontSize: 11,
                  padding: '4px 9px',
                  borderRadius: 7,
                  fontWeight: 700,
                  background: serialEquip === eq ? '#4f46e5' : '#f3f4f6',
                  color: serialEquip === eq ? '#fff' : '#374151'
                }}
              >
                {eq}
              </button>
            ))}
          </div>
        )}

        {!isInOutOrSerial && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, borderRadius: 9, background: '#f9fafb', border: '1px solid #e5e7eb' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#4b5563', width: 52 }}>만난사람</span>
              {MET_OPTIONS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setMetPerson(p)}
                  style={{
                    fontSize: 11,
                    padding: '3px 8px',
                    borderRadius: 6,
                    fontWeight: 700,
                    background: metPerson === p ? 'var(--accent)' : '#e5e7eb',
                    color: metPerson === p ? '#fff' : '#374151'
                  }}
                >
                  {p}
                </button>
              ))}
              <input value={metPerson} onChange={(e) => setMetPerson(e.target.value)} style={{ flex: 1, minWidth: 70, fontSize: 11, padding: '3px 6px', background: '#fff' }} />
            </div>

            <input value={symptom} onChange={(e) => setSymptom(e.target.value)} placeholder="증상 (예: 단말기 전원 불량, 커넥트 추가설치 등)" style={{ fontSize: 12, padding: '5px 8px', background: '#fff' }} />
            <textarea rows={2} value={actionTaken} onChange={(e) => setActionTaken(e.target.value)} placeholder="조치내용 (예: 단말기 교체, 네이버커넥트 설치 및 연동 등)" style={{ fontSize: 12, padding: '5px 8px', background: '#fff' }} />

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
              <input value={payTest} onChange={(e) => setPayTest(e.target.value)} placeholder="결제 테스트" style={{ fontSize: 11, padding: '5px 7px', background: '#fff' }} />
              <input value={stickerDone} onChange={(e) => setStickerDone(e.target.value)} placeholder="스티커 부착여부" style={{ fontSize: 11, padding: '5px 7px', background: '#fff' }} />
            </div>
          </div>
        )}

        {/* 시리얼 번호 & 특이사항 */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <input value={serialNo} onChange={(e) => setSerialNo(e.target.value)} placeholder="시리얼(S/N) 번호 (통합검색용)" style={{ fontSize: 12, padding: '5px 8px' }} />
          <input value={specialNote} onChange={(e) => setSpecialNote(e.target.value)} placeholder="특이사항 / 비고" style={{ fontSize: 12, padding: '5px 8px' }} />
        </div>

        {/* 4) 사진 워터마크 (포스트잇 대체, 4방 구석 선택) */}
        <div style={{ padding: 8, borderRadius: 9, background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
            <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
              <input type="checkbox" checked={wmEnabled} onChange={(e) => setWmEnabled(e.target.checked)} />
              사진 워터마크 자동 각인 (포스트잇 대체)
            </label>
            {wmEnabled && (
              <div style={{ display: 'flex', gap: 3 }}>
                {CORNERS.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => setWmCorner(c.id)}
                    style={{
                      fontSize: 10,
                      padding: '2px 6px',
                      borderRadius: 5,
                      fontWeight: 700,
                      background: wmCorner === c.id ? 'var(--accent)' : '#fff',
                      color: wmCorner === c.id ? '#fff' : '#374151',
                      border: '1px solid var(--accent-border)'
                    }}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {wmEnabled && (
            <div style={{ fontSize: 10, color: '#4b5563' }}>
              각인 미리보기: <strong>{buildWatermarkText(activeSlot)}</strong>
            </div>
          )}

          {/* 필수 사진 슬롯 (장비 여러 개도 슬롯 반복 클릭으로 여러 장 촬영 가능) */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
            {slots.map((slot) => {
              const cnt = photos.filter((p) => p.label === slot).length;
              return (
                <button
                  key={slot}
                  type="button"
                  disabled={uploading}
                  onClick={() => triggerSlotCamera(slot)}
                  style={{
                    fontSize: 11,
                    padding: '5px 8px',
                    borderRadius: 7,
                    fontWeight: 700,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    background: cnt > 0 ? '#dcfce7' : '#fff',
                    color: cnt > 0 ? '#15803d' : '#111827',
                    border: `1px solid ${cnt > 0 ? '#86efac' : '#d1d5db'}`
                  }}
                >
                  <Camera size={12} /> {slot}{cnt > 0 ? ` (${cnt})` : ''}
                </button>
              );
            })}
          </div>
          <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handleFilesPicked} style={{ display: 'none' }} />
          <PhotoStrip
            photos={photos}
            onRemove={(idx) => {
              setPhotos((prev) => prev.filter((_, i) => i !== idx));
              setLocalFiles((prev) => prev.filter((_, i) => i !== idx));
            }}
          />
        </div>

        {/* 5) 카톡방별 전송 완료 미니 체크 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: '#6b7280' }}>카톡 공유 체크:</span>
          {KAKAO_ROOMS.map((room) => {
            const on = checkedRooms.includes(room);
            return (
              <button
                key={room}
                type="button"
                onClick={() => toggleRoom(room)}
                style={{
                  fontSize: 10,
                  padding: '3px 7px',
                  borderRadius: 999,
                  fontWeight: 700,
                  background: on ? '#fef08a' : '#f3f4f6',
                  color: on ? '#854d0e' : '#4b5563',
                  border: `1px solid ${on ? '#facc15' : '#e5e7eb'}`
                }}
              >
                {on ? '✓ ' : ''}{room}
              </button>
            );
          })}
        </div>

        {/* 답글 문구 미리보기 */}
        <div style={{ fontSize: 11, padding: '6px 8px', borderRadius: 7, background: '#fefce8', border: '1px solid #fde047', color: '#713f12', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>답글: <strong>{replyText}</strong></span>
          <button type="button" onClick={() => copyText(replyText, '답글 문구')} style={{ fontSize: 10, padding: '3px 7px', borderRadius: 6, background: '#facc15', color: '#111827', fontWeight: 700, flexShrink: 0 }}>
            답글 복사
          </button>
        </div>

        {toast && <div style={{ fontSize: 11, fontWeight: 700, color: '#059669' }}>{toast}</div>}

        {/* 6) 액션 버튼 */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <button
            type="button"
            className="btn-ghost"
            onClick={() => copyText(buildReportText(), '카톡 보고서')}
            style={{ border: '1px solid #d1d5db', padding: '7px 0', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, fontWeight: 700 }}
          >
            <Copy size={13} /> 카톡 보고서 복사
          </button>
          <button
            type="button"
            className="btn-ghost"
            onClick={handleShareOrDownload}
            style={{ border: '1px solid var(--accent-border)', background: 'var(--accent-soft)', color: 'var(--accent)', padding: '7px 0', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4, fontWeight: 700 }}
          >
            {localFiles.length > 0 ? <Share2 size={13} /> : <Download size={13} />} 사진+문구 공유
          </button>
        </div>

        <button
          type="button"
          className="btn-primary"
          disabled={saving || uploading}
          onClick={handleSaveToCalendar}
          style={{ padding: '9px 0', fontSize: 12, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}
        >
          <Check size={14} /> {saving ? '저장 중...' : '달력 업무기록에 저장 + 문구 복사'}
        </button>
      </div>
    </div>
  );
}
