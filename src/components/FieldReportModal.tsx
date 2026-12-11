import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Copy, Download, ScanText, Share2, X } from 'lucide-react';
import { fetchAllRows } from '../lib/fetchAll';
import { createWatermarkedFile, PhotoItem, uploadCompressedPhoto, WatermarkCorner } from '../lib/imageUpload';
import { loadReadCache, safeInsert, saveReadCache } from '../lib/offlineQueue';
import { analyzeSerialPhoto, OcrCandidate } from '../lib/serialOcr';
import { PhotoStrip } from './PhotoStrip';

type LiteCompany = { id: string; name: string; biz_no?: string };

export type FieldTaskKind =
  | 'AS/교체'
  | '네이버/토스 설치'
  | '입고/출고'
  | '시리얼공유';

const TASK_KINDS: FieldTaskKind[] = [
  'AS/교체',
  '네이버/토스 설치',
  '입고/출고',
  '시리얼공유'
];

const PHOTO_SLOTS: Record<FieldTaskKind, string[]> = {
  'AS/교체': ['기존/AS장비', '교체/조치후', '테스트완료', '시리얼(S/N)'],
  '네이버/토스 설치': ['신분증', '매장외부', '매장내부', '설치/테스트', '시리얼(S/N)'],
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
  initialTaskKind = 'AS/교체',
  initialNote = '',
  onSaved,
  onClose
}: {
  defaultDate?: string;
  initialCompanyId?: string;
  initialCompanyName?: string;
  initialTaskKind?: FieldTaskKind;
  initialNote?: string;
  onSaved?: () => void;
  onClose: () => void;
}) {
  const visitDate = defaultDate || todayDateStr();
  const [companies, setCompanies] = useState<LiteCompany[]>([]);
  const [companyId, setCompanyId] = useState(initialCompanyId);
  const [storeQuery, setStoreQuery] = useState(initialCompanyName);
  const [showDropdown, setShowDropdown] = useState(false);

  const [taskKind, setTaskKind] = useState<FieldTaskKind>(initialTaskKind);
  // 네이버/토스 설치 시 둘 다 기본 선택 (개별 토글 가능)
  const [installNaver, setInstallNaver] = useState(true);
  const [installToss, setInstallToss] = useState(true);

  const [inOutMode, setInOutMode] = useState<string>('입고');
  const [serialEquip, setSerialEquip] = useState<string>('포스');
  const [serialNo, setSerialNo] = useState('');

  // OCR 후보 목록
  const [ocrStatus, setOcrStatus] = useState('');
  const [ocrCandidates, setOcrCandidates] = useState<OcrCandidate[]>([]);

  // 방문 보고 양식
  const [metPerson, setMetPerson] = useState<string>('사장님');
  const [symptom, setSymptom] = useState(initialNote);
  const [actionTaken, setActionTaken] = useState('');
  const [payTest, setPayTest] = useState('테스트 완료');
  const [stickerDone, setStickerDone] = useState('스티커 부착 완료');
  const [specialNote, setSpecialNote] = useState('');

  // 워터마크 설정 (좌상 기본)
  const [wmEnabled, setWmEnabled] = useState(true);
  const [wmCorner, setWmCorner] = useState<WatermarkCorner>('tl');

  // 사진 (업로드된 PhotoItem + 공유/다운로드용 로컬 File)
  const [photos, setPhotos] = useState<PhotoItem[]>([]);
  const [localFiles, setLocalFiles] = useState<File[]>([]);
  const [activeSlot, setActiveSlot] = useState<string>(PHOTO_SLOTS[initialTaskKind][0]);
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

  // initialCompanyName만 넘어온 경우 자동 업체 ID 매칭
  useEffect(() => {
    if (!companyId && initialCompanyName && companies.length > 0) {
      const norm = initialCompanyName.replace(/\s+/g, '').toLowerCase();
      const matched = companies.find((c) => {
        const cn = c.name.replace(/\s+/g, '').toLowerCase();
        return cn === norm || cn.includes(norm) || norm.includes(cn);
      });
      if (matched) setCompanyId(matched.id);
    }
  }, [companies, companyId, initialCompanyName]);

  const flashToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2600);
  };

  const storeName = storeQuery.trim() || '매장명';
  const slots = PHOTO_SLOTS[taskKind];
  const isInOutOrSerial = taskKind === '입고/출고' || taskKind === '시리얼공유';

  const installLabel = (() => {
    const picked: string[] = [];
    if (installNaver) picked.push('네이버커넥트');
    if (installToss) picked.push('토스프론트');
    return picked.length > 0 ? picked.join(' + ') : '네이버/토스';
  })();

  const taskDisplayLabel = taskKind === '네이버/토스 설치' ? `${installLabel} 설치` : taskKind;

  // 카톡 전송/답글용 짧은 문구 자동 생성
  const kakaoReplyText =
    taskKind === '입고/출고'
      ? `${storeName} ${inOutMode}${serialNo.trim() ? ` (${serialNo.trim()})` : ''}`
      : taskKind === '시리얼공유'
      ? `${storeName} ${serialEquip} 시리얼번호${serialNo.trim() ? ` (${serialNo.trim()})` : ''}`
      : taskKind === '네이버/토스 설치'
      ? `${storeName} ${installLabel} 설치 완료`
      : `${storeName} 처리완료`;

  // V-ZON 보고서용 양식 (특이사항은 내용이 없어도 반드시 항목 포함)
  const buildVzonReportText = () => {
    if (isInOutOrSerial) {
      const lines = [
        kakaoReplyText,
        ...(serialNo.trim() ? [`시리얼/장비정보 : ${serialNo.trim()}`] : []),
        `특이사항 : ${specialNote.trim()}`
      ];
      return lines.join('\n');
    }
    const defaultAction =
      taskKind === '네이버/토스 설치'
        ? actionTaken.trim() || `${installLabel} 설치 완료`
        : actionTaken.trim();

    const lines = [
      `만난사람 : ${metPerson}`,
      `증상 : ${symptom.trim()}`,
      `조치내용 : ${defaultAction}`,
      `결제 테스트 : ${payTest.trim() || '테스트 완료'}`,
      `스티커 부착여부 : ${stickerDone.trim() || '스티커 부착 완료'}`,
      ...(serialNo.trim() ? [`시리얼(S/N) : ${serialNo.trim()}`] : []),
      `특이사항 : ${specialNote.trim()}`
    ];
    return lines.join('\n');
  };

  const buildWatermarkText = (slotLabel: string) => {
    const sub =
      taskKind === '입고/출고'
        ? inOutMode
        : taskKind === '네이버/토스 설치'
        ? `${installLabel} · ${slotLabel}`
        : slotLabel;
    return `${storeName} · ${sub} · ${visitDate}`;
  };

  const triggerSlotCamera = (slot: string) => {
    setActiveSlot(slot);
    setTimeout(() => fileInputRef.current?.click(), 0);
  };

  const runOcrOnFiles = async (files: File[]) => {
    for (let i = 0; i < files.length; i++) {
      setOcrStatus(files.length > 1 ? `사진 ${i + 1}/${files.length} OCR 분석 중...` : '사진 OCR 분석 중...');
      const { candidates } = await analyzeSerialPhoto(files[i], (st) => setOcrStatus(st));
      if (candidates.length > 0) {
        setOcrCandidates((prev) => {
          const seen = new Set(prev.map((x) => `${x.kind}:${x.value.toUpperCase()}`));
          const merged = [...prev];
          for (const c of candidates) {
            const k = `${c.kind}:${c.value.toUpperCase()}`;
            if (!seen.has(k)) {
              seen.add(k);
              merged.push(c);
            }
          }
          return merged;
        });
      }
    }
    setOcrStatus('');
  };

  const toggleOcrCandidate = (c: OcrCandidate) => {
    const token = c.kind === '바코드' || c.kind === '시리얼(S/N)' || c.kind === '코드후보'
      ? c.value
      : `${c.kind}:${c.value}`;
    const parts = serialNo
      .split(/\s*\/\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    const exists = parts.includes(token);
    const next = exists ? parts.filter((p) => p !== token) : [...parts, token];
    setSerialNo(next.join(' / '));
  };

  const handleFilesPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    if (picked.length === 0) return;

    const shouldOcr = isInOutOrSerial || activeSlot.includes('시리얼');
    setUploading(true);
    try {
      // OCR은 압축 전 원본 선명한 이미지로 백그라운드 동시 분석 시작
      const ocrPromise = shouldOcr ? runOcrOnFiles(picked) : Promise.resolve();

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
      flashToast(`사진 ${picked.length}장 [${activeSlot}] 초절약 압축 추가 완료!`);
      await ocrPromise;
    } catch {
      flashToast('사진 처리 중 오류가 발생했습니다.');
    } finally {
      setUploading(false);
    }
  };

  const copyText = async (text: string, label: string) => {
    await navigator.clipboard.writeText(text);
    flashToast(`${label} 복사 완료!`);
  };

  const handleShareToKakao = async () => {
    // 카톡 답글로 바로 붙여넣을 수 있도록 카톡 전송 문구를 클립보드에 자동 복사
    try {
      await navigator.clipboard.writeText(kakaoReplyText);
    } catch {
      // ignore
    }

    const nav = navigator as any;
    if (localFiles.length > 0 && nav.share && nav.canShare && nav.canShare({ files: localFiles })) {
      try {
        await nav.share({ files: localFiles, text: kakaoReplyText });
        flashToast('공유 완료! 답글 문구도 복사되어 있어 사진에 답장→붙여넣기 가능합니다.');
        return;
      } catch {
        return;
      }
    }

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
      flashToast(`사진 ${localFiles.length}장 저장 + 카톡 문구("${kakaoReplyText}") 복사 완료!`);
    } else {
      flashToast(`카톡 문구("${kakaoReplyText}") 복사 완료!`);
    }
  };

  const toggleRoom = (room: string) => {
    setCheckedRooms((prev) => (prev.includes(room) ? prev.filter((r) => r !== room) : [...prev, room]));
  };

  const handleSaveToCalendar = async () => {
    setSaving(true);
    try {
      const vzonText = buildVzonReportText();
      const summaryLines = [`[${taskDisplayLabel}] ${storeName}`, vzonText];
      if (checkedRooms.length > 0) {
        summaryLines.push(`[카톡공유: ${checkedRooms.join(' · ')}]`);
      }

      const workType = isInOutOrSerial ? '기타' : '방문';
      await safeInsert(
        'visit_logs',
        {
          visit_date: visitDate,
          company_id: companyId || null,
          work_type: workType,
          summary: summaryLines.join('\n'),
          photos
        },
        `현장보고(${visitDate}): ${storeName}`
      );

      try {
        await navigator.clipboard.writeText(vzonText);
      } catch {
        // ignore
      }

      onSaved?.();
      flashToast('달력 저장 + V-ZON 보고서 복사 완료!');
      setTimeout(() => onClose(), 700);
    } catch {
      flashToast('저장 중 오류가 발생했습니다.');
    } finally {
      setSaving(false);
    }
  };

  const q = storeQuery.trim().toLowerCase();
  const matchedCompanies = q
    ? companies.filter((c) => c.name.toLowerCase().includes(q) || (c.biz_no || '').includes(q)).slice(0, 12)
    : [];

  const handleKindChange = (k: FieldTaskKind) => {
    setTaskKind(k);
    setActiveSlot(PHOTO_SLOTS[k][0]);
  };

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(17, 24, 39, 0.52)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 70, padding: 10 }}>
      <div className="card" style={{ width: '100%', maxWidth: 450, maxHeight: '92vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <strong style={{ fontSize: 14 }}>📋 현장 보고 & 카톡 전송</strong>
            <span style={{ fontSize: 11, color: '#6b7280', marginLeft: 6 }}>{visitDate}</span>
          </div>
          <button type="button" className="btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        {/* 1. 업무 유형 */}
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {TASK_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => handleKindChange(k)}
              style={{
                fontSize: 11,
                padding: '5px 9px',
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

        {/* 네이버/토스 설치 하위 선택 (기본 둘 다 ON) */}
        {taskKind === '네이버/토스 설치' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 9px', borderRadius: 8, background: '#f0fdf4', border: '1px solid #bbf7d0' }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: '#166534' }}>작업 장비:</span>
            <button
              type="button"
              onClick={() => setInstallNaver((v) => !v)}
              style={{
                fontSize: 11,
                padding: '3px 9px',
                borderRadius: 999,
                fontWeight: 700,
                background: installNaver ? '#16a34a' : '#fff',
                color: installNaver ? '#fff' : '#6b7280',
                border: `1px solid ${installNaver ? '#16a34a' : '#d1d5db'}`
              }}
            >
              {installNaver ? '✓ ' : ''}네이버커넥트
            </button>
            <button
              type="button"
              onClick={() => setInstallToss((v) => !v)}
              style={{
                fontSize: 11,
                padding: '3px 9px',
                borderRadius: 999,
                fontWeight: 700,
                background: installToss ? '#2563eb' : '#fff',
                color: installToss ? '#fff' : '#6b7280',
                border: `1px solid ${installToss ? '#2563eb' : '#d1d5db'}`
              }}
            >
              {installToss ? '✓ ' : ''}토스프론트
            </button>
          </div>
        )}

        {/* 2. 업체명 검색 선택 */}
        <div style={{ position: 'relative' }}>
          <input
            value={storeQuery}
            onFocus={() => setShowDropdown(true)}
            onBlur={() => setTimeout(() => setShowDropdown(false), 160)}
            onChange={(e) => {
              setStoreQuery(e.target.value);
              setCompanyId('');
              setShowDropdown(true);
            }}
            placeholder="가맹점 상호명 검색 또는 직접 입력..."
            style={{ width: '100%', fontSize: 12, fontWeight: 600 }}
          />
          {showDropdown && matchedCompanies.length > 0 && (
            <div style={{ position: 'absolute', left: 0, right: 0, top: '100%', marginTop: 2, background: '#fff', border: '1px solid #d1d5db', borderRadius: 8, boxShadow: '0 6px 18px rgba(0,0,0,0.12)', maxHeight: 160, overflowY: 'auto', zIndex: 20 }}>
              {matchedCompanies.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onMouseDown={(ev) => {
                    ev.preventDefault();
                    setCompanyId(c.id);
                    setStoreQuery(c.name);
                    setShowDropdown(false);
                  }}
                  style={{ width: '100%', textAlign: 'left', padding: '6px 9px', fontSize: 12, borderBottom: '1px solid #f3f4f6', display: 'flex', justifyContent: 'space-between' }}
                >
                  <span style={{ fontWeight: 600 }}>{c.name}</span>
                  {c.biz_no && <span style={{ fontSize: 10, color: '#9ca3af' }}>{c.biz_no}</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 3. 유형별 입력 폼 */}
        {taskKind === '입고/출고' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, borderRadius: 9, background: '#f9fafb', border: '1px solid #e5e7eb' }}>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {INOUT_MODES.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setInOutMode(m)}
                  style={{
                    fontSize: 11,
                    padding: '4px 8px',
                    borderRadius: 7,
                    fontWeight: 700,
                    background: inOutMode === m ? 'var(--accent)' : '#fff',
                    color: inOutMode === m ? '#fff' : '#374151',
                    border: '1px solid #d1d5db'
                  }}
                >
                  {m}
                </button>
              ))}
            </div>
            <input
              value={serialNo}
              onChange={(e) => setSerialNo(e.target.value)}
              placeholder="시리얼(S/N) · 제품번호 · 모델명 (사진 등록 시 OCR 자동 추출!)"
              style={{ fontSize: 12, background: '#fff' }}
            />
            <input
              value={specialNote}
              onChange={(e) => setSpecialNote(e.target.value)}
              placeholder="특이사항 / 메모 (선택)"
              style={{ fontSize: 12, background: '#fff' }}
            />
          </div>
        )}

        {taskKind === '시리얼공유' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, borderRadius: 9, background: '#f9fafb', border: '1px solid #e5e7eb' }}>
            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
              {SERIAL_EQUIPS.map((eq) => (
                <button
                  key={eq}
                  type="button"
                  onClick={() => setSerialEquip(eq)}
                  style={{
                    fontSize: 11,
                    padding: '4px 8px',
                    borderRadius: 7,
                    fontWeight: 700,
                    background: serialEquip === eq ? 'var(--accent)' : '#fff',
                    color: serialEquip === eq ? '#fff' : '#374151',
                    border: '1px solid #d1d5db'
                  }}
                >
                  {eq}
                </button>
              ))}
            </div>
            <input
              value={serialNo}
              onChange={(e) => setSerialNo(e.target.value)}
              placeholder="시리얼(S/N) · 제품번호 · 모델명 (사진 등록 시 OCR 자동 추출!)"
              style={{ fontSize: 12, background: '#fff' }}
            />
            <input
              value={specialNote}
              onChange={(e) => setSpecialNote(e.target.value)}
              placeholder="특이사항 / 메모 (선택)"
              style={{ fontSize: 12, background: '#fff' }}
            />
          </div>
        )}

        {!isInOutOrSerial && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, padding: 8, borderRadius: 9, background: '#f9fafb', border: '1px solid #e5e7eb' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#4b5563', minWidth: 52 }}>만난사람</span>
              {MET_OPTIONS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setMetPerson(p)}
                  style={{
                    fontSize: 11,
                    padding: '3px 9px',
                    borderRadius: 999,
                    fontWeight: 700,
                    background: metPerson === p ? 'var(--accent)' : '#fff',
                    color: metPerson === p ? '#fff' : '#374151',
                    border: '1px solid #d1d5db'
                  }}
                >
                  {p}
                </button>
              ))}
              <input
                value={metPerson}
                onChange={(e) => setMetPerson(e.target.value)}
                style={{ width: 68, fontSize: 11, padding: '3px 6px', background: '#fff' }}
              />
            </div>

            <input
              value={symptom}
              onChange={(e) => setSymptom(e.target.value)}
              placeholder="증상 (예: 포스 전원 불량, 영수증 미출력)"
              style={{ fontSize: 12, background: '#fff' }}
            />
            <textarea
              rows={2}
              value={actionTaken}
              onChange={(e) => setActionTaken(e.target.value)}
              placeholder={taskKind === '네이버/토스 설치' ? `조치내용 (비우면 '${installLabel} 설치 완료' 자동 입력)` : '조치내용 (예: 어댑터 교체 후 정상 확인)'}
              style={{ fontSize: 12, background: '#fff' }}
            />

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
              <input
                value={payTest}
                onChange={(e) => setPayTest(e.target.value)}
                placeholder="결제 테스트"
                style={{ fontSize: 11, background: '#fff' }}
              />
              <input
                value={stickerDone}
                onChange={(e) => setStickerDone(e.target.value)}
                placeholder="스티커 부착여부"
                style={{ fontSize: 11, background: '#fff' }}
              />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
              <input
                value={serialNo}
                onChange={(e) => setSerialNo(e.target.value)}
                placeholder="시리얼(S/N) 선택 입력"
                style={{ fontSize: 11, background: '#fff' }}
              />
              <input
                value={specialNote}
                onChange={(e) => setSpecialNote(e.target.value)}
                placeholder="특이사항 (비워도 항목 복사)"
                style={{ fontSize: 11, background: '#fff' }}
              />
            </div>
          </div>
        )}

        {/* OCR 분석 결과 선택 칩 */}
        {(ocrStatus || ocrCandidates.length > 0) && (
          <div style={{ padding: 8, borderRadius: 9, background: '#eff6ff', border: '1px solid #bfdbfe', display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#1d4ed8', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ScanText size={13} /> {ocrStatus || `OCR 추출 후보 (${ocrCandidates.length}개) — 클릭해서 선택`}
              </span>
              {ocrCandidates.length > 0 && !ocrStatus && (
                <button type="button" className="btn-ghost" onClick={() => setOcrCandidates([])} style={{ fontSize: 10, padding: '1px 5px' }}>지우기</button>
              )}
            </div>
            {ocrCandidates.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {ocrCandidates.map((c, idx) => {
                  const token = c.kind === '바코드' || c.kind === '시리얼(S/N)' || c.kind === '코드후보'
                    ? c.value
                    : `${c.kind}:${c.value}`;
                  const selected = serialNo.includes(token);
                  return (
                    <button
                      key={`${c.kind}-${c.value}-${idx}`}
                      type="button"
                      onClick={() => toggleOcrCandidate(c)}
                      style={{
                        fontSize: 10.5,
                        padding: '3px 7px',
                        borderRadius: 999,
                        fontWeight: 700,
                        background: selected ? '#1d4ed8' : '#fff',
                        color: selected ? '#fff' : '#1e3a8a',
                        border: `1px solid ${selected ? '#1d4ed8' : '#93c5fd'}`
                      }}
                    >
                      {selected ? '✓ ' : ''}[{c.kind}] {c.value}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* 4. 사진 워터마크 (좌상 기본) & 필수 슬롯 */}
        <div style={{ padding: 8, borderRadius: 9, background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
              <input type="checkbox" checked={wmEnabled} onChange={(e) => setWmEnabled(e.target.checked)} />
              상호 워터마크 (포스트잇 대체)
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
                      padding: '2px 5px',
                      borderRadius: 6,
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

          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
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
                    borderRadius: 8,
                    fontWeight: 700,
                    background: cnt > 0 ? '#ecfdf5' : '#fff',
                    color: cnt > 0 ? '#047857' : '#374151',
                    border: `1px solid ${cnt > 0 ? '#6ee7b7' : '#d1d5db'}`,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4
                  }}
                >
                  <Camera size={12} /> {slot} {cnt > 0 ? `(${cnt})` : '+'}
                </button>
              );
            })}
          </div>
          <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handleFilesPicked} style={{ display: 'none' }} />

          {photos.length > 0 && (
            <PhotoStrip
              photos={photos}
              onRemove={(idx) => {
                setPhotos((prev) => prev.filter((_, i) => i !== idx));
                setLocalFiles((prev) => prev.filter((_, i) => i !== idx));
              }}
            />
          )}
        </div>

        {/* 5. 카톡방 전송 체크 */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: '#4b5563' }}>카톡방 체크:</span>
          {KAKAO_ROOMS.map((room) => {
            const on = checkedRooms.includes(room);
            return (
              <button
                key={room}
                type="button"
                onClick={() => toggleRoom(room)}
                style={{
                  fontSize: 11,
                  padding: '3px 8px',
                  borderRadius: 999,
                  fontWeight: 700,
                  background: on ? '#fef08a' : '#f3f4f6',
                  color: on ? '#713f12' : '#4b5563',
                  border: `1px solid ${on ? '#facc15' : '#e5e7eb'}`
                }}
              >
                {on ? '✓ ' : ''}{room}
              </button>
            );
          })}
        </div>

        {/* 6. 미리보기 (V-ZON / 카톡) */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 4 }}>
          <div style={{ padding: 7, borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 11, color: '#334155', whiteSpace: 'pre-wrap', lineHeight: 1.4 }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', marginBottom: 2 }}>V-ZON 보고서 미리보기</div>
            {buildVzonReportText()}
          </div>
          <div style={{ padding: '5px 7px', borderRadius: 8, background: '#fefce8', border: '1px solid #fde047', fontSize: 11, color: '#713f12', fontWeight: 600 }}>
            💬 카톡 전송/답글: {kakaoReplyText}
          </div>
        </div>

        {toast && (
          <div style={{ fontSize: 11, fontWeight: 700, color: '#047857', background: '#ecfdf5', padding: '6px 9px', borderRadius: 8, border: '1px solid #a7f3d0' }}>
            {toast}
          </div>
        )}

        {/* 7. 원클릭 액션 버튼들 (V-ZON 복사 / 카톡 문구 복사 분리!) */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <button
            type="button"
            onClick={() => copyText(buildVzonReportText(), 'V-ZON 보고서')}
            style={{ fontSize: 11, padding: '7px 6px', borderRadius: 8, background: '#eff6ff', border: '1px solid #93c5fd', fontWeight: 700, color: '#1d4ed8', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
          >
            <Copy size={12} /> V-ZON 보고서 복사
          </button>
          <button
            type="button"
            onClick={() => copyText(kakaoReplyText, '카톡 전송문구')}
            style={{ fontSize: 11, padding: '7px 6px', borderRadius: 8, background: '#fef08a', border: '1px solid #facc15', fontWeight: 700, color: '#713f12', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
          >
            <Copy size={12} /> 카톡 전송문구 복사
          </button>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: 6 }}>
          <button
            type="button"
            onClick={handleShareToKakao}
            style={{ fontSize: 11, padding: '8px 6px', borderRadius: 8, background: '#ecfdf5', border: '1px solid #6ee7b7', fontWeight: 700, color: '#047857', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
          >
            {typeof (navigator as any).share === 'function' ? <Share2 size={12} /> : <Download size={12} />}
            사진+카톡 공유
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={saving}
            onClick={handleSaveToCalendar}
            style={{ fontSize: 12, padding: '8px 6px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 4 }}
          >
            <Check size={13} /> {saving ? '저장 중...' : '달력 저장 + V-ZON 복사'}
          </button>
        </div>
      </div>
    </div>
  );
}
