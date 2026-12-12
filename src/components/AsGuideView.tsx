import { useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Pencil,
  Pin,
  Plus,
  Trash2,
  Upload,
  Wrench,
  X
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { supabase } from '../lib/supabase';
import { pushTrashItem } from '../lib/trashStack';
import {
  AS_CATEGORIES,
  AS_RESOLVE_MODES,
  AS_SOURCES,
  AsGuideItem,
  AsGuideLink,
  matchesAsGuide,
  resolveModeStyle
} from '../lib/asGuideMatch';

type Props = {
  guides: AsGuideItem[];
  missingTable: boolean;
  search: string;
  onSearchChange: (v: string) => void;
  onReload: () => Promise<void>;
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

export function AsGuideView({ guides, missingTable, search, onSearchChange, onReload }: Props) {
  const [catFilter, setCatFilter] = useState('ALL');
  const [modeFilter, setModeFilter] = useState('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const filtered = useMemo(() => {
    return guides.filter((g) => {
      if (catFilter !== 'ALL' && g.category !== catFilter) return false;
      if (modeFilter !== 'ALL' && g.resolve_mode !== modeFilter) return false;
      return matchesAsGuide(g, search);
    });
  }, [guides, catFilter, modeFilter, search]);

  const startCreate = () => {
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
          Supabase SQL Editor에서 <strong>1) supabase_upgrade_v65_as_guides.sql</strong> → <strong>2) sidenote_v65_as_guides_seed.sql</strong> 순서로 실행해 주세요.
        </div>
      )}

      {/* 빠른 검색바 + 추가/가져오기 */}
      <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <input
            value={search}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="장비·증상·비번 빠른검색 (예: 커넥트 무결성, 1784, 키인, 포스 느림)..."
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
          {filtered.length}건
        </span>
      </div>

      {createOpen && !editingId && renderFormCard(false)}

      {/* 대응 카드 목록 */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
        {filtered.map((g) => {
          if (editingId === g.id) {
            return <div key={g.id}>{renderFormCard(true)}</div>;
          }
          const badge = resolveModeStyle(g.resolve_mode);
          const isLong = (g.resolution || '').length > 260;
          const isExpanded = !!expandedIds[g.id];

          return (
            <div
              key={g.id}
              className="card"
              style={{
                display: 'flex',
                flexDirection: 'column',
                gap: 5,
                borderLeft: g.pinned ? '3px solid var(--accent)' : undefined
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 6 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4, flexWrap: 'wrap' }}>
                    {g.pinned && <span title="상단고정" style={{ fontSize: 11 }}>📌</span>}
                    <strong style={{ fontSize: 13, color: '#111827' }}>{g.title}</strong>
                  </div>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 5, background: badge.bg, color: badge.color }}>
                      {g.resolve_mode}
                    </span>
                    <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 5, background: '#eef2ff', color: '#4338ca' }}>
                      {g.category}
                    </span>
                    {g.source && (
                      <span style={{ fontSize: 10, padding: '1px 5px', borderRadius: 5, background: '#f3f4f6', color: '#6b7280' }}>
                        {g.source}
                      </span>
                    )}
                    {(g.equipment_tags || []).map((tag) => (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => onSearchChange(tag)}
                        style={{
                          fontSize: 10,
                          fontWeight: 600,
                          padding: '1px 6px',
                          borderRadius: 5,
                          background: '#f0fdf4',
                          color: '#15803d',
                          border: '1px solid #bbf7d0'
                        }}
                        title={`'${tag}' 장비로 필터`}
                      >
                        #{tag}
                      </button>
                    ))}
                  </div>
                </div>
                <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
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

              {g.symptom && (
                <div style={{ fontSize: 11, color: '#6b7280', background: '#f9fafb', padding: '4px 7px', borderRadius: 6 }}>
                  <strong>증상/키워드:</strong> {g.symptom}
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
                    borderRadius: 7,
                    maxHeight: isLong && !isExpanded ? 115 : undefined,
                    overflow: isLong && !isExpanded ? 'hidden' : undefined
                  }}
                >
                  {g.resolution}
                </div>
              )}

              {isLong && (
                <button
                  type="button"
                  onClick={() => setExpandedIds((prev) => ({ ...prev, [g.id]: !prev[g.id] }))}
                  style={{ alignSelf: 'flex-start', fontSize: 11, color: 'var(--accent)', fontWeight: 700, padding: 0 }}
                >
                  {isExpanded ? '접기 ▲' : '전체 보기 ▼'}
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
          );
        })}

        {!missingTable && filtered.length === 0 && (
          <div style={{ textAlign: 'center', padding: 24, fontSize: 12, color: '#9ca3af' }}>
            {guides.length === 0
              ? '등록된 A/S 대응 카드가 없습니다. 시드 SQL을 실행하거나 [+ 추가] / [가져오기]를 이용해 주세요.'
              : `'${search}' 검색 결과가 없습니다.`}
          </div>
        )}
      </div>
    </div>
  );
}
