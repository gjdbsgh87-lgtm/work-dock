import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Copy, Download, Plus, ScanText, Share2, Trash2, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { fetchAllRows } from '../lib/fetchAll';
import { createWatermarkedFile, PhotoItem, uploadCompressedPhoto, WatermarkCorner } from '../lib/imageUpload';
import { loadReadCache, safeInsert, saveReadCache } from '../lib/offlineQueue';
import { analyzeSerialPhoto, OcrCandidate } from '../lib/serialOcr';
import { extractImagesFromClipboardEvent, readImagesFromClipboard } from '../lib/clipboardImage';
import { getWorkTagStyle } from '../lib/workTagColors';
import { PhotoStrip } from './PhotoStrip';

type LiteCompany = { id: string; name: string; biz_no?: string };

export type FieldTaskKind =
  | 'AS/교체'
  | '네이버/토스 설치'
  | '신규설치'
  | '추가설치'
  | '폐업회수'
  | '입고/출고'
  | '시리얼공유';

const TASK_KINDS: FieldTaskKind[] = [
  'AS/교체',
  '네이버/토스 설치',
  '신규설치',
  '추가설치',
  '폐업회수',
  '입고/출고',
  '시리얼공유'
];

const PHOTO_SLOTS: Record<FieldTaskKind, string[]> = {
  'AS/교체': ['기존/AS장비', '교체/조치후', '테스트완료', '시리얼(S/N)'],
  '네이버/토스 설치': ['신분증', '매장외부', '매장내부', '설치/테스트', '시리얼(S/N)'],
  '신규설치': ['신분증', '매장외부', '매장내부', '설치/테스트', '시리얼(S/N)'],
  '추가설치': ['설치장비', '설치/테스트', '시리얼(S/N)'],
  '폐업회수': ['회수장비', '매장/현장', '시리얼(S/N)'],
  '입고/출고': ['시리얼(S/N)'],
  '시리얼공유': ['시리얼(S/N)']
};

const CORNERS: { id: WatermarkCorner; label: string }[] = [
  { id: 'tl', label: '↖ 좌상' },
  { id: 'tr', label: '↗ 우상' },
  { id: 'bl', label: '↙ 좌하' },
  { id: 'br', label: '↘ 우하' }
];

const INOUT_MODES = ['입고', '출고', '차량재고 입고', '차량재고 출고'] as const;
const SERIAL_EQUIPS = [
  '포스본체',
  '단말기',
  '리더기',
  '멀티패드',
  '사인패드',
  '프린터',
  '키오스크',
  '라우터',
  '커넥트',
  '프론트',
  '테이블오더'
] as const;
const MET_OPTIONS = ['사장님', '직원', '부재중'] as const;

type SerialEntry = {
  equip: string;
  model: string;
  serial: string;
};

function todayDateStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function copyToClipboardSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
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

export type EditingVisitLog = {
  id: string;
  visit_date: string;
  company_id?: string | null;
  company_name?: string;
  work_type?: string;
  summary?: string;
  photos?: PhotoItem[];
};

