import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  Check,
  Copy,
  Download,
  ExternalLink,
  Pencil,
  Pin,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Wrench,
  X
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { supabase } from '../lib/supabase';
import { fetchAllRows } from '../lib/fetchAll';
import { loadReadCache, saveReadCache } from '../lib/offlineQueue';
import { pushTrashItem } from '../lib/trashStack';
import { getSavedGeminiKey } from '../lib/serialOcr';
import { AiDiagnosisResult, diagnoseAsWithGemini } from '../lib/asAiDiagnose';
import {
  AS_CATEGORIES,
  AS_RESOLVE_MODES,
  AS_SOURCES,
  AsGuideItem,
  AsGuideLink,
  buildMatchingSnippet,
  extractQueryTokens,
  matchesAsGuide,
  resolveModeStyle,
  scoreAsGuide
} from '../lib/asGuideMatch';

type SupportHistoryEntry = {
  date?: string;
  orderNo?: string;
  type?: string;
  status?: string;
  regUser?: string;
  charger?: string;
  summary?: string;
};

type CompanyHistoryLite = {
  id: string;
  name: string;
  biz_no?: string;
  van?: string;
  tel?: string;
  mobile?: string;
  address?: string;
  support_history?: SupportHistoryEntry[];
};

type Props = {
  guides: AsGuideItem[];
  missingTable: boolean;
  search: string;
  onSearchChange: (v: string) => void;
  onReload: () => Promise<void>;
  onOpenCompany?: (target: { id?: string; name?: string; bizNo?: string }) => void;
};

const EMPTY_FORM = {
  category: '유선/무선단말기',
  equipmentTagsText: '',
  title: '',
  symptom: '',
  resolution: '',
  resolve_mode: '전화/원격',
  source: '직접등록',
  pinned: false,
  linksText: ''
};

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function HighlightText({ text, query }: { text: string; query: string }) {
  const raw = String(text || '');
  const tokens = extractQueryTokens(query);
  if (!raw || tokens.length === 0) return <>{raw}</>;

  const unique = Array.from(new Set(tokens.map((t) => t.trim()).filter(Boolean)))
    .sort((a, b) => b.length - a.length);
  if (unique.length === 0) return <>{raw}</>;

  const re = new RegExp(`(${unique.map(escapeRegExp).join('|')})`, 'gi');
  const parts = raw.split(re);

  return (
    <>
      {parts.map((part, idx) => {
        const isHit = unique.some((t) => part.toLowerCase() === t.toLowerCase());
        if (!isHit) return <Fragment key={idx}>{part}</Fragment>;
        return (
          <mark
            key={idx}
            style={{
              background: '#fef08a',
              color: '#854d0e',
              padding: '0 2px',
              borderRadius: 3,
              fontWeight: 700
            }}
          >
            {part}
          </mark>
        );
      })}
    </>
  );
}

function isOrderOnlySummary(h: SupportHistoryEntry): boolean {
  const s = String(h.summary || '').trim();
  const ono = String(h.orderNo || '').trim();
  if (!s) return true;
  if (ono && s === ono) return true;
  return /^(REQ|WFF|IST|SOR)-[0-9]+$/i.test(s);
}

function formatHistoryType(type?: string): string {
  const t = String(type || '').trim().toUpperCase();
  if (t === 'REQUEST') return '요청';
  if (t === 'WORKEFFORT') return '방문';
  return type || '';
}

function formatHistoryStatus(status?: string): string {
  const s = String(status || '').trim().toUpperCase();
  if (s === 'COMPLETED' || s === 'WEFF_STATUS_COMPLETED') return '완료';
  if (s === 'ASSIGNED') return '배정';
  if (s === 'ACCEPTED') return '수임';
  return status || '';
}

