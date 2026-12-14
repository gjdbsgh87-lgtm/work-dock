import { useEffect, useRef, useState } from 'react';
import { Camera, Cpu, Pencil, Trash2, Wrench, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { PhotoItem, uploadCompressedPhoto } from '../lib/imageUpload';
import { pushTrashItem } from '../lib/trashStack';
import { extractImagesFromClipboardEvent, readImagesFromClipboard } from '../lib/clipboardImage';
import { EquipmentItem, fetchEquipmentsCached, normalizeEquipKey } from '../lib/equipmentMatch';
import { AsGuideItem, fetchAsGuidesCached, findAsGuidesForEquipment, resolveModeStyle } from '../lib/asGuideMatch';
import { PhotoStrip } from './PhotoStrip';
import { AsGuideView } from './AsGuideView';

const CATEGORIES = ['유선단말기', '무선단말기', 'POS', '서명패드', '커넥트/키오스크', '부품/기타'];
const PHOTO_TAGS = ['정면', '후면/포트', '케이블/구성품', '설치예시'];

const EMPTY_FORM = {
  model_code: '',
  aliasesText: '',
  category: '유선단말기',
  van_maker: '',
  spec_memo: '',
  photos: [] as PhotoItem[]
};

export function EquipmentTab({ onOpenCompany }: { onOpenCompany?: (target: { id?: string; name?: string; bizNo?: string }) => void }) {
  const [subTab, setSubTab] = useState<'catalog' | 'as'>('catalog');
  const [items, setItems] = useState<EquipmentItem[]>([]);
  const [asGuides, setAsGuides] = useState<AsGuideItem[]>([]);
  const [asMissingTable, setAsMissingTable] = useState(false);
  const [asSearch, setAsSearch] = useState('');
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('ALL');
  const [createOpen, setCreateOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [photoTag, setPhotoTag] = useState('정면');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [lightboxItem, setLightboxItem] = useState<EquipmentItem | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const editCardRef = useRef<HTMLFormElement | null>(null);

  const loadAll = async () => {
    setItems(await fetchEquipmentsCached());
  };

  const loadAsGuides = async () => {
    const res = await fetchAsGuidesCached();
    setAsGuides(res.items);
    setAsMissingTable(res.missingTable);
  };

  useEffect(() => {
    loadAll();
    loadAsGuides();
    const ch = supabase
      .channel('realtime-equipments-v65')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'equipments' }, loadAll)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'as_guides' }, loadAsGuides)
      .subscribe();
    const onRestored = () => {
      loadAll();
      loadAsGuides();
    };
    window.addEventListener('sidenote:restored', onRestored);
    return () => {
      window.removeEventListener('sidenote:restored', onRestored);
      supabase.removeChannel(ch);
    };
  }, []);

  useEffect(() => {
    if (editingId && editCardRef.current) {
      editCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [editingId]);

  const openAsForEquipment = (modelCode: string) => {
    setLightboxItem(null);
    setAsSearch(modelCode);
    setSubTab('as');
  };

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setUploadingPhoto(true);
    try {
      const added: PhotoItem[] = [];
      for (const f of files) {
        added.push(await uploadCompressedPhoto(f, 'equipments', photoTag));
      }
      setForm((prev) => ({ ...prev, photos: [...prev.photos, ...added] }));
    } catch {
      alert('사진 업로드 실패. 네트워크를 확인해 주세요.');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const saveEquipment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.model_code.trim()) return;
    const aliases = form.aliasesText
      .split(/[,/\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    const payload = {
      model_code: form.model_code.trim(),
      aliases,
      category: form.category,
      van_maker: form.van_maker.trim(),
      spec_memo: form.spec_memo.trim(),
      photos: form.photos
    };

    if (editingId) {
      await supabase.from('equipments').update(payload).eq('id', editingId);
    } else {
      await supabase.from('equipments').insert(payload);
    }
    setForm(EMPTY_FORM);
    setEditingId(null);
    setCreateOpen(false);
    loadAll();
  };

  const startEdit = (eq: EquipmentItem) => {
    setCreateOpen(false);
    setEditingId(eq.id);
    setForm({
      model_code: eq.model_code || '',
      aliasesText: (eq.aliases || []).join(', '),
      category: eq.category || '유선단말기',
      van_maker: eq.van_maker || '',
      spec_memo: eq.spec_memo || '',
      photos: eq.photos || []
    });
  };

  const cancelForm = () => {
    setCreateOpen(false);
    setEditingId(null);
    setForm(EMPTY_FORM);
  };

  const uploadEquipmentFiles = async (files: File[]) => {
    if (files.length === 0) return;
    setUploadingPhoto(true);
    try {
      const uploaded: PhotoItem[] = [];
      for (const f of files) {
        uploaded.push(await uploadCompressedPhoto(f, 'equipments', photoTag));
      }
      setForm((prev) => ({ ...prev, photos: [...prev.photos, ...uploaded] }));
    } catch {
      alert('사진 업로드 실패');
    } finally {
      setUploadingPhoto(false);
    }
  };

  const handlePasteEquipmentPhoto = async () => {
    const res = await readImagesFromClipboard();
    if (res.error) { alert(res.error); return; }
    await uploadEquipmentFiles(res.files);
  };

  const removeEquipment = async (id: string) => {
    const target = items.find((item) => item.id === id);
    if (!confirm(`'${target?.model_code || '이 장비'}'을(를) 도감에서 삭제할까요?\n(삭제 후 최근 5개까지 상단 [복구]에서 되돌릴 수 있습니다)`)) return;
    if (target) {
      pushTrashItem('equipments', '장비도감', target.model_code || '장비', target as unknown as Record<string, unknown>);
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
    if (editingId === id) setEditingId(null);
    const { error } = await supabase.from('equipments').delete().eq('id', id);
    if (error) {
      alert(`장비 삭제 실패: ${error.message}`);
    }
    await loadAll();
  };

  const filtered = items.filter((eq) => {
    if (catFilter !== 'ALL' && eq.category !== catFilter) return false;
    const q = search.trim();
    if (!q) return true;
    const nq = normalizeEquipKey(q);
    const hay = `${eq.model_code} ${(eq.aliases || []).join(' ')} ${eq.van_maker} ${eq.category} ${eq.spec_memo}`;
    return hay.toLowerCase().includes(q.toLowerCase()) || normalizeEquipKey(hay).includes(nq);
  });

  const renderFormCard = (isEdit: boolean) => (
    <form
      ref={isEdit ? editCardRef : undefined}
      className="card"
      onSubmit={saveEquipment}
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: 7,
        border: isEdit ? '2px solid var(--accent)' : undefined,
        background: isEdit ? 'var(--accent-soft)' : undefined
      }}
    >
      <div style={{ fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 4, color: isEdit ? 'var(--accent)' : '#111827' }}>
        <Cpu size={14} /> {isEdit ? `장비 수정 중 · ${form.model_code}` : '새 장비 등록'}
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        <input
          value={form.model_code}
          onChange={(e) => setForm({ ...form, model_code: e.target.value })}
          placeholder="대표 모델명 * (예: K-1000)"
          required
          style={{ fontSize: 12, background: '#fff' }}
        />
        <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} style={{ fontSize: 12, padding: '5px 7px', background: '#fff' }}>
          {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
        <input
          value={form.aliasesText}
          onChange={(e) => setForm({ ...form, aliasesText: e.target.value })}
          placeholder="별칭 (쉼표구분: K1000, 케이1000)"
          style={{ fontSize: 12, background: '#fff' }}
        />
        <input
          value={form.van_maker}
          onChange={(e) => setForm({ ...form, van_maker: e.target.value })}
          placeholder="제조사/VAN (예: NICE, KIS)"
          style={{ fontSize: 12, background: '#fff' }}
        />
      </div>
      <textarea
        rows={2}
        value={form.spec_memo}
        onPaste={(e) => {
          const imgs = extractImagesFromClipboardEvent(e);
          if (imgs.length > 0) { e.preventDefault(); uploadEquipmentFiles(imgs); }
        }}
        onChange={(e) => setForm({ ...form, spec_memo: e.target.value })}
        placeholder="포트/케이블/커넥트 연결 팁 (예: 시리얼 COM1, 젠더 필요 등)"
        style={{ fontSize: 12, background: '#fff' }}
      />
      <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
        <select value={photoTag} onChange={(e) => setPhotoTag(e.target.value)} style={{ fontSize: 11, padding: '5px 7px', background: '#fff' }}>
          {PHOTO_TAGS.map((t) => <option key={t} value={t}>{t}</option>)}
        </select>
        <button
          type="button"
          className="btn-ghost"
          onClick={() => photoInputRef.current?.click()}
          disabled={uploadingPhoto}
          style={{ border: '1px solid #d1d5db', background: '#fff', display: 'inline-flex', alignItems: 'center', gap: 4 }}
        >
          <Camera size={13} /> {uploadingPhoto ? '압축중...' : '사진 추가'}
        </button>
        <button
          type="button"
          className="btn-ghost"
          onClick={handlePasteEquipmentPhoto}
          disabled={uploadingPhoto}
          style={{ border: '1px solid #d1d5db', background: '#fff', display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 11 }}
          title="복사한 사진 붙여넣기 (Ctrl+V)"
        >
          📋 붙여넣기
        </button>
      </div>
      <PhotoStrip photos={form.photos} onRemove={(idx) => setForm((prev) => ({ ...prev, photos: prev.photos.filter((_, i) => i !== idx) }))} />
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6 }}>
        <button type="button" className="btn-ghost" onClick={cancelForm}>취소</button>
        <button className="btn-primary" type="submit">{isEdit ? '수정 저장' : '저장'}</button>
      </div>
    </form>
  );

  const lightboxGuides = lightboxItem ? findAsGuidesForEquipment(lightboxItem, asGuides) : [];

  return (
    <div className="panel">
      <input ref={photoInputRef} type="file" accept="image/*" multiple onChange={handlePhotoPick} style={{ display: 'none' }} />

      {/* 서브탭 전환: 장비도감 | A/S 대응 */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 4,
          background: '#f3f4f6',
          padding: 3,
          borderRadius: 10
        }}
      >
        <button
          type="button"
          onClick={() => setSubTab('catalog')}
          style={{
            padding: '6px 8px',
            borderRadius: 8,
            fontSize: 12,
            fontWeight: 700,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 5,
            background: subTab === 'catalog' ? '#fff' : 'transparent',
            color: subTab === 'catalog' ? 'var(--accent)' : '#4b5563',
            boxShadow: subTab === 'catalog' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none'
          }}
        >
          <Cpu size={14} /> 장비도감 ({items.length})
        </button>
        <button
          type="button"
          onClick={() => setSubTab('as')}
          style={{
            padding: '6px 8px',
            borderRadius: 8,
            fontSize: 12,
            fontWeight: 700,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 5,
            background: subTab === 'as' ? '#fff' : 'transparent',
            color: subTab === 'as' ? 'var(--accent)' : '#4b5563',
            boxShadow: subTab === 'as' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none'
          }}
        >
          <Wrench size={14} /> A/S 대응 ({asGuides.length})
        </button>
      </div>

      {subTab === 'as' ? (
        <AsGuideView
          guides={asGuides}
          missingTable={asMissingTable}
          search={asSearch}
          onSearchChange={setAsSearch}
          onReload={loadAsGuides}
          onOpenCompany={onOpenCompany}
        />
      ) : (
        <>
          <div style={{ display: 'flex', gap: 6 }}>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="장비명 검색 (예: k1000, K-1000, NC5000, 커넥트)..."
              style={{ flex: 1, fontSize: 12, padding: '7px 10px' }}
            />
            <button
              className="btn-primary"
              onClick={() => {
                setEditingId(null);
                setForm(EMPTY_FORM);
                setCreateOpen((v) => !v);
              }}
            >
              {createOpen ? '닫기' : '+ 장비'}
            </button>
          </div>

          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {['ALL', ...CATEGORIES].map((cat) => (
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
                {cat === 'ALL' ? `전체 (${items.length})` : cat}
              </button>
            ))}
          </div>

          <div style={{ fontSize: 11, color: '#6b7280', background: 'var(--accent-soft)', padding: '6px 9px', borderRadius: 8 }}>
            💡 하이픈(<code>-</code>)·띄어쓰기·대소문자(예: <strong>K-1000 / k1000</strong>)는 자동 통합 인식되어 <strong>달력·업무기록·지도·A/S 대응</strong>과 자동 연동됩니다.
          </div>

          {createOpen && !editingId && renderFormCard(false)}

          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {filtered.map((eq) => {
              if (editingId === eq.id) {
                return <div key={eq.id}>{renderFormCard(true)}</div>;
              }
              const thumb = eq.photos && eq.photos.length > 0 ? eq.photos[0].url : null;
              const matchedAs = findAsGuidesForEquipment(eq, asGuides);
              return (
                <div key={eq.id} className="card" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                  <div
                    onClick={() => setLightboxItem(eq)}
                    style={{
                      width: 64,
                      height: 64,
                      borderRadius: 8,
                      background: '#f3f4f6',
                      border: '1px solid #e5e7eb',
                      flexShrink: 0,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      overflow: 'hidden',
                      cursor: 'pointer'
                    }}
                  >
                    {thumb ? (
                      <img src={thumb} alt={eq.model_code} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <div style={{ textAlign: 'center', color: '#9ca3af', fontSize: 10 }}>
                        <Camera size={16} />
                        <div>사진없음</div>
                      </div>
                    )}
                  </div>

                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 5, flexWrap: 'wrap' }}>
                        <strong style={{ fontSize: 13 }}>{eq.model_code}</strong>
                        <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 6, background: '#eef2ff', color: '#4338ca' }}>{eq.category}</span>
                        {eq.van_maker && <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 6px', borderRadius: 6, background: '#f3f4f6', color: '#374151' }}>{eq.van_maker}</span>}
                        {matchedAs.length > 0 && (
                          <button
                            type="button"
                            onClick={() => openAsForEquipment(eq.model_code)}
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              padding: '1px 6px',
                              borderRadius: 6,
                              background: '#fef3c7',
                              color: '#92400e',
                              border: '1px solid #fde68a'
                            }}
                            title="이 장비의 A/S 대응 카드 바로 보기"
                          >
                            🛠️ A/S {matchedAs.length}건
                          </button>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: 2, flexShrink: 0 }}>
                        <button className="btn-ghost" title="이 자리에서 수정/사진추가" onClick={() => startEdit(eq)}><Pencil size={13} /></button>
                        <button className="btn-ghost" title="삭제" onClick={() => removeEquipment(eq.id)}><Trash2 size={13} /></button>
                      </div>
                    </div>
                    {eq.aliases && eq.aliases.length > 0 && (
                      <div style={{ fontSize: 11, color: '#6b7280', marginTop: 2 }}>별칭: {eq.aliases.join(', ')}</div>
                    )}
                    {eq.spec_memo && (
                      <div style={{ fontSize: 11, color: '#374151', marginTop: 3, whiteSpace: 'pre-wrap', lineHeight: 1.4 }}>{eq.spec_memo}</div>
                    )}
                    {eq.photos && eq.photos.length > 1 && (
                      <div style={{ fontSize: 10, color: 'var(--accent)', marginTop: 3, fontWeight: 600 }}>사진 {eq.photos.length}장 (썸네일 클릭해 확대)</div>
                    )}
                  </div>
                </div>
              );
            })}
            {filtered.length === 0 && (
              <div style={{ textAlign: 'center', padding: 24, fontSize: 12, color: '#9ca3af' }}>
                등록된 장비가 없습니다. [+ 장비] 버튼으로 추가하거나 SQL v12를 실행해 주세요.
              </div>
            )}
          </div>
        </>
      )}

      {lightboxItem && (
        <div
          onClick={() => setLightboxItem(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90, padding: 14 }}
        >
          <div className="card" onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 420, maxHeight: '88vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ position: 'sticky', top: -12, zIndex: 25, background: '#fff', margin: '-12px -12px 0 -12px', padding: '12px 12px 10px 12px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong style={{ fontSize: 15 }}>{lightboxItem.model_code}</strong>
              <button type="button" className="btn-ghost" onClick={() => setLightboxItem(null)} title="닫기" style={{ padding: 4, flexShrink: 0 }}><X size={17} /></button>
            </div>
            {lightboxItem.photos && lightboxItem.photos.length > 0 ? (
              lightboxItem.photos.map((p, i) => (
                <div key={i}>
                  <img src={p.url} alt={p.label || ''} style={{ width: '100%', maxHeight: 280, objectFit: 'contain', borderRadius: 8, background: '#f9fafb', border: '1px solid #e5e7eb' }} />
                  {p.label && <div style={{ fontSize: 11, color: '#6b7280', textAlign: 'center', marginTop: 2 }}>{p.label}</div>}
                </div>
              ))
            ) : (
              <div style={{ padding: 20, textAlign: 'center', fontSize: 12, color: '#6b7280' }}>
                아직 사진이 없습니다. 연필(수정) 버튼으로 장비 사진을 등록해 주세요.
              </div>
            )}
            {lightboxItem.spec_memo && (
              <div style={{ padding: 8, borderRadius: 8, background: '#fffbeb', fontSize: 12, color: '#92400e', whiteSpace: 'pre-wrap' }}>
                {lightboxItem.spec_memo}
              </div>
            )}
            {lightboxGuides.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 5, borderTop: '1px solid #e5e7eb', paddingTop: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <strong style={{ fontSize: 12, color: '#111827' }}>🛠️ 관련 A/S 대응 ({lightboxGuides.length}건)</strong>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => openAsForEquipment(lightboxItem.model_code)}
                    style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 700 }}
                  >
                    A/S 탭에서 보기 →
                  </button>
                </div>
                {lightboxGuides.slice(0, 4).map((g) => {
                  const b = resolveModeStyle(g.resolve_mode);
                  return (
                    <div key={g.id} style={{ padding: 7, borderRadius: 7, background: '#f9fafb', border: '1px solid #e5e7eb', fontSize: 11 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 3 }}>
                        <span style={{ fontSize: 10, fontWeight: 700, padding: '1px 5px', borderRadius: 4, background: b.bg, color: b.color }}>{g.resolve_mode}</span>
                        <strong>{g.title}</strong>
                      </div>
                      <div style={{ color: '#374151', whiteSpace: 'pre-wrap', lineHeight: 1.4 }}>{g.resolution}</div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