function parseFieldReportSummary(summary?: string, fallbackKind: FieldTaskKind = 'AS/교체') {
  const raw = (summary || '').replace(/\r\n/g, '\n').trim();
  const lines = raw ? raw.split('\n') : [];
  let taskKind: FieldTaskKind = fallbackKind;
  let installNaver = true;
  let installToss = true;
  let inOutMode = '입고';
  let parsedStoreName = '';
  let bodyLines = [...lines];

  if (lines.length > 0) {
    const headMatch = lines[0].match(/^\[([^\]]+)\]\s*(.*)$/);
    if (headMatch) {
      const tag = headMatch[1].trim();
      parsedStoreName = headMatch[2].trim();
      bodyLines = lines.slice(1);
      if (tag.includes('네이버') || tag.includes('토스')) {
        taskKind = '네이버/토스 설치';
        installNaver = tag.includes('네이버');
        installToss = tag.includes('토스');
        if (!installNaver && !installToss) {
          installNaver = true;
          installToss = true;
        }
      } else if (tag.includes('신규설치')) {
        taskKind = '신규설치';
      } else if (tag.includes('추가설치')) {
        taskKind = '추가설치';
      } else if (tag.includes('폐업회수')) {
        taskKind = '폐업회수';
      } else if (tag.includes('입고/출고')) {
        taskKind = '입고/출고';
      } else if (tag.includes('시리얼공유')) {
        taskKind = '시리얼공유';
      } else if (tag.includes('AS') || tag.includes('교체')) {
        taskKind = 'AS/교체';
      }
    }
  }

  let metPerson = '사장님';
  let symptom = '';
  let actionTaken = '';
  let payTest = '테스트 완료';
  let stickerDone = '스티커 부착 완료';
  let specialNote = '';
  const serialEntries: SerialEntry[] = [];

  const fieldPatterns: { key: string; re: RegExp }[] = [
    { key: 'metPerson', re: /^만난사람\s*[:：]\s*(.*)$/ },
    { key: 'symptom', re: /^증상\s*[:：]\s*(.*)$/ },
    { key: 'actionTaken', re: /^조치내용\s*[:：]\s*(.*)$/ },
    { key: 'payTest', re: /^결제\s*테스트\s*[:：]\s*(.*)$/ },
    { key: 'stickerDone', re: /^스티커\s*부착여부\s*[:：]\s*(.*)$/ },
    { key: 'serial', re: /^시리얼\(S\/N\)\s*[:：]\s*(.*)$/ },
    { key: 'specialNote', re: /^특이사항\s*[:：]\s*(.*)$/ }
  ];

  const buckets: Record<string, string[]> = {};
  let currentKey: string | null = null;
  const unmatched: string[] = [];

  for (const line of bodyLines) {
    let matched = false;
    for (const fp of fieldPatterns) {
      const m = line.match(fp.re);
      if (m) {
        currentKey = fp.key;
        if (!buckets[currentKey]) buckets[currentKey] = [];
        buckets[currentKey].push(m[1]);
        matched = true;
        break;
      }
    }
    if (!matched) {
      if (currentKey) {
        buckets[currentKey].push(line);
      } else {
        unmatched.push(line);
      }
    }
  }

  const hasStructured = Object.keys(buckets).length > 0;
  if (buckets.metPerson) metPerson = buckets.metPerson.join('\n').trim() || '사장님';
  if (buckets.symptom) symptom = buckets.symptom.join('\n').trim();
  if (buckets.actionTaken) actionTaken = buckets.actionTaken.join('\n').trim();
  if (buckets.payTest) payTest = buckets.payTest.join('\n').trim() || '테스트 완료';
  if (buckets.stickerDone) stickerDone = buckets.stickerDone.join('\n').trim() || '스티커 부착 완료';
  if (buckets.specialNote) specialNote = buckets.specialNote.join('\n').trim();

  if (buckets.serial) {
    const joined = buckets.serial.join(' / ').trim();
    if (joined) {
      for (const part of joined.split(/\s*\/\s*/).filter(Boolean)) {
        const colonIdx = part.indexOf(':');
        let equip = '';
        let rest = part.trim();
        if (colonIdx > 0) {
          equip = part.slice(0, colonIdx).trim();
          rest = part.slice(colonIdx + 1).trim();
        }
        const dashParts = rest.split(/\s+-\s+/);
        if (dashParts.length >= 2) {
          serialEntries.push({ equip, model: dashParts[0].trim(), serial: dashParts.slice(1).join(' - ').trim() });
        } else {
          serialEntries.push({ equip, model: '', serial: rest });
        }
      }
    }
  }

  if (taskKind === '입고/출고' || taskKind === '시리얼공유') {
    for (const u of unmatched) {
      const trimmed = u.trim();
      if (!trimmed) continue;
      if (taskKind === '입고/출고') {
        const foundMode = INOUT_MODES.find((md) => trimmed.endsWith(md));
        if (foundMode) {
          inOutMode = foundMode;
          continue;
        }
      }
      if (trimmed.includes(':')) {
        const idx = trimmed.indexOf(':');
        const equip = trimmed.slice(0, idx).trim();
        const rest = trimmed.slice(idx + 1).trim();
        const dashParts = rest.split(/\s+-\s+/);
        if (dashParts.length >= 2) {
          serialEntries.push({ equip, model: dashParts[0].trim(), serial: dashParts.slice(1).join(' - ').trim() });
        } else {
          serialEntries.push({ equip, model: '', serial: rest });
        }
      }
    }
  } else if (!hasStructured && unmatched.length > 0) {
    actionTaken = unmatched.join('\n').trim();
  }

  return {
    taskKind,
    installNaver,
    installToss,
    inOutMode,
    parsedStoreName,
    metPerson,
    symptom,
    actionTaken,
    payTest,
    stickerDone,
    specialNote,
    serialEntries
  };
}