function parseLinksText(raw: string): AsGuideLink[] {
  return String(raw || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const pipe = line.indexOf('|');
      if (pipe > 0) {
        return { label: line.slice(0, pipe).trim(), url: line.slice(pipe + 1).trim() };
      }
      return { label: line.replace(/^https?:\/\//, '').slice(0, 32), url: line };
    })
    .filter((l) => /^https?:\/\//i.test(l.url));
}

function formatLinksText(links: AsGuideLink[] | undefined): string {
  return (links || []).map((l) => `${l.label} | ${l.url}`).join('\n');
}

export function AsGuideView({ guides, missingTable, search, onSearchChange, onReload, onOpenCompany }: Props) {
  const [viewMode, setViewMode] = useState<'guides' | 'history'>('guides');
  const [catFilter, setCatFilter] = useState('ALL');
  const [modeFilter, setModeFilter] = useState('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [collapsedOverride, setCollapsedOverride] = useState<Record<string, boolean>>({});
  const [guideLimit, setGuideLimit] = useState(12);
  const [historyLimit, setHistoryLimit] = useState(20);
  const [onlyRichHistory, setOnlyRichHistory] = useState(false);
  const [expandedCompanyHist, setExpandedCompanyHist] = useState<Record<string, boolean>>({});
  const [companies, setCompanies] = useState<CompanyHistoryLite[]>([]);
  const [loadingCompanies, setLoadingCompanies] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // AI 대응 분석 상태
  const [aiOpen, setAiOpen] = useState(false);
  const [aiEquip, setAiEquip] = useState('');
  const [aiSymptom, setAiSymptom] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState('');
  const [aiResult, setAiResult] = useState<AiDiagnosisResult | null>(null);
  const [aiSaved, setAiSaved] = useState(false);
  const [aiScriptCopied, setAiScriptCopied] = useState(false);

  const hasGeminiKey = Boolean(getSavedGeminiKey());

  // 업체 지원이력 로드 (캐시 우선 + 최신 동기화)
  useEffect(() => {
    let active = true;
    const loadCompanies = async () => {
      const cachedFull = await loadReadCache<CompanyHistoryLite[]>('companies_full', []);
      const cached = cachedFull.length > 0 ? cachedFull : await loadReadCache<CompanyHistoryLite[]>('companies_history_lite', []);
      if (active && cached.length > 0) {
        setCompanies(cached);
      }
      if (!navigator.onLine) return;
      setLoadingCompanies(true);
      try {
        const fresh = await fetchAllRows<CompanyHistoryLite>(
          'companies',
          'id, name, biz_no, van, tel, mobile, address, support_history',
          'name',
          true
        );
        if (active) {
          setCompanies(fresh);
          saveReadCache('companies_history_lite', fresh);
        }
      } catch {
        // 캐시 유지
      } finally {
        if (active) setLoadingCompanies(false);
      }
    };
    loadCompanies();
    return () => {
      active = false;
    };
  }, []);

  // 검색어 변경 시 노출 개수 및 접힘 오버라이드 초기화
  useEffect(() => {
    setGuideLimit(search.trim() ? 10 : 25);
    setHistoryLimit(20);
    setCollapsedOverride({});
  }, [search, catFilter, modeFilter]);

  const filtered = useMemo(() => {
    const matched = guides.filter((g) => {
      if (catFilter !== 'ALL' && g.category !== catFilter) return false;
      if (modeFilter !== 'ALL' && g.resolve_mode !== modeFilter) return false;
      return matchesAsGuide(g, search);
    });
    if (!search.trim()) return matched;
    return [...matched].sort((a, b) => scoreAsGuide(b, search) - scoreAsGuide(a, search));
  }, [guides, catFilter, modeFilter, search]);

  const companiesWithHistory = useMemo(() => {
    return companies.filter((c) => Array.isArray(c.support_history) && c.support_history.length > 0);
  }, [companies]);

  const matchedCompanyHistories = useMemo(() => {
    const tokens = extractQueryTokens(search);
    const out: {
      company: CompanyHistoryLite;
      events: SupportHistoryEntry[];
      totalEvents: number;
      richCount: number;
      score: number;
    }[] = [];

    for (const c of companiesWithHistory) {
      const allHist = c.support_history || [];
      const richCount = allHist.filter((h) => !isOrderOnlySummary(h)).length;
      const baseEvents = onlyRichHistory ? allHist.filter((h) => !isOrderOnlySummary(h)) : allHist;
      if (baseEvents.length === 0) continue;

      if (tokens.length === 0) {
        out.push({ company: c, events: baseEvents, totalEvents: allHist.length, richCount, score: richCount * 2 + allHist.length });
        continue;
      }

      const nameLower = (c.name || '').toLowerCase();
      const bizClean = (c.biz_no || '').replace(/[^0-9]/g, '');
      const metaHay = `${nameLower} ${bizClean} ${(c.van || '').toLowerCase()} ${(c.address || '').toLowerCase()} ${(c.tel || '')} ${(c.mobile || '')}`;

      const nameHitAll = tokens.every((t) => metaHay.includes(t.toLowerCase()));
      const matchingEvents = baseEvents.filter((h) => {
        const hay = `${h.date || ''} ${h.orderNo || ''} ${formatHistoryType(h.type)} ${formatHistoryStatus(h.status)} ${h.charger || ''} ${h.regUser || ''} ${h.summary || ''}`.toLowerCase();
        return tokens.every((t) => hay.includes(t.toLowerCase()) || metaHay.includes(t.toLowerCase()));
      });

      if (nameHitAll) {
        // 업체명으로 검색된 경우 해당 업체의 전체 이력을 보여주되, 이력 자체 매칭이 있으면 상단 가점
        const fullQ = tokens.join(' ').toLowerCase();
        const score = (nameLower === fullQ ? 300 : nameLower.includes(fullQ) ? 200 : 120) + richCount * 2;
        out.push({ company: c, events: baseEvents, totalEvents: allHist.length, richCount, score });
      } else if (matchingEvents.length > 0) {
        const score = 40 + matchingEvents.length * 10;
        out.push({ company: c, events: matchingEvents, totalEvents: allHist.length, richCount, score });
      }
    }

    return out.sort((a, b) => b.score - a.score);
  }, [companiesWithHistory, search, onlyRichHistory]);

  const toggleAiPanel = () => {
    if (!aiOpen && search.trim() && !aiEquip.trim()) {
      setAiEquip(search.trim());
    }
    setAiOpen((v) => !v);
  };

  const runAiDiagnose = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (aiLoading) return;
    setAiError('');
    setAiSaved(false);
    setAiLoading(true);
    try {
      const res = await diagnoseAsWithGemini({
        equipment: aiEquip,
        symptom: aiSymptom,
        guides
      });
      setAiResult(res);
    } catch (err: any) {
      setAiError(err?.message || 'AI 분석 중 오류가 발생했습니다.');
    } finally {
      setAiLoading(false);
    }
  };

  const saveAiResultToDb = async () => {
    if (!aiResult) return;
    const tags = aiEquip
      .split(/[,/\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const resolutionParts = [
      aiResult.summary ? `■ 원인 추정\n${aiResult.summary}` : '',
      aiResult.steps.length > 0 ? `■ 점검/해결 순서\n${aiResult.steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}` : '',
      aiResult.customer_script ? `■ 점주 안내 멘트\n${aiResult.customer_script}` : '',
      aiResult.visit_kit.length > 0 ? `■ 방문 지참 품목\n${aiResult.visit_kit.join(', ')}` : ''
    ].filter(Boolean);

    const { error } = await supabase.from('as_guides').insert({
      category: aiResult.category,
      equipment_tags: tags,
      title: aiResult.title,
      symptom: aiSymptom.trim(),
      resolution: resolutionParts.join('\n\n'),
      resolve_mode: aiResult.resolve_mode,
      source: 'AI분석',
      pinned: false,
      links: [],
      updated_at: new Date().toISOString()
    });
    if (error) {
      alert(`DB 저장 실패: ${error.message}`);
      return;
    }
    setAiSaved(true);
    await onReload();
  };

  const copyAiScript = async () => {
    if (!aiResult) return;
    const text = aiResult.customer_script || aiResult.steps.join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setAiScriptCopied(true);
      setTimeout(() => setAiScriptCopied(false), 1500);
    } catch {
      alert('복사 실패');
    }
  };

  const startCreate = () => {
    setViewMode('guides');
    setEditingId(null);
    setForm(EMPTY_FORM);
    setCreateOpen((v) => !v);
  };

  const startEdit = (g: AsGuideItem) => {
    setCreateOpen(false);
    setEditingId(g.id);
    setForm({
      category: g.category || '유선/무선단말기',
      equipmentTagsText: (g.equipment_tags || []).join(', '),
      title: g.title || '',
      symptom: g.symptom || '',
      resolution: g.resolution || '',
      resolve_mode: g.resolve_mode || '전화/원격',
      source: g.source || '직접등록',
      pinned: !!g.pinned,
      linksText: formatLinksText(g.links)
    });
  };

  const cancelForm = () => {
    setCreateOpen(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
  };

  const saveGuide = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    const equipment_tags = form.equipmentTagsText
      .split(/[,/\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const payload = {
      category: form.category,
      equipment_tags,
      title: form.title.trim(),
      symptom: form.symptom.trim(),
      resolution: form.resolution.trim(),
      resolve_mode: form.resolve_mode,
      source: form.source,
      pinned: form.pinned,
      links: parseLinksText(form.linksText),
      updated_at: new Date().toISOString()
    };

    if (editingId) {
      const { error } = await supabase.from('as_guides').update(payload).eq('id', editingId);
      if (error) {
        alert(`수정 실패: ${error.message}`);
        return;
      }
    } else {
      const { error } = await supabase.from('as_guides').insert(payload);
      if (error) {
        alert(`저장 실패: ${error.message}`);
        return;
      }
    }
    cancelForm();
    await onReload();
  };

  const togglePin = async (g: AsGuideItem) => {
    await supabase
      .from('as_guides')
      .update({ pinned: !g.pinned, updated_at: new Date().toISOString() })
      .eq('id', g.id);
    await onReload();
  };

  const removeGuide = async (g: AsGuideItem) => {
    if (!confirm(`'${g.title}' 대응 카드를 삭제할까요?\n(최근 5개까지 상단 [복구]에서 되돌릴 수 있습니다)`)) return;
    pushTrashItem('as_guides', 'A/S 대응', g.title, g as unknown as Record<string, unknown>);
    const { error } = await supabase.from('as_guides').delete().eq('id', g.id);
    if (error) {
      alert(`삭제 실패: ${error.message}`);
    }
    if (editingId === g.id) setEditingId(null);
    await onReload();
  };

  const copyResolution = async (g: AsGuideItem) => {
    const text = g.resolution || `${g.title}\n${g.symptom}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(g.id);
      setTimeout(() => setCopiedId((prev) => (prev === g.id ? null : prev)), 1500);
    } catch {
      alert('클립보드 복사 실패');
    }
  };

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(guides, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sidenote_as_guides_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      let rows: Record<string, any>[] = [];
      if (file.name.toLowerCase().endsWith('.json')) {
        const parsed = JSON.parse(await file.text());
        rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed.guides) ? parsed.guides : [];
      } else {
        const buf = await file.arrayBuffer();
        const wb = XLSX.read(buf, { type: 'array' });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });
      }

      const payloads = rows
        .map((r) => {
          const title = String(r.title || r['제목'] || r['증상명'] || r['항목'] || '').trim();
          if (!title) return null;
          const tagsRaw = r.equipment_tags ?? r['장비'] ?? r['모델'] ?? r['장비태그'] ?? '';
          const equipment_tags = Array.isArray(tagsRaw)
            ? tagsRaw.map((x) => String(x).trim()).filter(Boolean)
            : String(tagsRaw)
                .split(/[,/\n]+/)
                .map((s) => s.trim())
                .filter(Boolean);
          const linksRaw = r.links ?? r['링크'] ?? '';
          const links = Array.isArray(linksRaw) ? linksRaw : parseLinksText(String(linksRaw));
          return {
            slug: r.slug ? String(r.slug).trim() : null,
            category: String(r.category || r['카테고리'] || r['분류'] || '유선/무선단말기').trim(),
            equipment_tags,
            title,
            symptom: String(r.symptom || r['증상'] || r['문의내용'] || '').trim(),
            resolution: String(r.resolution || r['대응'] || r['조치내용'] || r['해결방법'] || '').trim(),
            resolve_mode: String(r.resolve_mode || r['처리구분'] || r['방식'] || '전화/원격').trim(),
            source: String(r.source || r['출처'] || '카톡방').trim(),
            pinned: Boolean(r.pinned === true || r.pinned === 'true' || r['고정'] === 'Y'),
            links,
            updated_at: new Date().toISOString()
          };
        })
        .filter((x): x is NonNullable<typeof x> => x !== null);

      if (payloads.length === 0) {
        alert('가져올 수 있는 항목이 없습니다. (title/제목 컬럼을 확인해 주세요)');
        return;
      }

      const withSlug = payloads.filter((p) => p.slug);
      const withoutSlug = payloads.filter((p) => !p.slug).map(({ slug: _s, ...rest }) => rest);

      if (withSlug.length > 0) {
        const { error } = await supabase.from('as_guides').upsert(withSlug, { onConflict: 'slug' });
        if (error) throw error;
      }
      if (withoutSlug.length > 0) {
        const { error } = await supabase.from('as_guides').insert(withoutSlug);
        if (error) throw error;
      }

      alert(`✅ 총 ${payloads.length}건의 A/S 대응 카드를 가져왔습니다!`);
      await onReload();
    } catch (err: any) {
      alert(`가져오기 실패: ${err?.message || err}`);
    } finally {
      setImporting(false);
    }
  };

  const renderFormCard = (isEdit: boolean) => (
    <form
      className="card"
      onSubmit={saveGuide}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 7,
        border: isEdit ? '2px solid var(--accent)' : undefined,
        background: isEdit ? 'var(--accent-soft)' : undefined
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4, color: isEdit ? 'var(--accent)' : '#111827' }}>
        <Wrench size={14} /> {isEdit ? `대응 카드 수정 · ${form.title}` : '새 A/S 대응 카드 등록'}
      </div>
      <input
        value={form.title}
        onChange={(e) => setForm({ ...form, title: e.target.value })}
        placeholder="제목 * (예: 커넥트 리더기 무결성 점검 오류)"
        required
        style={{ fontSize: 12, background: '#fff' }}
      />
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 5 }}>
        <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} style={{ fontSize: 11, padding: '5px 6px', background: '#fff' }}>
          {AS_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select value={form.resolve_mode} onChange={(e) => setForm({ ...form, resolve_mode: e.target.value })} style={{ fontSize: 11, padding: '5px 6px', background: '#fff' }}>
          {AS_RESOLVE_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
        <select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} style={{ fontSize: 11, padding: '5px 6px', background: '#fff' }}>
          {AS_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>
      <input
        value={form.equipmentTagsText}
        onChange={(e) => setForm({ ...form, equipmentTagsText: e.target.value })}
        placeholder="관련 장비 태그 (쉼표구분: 네이버 커넥트, K-1000, NC-8000)"
        style={{ fontSize: 12, background: '#fff' }}
      />
      <textarea
        rows={2}
        value={form.symptom}
        onChange={(e) => setForm({ ...form, symptom: e.target.value })}
        placeholder="증상 / 문의 키워드 (예: 무결성 오류, 결제 안됨, 화면 꺼짐)"
        style={{ fontSize: 12, background: '#fff' }}
      />
      <textarea
        rows={4}
        value={form.resolution}
        onChange={(e) => setForm({ ...form, resolution: e.target.value })}
        placeholder="해결 방법 / 설정 경로 / 비밀번호 / 안내 멘트"
        style={{ fontSize: 12, background: '#fff' }}
      />
      <textarea
        rows={2}
        value={form.linksText}
        onChange={(e) => setForm({ ...form, linksText: e.target.value })}
        placeholder="참고 링크 (줄바꿈 구분, 예: 오케이포스 매뉴얼 | https://okpos.gitbook.io/okpos)"
        style={{ fontSize: 11, background: '#fff' }}
      />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <label style={{ fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
          <input type="checkbox" checked={form.pinned} onChange={(e) => setForm({ ...form, pinned: e.target.checked })} />
          상단 고정 (자주 쓰는 비번/체크리스트)
        </label>
        <div style={{ display: 'flex', gap: 6 }}>
          <button type="button" className="btn-ghost" onClick={cancelForm}>취소</button>
          <button className="btn-primary" type="submit">{isEdit ? '수정 저장' : '저장'}</button>
        </div>
      </div>
    </form>
  );

  const visibleGuides = filtered.slice(0, guideLimit);
  const visibleCompanies = matchedCompanyHistories.slice(0, historyLimit);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <input
        ref={fileInputRef}
        type="file"
        accept=".csv,.xlsx,.xls,.json"
        onChange={handleImportFile}
        style={{ display: 'none' }}
      />

      {missingTable && (
        <div style={{ padding: 10, borderRadius: 8, background: '#fef2f2', border: '1px solid #fecaca', fontSize: 12, color: '#991b1b', lineHeight: 1.5 }}>
          ⚠️ Supabase에 <code>as_guides</code> 테이블이 아직 없습니다.<br />
          Supabase SQL Editor에서 <strong>sidenote_v65_as_guides_seed.sql</strong>을 실행해 주세요.
        </div>
      )}

      {/* 빠른 검색바 + AI 분석 + 추가/가져오기 */}
      <div style={{ display: 'flex', gap: 5, alignItems: 'center', flexWrap: 'wrap' }}>
        <div style={{ position: 'relative', flex: '1 1 170px' }}>
          <input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="장비·증상·비번 또는 업체명 검색 (예: 커넥트, 단골정육점)..."
            style={{ width: '100%', fontSize: 12, padding: '7px 26px 7px 10px' }}
          />
          {search && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              style={{ position: 'absolute', right: 6, top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', padding: 2 }}
              title="검색어 지우기"
            >
              <X size={14} />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={toggleAiPanel}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 3,
            whiteSpace: 'nowrap',
            fontSize: 11,
            fontWeight: 700,
            padding: '6px 9px',
            borderRadius: 8,
            background: aiOpen ? '#4338ca' : '#eef2ff',
            color: aiOpen ? '#fff' : '#3730a3',
            border: '1px solid #c7d2fe'
          }}
          title="기존 OCR용 Gemini 키로 장비·증상 즉시 분석"
        >
          <Sparkles size={13} /> AI 분석
        </button>
        <button className="btn-primary" onClick={startCreate} style={{ display: 'inline-flex', alignItems: 'center', gap: 3, whiteSpace: 'nowrap' }}>
          <Plus size={13} /> {createOpen ? '닫기' : '추가'}
        </button>
        <button
          type="button"
          className="btn-ghost"
          onClick={() => fileInputRef.current?.click()}
          disabled={importing}
          title="카톡방/엑셀 CSV·XLSX·JSON 일괄 가져오기"
          style={{ border: '1px solid #d1d5db', background: '#fff', display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11, padding: '6px 8px', whiteSpace: 'nowrap' }}
        >
          <Upload size={12} /> {importing ? '가져오는중' : '가져오기'}
        </button>
        {guides.length > 0 && (
          <button
            type="button"
            className="btn-ghost"
            onClick={exportJson}
            title="A/S 대응 DB JSON 백업"
            style={{ border: '1px solid #d1d5db', background: '#fff', padding: '6px 7px' }}
          >
            <Download size={12} />
          </button>
        )}
      </div>

      {/* 대응 가이드 / 업체 지원이력 전환 탭 */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, background: '#f3f4f6', padding: 3, borderRadius: 9 }}>
        <button
          type="button"
          onClick={() => setViewMode('guides')}
          style={{
            padding: '5px 8px',
            borderRadius: 7,
            fontSize: 11,
            fontWeight: 700,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            background: viewMode === 'guides' ? '#fff' : 'transparent',
            color: viewMode === 'guides' ? 'var(--accent)' : '#4b5563',
            boxShadow: viewMode === 'guides' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none'
          }}
        >
          <Wrench size={12} /> 대응 가이드 ({filtered.length})
        </button>
        <button
          type="button"
          onClick={() => setViewMode('history')}
          style={{
            padding: '5px 8px',
            borderRadius: 7,
            fontSize: 11,
            fontWeight: 700,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 4,
            background: viewMode === 'history' ? '#fff' : 'transparent',
            color: viewMode === 'history' ? 'var(--accent)' : '#4b5563',
            boxShadow: viewMode === 'history' ? '0 1px 2px rgba(0,0,0,0.08)' : 'none'
          }}
        >
          <Building2 size={12} /> 업체 지원이력 ({matchedCompanyHistories.length})
        </button>
      </div>

      {/* 검색 중 타 탭 결과 바로가기 배너 */}
      {search.trim() && viewMode === 'guides' && matchedCompanyHistories.length > 0 && (
        <button
          type="button"
          onClick={() => setViewMode('history')}
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '6px 10px',
            borderRadius: 8,
            background: '#eff6ff',
            border: '1px solid #bfdbfe',
            color: '#1d4ed8',
            fontSize: 11,
            fontWeight: 700,
            textAlign: 'left'
          }}
        >
          <span>🏢 &apos;{search.trim()}&apos; 일치 업체 지원이력 {matchedCompanyHistories.length}곳 발견</span>
          <span>이력 보기 →</span>
        </button>
      )}

      {/* 🤖 AI 빠른 대응 분석 패널 (기존 OCR Gemini 키 재사용 + 사내 DB 우선 참조) */}
      {aiOpen && (
        <div
          className="card"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: 7,
            background: '#f5f3ff',
            border: '1.5px solid #c4b5fd'
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <strong style={{ fontSize: 12, color: '#4338ca', display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Sparkles size={14} /> AI 현장 대응 분석 (사내 DB 우선 참조)
            </strong>
            <span style={{ fontSize: 10, fontWeight: 700, color: hasGeminiKey ? '#15803d' : '#b91c1c' }}>
              {hasGeminiKey ? '● OCR Gemini 키 연동됨' : '● 설정(⚙️)에서 Gemini 키 필요'}
            </span>
          </div>

          <form onSubmit={runAiDiagnose} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <input
              value={aiEquip}
              onChange={(e) => setAiEquip(e.target.value)}
              placeholder="장비명 / 프로그램 (예: 네이버 커넥트, K-1000, ZED-5, 오케이포스)"
              style={{ fontSize: 12, background: '#fff' }}
            />
            <textarea
              rows={2}
              value={aiSymptom}
              onChange={(e) => setAiSymptom(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  runAiDiagnose();
                }
              }}
              placeholder="증상 / 오류 문구 입력 (예: 카드 꽂으면 무결성 오류 뜨고 결제 안됨 · Ctrl+Enter로 바로 분석)"
              style={{ fontSize: 12, background: '#fff' }}
            />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <span style={{ fontSize: 10, color: '#6b7280' }}>
                🔒 계정·비번 카드는 AI로 전송되지 않습니다.
              </span>
              <button
                type="submit"
                disabled={aiLoading || (!aiEquip.trim() && !aiSymptom.trim())}
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  padding: '6px 12px',
                  borderRadius: 8,
                  background: '#4f46e5',
                  color: '#fff',
                  opacity: aiLoading ? 0.65 : 1
                }}
              >
                {aiLoading ? '분석 중...' : '✨ 대응법 분석'}
              </button>
            </div>
          </form>

          {aiError && (
            <div style={{ fontSize: 11, color: '#991b1b', background: '#fee2e2', padding: '6px 8px', borderRadius: 6 }}>
              ⚠️ {aiError}
            </div>
          )}

          {aiResult && (
            <div style={{ background: '#fff', border: '1px solid #ddd6fe', borderRadius: 8, padding: 9, display: 'flex', flexDirection: 'column', gap: 7 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                  {(() => {
                    const b = resolveModeStyle(aiResult.resolve_mode);
                    return (
                      <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 5, background: b.bg, color: b.color }}>
                        {aiResult.resolve_mode}
                      </span>
                    );
                  })()}
                  <strong style={{ fontSize: 13, color: '#111827' }}>{aiResult.title}</strong>
                </div>
                <button
                  type="button"
                  onClick={saveAiResultToDb}
                  disabled={aiSaved}
                  style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '3px 8px',
                    borderRadius: 6,
                    background: aiSaved ? '#dcfce7' : '#eef2ff',
                    color: aiSaved ? '#166534' : '#3730a3',
                    border: '1px solid #c7d2fe',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {aiSaved ? '✓ DB 저장됨' : '+ A/S DB에 저장'}
                </button>
              </div>

              {aiResult.summary && (
                <div style={{ fontSize: 12, color: '#374151', lineHeight: 1.45 }}>
                  <strong>원인 추정:</strong> {aiResult.summary}
                </div>
              )}

              {aiResult.steps.length > 0 && (
                <div style={{ fontSize: 12, color: '#1f2937', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 7, padding: '6px 8px', lineHeight: 1.55 }}>
                  <div style={{ fontWeight: 700, fontSize: 11, color: '#92400e', marginBottom: 3 }}>🔧 1차 점검 / 해결 순서</div>
                  {aiResult.steps.map((st, idx) => (
                    <div key={idx}>{idx + 1}. {st}</div>
                  ))}
                </div>
              )}

              {aiResult.customer_script && (
                <div style={{ fontSize: 11, color: '#1e3a8a', background: '#eff6ff', border: '1px solid #bfdbfe', borderRadius: 7, padding: '6px 8px', lineHeight: 1.5 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 3 }}>
                    <strong style={{ fontSize: 11 }}>📞 점주 안내 멘트</strong>
                    <button
                      type="button"
                      onClick={copyAiScript}
                      style={{ fontSize: 10, fontWeight: 700, color: aiScriptCopied ? '#15803d' : '#1d4ed8', display: 'inline-flex', alignItems: 'center', gap: 2 }}
                    >
                      {aiScriptCopied ? <Check size={11} /> : <Copy size={11} />} {aiScriptCopied ? '복사됨' : '멘트 복사'}
                    </button>
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{aiResult.customer_script}</div>
                </div>
              )}

              {aiResult.visit_kit.length > 0 && (
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                  <span style={{ fontSize: 10, fontWeight: 700, color: '#991b1b' }}>🎒 방문 지참:</span>
                  {aiResult.visit_kit.map((k, idx) => (
                    <span key={idx} style={{ fontSize: 10, padding: '1px 6px', borderRadius: 5, background: '#fee2e2', color: '#991b1b', fontWeight: 600 }}>
                      {k}
                    </span>
                  ))}
                </div>
              )}

              {aiResult.matched_db_titles.length > 0 && (
                <div style={{ fontSize: 10, color: '#6b7280' }}>
                  📚 참고한 사내 DB: {aiResult.matched_db_titles.join(' · ')}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {viewMode === 'guides' ? (
        <>
          {/* 자주 찾는 원탭 빠른 검색 */}
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
            {[
              { label: '🔑 비번/계정', q: '비번' },
              { label: '커넥트', q: '커넥트' },
              { label: '토스프론트', q: '프론트' },
              { label: '1901/단말기', q: '단말기' },
              { label: '포스', q: '포스' },
              { label: '프린터/영수증', q: '영수증' },
              { label: '취소/CS', q: '취소' }
            ].map((chip) => {
              const active = search.trim() === chip.q;
              return (
                <button
                  key={chip.q}
                  type="button"
                  onClick={() => onSearchChange(active ? '' : chip.q)}
                  style={{
                    fontSize: 10,
                    padding: '2px 7px',
                    borderRadius: 999,
                    fontWeight: 700,
                    border: active ? '1px solid var(--accent)' : '1px solid #e5e7eb',
                    background: active ? 'var(--accent)' : '#fff',
                    color: active ? '#fff' : '#374151'
                  }}
                >
                  {chip.label}
                </button>
              );
            })}
          </div>

          {/* 카테고리 필터 */}
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {['ALL', ...AS_CATEGORIES].map((cat) => (
              <button
                key={cat}
                onClick={() => setCatFilter(cat)}
                style={{
                  fontSize: 11,
                  padding: '3px 8px',
                  borderRadius: 999,
                  fontWeight: 700,
                  background: catFilter === cat ? 'var(--accent)' : '#f3f4f6',
                  color: catFilter === cat ? '#fff' : '#374151'
                }}
              >
                {cat === 'ALL' ? `전체 (${guides.length})` : cat}
              </button>
            ))}
          </div>

          {/* 처리구분 필터 */}
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: 10, color: '#6b7280', fontWeight: 700 }}>구분:</span>
            {['ALL', ...AS_RESOLVE_MODES].map((m) => (
              <button
                key={m}
                onClick={() => setModeFilter(m)}
                style={{
                  fontSize: 10,
                  padding: '2px 7px',
                  borderRadius: 6,
                  fontWeight: 700,
                  border: modeFilter === m ? '1px solid var(--accent)' : '1px solid #e5e7eb',
                  background: modeFilter === m ? 'var(--accent-soft)' : '#fff',
                  color: modeFilter === m ? 'var(--accent)' : '#4b5563'
                }}
              >
                {m === 'ALL' ? '전체' : m}
              </button>
            ))}
            <span style={{ marginLeft: 'auto', fontSize: 11, color: '#6b7280', fontWeight: 600 }}>
              {search.trim() ? `관련도순 ${filtered.length}건` : `${filtered.length}건`}
            </span>
          </div>

          {createOpen && !editingId && renderFormCard(false)}

          {/* 대응 카드 목록 (평소엔 컴팩트 아코디언 · 검색 시 상위 3건 자동 펼침) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {visibleGuides.map((g, cardIdx) => {
              if (editingId === g.id) {
                return <div key={g.id}>{renderFormCard(true)}</div>;
              }
              const badge = resolveModeStyle(g.resolve_mode);
              const isSearching = Boolean(search.trim());
              const autoOpen = isSearching && cardIdx < 3 && !collapsedOverride[g.id];
              const isOpen = !!expandedIds[g.id] || autoOpen;
              const isFullText = !!expandedIds[g.id];
              const snippetInfo = isSearching && !isFullText
                ? buildMatchingSnippet(g.resolution || '', search, 5)
                : { text: g.resolution || '', truncated: false };

              const toggleCardOpen = () => {
                if (isOpen) {
                  setExpandedIds((prev) => ({ ...prev, [g.id]: false }));
                  setCollapsedOverride((prev) => ({ ...prev, [g.id]: true }));
                } else {
                  setExpandedIds((prev) => ({ ...prev, [g.id]: true }));
                  setCollapsedOverride((prev) => ({ ...prev, [g.id]: false }));
                }
              };

              return (
                <div
                  key={g.id}
                  className="card"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: isOpen ? 6 : 3,
                    padding: isOpen ? '9px 10px' : '7px 10px',
                    borderLeft: g.pinned ? '3px solid var(--accent)' : undefined,
                    cursor: 'pointer'
                  }}
                  onClick={toggleCardOpen}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                        {g.pinned && <span title="상단고정" style={{ fontSize: 11 }}>📌</span>}
                        <strong style={{ fontSize: 12.5, color: '#111827', lineHeight: 1.35 }}>
                          <HighlightText text={g.title} query={search} />
                        </strong>
                        <span style={{ fontSize: 10, color: '#9ca3af', marginLeft: 2 }}>{isOpen ? '▲' : '▼'}</span>
                      </div>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                        <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 5, background: badge.bg, color: badge.color }}>
                          {g.resolve_mode}
                        </span>
                        <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 5, background: '#eef2ff', color: '#4338ca' }}>
                          {g.category}
                        </span>
                        {(g.equipment_tags || []).slice(0, isOpen ? 10 : 3).map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={(e) => { e.stopPropagation(); onSearchChange(tag); }}
                            style={{
                              fontSize: 10,
                              fontWeight: 600,
                              padding: '1px 5px',
                              borderRadius: 5,
                              background: '#f0fdf4',
                              color: '#15803d',
                              border: '1px solid #bbf7d0'
                            }}
                            title={`'${tag}' 장비로 필터`}
                          >
                            #<HighlightText text={tag} query={search} />
                          </button>
                        ))}
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 2, flexShrink: 0 }} onClick={(e) => e.stopPropagation()}>
                      <button
                        className="btn-ghost"
                        title="대응 내용 복사 (문자/카톡 붙여넣기)"
                        onClick={() => copyResolution(g)}
                        style={{ color: copiedId === g.id ? '#16a34a' : undefined }}
                      >
                        {copiedId === g.id ? <Check size={13} /> : <Copy size={13} />}
                      </button>
                      <button
                        className="btn-ghost"
                        title={g.pinned ? '고정 해제' : '상단 고정'}
                        onClick={() => togglePin(g)}
                        style={{ color: g.pinned ? 'var(--accent)' : undefined }}
                      >
                        <Pin size={13} />
                      </button>
                      <button className="btn-ghost" title="수정" onClick={() => startEdit(g)}><Pencil size={13} /></button>
                      <button className="btn-ghost" title="삭제" onClick={() => removeGuide(g)}><Trash2 size={13} /></button>
                    </div>
                  </div>

                  {isOpen && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }} onClick={(e) => e.stopPropagation()}>
                      {g.symptom && (
                        <div style={{ fontSize: 11, color: '#6b7280', background: '#f9fafb', padding: '4px 7px', borderRadius: 6 }}>
                          <strong>증상/키워드:</strong> <HighlightText text={g.symptom} query={search} />
                        </div>
                      )}

                      {g.resolution && (
                        <div
                          style={{
                            fontSize: 12,
                            color: '#1f2937',
                            whiteSpace: 'pre-wrap',
                            lineHeight: 1.5,
                            background: '#fffbeb',
                            border: '1px solid #fde68a',
                            padding: '6px 8px',
                            borderRadius: 7
                          }}
                        >
                          <HighlightText text={isFullText ? g.resolution : snippetInfo.text} query={search} />
                        </div>
                      )}

                      {snippetInfo.truncated && !isFullText && (
                        <button
                          type="button"
                          onClick={() => setExpandedIds((prev) => ({ ...prev, [g.id]: true }))}
                          style={{ alignSelf: 'flex-start', fontSize: 11, color: 'var(--accent)', fontWeight: 700, padding: 0 }}
                        >
                          본문 전체 보기 ▼
                        </button>
                      )}

                      {g.links && g.links.length > 0 && (
                        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap', marginTop: 2 }}>
                          {g.links.map((lk, idx) => (
                            <a
                              key={idx}
                              href={lk.url}
                              target="_blank"
                              rel="noreferrer"
                              style={{
                                fontSize: 11,
                                fontWeight: 600,
                                padding: '3px 8px',
                                borderRadius: 6,
                                background: '#eff6ff',
                                color: '#1d4ed8',
                                border: '1px solid #bfdbfe',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 3,
                                textDecoration: 'none'
                              }}
                            >
                              <ExternalLink size={11} /> {lk.label}
                            </a>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {filtered.length > guideLimit && (
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setGuideLimit((n) => n + 15)}
                style={{ border: '1px solid #d1d5db', padding: '7px 0', fontWeight: 700, fontSize: 12 }}
              >
                나머지 {filtered.length - guideLimit}건 더 보기
              </button>
            )}

            {!missingTable && filtered.length === 0 && (
              <div style={{ textAlign: 'center', padding: 20, fontSize: 12, color: '#9ca3af', display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'center' }}>
                <div>
                  {guides.length === 0
                    ? '등록된 A/S 대응 카드가 없습니다. 시드 SQL을 실행하거나 [+ 추가] / [가져오기]를 이용해 주세요.'
                    : `'${search}' 대응 가이드 검색 결과가 없습니다.`}
                </div>
                {search.trim() && matchedCompanyHistories.length > 0 && (
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={() => setViewMode('history')}
                    style={{ fontSize: 12, padding: '6px 12px' }}
                  >
                    🏢 &apos;{search.trim()}&apos; 업체 지원이력 {matchedCompanyHistories.length}곳 보기
                  </button>
                )}
              </div>
            )}
          </div>
        </>
      ) : (
        /* 🏢 업체별 지원이력 검색 뷰 */
        <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
            <label style={{ fontSize: 11, color: '#4b5563', display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer', fontWeight: 600 }}>
              <input
                type="checkbox"
                checked={onlyRichHistory}
                onChange={(e) => setOnlyRichHistory(e.target.checked)}
              />
              상세내용 있는 이력만 보기
            </label>
            <span style={{ fontSize: 11, color: '#6b7280', fontWeight: 600 }}>
              {loadingCompanies ? '업체 이력 불러오는 중...' : `이력 보유 ${companiesWithHistory.length}곳 중 ${matchedCompanyHistories.length}곳`}
            </span>
          </div>

          {companiesWithHistory.length === 0 && !loadingCompanies && (
            <div style={{ padding: 14, borderRadius: 8, background: '#f9fafb', border: '1px solid #e5e7eb', fontSize: 12, color: '#4b5563', lineHeight: 1.55 }}>
              아직 반영된 업체 지원이력이 없습니다.<br />
              <strong>[업체] 탭 → [CSV/엑셀/JSON]</strong>에서 <code>vzon_support_history_FULL_*.json</code> 파일을 올리면 1,359곳 이력이 바로 연동됩니다.
            </div>
          )}

          {visibleCompanies.map(({ company, events, totalEvents, richCount }) => {
            const isAllOpen = !!expandedCompanyHist[company.id];
            const showEvents = isAllOpen ? events : events.slice(0, 5);

            return (
              <div key={company.id} className="card" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                      <strong style={{ fontSize: 13, color: '#111827' }}>
                        <HighlightText text={company.name} query={search} />
                      </strong>
                      {company.van && (
                        <span style={{ fontSize: 10, fontWeight: 800, padding: '1px 5px', borderRadius: 5, background: '#dbeafe', color: '#1d4ed8' }}>
                          {company.van}
                        </span>
                      )}
                      <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 5px', borderRadius: 5, background: '#f3f4f6', color: '#374151' }}>
                        총 {totalEvents}건{richCount > 0 ? ` · 상세 ${richCount}건` : ''}
                      </span>
                    </div>
                    {(company.biz_no || company.tel || company.mobile) && (
                      <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2 }}>
                        {[company.biz_no, company.tel || company.mobile].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </div>
                  {onOpenCompany && (
                    <button
                      type="button"
                      onClick={() => onOpenCompany({ id: company.id, name: company.name, bizNo: company.biz_no })}
                      style={{
                        fontSize: 11,
                        fontWeight: 700,
                        padding: '4px 8px',
                        borderRadius: 7,
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)',
                        border: '1px solid var(--accent-border)',
                        whiteSpace: 'nowrap',
                        flexShrink: 0
                      }}
                    >
                      업체정보 ↗
                    </button>
                  )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {showEvents.map((h, idx) => {
                    const orderOnly = isOrderOnlySummary(h);
                    const typeLbl = formatHistoryType(h.type);
                    const statusLbl = formatHistoryStatus(h.status);
                    return (
                      <div
                        key={idx}
                        style={{
                          padding: '5px 7px',
                          borderRadius: 6,
                          background: orderOnly ? '#f9fafb' : '#fffbeb',
                          border: orderOnly ? '1px solid #e5e7eb' : '1px solid #fde68a',
                          fontSize: 11,
                          lineHeight: 1.45
                        }}
                      >
                        <div style={{ fontSize: 10, color: '#4b5563', display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                          <span style={{ fontWeight: 700, color: 'var(--accent)' }}>{h.date || '-'}</span>
                          {typeLbl && (
                            <span style={{ padding: '0 4px', borderRadius: 4, background: '#e0e7ff', color: '#3730a3', fontWeight: 700 }}>
                              {typeLbl}
                            </span>
                          )}
                          {statusLbl && (
                            <span style={{ padding: '0 4px', borderRadius: 4, background: '#dcfce7', color: '#166534', fontWeight: 700 }}>
                              {statusLbl}
                            </span>
                          )}
                          {h.charger && (
                            <span>
                              · <HighlightText text={h.charger} query={search} />
                            </span>
                          )}
                          {h.orderNo && (
                            <span style={{ color: '#9ca3af' }}>
                              <HighlightText text={h.orderNo} query={search} />
                            </span>
                          )}
                        </div>
                        {!orderOnly && h.summary && (
                          <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word', color: '#1f2937', marginTop: 3 }}>
                            <HighlightText text={h.summary} query={search} />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {events.length > 5 && (
                  <button
                    type="button"
                    onClick={() => setExpandedCompanyHist((prev) => ({ ...prev, [company.id]: !prev[company.id] }))}
                    style={{ alignSelf: 'flex-start', fontSize: 11, color: 'var(--accent)', fontWeight: 700, padding: 0 }}
                  >
                    {isAllOpen ? '이력 접기 ▲' : `이력 전체 보기 (${events.length}건) ▼`}
                  </button>
                )}
              </div>
            );
          })}

          {matchedCompanyHistories.length > historyLimit && (
            <button
              type="button"
              className="btn-ghost"
              onClick={() => setHistoryLimit((n) => n + 20)}
              style={{ border: '1px solid #d1d5db', padding: '7px 0', fontWeight: 700, fontSize: 12 }}
            >
              업체 더 보기 ({historyLimit} / {matchedCompanyHistories.length})
            </button>
          )}

          {companiesWithHistory.length > 0 && matchedCompanyHistories.length === 0 && (
            <div style={{ textAlign: 'center', padding: 20, fontSize: 12, color: '#9ca3af' }}>
              &apos;{search}&apos;와 일치하는 업체 지원이력이 없습니다.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
