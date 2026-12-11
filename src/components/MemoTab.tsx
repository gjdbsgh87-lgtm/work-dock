import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Copy, Pencil, Pin, Trash2, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { PhotoItem, uploadCompressedPhoto } from '../lib/imageUpload';
import { loadReadCache, removePendingOp, safeInsert, saveReadCache } from '../lib/offlineQueue';
import { pushTrashItem } from '../lib/trashStack';
import { extractImagesFromClipboardEvent, readImagesFromClipboard } from '../lib/clipboardImage';
import { EquipmentItem, fetchEquipmentsCached } from '../lib/equipmentMatch';
import { EquipmentPreviewBar } from './EquipmentPreviewBar';
import { PhotoStrip } from './PhotoStrip';

type Memo = {
  id: string;
  content: string;
  pinned: boolean;
  photos?: PhotoItem[];
  updated_at: string;
};

const TEMPLATES = [
  { label: '전화 응대', text: '[전화 응대]\n- 업체/담당자: \n- 연락처: \n- 요청 내용: \n- 처리 예정: ' },
  { label: '방문 보고', text: '만난사람 : 사장님\n증상 : \n조치내용 : \n결제 테스트 : 테스트 완료\n스티커 부착여부 : 스티커 부착 완료\n특이사항 : ' },
  { label: '사내 정보', text: '[자주 쓰는 정보]\n- 항목: \n- 내용: ' }
];