export function FieldReportModal({
  defaultDate,
  initialCompanyId = '',
  initialCompanyName = '',
  initialTaskKind = 'AS/교체',
  initialNote = '',
  editingLog,
  onSaved,
  onClose
}: {
  defaultDate?: string;
  initialCompanyId?: string;
  initialCompanyName?: string;
  initialTaskKind?: FieldTaskKind;
  initialNote?: string;
  editingLog?: EditingVisitLog;
  onSaved?: () => Promise<void> | void;
  onClose: () => void;
}) {
  const parsedEdit = editingLog ? parseFieldReportSummary(editingLog.summary, initialTaskKind) : null;
  const isEditing = Boolean(editingLog?.id);
  const visitDate = editingLog?.visit_date || defaultDate || todayDateStr();
  const [companies, setCompanies] = useState<LiteCompany[]>([]);
  const [companyId, setCompanyId] = useState(editingLog?.company_id || initialCompanyId);
  const [storeQuery, setStoreQuery] = useState(editingLog?.company_name || parsedEdit?.parsedStoreName || initialCompanyName);
  const [showDropdown, setShowDropdown] = useState(false);

  const [taskKind, setTaskKind] = useState<FieldTaskKind>(parsedEdit?.taskKind || initialTaskKind);
  const [installNaver, setInstallNaver] = useState(parsedEdit ? parsedEdit.installNaver : true);
  const [installToss, setInstallToss] = useState(parsedEdit ? parsedEdit.installToss : true);

  const [inOutMode, setInOutMode] = useState<string>(parsedEdit?.inOutMode || '입고');
  const [selectedEquips, setSelectedEquips] = useState<string[]>(['포스본체']);
  const [customEquip, setCustomEquip] = useState('');
  const [modelName, setModelName] = useState('');
  const [serialNo, setSerialNo] = useState('');
  const [serialEntries, setSerialEntries] = useState<SerialEntry[]>(parsedEdit?.serialEntries || []);

  // OCR 후보 목록 (제한 없이 전체 표시)
  const [ocrStatus, setOcrStatus] = useState('');
  const [ocrCandidates, setOcrCandidates] = useState<OcrCandidate[]>([]);
  const [ocrRawText, setOcrRawText] = useState('');
  const [showOcrRaw, setShowOcrRaw] = useState(false);
  const [ocrEngine, setOcrEngine] = useState<'ai' | 'local' | null>(null);

  // 방문 보고 양식
  const [metPerson, setMetPerson] = useState<string>(parsedEdit?.metPerson || '사장님');
  const [symptom, setSymptom] = useState(parsedEdit ? parsedEdit.symptom : initialNote);
  const [actionTaken, setActionTaken] = useState(parsedEdit?.actionTaken || '');
  const [payTest, setPayTest] = useState(parsedEdit?.payTest || '테스트 완료');
  const [stickerDone, setStickerDone] = useState(parsedEdit?.stickerDone || '스티커 부착 완료');
  const [specialNote, setSpecialNote] = useState(parsedEdit?.specialNote || '');

  // 워터마크 설정 (좌상 기본)
  const [wmEnabled, setWmEnabled] = useState(true);
  const [wmCorner, setWmCorner] = useState<WatermarkCorner>('tl');

  // 사진
  const [photos, setPhotos] = useState<PhotoItem[]>(editingLog?.photos ? [...editingLog.photos] : []);
  const [localFiles, setLocalFiles] = useState<File[]>([]);
  const [localFileMap, setLocalFileMap] = useState<Record<string, File>>({});
  const [activeSlot, setActiveSlot] = useState<string>(PHOTO_SLOTS[parsedEdit?.taskKind || initialTaskKind][0]);
  const [uploading, setUploading] = useState(false);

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

  const equipLabel = (() => {
    const list = [...selectedEquips];
    if (customEquip.trim()) list.push(customEquip.trim());
    return list.length > 0 ? list.join(', ') : '장비';
  })();

  const taskDisplayLabel = taskKind === '네이버/토스 설치' ? `${installLabel} 설치` : taskKind;

  // 현재 입력 중인 모델명 - 시리얼번호 조합
  const formatModelSerial = (m: string, s: string) => {
    const mm = m.trim();
    const ss = s.trim();
    if (mm && ss) return `${mm} - ${ss}`;
    return ss || mm;
  };

  // 추가된 장비 시리얼 목록 + 현재 입력칸 조합
  const allSerialLines: string[] = (() => {
    const lines = serialEntries.map((e) => {
      const ms = formatModelSerial(e.model, e.serial);
      return e.equip ? `${e.equip}: ${ms}` : ms;
    });
    const curMs = formatModelSerial(modelName, serialNo);
    if (curMs) {
      lines.push(isInOutOrSerial ? `${equipLabel}: ${curMs}` : curMs);
    }
    return lines;
  })();

  const addCurrentSerialEntry = () => {
    const curMs = formatModelSerial(modelName, serialNo);
    if (!curMs) return;
    setSerialEntries((prev) => [
      ...prev,
      { equip: equipLabel, model: modelName.trim(), serial: serialNo.trim() }
    ]);
    setModelName('');
    setSerialNo('');
  };

  const toggleEquip = (eq: string) => {
    setSelectedEquips((prev) => (prev.includes(eq) ? prev.filter((x) => x !== eq) : [...prev, eq]));
  };

  // 카톡 전송/답글용 짧은 문구
  const kakaoReplyText = (() => {
    if (taskKind === '입고/출고') {
      const head = `${storeName} ${inOutMode}`;
      return allSerialLines.length > 0 ? `${head}\n${allSerialLines.join('\n')}` : head;
    }
    if (taskKind === '시리얼공유') {
      const head = `${storeName} ${equipLabel} 시리얼번호`;
      return allSerialLines.length > 0 ? `${head}\n${allSerialLines.join('\n')}` : head;
    }
    if (taskKind === '네이버/토스 설치') {
      return `${storeName} ${installLabel} 설치 완료`;
    }
    if (taskKind === '신규설치') {
      return `${storeName} 신규설치 완료`;
    }
    if (taskKind === '추가설치') {
      return `${storeName} 추가설치 완료`;
    }
    if (taskKind === '폐업회수') {
      return `${storeName} 폐업회수 완료`;
    }
    return `${storeName} 처리완료`;
  })();

  // V-ZON 보고서용 양식 (특이사항은 내용이 없어도 반드시 항목 포함)
  const buildVzonReportText = () => {
    if (isInOutOrSerial) {
      const lines = [kakaoReplyText, `특이사항 : ${specialNote.trim()}`];
      return lines.join('\n');
    }
    const defaultAction =
      taskKind === '네이버/토스 설치'
        ? actionTaken.trim() || `${installLabel} 설치 완료`
        : taskKind === '신규설치'
        ? actionTaken.trim() || '신규 장비 설치 및 테스트 완료'
        : taskKind === '추가설치'
        ? actionTaken.trim() || '추가 장비 설치 및 테스트 완료'
        : taskKind === '폐업회수'
        ? actionTaken.trim() || '폐업 장비 회수 완료'
        : actionTaken.trim();

    const lines = [
      `만난사람 : ${metPerson}`,
      `증상 : ${symptom.trim()}`,
      `조치내용 : ${defaultAction}`,
      `결제 테스트 : ${payTest.trim() || '테스트 완료'}`,
      `스티커 부착여부 : ${stickerDone.trim() || '스티커 부착 완료'}`,
      ...(allSerialLines.length > 0 ? [`시리얼(S/N) : ${allSerialLines.join(' / ')}`] : []),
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
      const { candidates, rawText, engine } = await analyzeSerialPhoto(files[i], (st) => setOcrStatus(st));
      setOcrEngine(engine);
      if (rawText) {
        setOcrRawText((prev) => (prev ? `${prev}\n---\n${rawText}` : rawText));
      }
      if (candidates.length > 0) {
        setOcrCandidates((prev) => {
          const seen = new Set(prev.map((x) => x.value.toUpperCase()));
          const merged = [...prev];
          for (const c of candidates) {
            const k = c.value.toUpperCase();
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

  const handleOcrChipClick = (c: OcrCandidate) => {
    if (c.kind === '모델명' || c.kind === '제품명') {
      setModelName((prev) => (prev === c.value ? '' : c.value));
      return;
    }
    // 시리얼(S/N) / 제품번호 / 바코드
    const parts = serialNo
      .split(/\s*,\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    const exists = parts.includes(c.value);
    const next = exists ? parts.filter((p) => p !== c.value) : [...parts, c.value];
    setSerialNo(next.join(', '));
  };

  const processIncomingFiles = async (picked: File[]) => {
    if (picked.length === 0) return;
    const shouldOcr = isInOutOrSerial || activeSlot.includes('시리얼');
    setUploading(true);
    try {
      const ocrPromise = shouldOcr ? runOcrOnFiles(picked) : Promise.resolve();

      const wm = wmEnabled ? { text: buildWatermarkText(activeSlot), corner: wmCorner } : undefined;
      const uploadedItems: PhotoItem[] = [];
      const preparedFiles: File[] = [];

      const mappedPairs: Record<string, File> = {};
      for (const f of picked) {
        const shareFile = await createWatermarkedFile(f, wm, `${storeName}_${activeSlot}`);
        preparedFiles.push(shareFile);
        if (navigator.onLine) {
          const item = await uploadCompressedPhoto(f, 'work', activeSlot, wm);
          uploadedItems.push(item);
          mappedPairs[item.url] = shareFile;
        }
      }

      setLocalFiles((prev) => [...prev, ...preparedFiles]);
      if (Object.keys(mappedPairs).length > 0) {
        setLocalFileMap((prev) => ({ ...prev, ...mappedPairs }));
      }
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

  const handleFilesPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = '';
    await processIncomingFiles(picked);
  };

  const handlePastePhotoButton = async () => {
    const res = await readImagesFromClipboard();
    if (res.error) {
      flashToast(res.error);
      return;
    }
    await processIncomingFiles(res.files);
    flashToast(`클립보드 사진 ${res.files.length}장 추가됨 (${activeSlot})`);
  };

  const processFilesRef = useRef(processIncomingFiles);
  processFilesRef.current = processIncomingFiles;
  useEffect(() => {
    const onWinPaste = (ev: ClipboardEvent) => {
      const imgs = extractImagesFromClipboardEvent(ev);
      if (imgs.length > 0) {
        ev.preventDefault();
        processFilesRef.current(imgs);
      }
    };
    window.addEventListener('paste', onWinPaste);
    return () => window.removeEventListener('paste', onWinPaste);
  }, []);

  const copyText = async (text: string, label: string) => {
    await copyToClipboardSafe(text);
    flashToast(`${label} 복사 완료!`);
  };

  const handleShareToKakao = async () => {
    await copyToClipboardSafe(kakaoReplyText);

    const filesToShare: File[] = [];
    if (photos.length > 0) {
      for (let i = 0; i < photos.length; i++) {
        const p = photos[i];
        if (localFileMap[p.url]) {
          filesToShare.push(localFileMap[p.url]);
        } else {
          try {
            const resp = await fetch(p.url);
            if (resp.ok) {
              const blob = await resp.blob();
              const safeLabel = (p.label || '사진').replace(/[\\/:*?"<>|]/g, '_');
              filesToShare.push(new File([blob], `${storeName}_${safeLabel}_${i + 1}.jpg`, { type: blob.type || 'image/jpeg' }));
            }
          } catch {
            // skip unreachable remote photo
          }
        }
      }
    } else if (localFiles.length > 0) {
      filesToShare.push(...localFiles);
    }

    const nav = navigator as any;
    if (filesToShare.length > 0 && nav.share && nav.canShare && nav.canShare({ files: filesToShare })) {
      try {
        await nav.share({ files: filesToShare, text: kakaoReplyText });
        flashToast('공유 완료! 카톡 문구도 복사되어 있어 사진에 답장→붙여넣기 가능합니다.');
        return;
      } catch {
        return;
      }
    }

    if (filesToShare.length > 0) {
      for (const f of filesToShare) {
        const url = URL.createObjectURL(f);
        const a = document.createElement('a');
        a.href = url;
        a.download = f.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      flashToast(`사진 ${filesToShare.length}장 저장 + 카톡 문구 복사 완료!`);
    } else {
      flashToast('카톡 문구 복사 완료!');
    }
  };

  const handleSaveToCalendar = async () => {
    setSaving(true);
    try {
      const vzonText = buildVzonReportText();
      const summaryLines = [`[${taskDisplayLabel}] ${storeName}`, vzonText];
      const workType = isInOutOrSerial ? '기타' : '방문';

      if (editingLog?.id) {
        const { error } = await supabase
          .from('visit_logs')
          .update({
            visit_date: visitDate,
            company_id: companyId || null,
            work_type: workType,
            summary: summaryLines.join('\n'),
            photos
          })
          .eq('id', editingLog.id);

        if (error) {
          alert(`수정 저장 실패: ${error.message}`);
          return;
        }

        await copyToClipboardSafe(vzonText);
        await onSaved?.();
        flashToast('현장보고 수정 저장 + V-ZON 복사 완료!');
        setTimeout(() => onClose(), 450);
        return;
      }

      const res = await safeInsert(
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

      if (!res.ok && !res.queued) {
        alert(`저장 실패: ${res.errorMsg || 'DB 권한 또는 네트워크를 확인해 주세요.'}`);
        return;
      }

      await copyToClipboardSafe(vzonText);
      await onSaved?.();
      flashToast(res.queued ? '오프라인 대기열 저장 + V-ZON 복사 완료!' : '현장보고 완료 처리 + V-ZON 복사 완료!');
      setTimeout(() => onClose(), 450);
    } catch (err: any) {
      alert(`저장 오류: ${err?.message || '다시 시도해 주세요.'}`);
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
      <div className="card" style={{ width: '100%', maxWidth: 460, maxHeight: '92vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ position: 'sticky', top: -12, zIndex: 25, background: '#fff', margin: '-12px -12px 0 -12px', padding: '12px 12px 10px 12px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14 }}>{isEditing ? '✏️ 현장 보고 수정' : '📋 현장 보고 & 카톡 전송'}</strong>
            <span style={{ fontSize: 11, color: '#6b7280' }}>{visitDate}</span>
            {isEditing && (
              <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 6px', borderRadius: 999, background: '#dbeafe', color: '#1d4ed8' }}>
                수정 모드
              </span>
            )}
          </div>
          <button type="button" className="btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        {/* 1. 업무 유형 (지도·달력·현장보고 통일 7종) */}
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {TASK_KINDS.map((k) => {
            const st = getWorkTagStyle(k);
            const active = taskKind === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => handleKindChange(k)}
                style={{
                  fontSize: 11,
                  padding: '5px 9px',
                  borderRadius: 999,
                  fontWeight: 700,
                  background: active ? st.color : st.bg,
                  color: active ? '#fff' : st.color,
                  border: `1px solid ${active ? st.color : st.border}`
                }}
              >
                {k}
              </button>
            );
          })}
        </div>

        {/* 네이버/토스 설치 하위 선택 */}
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
        {isInOutOrSerial ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, padding: 8, borderRadius: 9, background: '#f9fafb', border: '1px solid #e5e7eb' }}>
            {taskKind === '입고/출고' && (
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
            )}

            {/* 장비 다중 선택 칩 + 직접 입력 */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ fontSize: 10.5, fontWeight: 700, color: '#4b5563' }}>장비 선택 (복수 선택 가능)</span>
              <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                {SERIAL_EQUIPS.map((eq) => {
                  const on = selectedEquips.includes(eq);
                  return (
                    <button
                      key={eq}
                      type="button"
                      onClick={() => toggleEquip(eq)}
                      style={{
                        fontSize: 10.5,
                        padding: '3px 7px',
                        borderRadius: 7,
                        fontWeight: 700,
                        background: on ? 'var(--accent)' : '#fff',
                        color: on ? '#fff' : '#374151',
                        border: `1px solid ${on ? 'var(--accent)' : '#d1d5db'}`
                      }}
                    >
                      {on ? '✓ ' : ''}{eq}
                    </button>
                  );
                })}
              </div>
              <input
                value={customEquip}
                onChange={(e) => setCustomEquip(e.target.value)}
                placeholder="기타 장비 직접 입력 (선택, 예: 영수증프린터 2대)"
                style={{ fontSize: 11, background: '#fff', padding: '5px 7px' }}
              />
            </div>

            {/* 모델명 - 시리얼/제품번호 입력 + 다중 장비 추가 */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.3fr auto', gap: 4, alignItems: 'center' }}>
              <input
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
                placeholder="모델명 (예: TS-201)"
                style={{ fontSize: 11.5, background: '#fff' }}
              />
              <input
                value={serialNo}
                onChange={(e) => setSerialNo(e.target.value)}
                placeholder="시리얼 / 제품번호"
                style={{ fontSize: 11.5, background: '#fff' }}
              />
              <button
                type="button"
                onClick={addCurrentSerialEntry}
                title="이 장비를 목록에 추가하고 다음 장비 입력"
                style={{ padding: '6px 8px', borderRadius: 7, background: 'var(--accent-soft)', color: 'var(--accent)', border: '1px solid var(--accent-border)', fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 2, whiteSpace: 'nowrap' }}
              >
                <Plus size={12} /> 추가
              </button>
            </div>

            {serialEntries.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                {serialEntries.map((ent, idx) => (
                  <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 7px', borderRadius: 6, background: '#fff', border: '1px solid #e5e7eb', fontSize: 11 }}>
                    <span>
                      <strong>{ent.equip}</strong>: {formatModelSerial(ent.model, ent.serial)}
                    </span>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => setSerialEntries((prev) => prev.filter((_, i) => i !== idx))}
                      style={{ padding: 2 }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <input
              value={specialNote}
              onChange={(e) => setSpecialNote(e.target.value)}
              placeholder="특이사항 / 메모 (선택)"
              style={{ fontSize: 12, background: '#fff' }}
            />
          </div>
        ) : (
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
              placeholder={taskKind === '폐업회수' ? '회수 사유 / 장비 내역 (선택)' : '증상 (예: 포스 전원 불량, 영수증 미출력)'}
              style={{ fontSize: 12, background: '#fff' }}
            />
            <textarea
              rows={2}
              value={actionTaken}
              onChange={(e) => setActionTaken(e.target.value)}
              placeholder={
                taskKind === '네이버/토스 설치'
                  ? `조치내용 (비우면 '${installLabel} 설치 완료' 자동 입력)`
                  : taskKind === '폐업회수'
                  ? "조치내용 (비우면 '폐업 장비 회수 완료' 자동 입력)"
                  : '조치내용 (예: 어댑터 교체 후 정상 확인)'
              }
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

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: 5 }}>
              <input
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
                placeholder="모델명 (선택)"
                style={{ fontSize: 11, background: '#fff' }}
              />
              <input
                value={serialNo}
                onChange={(e) => setSerialNo(e.target.value)}
                placeholder="시리얼 / 제품번호 (선택)"
                style={{ fontSize: 11, background: '#fff' }}
              />
            </div>
            <input
              value={specialNote}
              onChange={(e) => setSpecialNote(e.target.value)}
              placeholder="특이사항 (비워도 '특이사항 :' 항목 포함 복사)"
              style={{ fontSize: 11, background: '#fff' }}
            />
          </div>
        )}

        {/* OCR 분석 결과 선택 칩 (개수 제한 없이 전체 표시: 시리얼/제품번호/바코드/모델명) */}
        {(ocrStatus || ocrCandidates.length > 0 || ocrRawText) && (
          <div style={{ padding: 8, borderRadius: 9, background: '#eff6ff', border: '1px solid #bfdbfe', display: 'flex', flexDirection: 'column', gap: 5 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#1d4ed8', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                <ScanText size={13} /> {ocrStatus || `${ocrEngine === 'ai' ? 'AI 정밀 OCR' : '로컬 OCR'} (${ocrCandidates.length}개) — 클릭 선택`}
              </span>
              <div style={{ display: 'flex', gap: 4 }}>
                {ocrRawText && (
                  <button type="button" className="btn-ghost" onClick={() => setShowOcrRaw((v) => !v)} style={{ fontSize: 10, padding: '1px 5px', color: '#1d4ed8' }}>
                    {showOcrRaw ? '원문 닫기' : '원문 보기'}
                  </button>
                )}
                {ocrCandidates.length > 0 && !ocrStatus && (
                  <button type="button" className="btn-ghost" onClick={() => { setOcrCandidates([]); setOcrRawText(''); }} style={{ fontSize: 10, padding: '1px 5px' }}>지우기</button>
                )}
              </div>
            </div>
            {ocrCandidates.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {ocrCandidates.map((c, idx) => {
                  const isModel = c.kind === '모델명' || c.kind === '제품명';
                  const selected = isModel ? modelName === c.value : serialNo.includes(c.value);
                  const isProd = c.kind === '제품번호';
                  return (
                    <button
                      key={`${c.kind}-${c.value}-${idx}`}
                      type="button"
                      onClick={() => handleOcrChipClick(c)}
                      style={{
                        fontSize: 10.5,
                        padding: '3px 7px',
                        borderRadius: 999,
                        fontWeight: 700,
                        background: selected ? (isModel ? '#047857' : '#1d4ed8') : (isProd ? '#fef3c7' : '#fff'),
                        color: selected ? '#fff' : (isProd ? '#92400e' : isModel ? '#065f46' : '#1e3a8a'),
                        border: `1px solid ${selected ? (isModel ? '#047857' : '#1d4ed8') : (isProd ? '#fcd34d' : '#93c5fd')}`
                      }}
                    >
                      {selected ? '✓ ' : ''}[{c.kind}] {c.value}
                    </button>
                  );
                })}
              </div>
            )}
            {showOcrRaw && ocrRawText && (
              <pre style={{ margin: 0, padding: 6, borderRadius: 6, background: '#fff', fontSize: 10, color: '#374151', whiteSpace: 'pre-wrap', maxHeight: 110, overflowY: 'auto', border: '1px solid #dbeafe' }}>
                {ocrRawText}
              </pre>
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
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 10, color: '#4b5563' }}>
              💡 사진 복사 후 <strong>Ctrl+V</strong> 또는 붙여넣기 버튼으로 [{activeSlot}] 슬롯에 바로 등록
            </span>
            <button
              type="button"
              disabled={uploading}
              onClick={handlePastePhotoButton}
              style={{ fontSize: 10.5, padding: '3px 8px', borderRadius: 7, background: '#fff', color: 'var(--accent)', border: '1px solid var(--accent-border)', fontWeight: 700 }}
            >
              📋 사진 붙여넣기
            </button>
          </div>
          <input ref={fileInputRef} type="file" accept="image/*" multiple onChange={handleFilesPicked} style={{ display: 'none' }} />

          {photos.length > 0 && (
            <PhotoStrip
              photos={photos}
              onRemove={(idx) => {
                const targetUrl = photos[idx]?.url;
                setPhotos((prev) => prev.filter((_, i) => i !== idx));
                if (targetUrl) {
                  setLocalFileMap((prev) => {
                    const next = { ...prev };
                    delete next[targetUrl];
                    return next;
                  });
                }
              }}
            />
          )}
        </div>

        {/* 5. 미리보기 (V-ZON / 카톡) */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: 4 }}>
          <div style={{ padding: 7, borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', fontSize: 11, color: '#334155', whiteSpace: 'pre-wrap', lineHeight: 1.4 }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: '#64748b', marginBottom: 2 }}>V-ZON 보고서 미리보기</div>
            {buildVzonReportText()}
          </div>
          <div style={{ padding: '5px 7px', borderRadius: 8, background: '#fefce8', border: '1px solid #fde047', fontSize: 11, color: '#713f12', fontWeight: 600, whiteSpace: 'pre-wrap' }}>
            💬 카톡 전송/답글: {kakaoReplyText}
          </div>
        </div>

        {toast && (
          <div style={{ fontSize: 11, fontWeight: 700, color: '#047857', background: '#ecfdf5', padding: '6px 9px', borderRadius: 8, border: '1px solid #a7f3d0' }}>
            {toast}
          </div>
        )}

        {/* 6. 원클릭 액션 버튼들 */}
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
            <Check size={13} /> {saving ? '저장 중...' : isEditing ? '수정 저장 + V-ZON 복사' : '완료 저장 + V-ZON 복사'}
          </button>
        </div>
      </div>
    </div>
  );
}
