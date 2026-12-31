import { useEffect, useRef, useState } from 'react';
import { Building2, Camera, ClipboardList, Download, MapPin, MessageSquare, Navigation, Pencil, Phone, RefreshCw, Trash2, Upload } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { fetchAllRows } from '../lib/fetchAll';
import { pushTrashItem } from '../lib/trashStack';
import { PhotoItem, uploadCompressedPhoto } from '../lib/imageUpload';
import { loadReadCache, saveReadCache, safeInsert } from '../lib/offlineQueue';
import { PhotoStrip } from './PhotoStrip';
import { SmsModal } from './SmsModal';
import { FieldReportModal } from './FieldReportModal';
import { EquipmentItem, fetchEquipmentsCached } from '../lib/equipmentMatch';
import { EquipmentPreviewBar } from './EquipmentPreviewBar';

type Company = {
  id: string;
  name: string;
  vzon_id: string;
  biz_no: string;
  owner_name: string;
  van: string;
  merchant_count: number;
  tid_count: number;
  biz_type: string;
  corp_name: string;
  corp_no: string;
  biz_category: string;
  biz_item: string;
  biz_status: string;
  tax_type: string;
  open_date: string;
  close_date: string;
  address: string;
  tel: string;
  mobile: string;
  memo: string;
  photos?: PhotoItem[];
  lat?: number | null;
  lng?: number | null;
  is_precise?: boolean | null;
  installed_equipments?: { name: string; category?: string; qty?: number; old?: boolean; contract?: string }[];
  support_history?: { date?: string; orderNo?: string; type?: string; status?: string; regUser?: string; charger?: string; summary?: string }[];
};

const EMPTY_FORM = {
  name: '',
  vzon_id: '',
  biz_no: '',
  owner_name: '',
  van: '',
  merchant_count: 1,
  tid_count: 1,
  biz_type: '개인',
  corp_name: '',
  corp_no: '',
  biz_category: '',
  biz_item: '',
  biz_status: '계속사업자',
  tax_type: '',
  open_date: '',
  close_date: '',
  address: '',
  tel: '',
  mobile: '',
  memo: '',
  photos: [] as PhotoItem[]
};

const PHOTO_LABELS = ['사업자등록증', '명함', '간판', '기타'];
const VAN_LIST = ['NICE', 'KICC', 'KPN', 'KIS', 'KFTC'];
const SELECT_COLS =
  'id, name, vzon_id, biz_no, owner_name, van, merchant_count, tid_count, biz_type, corp_name, corp_no, biz_category, biz_item, biz_status, tax_type, open_date, close_date, address, tel, mobile, memo, photos, lat, lng, is_precise, installed_equipments, support_history';

function vanBadgeStyle(van: string) {
  const v = (van || '').toUpperCase();
  if (v === 'NICE') return { background: '#dbeafe', color: '#1d4ed8' };
  if (v === 'KICC') return { background: '#f3e8ff', color: '#7e22ce' };
  if (v === 'KPN') return { background: '#ccfbf1', color: '#0f766e' };
  if (v === 'KIS') return { background: '#ffedd5', color: '#c2410c' };
  if (v === 'KFTC') return { background: '#dcfce7', color: '#15803d' };
  return { background: '#f3f4f6', color: '#374151' };
}

function cleanPhone(raw: string) {
  return raw.replace(/[^0-9+]/g, '');
}

function pickField(row: Record<string, unknown>, keys: string[]): string {
  for (const k of Object.keys(row)) {
    const norm = k.replace(/\s+/g, '').toLowerCase();
    if (keys.some((target) => norm === target)) {
      const val = row[k];
      if (val !== undefined && val !== null) return String(val).trim();
    }
  }
  for (const k of Object.keys(row)) {
    const norm = k.replace(/\s+/g, '').toLowerCase();
    if (keys.some((target) => norm.includes(target))) {
      const val = row[k];
      if (val !== undefined && val !== null) return String(val).trim();
    }
  }
  return '';
}

function parseDelimitedText(text: string): Record<string, string>[] {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n').filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const delimiter = lines[0].includes('\t') ? '\t' : ',';

  const splitLine = (line: string) => {
    if (delimiter === '\t') return line.split('\t').map((s) => s.trim().replace(/^"|"$/g, ''));
    const out: string[] = [];
    let cur = '';
    let inQ = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') { inQ = !inQ; continue; }
      if (ch === ',' && !inQ) { out.push(cur.trim()); cur = ''; }
      else cur += ch;
    }
    out.push(cur.trim());
    return out;
  };

  const headers = splitLine(lines[0]);
  const rows: Record<string, string>[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cols = splitLine(lines[i]);
    const obj: Record<string, string> = {};
    headers.forEach((h, idx) => {
      if (h) obj[h] = cols[idx] ?? '';
    });
    rows.push(obj);
  }
  return rows;
}

function cleanStatus(raw: string): string {
  const s = raw.trim();
  if (s === '계속사업자' || s === '폐업자' || s === '휴업자') return s;
  return '';
}

const decodeHtmlText = (v?: string) =>
  String(v || '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ');