export function MemoTab() {
  const [memos, setMemos] = useState<Memo[]>([]);
  const [equipments, setEquipments] = useState<EquipmentItem[]>([]);
  const [draft, setDraft] = useState('');
  const [draftPhotos, setDraftPhotos] = useState<PhotoItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [editPhotos, setEditPhotos] = useState<PhotoItem[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const editFileRef = useRef<HTMLInputElement | null>(null);

  const loadMemos = async () => {
    try {
      if (!navigator.onLine) throw new Error('offline');
      const { data } = await supabase
        .from('memos')
        .select('id, content, pinned, photos, updated_at')
        .order('pinned', { ascending: false })
        .order('updated_at', { ascending: false });
      if (data) {
        saveReadCache('memos_full', data);
        setMemos(data as Memo[]);
      }
    } catch {
      setMemos(await loadReadCache<Memo[]>('memos_full', []));
    }
  };

  const loadEquipments = async () => {
    setEquipments(await fetchEquipmentsCached());
  };

  useEffect(() => {
    loadMemos();
    loadEquipments();
    const channel = supabase
      .channel('realtime-memos-v62')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'memos' }, loadMemos)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'equipments' }, loadEquipments)
      .subscribe();
    const onRestored = () => loadMemos();
    window.addEventListener('sidenote:restored', onRestored);
    return () => {
      window.removeEventListener('sidenote:restored', onRestored);
      supabase.removeChannel(channel);
    };
  }, []);

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>, forEdit = false) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setUploading(true);
    try {
      const uploaded: PhotoItem[] = [];
      for (const f of files) {
        uploaded.push(await uploadCompressedPhoto(f, 'memos'));
      }
      if (forEdit) {
        setEditPhotos((prev) => [...prev, ...uploaded]);
      } else {
        setDraftPhotos((prev) => [...prev, ...uploaded]);
      }
    } catch {
      alert('사진 업로드에 실패했습니다. 네트워크 연결을 확인해 주세요.');
    } finally {
      setUploading(false);
    }
  };

  const addMemo = async () => {
    if (!draft.trim() && draftPhotos.length === 0) return;
    const res = await safeInsert(
      'memos',
      { content: draft.trim() || '(사진 메모)', photos: draftPhotos },
      `메모: ${draft.trim().slice(0, 20)}`
    );
    if (!res.ok && !res.queued) {
      alert(`메모 저장 실패: ${res.errorMsg || ''}`);
      return;
    }
    setDraft('');
    setDraftPhotos([]);
    await loadMemos();
  };

  const saveEdit = async (id: string) => {
    if (!editDraft.trim() && editPhotos.length === 0) return;
    const { error } = await supabase
      .from('memos')
      .update({ content: editDraft.trim() || '(사진 메모)', photos: editPhotos, updated_at: new Date().toISOString() })
      .eq('id', id);
    if (error) {
      alert(`메모 수정 실패: ${error.message}`);
      return;
    }
    setEditingId(null);
    setEditDraft('');
    setEditPhotos([]);
    await loadMemos();
  };

  const copyMemo = async (m: Memo) => {
    await navigator.clipboard.writeText(m.content);
    setCopiedId(m.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const togglePin = async (m: Memo) => {
    setMemos((prev) => prev.map((x) => (x.id === m.id ? { ...x, pinned: !x.pinned } : x)));
    const { error } = await supabase.from('memos').update({ pinned: !m.pinned }).eq('id', m.id);
    if (error) alert(`고정 변경 실패: ${error.message}`);
    await loadMemos();
  };

  const uploadMemoFiles = async (files: File[], isEdit: boolean) => {
    if (files.length === 0) return;
    setUploading(true);
    try {
      const uploaded: PhotoItem[] = [];
      for (const f of files) uploaded.push(await uploadCompressedPhoto(f, 'memo'));
      if (isEdit) setEditPhotos((prev) => [...prev, ...uploaded]);
      else setDraftPhotos((prev) => [...prev, ...uploaded]);
    } catch {
      alert('사진 업로드 실패');
    } finally {
      setUploading(false);
    }
  };

  const handlePasteMemoImage = async (isEdit: boolean) => {
    const res = await readImagesFromClipboard();
    if (res.error) { alert(res.error); return; }
    await uploadMemoFiles(res.files, isEdit);
  };

  const removeMemo = async (id: string) => {
    const target = memos.find((x) => x.id === id);
    if (!confirm('이 메모를 삭제할까요?\n(삭제 후 최근 5개까지 상단 [복구]에서 되돌릴 수 있습니다)')) return;
    if (target) {
      pushTrashItem('memos', '메모', target.content.split('\n')[0] || '메모', target as unknown as Record<string, unknown>);
    }
    setMemos((prev) => prev.filter((x) => x.id !== id));
    if (id.startsWith('pending_')) {
      removePendingOp(id);
      return;
    }
    const { error } = await supabase.from('memos').delete().eq('id', id);
    if (error) {
      alert(`메모 삭제 실패: ${error.message}`);
    }
    await loadMemos();
  };

  const filtered = memos.filter((m) => m.content.toLowerCase().includes(search.trim().toLowerCase()));

  return (
    <div className="panel">
      <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          {TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              onClick={() => setDraft((prev) => (prev ? `${prev}\n${tpl.text}` : tpl.text))}
              style={{ fontSize: 11, padding: '3px 8px', borderRadius: 999, background: '#f3f4f6', color: '#374151' }}
            >
              + {tpl.label}
            </button>
          ))}
        </div>

        <textarea
          rows={3}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') addMemo();
          }}
          onPaste={(e) => {
            const imgs = extractImagesFromClipboardEvent(e);
            if (imgs.length > 0) {
              e.preventDefault();
              uploadMemoFiles(imgs, false);
            }
          }}
          placeholder="상시 기억할 정보나 빠른 메모를 적어두세요 (Ctrl+Enter 저장)"
        />

        <PhotoStrip photos={draftPhotos} onRemove={(idx) => setDraftPhotos((prev) => prev.filter((_, i) => i !== idx))} />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => fileRef.current?.click()}
              disabled={uploading}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 4, border: '1px solid #d1d5db' }}
            >
              <Camera size={13} /> {uploading ? '압축중...' : '사진 첨부'}
            </button>
            <button
              type="button"
              className="btn-ghost"
              onClick={() => handlePasteMemoImage(false)}
              disabled={uploading}
              style={{ display: 'inline-flex', alignItems: 'center', gap: 3, border: '1px solid #d1d5db', fontSize: 11 }}
              title="복사한 사진 붙여넣기 (Ctrl+V)"
            >
              📋 붙여넣기
            </button>
          </div>
          <input ref={fileRef} type="file" accept="image/*" multiple onChange={(e) => handlePhotoPick(e, false)} style={{ display: 'none' }} />
          <input ref={editFileRef} type="file" accept="image/*" multiple onChange={(e) => handlePhotoPick(e, true)} style={{ display: 'none' }} />
          <button className="btn-primary" onClick={addMemo}>메모 저장</button>
        </div>
      </div>

      <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="메모 검색..." />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {filtered.map((m) => (
          <div key={m.id} className="card" style={{ borderColor: m.pinned ? 'var(--accent)' : '#e5e7eb' }}>
            {editingId === m.id ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <textarea rows={4} value={editDraft} onChange={(e) => setEditDraft(e.target.value)} onPaste={(e) => { const imgs = extractImagesFromClipboardEvent(e); if (imgs.length > 0) { e.preventDefault(); uploadMemoFiles(imgs, true); } }} />
                <PhotoStrip photos={editPhotos} onRemove={(idx) => setEditPhotos((prev) => prev.filter((_, i) => i !== idx))} />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <button
                    type="button"
                    className="btn-ghost"
                    onClick={() => editFileRef.current?.click()}
                    disabled={uploading}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 4, border: '1px solid #d1d5db', fontSize: 11 }}
                  >
                    <Camera size={12} /> {uploading ? '압축중...' : '사진 추가'}
                  </button>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button type="button" className="btn-ghost" onClick={() => setEditingId(null)}><X size={14} /></button>
                    <button type="button" className="btn-primary" onClick={() => saveEdit(m.id)}><Check size={14} /></button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.5, wordBreak: 'break-word' }}>{m.content}</div>
                <EquipmentPreviewBar text={m.content} equipments={equipments} onUpdated={loadEquipments} />
                <PhotoStrip photos={m.photos} />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 }}>
                  <span style={{ fontSize: 11, color: '#9ca3af' }}>{new Date(m.updated_at).toLocaleString('ko-KR')}</span>
                  <div style={{ display: 'flex', gap: 2 }}>
                    <button type="button" className="btn-ghost" onClick={() => copyMemo(m)} title="내용 복사">
                      {copiedId === m.id ? <Check size={13} color="#059669" /> : <Copy size={13} />}
                    </button>
                    <button type="button" className="btn-ghost" onClick={() => togglePin(m)} title="상단 고정">
                      <Pin size={13} color={m.pinned ? 'var(--accent)' : '#6b7280'} />
                    </button>
                    <button type="button" className="btn-ghost" onClick={() => { setEditingId(m.id); setEditDraft(m.content); setEditPhotos(m.photos || []); }} title="수정">
                      <Pencil size={13} />
                    </button>
                    <button type="button" className="btn-ghost" onClick={() => removeMemo(m.id)} title="삭제">
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        ))}
        {filtered.length === 0 && <div style={{ textAlign: 'center', color: '#9ca3af', padding: 24 }}>메모가 없습니다.</div>}
      </div>
    </div>
  );
}