export function CompanyTab(props: { onOpenDay?: (date: string) => void; staleDays?: number; focusCompany?: { id?: string; name?: string; bizNo?: string; ts: number } | null }) {
  const [companies, setCompanies] = useState<Company[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [expandedSections, setExpandedSections] = useState<Record<string, { equip?: boolean; history?: boolean; detail?: boolean }>>({});
  const toggleSection = (companyId: string, key: 'equip' | 'history' | 'detail') => {
    setExpandedSections((prev) => ({
      ...prev,
      [companyId]: { ...(prev[companyId] || {}), [key]: !prev[companyId]?.[key] }
    }));
  };
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [photoTag, setPhotoTag] = useState('사업자등록증');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [search, setSearch] = useState('');
  const [vanFilter, setVanFilter] = useState<string>('ALL');
  const [hideClosed, setHideClosed] = useState<boolean>(false);
  const [uploadMsg, setUploadMsg] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(60);
  const [smsTarget, setSmsTarget] = useState<{ name: string; phone: string } | null>(null);
  const [reportTarget, setReportTarget] = useState<{ id: string; name: string } | null>(null);
  const [equipments, setEquipments] = useState<EquipmentItem[]>([]);
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const editFormRef = useRef<HTMLFormElement | null>(null);
  const lastFocusTsRef = useRef<number>(0);

  const loadAll = async () => {
    try {
      if (!navigator.onLine) throw new Error('offline');
      const cData = await fetchAllRows<Company>('companies', SELECT_COLS, 'name', true);
      saveReadCache('companies_full', cData);
      setCompanies(cData);
    } catch {
      setCompanies(await loadReadCache<Company[]>('companies_full', []));
    }
  };

  const loadEquipments = async () => {
    setEquipments(await fetchEquipmentsCached());
  };

  useEffect(() => {
    loadAll();
    loadEquipments();
    const ch = supabase
      .channel('realtime-companies-v60')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'companies' }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'equipments' }, loadEquipments)
      .subscribe();
    const onRestored = () => loadAll();
    window.addEventListener('sidenote:restored', onRestored);
    return () => {
      window.removeEventListener('sidenote:restored', onRestored);
      supabase.removeChannel(ch);
    };
  }, []);

  const handleVzonJsonRef = useRef<((text: string) => Promise<void>) | null>(null);
  useEffect(() => {
    const api = (window as any).electronAPI;
    if (!api?.onVzonSyncData) return;
    const unsub = api.onVzonSyncData((payload: any) => {
      if (payload && handleVzonJsonRef.current) {
        handleVzonJsonRef.current(JSON.stringify(payload));
      }
    });
    return () => { unsub?.(); };
  }, []);

  const openVzonOneClickSync = async () => {
    const api = (window as any).electronAPI;
    if (!api?.openVzonSync) {
      setUploadMsg('💡 V-ZON 원클릭 동기화는 PC 독(SideNote 앱)에서 바로 실행됩니다. 웹에서는 우측 [CSV/엑셀/JSON] 업로드를 이용해 주세요.');
      setTimeout(() => setUploadMsg(''), 5500);
      return;
    }
    const hasFullKoreanAddr = (s?: string) => {
      const a = (s || '').trim();
      return a.length >= 10 && /^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|충청|전북|전남|전라|경북|경남|경상|제주)/.test(a);
    };
    const incomplete = companies.filter(
      (c) => !hasFullKoreanAddr(c.address) || !(c.owner_name || '').trim() || (!(c.tel || '').trim() && !(c.mobile || '').trim()) || !(c.van || '').trim()
    );
    const bizToName: Record<string, string> = {};
    const idToName: Record<string, string> = {};
    for (const c of companies) {
      const b = (c.biz_no || '').replace(/[^0-9]/g, '');
      const v = (c.vzon_id || '').trim();
      const nm = (c.name || '').trim();
      if (b && nm && !bizToName[b]) bizToName[b] = nm;
      if (v && nm && !idToName[v]) idToName[v] = nm;
    }
    const existingKeys = {
      bizNos: companies.map((c) => (c.biz_no || '').replace(/[^0-9]/g, '')).filter(Boolean),
      vzonIds: companies.map((c) => (c.vzon_id || '').trim()).filter(Boolean),
      names: companies.map((c) => (c.name || '').trim().toLowerCase()).filter(Boolean),
      incompleteBizNos: incomplete.map((c) => (c.biz_no || '').replace(/[^0-9]/g, '')).filter(Boolean),
      incompleteVzonIds: incomplete.map((c) => (c.vzon_id || '').trim()).filter(Boolean),
      incompleteNames: incomplete.map((c) => (c.name || '').trim().toLowerCase()).filter(Boolean),
      bizToName,
      idToName
    };
    await api.openVzonSync({ existingKeys });
  };

  const downloadTemplate = async () => {
    const XLSX = await import('xlsx');
    const sampleRows = [
      {
        사업자ID: '100001',
        사업자번호: '123-45-67890',
        가맹점명: '(예시) 하람아이앤씨',
        법인명: '',
        사업자구분: '개인',
        법인번호: '',
        VAN사: 'NICE',
        가맹점수: 1,
        TID수: 2,
        대표자명: '홍길동',
        대표자연락처: '010-1234-5678',
        업태: '도소매업',
        종목: '전자상거래',
        개업일자: '2024-01-01',
        도로명주소: '경기도 파주시 예시로 123',
        상세주소: '1층',
        사업자상태: '계속사업자',
        과세유형: '부가가치세 일반과세자',
        폐업일자: '',
        기타정보: '예시 행은 삭제 후 입력'
      }
    ];
    const ws = XLSX.utils.json_to_sheet(sampleRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '가맹점목록');
    XLSX.writeFile(wb, 'SideNote_가맹점상세양식.xlsx');
  };

  const handleJsonCoordSync = async (text: string) => {
    const parsed = JSON.parse(text);
    const arr: Record<string, any>[] = Array.isArray(parsed)
      ? parsed
      : parsed.merchants || parsed.data || parsed.items || [];
    if (arr.length === 0) {
      setUploadMsg('JSON 파일에 가맹점 데이터가 없습니다.');
      return;
    }

    const byBiz = new Map<string, Company[]>();
    const byVzon = new Map<string, Company[]>();
    const byName = new Map<string, Company[]>();
    for (const c of companies) {
      const b = (c.biz_no || '').replace(/[^0-9]/g, '');
      const v = (c.vzon_id || '').trim();
      const n = c.name.trim().toLowerCase();
      if (b) byBiz.set(b, [...(byBiz.get(b) || []), c]);
      if (v) byVzon.set(v, [...(byVzon.get(v) || []), c]);
      if (n) byName.set(n, [...(byName.get(n) || []), c]);
    }

    const isSupportHistoryOnly =
      parsed?.type === 'vzon_support_history_full' ||
      parsed?.type === 'vzon_support_history' ||
      arr.some((x) => Array.isArray(x.history));

    if (isSupportHistoryOnly) {
      const fmtType = (t: unknown) => {
        const u = String(t || '').trim().toUpperCase();
        if (u === 'REQUEST') return '요청';
        if (u === 'WORKEFFORT') return '방문';
        return String(t || '').trim();
      };
      const fmtStatus = (s: unknown) => {
        const u = String(s || '').trim().toUpperCase();
        if (u === 'COMPLETED' || u === 'WEFF_STATUS_COMPLETED') return '완료';
        if (u === 'ASSIGNED') return '배정';
        if (u === 'ACCEPTED') return '수임';
        return String(s || '').trim();
      };

      const updates = new Map<string, Record<string, unknown>>();
      for (const m of arr) {
        const rawHist = Array.isArray(m.history) ? m.history : Array.isArray(m.supportHistory) ? m.supportHistory : [];
        if (rawHist.length === 0) continue;
        const cleanedHist: Record<string, string>[] = [];
        for (const h of rawHist) {
          const sum = String(h.summary || '').trim();
          const ono = String(h.orderNo || '').trim();
          const isStub = !sum || (ono && sum === ono) || /^(REQ|WFF|IST|SOR)-[0-9]+$/i.test(sum);
          if (isStub) continue; // 접수번호만 있는 빈 이력은 저장하지 않음
          const item: Record<string, string> = { date: String(h.date || '').trim() };
          if (ono) item.orderNo = ono;
          const tp = fmtType(h.type);
          if (tp) item.type = tp;
          const st = fmtStatus(h.status);
          if (st) item.status = st;
          const ch = String(h.charger || '').trim();
          if (ch) item.charger = ch;
          item.summary = sum;
          cleanedHist.push(item);
        }
        if (cleanedHist.length === 0) continue;

        const b = String(m.bizNo || m.biz_no || '').replace(/[^0-9]/g, '');
        const v = String(m.bizId || m.vzon_id || '').trim();
        const n = String(m.name || '').trim().toLowerCase();
        const targets =
          (b && byBiz.get(b)) ||
          (v && byVzon.get(v)) ||
          (n && byName.get(n)) ||
          [];
        for (const t of targets) {
          updates.set(t.id, { support_history: cleanedHist });
        }
      }

      const list = Array.from(updates.entries());
      if (list.length === 0) {
        setUploadMsg('일치하는 가맹점을 찾지 못했습니다.');
        return;
      }
      const BATCH = 25;
      for (let i = 0; i < list.length; i += BATCH) {
        setUploadMsg(`지원이력 동기화 중... (${Math.min(i + BATCH, list.length)}/${list.length})`);
        const resList = await Promise.all(
          list.slice(i, i + BATCH).map(([id, data]) => supabase.from('companies').update(data).eq('id', id))
        );
        const err = resList.find((r) => r.error)?.error;
        if (err) {
          setUploadMsg(`지원이력 저장 오류: ${err.message}`);
          return;
        }
      }
      setUploadMsg(`✅ V-ZON 지원이력 동기화 완료! ${list.length}곳 반영`);
      await loadAll();
      setTimeout(() => setUploadMsg(''), 6000);
      return;
    }

    const isVzonFullSync = parsed?.type === 'vzon_full_sync' || arr.some((x) => Array.isArray(x.installedEquipments) || Array.isArray(x.supportHistory));
    if (isVzonFullSync) {
      const updates = new Map<string, Record<string, unknown>>();
      const newInserts: Record<string, unknown>[] = [];
      const seenNew = new Set<string>();
      for (const m of arr) {
        const b = String(m.bizNo || m.biz_no || '').replace(/[^0-9]/g, '');
        const v = String(m.bizId || m.vzon_id || m.mrchPartyId || '').trim();
        const rawName = String(m.name || '').trim();
        const n = rawName.toLowerCase();
        const targets =
          (b && byBiz.get(b)) ||
          (v && byVzon.get(v)) ||
          (n && byName.get(n)) ||
          [];
        if (targets.length > 0) {
          for (const t of targets) {
            const patch: Record<string, unknown> = {};
            const hasEquip = Array.isArray(m.installedEquipments) && m.installedEquipments.length > 0;
            const hasHist = Array.isArray(m.supportHistory) && m.supportHistory.length > 0;
            if (hasEquip || (m.equipOk !== false && (!t.installed_equipments || t.installed_equipments.length === 0))) {
              patch.installed_equipments = Array.isArray(m.installedEquipments) ? m.installedEquipments : [];
            }
            if (hasHist || (m.histOk !== false && (!t.support_history || t.support_history.length === 0))) {
              patch.support_history = Array.isArray(m.supportHistory) ? m.supportHistory : [];
            }
            if (!t.vzon_id && v) patch.vzon_id = v;
            // V-ZON 상호명 변경 반영 ((N)(T) 접두어 추가 등)
            if (rawName && rawName !== String(t.name || '').trim()) {
              patch.name = rawName;
            }
            if (m.ownerName && (!t.owner_name || !String(t.owner_name).trim())) {
              patch.owner_name = String(m.ownerName).trim();
            }
            const nextAddr = String(m.address || '').trim();
            const curAddr = String(t.address || '').trim();
            const curIsFull = curAddr.length >= 10 && /^(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|충청|전북|전남|전라|경북|경남|경상|제주)/.test(curAddr);
            if (nextAddr && (!curIsFull || nextAddr.length > curAddr.length + 3)) {
              patch.address = nextAddr;
            }
            if (m.tel && !String(t.tel || '').trim()) patch.tel = String(m.tel).trim();
            if (m.mobile && !String(t.mobile || '').trim()) patch.mobile = String(m.mobile).trim();
            if (m.van && !String(t.van || '').trim()) patch.van = String(m.van).trim();
            if (m.bizCategory && !String(t.biz_category || '').trim()) patch.biz_category = String(m.bizCategory).trim();
            if (m.bizItem && !String(t.biz_item || '').trim()) patch.biz_item = String(m.bizItem).trim();
            if (m.openDate && !String(t.open_date || '').trim()) patch.open_date = String(m.openDate).trim();
            if (Object.keys(patch).length > 0) updates.set(t.id, patch);
          }
        } else if (rawName) {
          const dedupKey = v || b || n;
          if (!seenNew.has(dedupKey)) {
            seenNew.add(dedupKey);
            newInserts.push({
              name: rawName,
              vzon_id: v,
              biz_no: b,
              owner_name: String(m.ownerName || '').trim(),
              van: String(m.van || '').trim(),
              address: String(m.address || '').trim(),
              tel: String(m.tel || '').trim(),
              mobile: String(m.mobile || '').trim(),
              biz_category: String(m.bizCategory || '').trim(),
              biz_item: String(m.bizItem || '').trim(),
              biz_status: String(m.bizStatus || '계속사업자').trim() || '계속사업자',
              open_date: String(m.openDate || '').trim(),
              installed_equipments: Array.isArray(m.installedEquipments) ? m.installedEquipments : [],
              support_history: Array.isArray(m.supportHistory) ? m.supportHistory : []
            });
          }
        }
      }
      const list = Array.from(updates.entries());
      if (list.length === 0 && newInserts.length === 0) {
        setUploadMsg('반영할 가맹점 데이터가 없습니다.');
        return;
      }
      const geoTargets = newInserts.filter((r) => String(r.address || '').trim()).slice(0, 40);
      for (let gi = 0; gi < geoTargets.length; gi++) {
        setUploadMsg(`📍 신규 업체 지도 좌표 변환 중... (${gi + 1}/${geoTargets.length})`);
        const geo = await geocodeAddressForCompany(String(geoTargets[gi].address || ''), String(geoTargets[gi].name || ''));
        if (geo) {
          geoTargets[gi].lat = geo.lat;
          geoTargets[gi].lng = geo.lng;
          geoTargets[gi].is_precise = geo.is_precise;
        }
      }
      const companyById = new Map(companies.map((c) => [c.id, c]));
      const updateGeoTargets = list
        .filter(([id, data]) => {
          const orig = companyById.get(id);
          const addr = String(data.address || orig?.address || '').trim();
          return Boolean(addr) && (orig?.lat == null || Boolean(data.address));
        })
        .slice(0, 40);
      for (let ui = 0; ui < updateGeoTargets.length; ui++) {
        const [id, data] = updateGeoTargets[ui];
        const orig = companyById.get(id);
        const addr = String(data.address || orig?.address || '').trim();
        const nm = String(orig?.name || '').trim();
        setUploadMsg(`📍 보완 업체 지도 좌표 변환 중... (${ui + 1}/${updateGeoTargets.length})`);
        const geo = await geocodeAddressForCompany(addr, nm);
        if (geo) {
          data.lat = geo.lat;
          data.lng = geo.lng;
          data.is_precise = geo.is_precise;
        }
      }
      const BATCH = 25;
      for (let i = 0; i < newInserts.length; i += BATCH) {
        setUploadMsg(`신규 가맹점 등록 중... (${Math.min(i + BATCH, newInserts.length)}/${newInserts.length})`);
        const { error } = await supabase.from('companies').insert(newInserts.slice(i, i + BATCH));
        if (error) {
          setUploadMsg(`신규 등록 오류: ${error.message}`);
          return;
        }
      }
      for (let i = 0; i < list.length; i += BATCH) {
        setUploadMsg(`기존 가맹점 장비·이력 업데이트 중... (${Math.min(i + BATCH, list.length)}/${list.length})`);
        const resList = await Promise.all(
          list.slice(i, i + BATCH).map(([id, data]) => supabase.from('companies').update(data).eq('id', id))
        );
        const err = resList.find((r) => r.error)?.error;
        if (err) {
          setUploadMsg(`동기화 오류: ${err.message} (SQL 업그레이드 v13 실행 여부를 확인하세요)`);
          return;
        }
      }
      setUploadMsg(`✅ V-ZON 동기화 완료! 신규 ${newInserts.length}곳 추가 · 기존 ${list.length}곳 업데이트`);
      await loadAll();
      setTimeout(() => setUploadMsg(''), 6000);
      return;
    }

    const updates = new Map<string, Record<string, unknown>>();
    for (const m of arr) {
      const lat = Number(m.lat);
      const lng = Number(m.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

      const b = String(m.bizNo || m.biz_no || '').replace(/[^0-9]/g, '');
      const v = String(m.bizId || m.vzon_id || '').trim();
      const n = String(m.name || '').trim().toLowerCase();
      const targets =
        (b && byBiz.get(b)) ||
        (v && byVzon.get(v)) ||
        (n && byName.get(n)) ||
        [];

      for (const t of targets) {
        updates.set(t.id, {
          lat,
          lng,
          is_precise: Boolean(m.isPrecise ?? m.is_precise ?? true),
          sido: String(m.sido || ''),
          road_addr: String(m.roadAddr || m.road_addr || ''),
          jibun_addr: String(m.jibunAddr || m.jibun_addr || ''),
          detail_addr: String(m.detailAddr || m.detail_addr || '')
        });
      }
    }

    const list = Array.from(updates.entries());
    if (list.length === 0) {
      setUploadMsg('일치하는 가맹점을 찾지 못했습니다. 먼저 V-ZON CSV/엑셀을 올려주세요.');
      return;
    }

    const BATCH = 25;
    for (let i = 0; i < list.length; i += BATCH) {
      setUploadMsg(`지도 좌표 동기화 중... (${Math.min(i + BATCH, list.length)}/${list.length})`);
      const resList = await Promise.all(
        list.slice(i, i + BATCH).map(([id, data]) => supabase.from('companies').update(data).eq('id', id))
      );
      const err = resList.find((r) => r.error)?.error;
      if (err) {
        setUploadMsg(`좌표 저장 오류: ${err.message} (SQL 업그레이드 v11 실행 여부를 확인하세요)`);
        return;
      }
    }

    setUploadMsg(`지도 좌표 동기화 완료! ${list.length}곳 좌표 반영`);
    await loadAll();
    setTimeout(() => setUploadMsg(''), 5000);
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadMsg('파일 분석 중...');
    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.json')) {
        const text = await file.text();
        await handleJsonCoordSync(text);
        return;
      }

      const buf = await file.arrayBuffer();
      let rows: Record<string, unknown>[] = [];

      if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) {
        let decoded = '';
        try {
          decoded = new TextDecoder('utf-8', { fatal: true }).decode(buf);
        } catch {
          decoded = new TextDecoder('euc-kr').decode(buf);
        }
        rows = parseDelimitedText(decoded);
      } else {
        const XLSX = await import('xlsx');
        const wb = XLSX.read(buf, { type: 'array' });
        rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[0]], { defval: '' });
      }

      if (rows.length === 0) {
        setUploadMsg('파일에 데이터가 없습니다.');
        return;
      }

      const byExact = new Map<string, Company>();
      const byBizOrName = new Map<string, Company>();
      for (const c of companies) {
        const b = (c.biz_no || '').replace(/[^0-9]/g, '');
        const n = c.name.trim().toLowerCase();
        const v = (c.van || '').trim().toUpperCase();
        if (b && v) byExact.set(`${b}_${v}`, c);
        byExact.set(`${n}_${v}`, c);
        if (!v) {
          if (b) byBizOrName.set(b, c);
          byBizOrName.set(n, c);
        }
      }

      const toInsert: Record<string, unknown>[] = [];
      const toUpdate: { id: string; data: Record<string, unknown> }[] = [];
      const seenNew = new Set<string>();

      for (const r of rows) {
        const name = pickField(r, ['가맹점명', '상호명', '상호', '업체명', '거래처명', 'name']);
        if (!name || name.startsWith('(예시)')) continue;

        const bizNo = pickField(r, ['사업자번호', '사업자등록번호', 'biz_no']);
        const van = pickField(r, ['van사', 'van', '밴사']).toUpperCase();
        const road = pickField(r, ['도로명주소', '주소', '소재지', 'address']);
        const jibun = pickField(r, ['지번주소']);
        const detail = pickField(r, ['상세주소']);
        const fullAddr = [road || jibun, detail].filter(Boolean).join(' ').trim();
        const rawContact = pickField(r, ['대표자연락처', '핸드폰번호', '휴대폰번호', '휴대폰']);
        const rawTel = pickField(r, ['대표번호', '전화번호', 'tel']);
        const isMobile = rawContact.replace(/[^0-9]/g, '').startsWith('01');

        const payload: Record<string, unknown> = {
          name,
          vzon_id: pickField(r, ['사업자id', 'vzon_id']),
          biz_no: bizNo,
          owner_name: pickField(r, ['대표자명', '사업자명', '대표자']),
          van,
          merchant_count: Math.max(1, parseInt(pickField(r, ['가맹점수']), 10) || 1),
          tid_count: Math.max(1, parseInt(pickField(r, ['tid수', '단말기수']), 10) || 1),
          biz_type: pickField(r, ['사업자구분']),
          corp_name: pickField(r, ['법인명']),
          corp_no: pickField(r, ['법인번호']),
          biz_category: pickField(r, ['업태']),
          biz_item: pickField(r, ['종목']),
          biz_status: cleanStatus(pickField(r, ['사업자상태'])),
          tax_type: pickField(r, ['과세유형']),
          open_date: pickField(r, ['개업일자']),
          close_date: pickField(r, ['폐업일자']),
          address: fullAddr,
          tel: rawTel || (!isMobile ? rawContact : ''),
          mobile: isMobile ? rawContact : pickField(r, ['핸드폰번호', '휴대폰번호']),
          memo: pickField(r, ['기타정보', '비고', '메모'])
        };

        const bKey = bizNo.replace(/[^0-9]/g, '');
        const nKey = name.toLowerCase();
        const match =
          (bKey && van ? byExact.get(`${bKey}_${van}`) : undefined) ||
          byExact.get(`${nKey}_${van}`) ||
          (bKey ? byBizOrName.get(bKey) : undefined) ||
          byBizOrName.get(nKey);

        if (match) {
          toUpdate.push({ id: match.id, data: payload });
          byBizOrName.delete(bKey);
          byBizOrName.delete(nKey);
        } else {
          const dedupKey = `${bKey || nKey}_${van}`;
          if (seenNew.has(dedupKey)) continue;
          seenNew.add(dedupKey);
          toInsert.push(payload);
        }
      }

      const CHUNK = 500;
      for (let i = 0; i < toInsert.length; i += CHUNK) {
        setUploadMsg(`신규 등록 중... (${Math.min(i + CHUNK, toInsert.length)}/${toInsert.length})`);
        const { error } = await supabase.from('companies').insert(toInsert.slice(i, i + CHUNK));
        if (error) { setUploadMsg(`오류: ${error.message}`); return; }
      }

      const BATCH = 20;
      for (let i = 0; i < toUpdate.length; i += BATCH) {
        setUploadMsg(`기존 가맹점 업데이트 중... (${Math.min(i + BATCH, toUpdate.length)}/${toUpdate.length})`);
        await Promise.all(
          toUpdate.slice(i, i + BATCH).map((u) => supabase.from('companies').update(u.data).eq('id', u.id))
        );
      }

      setUploadMsg(`완료! 신규 ${toInsert.length}건 추가 · 기존 ${toUpdate.length}건 업데이트`);
      await loadAll();
      setTimeout(() => setUploadMsg(''), 5000);
    } catch (err: any) {
      setUploadMsg(`파일 처리 오류: ${err?.message || '양식을 확인해 주세요.'}`);
    }
  };

  const handleCompanyPhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setUploadingPhoto(true);
    try {
      const added: PhotoItem[] = [];
      for (const f of files) added.push(await uploadCompressedPhoto(f, 'companies', photoTag));
      setForm((prev) => ({ ...prev, photos: [...prev.photos, ...added] }));
    } catch {
      alert('사진 업로드 실패. 네트워크를 확인해 주세요.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const geocodeAddressForCompany = async (address?: string | null, name?: string | null): Promise<{ lat: number; lng: number; is_precise: boolean } | null> => {
    const cleaned = String(address || '')
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\b(?:지하|B)?\d+\s*층(?:\s*일부)?\b/g, ' ')
      .replace(/\b\d+\s*호(?:\s*일부)?\b/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    const q = cleaned || String(name || '').trim();
    if (!q) return null;
    try {
      const headers: Record<string, string> = {};
      try {
        const localKey = (localStorage.getItem('sidenote_kakao_rest_key') || '').trim();
        if (localKey) headers['x-kakao-key'] = localKey;
      } catch {}
      const qs = `q=${encodeURIComponent(q)}${name ? `&name=${encodeURIComponent(name.trim())}` : ''}`;
      const urls =
        window.location.protocol === 'file:'
          ? [`https://work-dock-phi.vercel.app/api/geocode?${qs}`]
          : [`/api/geocode?${qs}`, `https://work-dock-phi.vercel.app/api/geocode?${qs}`];
      for (const u of urls) {
        try {
          const res = await fetch(u, { headers });
          if (!res.ok) continue;
          const data = await res.json();
          if (data && Number.isFinite(Number(data.lat)) && Number.isFinite(Number(data.lng))) {
            return {
              lat: Number(data.lat),
              lng: Number(data.lng),
              is_precise: data.precision === 'building' || String(data.source || '').startsWith('kakao')
            };
          }
        } catch {}
      }
    } catch {}
    return null;
  };

  const syncMissingCoords = async () => {
    const missing = companies.filter((c) => (c.lat == null || c.lng == null) && (c.address || '').trim());
    if (missing.length === 0) {
      setUploadMsg('모든 업체에 지도 좌표가 이미 등록되어 있습니다.');
      setTimeout(() => setUploadMsg(''), 3500);
      return;
    }
    let hasKakao = Boolean((localStorage.getItem('sidenote_kakao_rest_key') || '').trim());
    if (!hasKakao) {
      try {
        const stUrl = window.location.protocol === 'file:' ? 'https://work-dock-phi.vercel.app/api/geocode?status=1' : '/api/geocode?status=1';
        const st = await (await fetch(stUrl)).json();
        if (st && st.kakaoConfigured) hasKakao = true;
      } catch {}
    }

    let okCount = 0;
    let failCount = 0;
    const BATCH = hasKakao ? 5 : 1;
    for (let i = 0; i < missing.length; i += BATCH) {
      const slice = missing.slice(i, i + BATCH);
      setUploadMsg(`📍 좌표 변환 중... (${Math.min(i + slice.length, missing.length)}/${missing.length}) ${slice[0].name}${hasKakao ? '' : ' [무료엔진]'}`);
      await Promise.all(
        slice.map(async (c) => {
          const geo = await geocodeAddressForCompany(c.address, c.name);
          if (geo) {
            const { error } = await supabase.from('companies').update(geo).eq('id', c.id);
            if (!error) okCount++;
            else failCount++;
          } else {
            failCount++;
          }
        })
      );
      if (!hasKakao && i + BATCH < missing.length) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
    const hint = !hasKakao && failCount > 0 ? ' (💡 설정에 무료 카카오 REST API 키를 넣으면 100% 변환됩니다)' : '';
    setUploadMsg(`📍 지도 좌표 변환 완료! 성공 ${okCount}곳${failCount > 0 ? ` · 실패 ${failCount}곳` : ''}${hint}`);
    await loadAll();
    setTimeout(() => setUploadMsg(''), 8000);
  };

  const saveCompany = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    const payload: Record<string, unknown> = {
      ...form,
      name: form.name.trim(),
      van: form.van.trim().toUpperCase()
    };
    const prevComp = editingId ? companies.find((c) => c.id === editingId) : undefined;
    const addrTrim = String(form.address || '').trim();
    const needGeocode = Boolean(
      addrTrim && (
        !prevComp ||
        (prevComp.address || '').trim() !== addrTrim ||
        prevComp.lat == null ||
        prevComp.lng == null
      )
    );
    if (needGeocode) {
      setUploadMsg('📍 주소 → 지도 좌표 변환 중...');
      const geo = await geocodeAddressForCompany(addrTrim, form.name.trim());
      if (geo) {
        payload.lat = geo.lat;
        payload.lng = geo.lng;
        payload.is_precise = geo.is_precise;
      }
    }
    if (editingId) {
      await supabase.from('companies').update(payload).eq('id', editingId);
    } else {
      await safeInsert('companies', payload, `업체 등록: ${String(payload.name)}`);
    }
    if (needGeocode) {
      setUploadMsg(
        payload.lat != null
          ? `✅ '${form.name.trim()}' 저장 + 지도 좌표 자동 등록 완료!`
          : `⚠️ '${form.name.trim()}' 저장됨 (주소 좌표 변환 실패 — 지도에서 주소 확인)`
      );
      setTimeout(() => setUploadMsg(''), 4500);
    }
    setForm(EMPTY_FORM);
    setEditingId(null);
    setFormOpen(false);
    loadAll();
  };

  useEffect(() => {
    if (editingId && editFormRef.current) {
      editFormRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [editingId]);

  // 지도핀 / AS대응에서 넘어온 업체 자동 검색 및 상세 열기
  useEffect(() => {
    const fc = props.focusCompany;
    if (!fc || !fc.ts || fc.ts === lastFocusTsRef.current) return;
    if (companies.length === 0) return;
    lastFocusTsRef.current = fc.ts;

    const cleanBiz = (fc.bizNo || '').replace(/[^0-9]/g, '');
    const normName = (fc.name || '').trim().toLowerCase();
    const matched =
      (fc.id ? companies.find((c) => c.id === fc.id) : undefined) ||
      (cleanBiz ? companies.find((c) => (c.biz_no || '').replace(/[^0-9]/g, '') === cleanBiz) : undefined) ||
      (normName ? companies.find((c) => c.name.trim().toLowerCase() === normName) : undefined) ||
      (normName ? companies.find((c) => c.name.trim().toLowerCase().includes(normName)) : undefined);

    setVanFilter('ALL');
    setHideClosed(false);
    setVisibleLimit(60);
    if (matched) {
      setSearch(matched.name);
      setSelectedId(matched.id);
    } else if (fc.name) {
      setSearch(fc.name);
      setSelectedId(null);
    }
  }, [props.focusCompany, companies]);

  const startEdit = (c: Company) => {
    setFormOpen(false);
    setEditingId(c.id);
    setForm({
      name: c.name || '',
      vzon_id: c.vzon_id || '',
      biz_no: c.biz_no || '',
      owner_name: c.owner_name || '',
      van: c.van || '',
      merchant_count: c.merchant_count || 1,
      tid_count: c.tid_count || 1,
      biz_type: c.biz_type || '개인',
      corp_name: c.corp_name || '',
      corp_no: c.corp_no || '',
      biz_category: c.biz_category || '',
      biz_item: c.biz_item || '',
      biz_status: c.biz_status || '계속사업자',
      tax_type: c.tax_type || '',
      open_date: c.open_date || '',
      close_date: c.close_date || '',
      address: c.address || '',
      tel: c.tel || '',
      mobile: c.mobile || '',
      memo: c.memo || '',
      photos: c.photos || []
    });
  };

  const removeCompany = async (id: string) => {
    const target = companies.find((c) => c.id === id);
    if (!confirm(`'${target?.name || '이 가맹점'}'을(를) 삭제할까요?\n(삭제 후 최근 5개까지 상단 [복구]에서 되돌릴 수 있습니다)`)) return;
    if (target) {
      pushTrashItem('companies', '가맹점', target.name || '가맹점', target as unknown as Record<string, unknown>);
    }
    setCompanies((prev) => prev.filter((c) => c.id !== id));
    if (selectedId === id) setSelectedId(null);
    const { error } = await supabase.from('companies').delete().eq('id', id);
    if (error) alert(`가맹점 삭제 실패: ${error.message}`);
    await loadAll();
  };

  const coordCount = companies.filter((c) => c.lat != null && c.lng != null).length;
  const missingCoordCount = companies.filter((c) => (c.lat == null || c.lng == null) && (c.address || '').trim()).length;

  const filtered = companies.filter((c) => {
    if (hideClosed && c.biz_status === '폐업자') return false;
    if (vanFilter !== 'ALL' && (c.van || '').toUpperCase() !== vanFilter) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    const eqText = (c.installed_equipments || []).map((x) => `${x.name} ${x.category || ''} ${x.contract || ''}`).join(' ');
    const histText = (c.support_history || []).map((h) => `${h.type || ''} ${h.summary || ''} ${h.charger || ''}`).join(' ');
    const text = `${c.name} ${c.van} ${c.biz_no} ${c.owner_name} ${c.corp_name} ${c.biz_category} ${c.biz_item} ${c.address} ${c.tel} ${c.mobile} ${c.memo} ${c.vzon_id} ${eqText} ${histText}`.toLowerCase();
    return text.includes(q);
  });

  handleVzonJsonRef.current = handleJsonCoordSync;

  return (
    <div className="panel">
      <div style={{ display: 'flex', gap: 6 }}>
        <input value={search} onChange={(e) => { setSearch(e.target.value); setVisibleLimit(60); }} placeholder="가맹점·VAN사·사업자번호·대표자·설치장비·이력 검색..." style={{ flex: 1, minWidth: 0, fontSize: 12, padding: '7px 10px' }} />
        <button className="btn-primary" style={{ whiteSpace: 'nowrap', flexShrink: 0 }} onClick={() => { setEditingId(null); setForm(EMPTY_FORM); setFormOpen((v) => !v); }}>
          {formOpen && !editingId ? '닫기' : '+ 등록'}
        </button>
      </div>

      {/* VAN사 필터 바 */}
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
        {['ALL', ...VAN_LIST].map((v) => (
          <button
            key={v}
            onClick={() => { setVanFilter(v); setVisibleLimit(60); }}
            style={{
              fontSize: 11,
              padding: '3px 8px',
              borderRadius: 999,
              fontWeight: 700,
              whiteSpace: 'nowrap',
              flexShrink: 0,
              background: vanFilter === v ? 'var(--accent)' : '#f3f4f6',
              color: vanFilter === v ? '#fff' : '#374151'
            }}
          >
            {v === 'ALL' ? '전체 VAN' : v}
          </button>
        ))}
        <label style={{ fontSize: 11, color: '#4b5563', display: 'inline-flex', alignItems: 'center', gap: 3, marginLeft: 'auto', cursor: 'pointer', whiteSpace: 'nowrap' }}>
          <input type="checkbox" checked={hideClosed} onChange={(e) => setHideClosed(e.target.checked)} />
          폐업 제외
        </label>
      </div>

      {/* 건수 + 브이존/엑셀 동기화 버튼 */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 6 }}>
        <span style={{ fontSize: 11, color: '#6b7280', fontWeight: 600, whiteSpace: 'nowrap' }}>
          조회 {filtered.length} / {companies.length}곳{coordCount > 0 ? ` · 📍${coordCount}` : ''}
        </span>
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
          {missingCoordCount > 0 && (
            <button
              type="button"
              onClick={syncMissingCoords}
              title="수기 등록 등 좌표가 비어 있는 업체를 지도 핀으로 일괄 변환"
              style={{ fontSize: 11, padding: '4px 8px', borderRadius: 7, background: '#fff7ed', border: '1px solid #fdba74', color: '#c2410c', display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0 }}
            >
              📍 좌표변환({missingCoordCount})
            </button>
          )}
          {Boolean((window as any).electronAPI?.isDesktop) && (
            <button
              type="button"
              onClick={openVzonOneClickSync}
              title="개발자모드 없이 V-ZON 창에서 버튼 한 번으로 신규/전체 업체 동기화"
              style={{ fontSize: 11, padding: '4px 8px', borderRadius: 7, background: '#0284c7', border: '1px solid #0284c7', color: '#fff', display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 700, whiteSpace: 'nowrap', flexShrink: 0 }}
            >
              <RefreshCw size={11} /> 브이존 동기화
            </button>
          )}
          <button type="button" onClick={downloadTemplate} style={{ fontSize: 11, padding: '4px 8px', borderRadius: 7, background: '#fff', border: '1px solid #d1d5db', display: 'inline-flex', alignItems: 'center', gap: 3, whiteSpace: 'nowrap', flexShrink: 0 }}>
            <Download size={11} /> 양식
          </button>
          <button type="button" onClick={() => excelInputRef.current?.click()} title="V-ZON 엑셀/CSV 또는 지도 좌표용 merchants.json 업로드" style={{ fontSize: 11, padding: '4px 8px', borderRadius: 7, background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', color: 'var(--accent)', display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 600, whiteSpace: 'nowrap', flexShrink: 0 }}>
            <Upload size={11} /> CSV/엑셀
          </button>
          <input ref={excelInputRef} type="file" accept=".csv,.tsv,.txt,.xlsx,.xls,.json" onChange={handleExcelUpload} style={{ display: 'none' }} />
        </div>
      </div>

      {uploadMsg && <div style={{ fontSize: 12, padding: '7px 10px', borderRadius: 8, background: 'var(--accent-soft)', color: 'var(--accent)', fontWeight: 600 }}>{uploadMsg}</div>}

      <input ref={photoInputRef} type="file" accept="image/*" multiple onChange={handleCompanyPhotoPick} style={{ display: 'none' }} />

      {formOpen && !editingId && (
        <form className="card" onSubmit={saveCompany} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div style={{ fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4 }}>
            <Building2 size={14} /> {editingId ? '가맹점 상세 수정' : '새 가맹점 등록'}
          </div>
          <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="가맹점명(상호) *" required style={{ fontSize: 12 }} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 5 }}>
            <select value={form.van} onChange={(e) => setForm({ ...form, van: e.target.value })} style={{ fontSize: 12, padding: '5px 6px' }}>
              <option value="">VAN사</option>
              {VAN_LIST.map((v) => <option key={v} value={v}>{v}</option>)}
            </select>
            <input type="number" min={1} value={form.tid_count} onChange={(e) => setForm({ ...form, tid_count: Number(e.target.value) })} placeholder="TID수" style={{ fontSize: 12 }} />
            <select value={form.biz_status} onChange={(e) => setForm({ ...form, biz_status: e.target.value })} style={{ fontSize: 12, padding: '5px 6px' }}>
              <option value="계속사업자">계속사업자</option>
              <option value="휴업자">휴업자</option>
              <option value="폐업자">폐업자</option>
            </select>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <input value={form.biz_no} onChange={(e) => setForm({ ...form, biz_no: e.target.value })} placeholder="사업자번호" style={{ fontSize: 12 }} />
            <input value={form.owner_name} onChange={(e) => setForm({ ...form, owner_name: e.target.value })} placeholder="대표자명" style={{ fontSize: 12 }} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <input value={form.biz_category} onChange={(e) => setForm({ ...form, biz_category: e.target.value })} placeholder="업태" style={{ fontSize: 12 }} />
            <input value={form.biz_item} onChange={(e) => setForm({ ...form, biz_item: e.target.value })} placeholder="종목" style={{ fontSize: 12 }} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <input value={form.corp_name} onChange={(e) => setForm({ ...form, corp_name: e.target.value })} placeholder="법인명 (선택)" style={{ fontSize: 12 }} />
            <input value={form.tax_type} onChange={(e) => setForm({ ...form, tax_type: e.target.value })} placeholder="과세유형" style={{ fontSize: 12 }} />
          </div>
          <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="도로명 + 상세주소" style={{ fontSize: 12 }} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
            <input value={form.tel} onChange={(e) => setForm({ ...form, tel: e.target.value })} placeholder="대표번호" style={{ fontSize: 12 }} />
            <input value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} placeholder="대표자 휴대폰" style={{ fontSize: 12 }} />
          </div>
          <textarea rows={2} value={form.memo} onChange={(e) => setForm({ ...form, memo: e.target.value })} placeholder="기타 메모" style={{ fontSize: 12 }} />

          <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
            <select value={photoTag} onChange={(e) => setPhotoTag(e.target.value)} style={{ fontSize: 11, padding: '5px 7px' }}>
              {PHOTO_LABELS.map((l) => <option key={l} value={l}>{l}</option>)}
            </select>
            <button type="button" className="btn-ghost" onClick={() => photoInputRef.current?.click()} disabled={uploadingPhoto} style={{ border: '1px solid #d1d5db', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Camera size={13} /> {uploadingPhoto ? '압축중...' : '사진 추가'}
            </button>
          </div>
          <PhotoStrip photos={form.photos} onRemove={(idx) => setForm((prev) => ({ ...prev, photos: prev.photos.filter((_, i) => i !== idx) }))} />

          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', marginTop: 4 }}>
            <button type="button" className="btn-ghost" onClick={() => { setFormOpen(false); setEditingId(null); }}>취소</button>
            <button className="btn-primary" type="submit">{editingId ? '수정 저장' : '저장'}</button>
          </div>
        </form>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        {filtered.slice(0, visibleLimit).map((c) => {
          if (editingId === c.id) {
            return (
              <form
                key={c.id}
                ref={editFormRef}
                className="card"
                onSubmit={saveCompany}
                style={{ display: 'flex', flexDirection: 'column', gap: 6, border: '2px solid var(--accent)', background: 'var(--accent-soft)' }}
              >
                <div style={{ fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4, color: 'var(--accent)' }}>
                  <Building2 size={14} /> 가맹점 수정 중 · {form.name}
                </div>
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="가맹점명(상호) *" required style={{ fontSize: 12, background: '#fff' }} />
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 5 }}>
                  <select value={form.van} onChange={(e) => setForm({ ...form, van: e.target.value })} style={{ fontSize: 12, padding: '5px 6px', background: '#fff' }}>
                    <option value="">VAN사</option>
                    {VAN_LIST.map((v) => <option key={v} value={v}>{v}</option>)}
                  </select>
                  <input type="number" min={1} value={form.tid_count} onChange={(e) => setForm({ ...form, tid_count: Number(e.target.value) })} placeholder="TID수" style={{ fontSize: 12, background: '#fff' }} />
                  <select value={form.biz_status} onChange={(e) => setForm({ ...form, biz_status: e.target.value })} style={{ fontSize: 12, padding: '5px 6px', background: '#fff' }}>
                    <option value="계속사업자">계속사업자</option>
                    <option value="휴업자">휴업자</option>
                    <option value="폐업자">폐업자</option>
                  </select>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <input value={form.biz_no} onChange={(e) => setForm({ ...form, biz_no: e.target.value })} placeholder="사업자번호" style={{ fontSize: 12, background: '#fff' }} />
                  <input value={form.owner_name} onChange={(e) => setForm({ ...form, owner_name: e.target.value })} placeholder="대표자명" style={{ fontSize: 12, background: '#fff' }} />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <input value={form.biz_category} onChange={(e) => setForm({ ...form, biz_category: e.target.value })} placeholder="업태" style={{ fontSize: 12, background: '#fff' }} />
                  <input value={form.biz_item} onChange={(e) => setForm({ ...form, biz_item: e.target.value })} placeholder="종목" style={{ fontSize: 12, background: '#fff' }} />
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <input value={form.corp_name} onChange={(e) => setForm({ ...form, corp_name: e.target.value })} placeholder="법인명 (선택)" style={{ fontSize: 12, background: '#fff' }} />
                  <input value={form.tax_type} onChange={(e) => setForm({ ...form, tax_type: e.target.value })} placeholder="과세유형" style={{ fontSize: 12, background: '#fff' }} />
                </div>
                <input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} placeholder="도로명 + 상세주소" style={{ fontSize: 12, background: '#fff' }} />
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                  <input value={form.tel} onChange={(e) => setForm({ ...form, tel: e.target.value })} placeholder="대표번호" style={{ fontSize: 12, background: '#fff' }} />
                  <input value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value })} placeholder="대표자 휴대폰" style={{ fontSize: 12, background: '#fff' }} />
                </div>
                <textarea rows={2} value={form.memo} onChange={(e) => setForm({ ...form, memo: e.target.value })} placeholder="기타 메모" style={{ fontSize: 12, background: '#fff' }} />
                <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
                  <select value={photoTag} onChange={(e) => setPhotoTag(e.target.value)} style={{ fontSize: 11, padding: '5px 7px', background: '#fff' }}>
                    {PHOTO_LABELS.map((l) => <option key={l} value={l}>{l}</option>)}
                  </select>
                  <button type="button" className="btn-ghost" onClick={() => photoInputRef.current?.click()} disabled={uploadingPhoto} style={{ border: '1px solid #d1d5db', background: '#fff', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <Camera size={13} /> {uploadingPhoto ? '압축중...' : '사진 추가'}
                  </button>
                </div>
                <PhotoStrip photos={form.photos} onRemove={(idx) => setForm((prev) => ({ ...prev, photos: prev.photos.filter((_, i) => i !== idx) }))} />
                <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', marginTop: 4 }}>
                  <button type="button" className="btn-ghost" onClick={() => { setEditingId(null); setForm(EMPTY_FORM); }}>취소</button>
                  <button className="btn-primary" type="submit">수정 저장</button>
                </div>
              </form>
            );
          }
          const isClosed = c.biz_status === '폐업자';
          const isSel = selectedId === c.id;
          const primaryPhone = c.mobile || c.tel || '';
          const encodedAddr = encodeURIComponent(c.address || c.name);
          const vStyle = vanBadgeStyle(c.van);
          const hasCoord = c.lat != null && c.lng != null;
          return (
            <div
              key={c.id}
              className="card"
              style={{
                opacity: isClosed ? 0.68 : 1,
                borderColor: isSel ? 'var(--accent)' : '#e2e8f0',
                padding: '11px 12px'
              }}
            >
              {/* 상단: 상호명 + 배지 + 수정/삭제 */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap', minWidth: 0, flex: 1 }}>
                  <strong style={{ fontSize: 13.5, color: '#0f172a', lineHeight: 1.35 }}>{decodeHtmlText(c.name)}</strong>
                  {hasCoord && <span title="지도 좌표 연동됨" style={{ color: '#2563eb', display: 'inline-flex', flexShrink: 0 }}><MapPin size={12} /></span>}
                  {c.van && <span style={{ ...vStyle, fontSize: 10, fontWeight: 800, padding: '1px 6px', borderRadius: 5, whiteSpace: 'nowrap' }}>{c.van}</span>}
                  {c.tid_count > 0 && <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 5px', borderRadius: 5, background: '#f1f5f9', color: '#475569', whiteSpace: 'nowrap' }}>TID {c.tid_count}</span>}
                  {isClosed && <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 5px', borderRadius: 5, background: '#fee2e2', color: '#dc2626', whiteSpace: 'nowrap' }}>폐업</span>}
                  {c.biz_status === '휴업자' && <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 5px', borderRadius: 5, background: '#fef3c7', color: '#b45309', whiteSpace: 'nowrap' }}>휴업</span>}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 2, flexShrink: 0 }}>
                  <button className="btn-ghost" title="수정" style={{ padding: 4 }} onClick={(e) => { e.stopPropagation(); startEdit(c); }}><Pencil size={13} /></button>
                  <button className="btn-ghost" title="삭제" style={{ padding: 4 }} onClick={(e) => { e.stopPropagation(); removeCompany(c.id); }}><Trash2 size={13} /></button>
                </div>
              </div>

              {/* 기본정보: 대표자 · 사업자번호 · 업종 · 주소 (항상 표시) */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 5, fontSize: 11.5, color: '#334155', lineHeight: 1.45 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '2px 8px', color: '#475569' }}>
                  <span><strong style={{ color: '#64748b', fontWeight: 600 }}>대표</strong> {decodeHtmlText(c.owner_name) || '미등록'}</span>
                  {c.biz_no && <span><strong style={{ color: '#64748b', fontWeight: 600 }}>사업자</strong> {c.biz_no}</span>}
                  {(c.biz_category || c.biz_item) && (
                    <span style={{ color: '#64748b' }}>{[c.biz_category, c.biz_item].filter(Boolean).join(' / ')}</span>
                  )}
                </div>
                {c.address && (
                  <div style={{ color: '#1e293b', fontSize: 11.5 }}>
                    📍 {decodeHtmlText(c.address)}
                  </div>
                )}
              </div>

              {/* 연락처 + 빠른 액션 버튼 */}
              {(() => {
                const telClean = cleanPhone(c.tel || '');
                const mobClean = cleanPhone(c.mobile || '');
                const showMobile = Boolean(c.mobile && mobClean !== telClean);
                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 5, marginTop: 7 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {c.tel && (
                        <a href={`tel:${telClean}`} style={{ fontSize: 11, padding: '3px 9px', borderRadius: 999, background: 'var(--accent-soft)', color: 'var(--accent)', border: '1px solid var(--accent-border)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 700, whiteSpace: 'nowrap' }}>
                          <Phone size={11} /> {c.tel}
                        </a>
                      )}
                      {showMobile && (
                        <a href={`tel:${mobClean}`} style={{ fontSize: 11, padding: '3px 9px', borderRadius: 999, background: 'var(--accent-soft)', color: 'var(--accent)', border: '1px solid var(--accent-border)', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 700, whiteSpace: 'nowrap' }}>
                          <Phone size={11} /> {c.mobile}
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setSmsTarget({ name: c.name, phone: primaryPhone })}
                        style={{ fontSize: 11, padding: '3px 9px', borderRadius: 999, background: '#ecfdf5', color: '#047857', border: '1px solid #a7f3d0', display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 700, whiteSpace: 'nowrap' }}
                      >
                        <MessageSquare size={11} /> 문자
                      </button>
                      <button
                        type="button"
                        onClick={() => setReportTarget({ id: c.id, name: c.name })}
                        style={{ fontSize: 11, padding: '3px 9px', borderRadius: 999, background: '#fef9c3', color: '#854d0e', border: '1px solid #fde047', display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 700, whiteSpace: 'nowrap' }}
                      >
                        <ClipboardList size={11} /> 현장
                      </button>
                    </div>
                    {(c.address || hasCoord) && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                        <a href={`https://map.naver.com/v5/search/${encodedAddr}`} target="_blank" rel="noreferrer" style={{ fontSize: 11, padding: '3px 9px', borderRadius: 999, background: '#f0fdf4', color: '#15803d', border: '1px solid #bbf7d0', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 700, whiteSpace: 'nowrap' }}>
                          <Navigation size={10} /> 네이버
                        </a>
                        <a href={`https://map.kakao.com/link/search/${encodedAddr}`} target="_blank" rel="noreferrer" style={{ fontSize: 11, padding: '3px 9px', borderRadius: 999, background: '#fefce8', color: '#a16207', border: '1px solid #fef08a', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 700, whiteSpace: 'nowrap' }}>
                          <Navigation size={10} /> 카카오
                        </a>
                        <a
                          href={hasCoord ? `tmap://route?goalname=${encodeURIComponent(c.name)}&goalx=${c.lng}&goaly=${c.lat}` : `tmap://search?name=${encodedAddr}`}
                          style={{ fontSize: 11, padding: '3px 9px', borderRadius: 999, background: '#eef2ff', color: '#4338ca', border: '1px solid #c7d2fe', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: 3, fontWeight: 700, whiteSpace: 'nowrap' }}
                        >
                          <Navigation size={10} /> 티맵
                        </a>
                      </div>
                    )}
                  </div>
                );
              })()}

              {c.memo && (
                <div style={{ fontSize: 11, color: '#475569', marginTop: 6, padding: '5px 8px', background: '#f8fafc', borderRadius: 7, border: '1px solid #e2e8f0', lineHeight: 1.45 }}>
                  📝 {decodeHtmlText(c.memo)}
                </div>
              )}

              {/* 접기/펼치기 토글 바: 장비내역 · 지원내역 · 상세정보 (기본 접힘) */}
              {(() => {
                const sec = expandedSections[c.id] || {};
                const eqCnt = (c.installed_equipments || []).length;
                const histCnt = (c.support_history || []).length;
                const photoCnt = (c.photos || []).length;
                const pillStyle = (active: boolean): React.CSSProperties => ({
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '4px 9px',
                  borderRadius: 7,
                  border: `1px solid ${active ? 'var(--accent)' : '#e2e8f0'}`,
                  background: active ? 'var(--accent-soft)' : '#f8fafc',
                  color: active ? 'var(--accent)' : '#475569',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                });
                return (
                  <div style={{ marginTop: 8, paddingTop: 7, borderTop: '1px solid #f1f5f9' }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                      {(eqCnt > 0 || photoCnt > 0) && (
                        <button type="button" style={pillStyle(Boolean(sec.equip))} onClick={() => toggleSection(c.id, 'equip')}>
                          📦 장비내역 ({eqCnt}{photoCnt > 0 ? `·사진${photoCnt}` : ''}) {sec.equip ? '▴' : '▾'}
                        </button>
                      )}
                      {histCnt > 0 && (
                        <button type="button" style={pillStyle(Boolean(sec.history))} onClick={() => toggleSection(c.id, 'history')}>
                          🛠️ 지원내역 ({histCnt}) {sec.history ? '▴' : '▾'}
                        </button>
                      )}
                      <button type="button" style={pillStyle(Boolean(sec.detail))} onClick={() => toggleSection(c.id, 'detail')}>
                        📄 상세정보 {sec.detail ? '▴' : '▾'}
                      </button>
                    </div>

                    {sec.equip && (
                      <div style={{ marginTop: 7, padding: 8, borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {eqCnt > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                            {(c.installed_equipments || []).map((eq, idx) => (
                              <span key={idx} style={{ background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1e3a8a', padding: '2px 7px', borderRadius: 6, fontSize: 10.5, fontWeight: 600 }}>
                                📦 {decodeHtmlText(eq.name)}{eq.qty && eq.qty > 1 ? ` ×${eq.qty}` : ''}{eq.contract ? ` (${eq.contract})` : ''}
                              </span>
                            ))}
                          </div>
                        )}
                        <EquipmentPreviewBar
                          text={`${c.memo || ''} ${(c.installed_equipments || []).map((x) => x.name).join(' ')}`}
                          equipments={equipments}
                          onUpdated={loadEquipments}
                        />
                        <PhotoStrip photos={c.photos} />
                      </div>
                    )}

                    {sec.history && histCnt > 0 && (
                      <div style={{ marginTop: 7, padding: 8, borderRadius: 8, background: '#f8fafc', border: '1px solid #e2e8f0', maxHeight: 260, overflowY: 'auto' }}>
                        {(c.support_history || []).map((h, hi) => {
                          const rawSum = decodeHtmlText(h.summary || '').trim();
                          const ono = (h.orderNo || '').trim();
                          const isOrderOnly = !rawSum || (ono && rawSum === ono) || /^(REQ|WFF|IST|SOR)-[0-9]+$/i.test(rawSum);
                          return (
                            <div key={hi} style={{ marginBottom: 6, padding: '6px 8px', borderRadius: 7, background: isOrderOnly ? '#f1f5f9' : '#ffffff', border: '1px solid #e2e8f0', lineHeight: 1.45, color: '#334155' }}>
                              <div style={{ fontSize: 10.5, marginBottom: isOrderOnly ? 0 : 3 }}>
                                <span style={{ fontWeight: 700, color: 'var(--accent)' }}>{h.date || ''}</span>
                                {h.type ? ` [${decodeHtmlText(h.type)}]` : ''}
                                {h.charger ? ` · ${decodeHtmlText(h.charger)}` : ''}
                                {h.status ? ` (${decodeHtmlText(h.status)})` : ''}
                                {ono ? ` · ${ono}` : ''}
                              </div>
                              {!isOrderOnly && (
                                <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'keep-all', overflowWrap: 'anywhere', fontSize: 11 }}>{rawSum}</div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {sec.detail && (
                      <div style={{ marginTop: 7, padding: 9, borderRadius: 8, background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', fontSize: 11, color: '#334155', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '5px 8px', lineHeight: 1.45 }}>
                        <div><strong>VAN사:</strong> {c.van || '-'}</div>
                        <div><strong>TID / 가맹점:</strong> {c.tid_count || 1}대 / {c.merchant_count || 1}개</div>
                        <div><strong>구분/상태:</strong> {c.biz_type || '-'} · {c.biz_status || '-'}</div>
                        <div><strong>과세유형:</strong> {c.tax_type || '-'}</div>
                        {c.corp_name && <div><strong>법인명:</strong> {decodeHtmlText(c.corp_name)}</div>}
                        {c.vzon_id && <div><strong>사업자ID:</strong> {c.vzon_id}</div>}
                        {c.open_date && <div><strong>개업일:</strong> {c.open_date}</div>}
                        {c.close_date && <div style={{ color: '#dc2626' }}><strong>폐업일:</strong> {c.close_date}</div>}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          );
        })}
      </div>

      {filtered.length > visibleLimit && (
        <button className="btn-ghost" onClick={() => setVisibleLimit((n) => n + 60)} style={{ border: '1px solid #d1d5db', padding: '8px 0', fontWeight: 600 }}>
          더 보기 ({visibleLimit} / {filtered.length})
        </button>
      )}

      {smsTarget && (
        <SmsModal
          rawStoreName={smsTarget.name}
          initialPhone={smsTarget.phone}
          onClose={() => setSmsTarget(null)}
        />
      )}

      {reportTarget && (
        <FieldReportModal
          initialCompanyId={reportTarget.id}
          initialCompanyName={reportTarget.name}
          onClose={() => setReportTarget(null)}
        />
      )}
    </div>
  );
}
