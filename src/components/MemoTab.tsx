import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Copy, Pencil, Pin, Trash2, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { PhotoItem, uploadCompressedPhoto } from '../lib/imageUpload';
import { loadReadCache, safeInsert, saveReadCache } from '../lib/offlineQueue';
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
      .channel('realtime-memos-v60')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'memos' }, loadMemos)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'equipments' }, loadEquipments)
      .subscribe();
    return () => {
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
    await safeInsert(
      'memos',
      { content: draft.trim() || '(사진 메모)', photos: draftPhotos },
      `메모: ${draft.trim().slice(0, 20)}`
    );
    setDraft('');
    setDraftPhotos([]);
    loadMemos();
  };

  const saveEdit = async (id: string) => {
    if (!editDraft.trim() && editPhotos.length === 0) return;
    await supabase
      .from('memos')
      .update({ content: editDraft.trim() || '(사진 메모)', photos: editPhotos, updated_at: new Date().toISOString() })
      .eq('id', id);
    setEditingId(null);
    setEditDraft('');
    setEditPhotos([]);
    loadMemos();
  };

  const copyMemo = async (m: Memo) => {
    await navigator.clipboard.writeText(m.content);
    setCopiedId(m.id);
    setTimeout(() => setCopiedId(null), 1500);
  };

  const togglePin = async (m: Memo) => {
    await supabase.from('memos').update({ pinned: !m.pinned }).eq('id', m.id);
  };

  const removeMemo = async (id: string) => {
    await supabase.from('memos').delete().eq('id', id);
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
          placeholder="상시 기억할 정보나 빠른 메모를 적어두세요 (Ctrl+Enter 저장)"
        />

        <PhotoStrip photos={draftPhotos} onRemove={(idx) => setDraftPhotos((prev) => prev.filter((_, i) => i !== idx))} />

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="메모 검색..." style={{ flex: 1, fontSize: 12, padding: '6px 8px' }} />
          <button
            type="button"
            className="btn-ghost"
            onClick={() => fileRef.current?.click()}
            disabled={uploading}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 3, border: '1px solid #d1d5db' }}
          >
            <Camera size={14} /> {uploading ? '압축중' : '사진'}
          </button>
          <input ref={fileRef} type="file" accept="image/*" multiple onChange={(e) => handlePhotoPick(e, false)} style={{ display: 'none' }} />
          <button className="btn-primary" onClick={addMemo}>저장</button>
        </div>
      </div>

      <input ref={editFileRef} type="file" accept="image/*" multiple onChange={(e) => handlePhotoPick(e, true)} style={{ display: 'none' }} />

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {filtered.map((m) => (
          <div key={m.id} className="card" style={{ borderColor: m.pinned ? 'var(--accent-border)' : '#e5e7eb' }}>
            {editingId === m.id ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <textarea rows={4} value={editDraft} onChange={(e) => setEditDraft(e.target.value)} />
                <PhotoStrip photos={editPhotos} onRemove={(idx) => setEditPhotos((prev) => prev.filter((_, i) => i !== idx))} />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                  <button type="button" className="btn-ghost" onClick={() => editFileRef.current?.click()} disabled={uploading} style={{ border: '1px solid #d1d5db', fontSize: 11, display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                    <Camera size={12} /> {uploading ? '압축중' : '사진 추가'}
                  </button>
                  <div style={{ display: 'flex', gap: 4 }}>
                    <button className="btn-ghost" onClick={() => setEditingId(null)}><X size={14} /></button>
                    <button className="btn-primary" onClick={() => saveEdit(m.id)} style={{ padding: '4px 10px' }}><Check size={14} /></button>
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div style={{ whiteSpace: 'pre-wrap', fontSize: 13, lineHeight: 1.5 }}>{m.content}</div>
                <EquipmentPreviewBar text={m.content} equipments={equipments} onUpdated={loadEquipments} />
                <PhotoStrip photos={m.photos} />
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, fontSize: 11, color: '#9ca3af' }}>
                  <span>{new Date(m.updated_at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                  <div style={{ display: 'flex', gap: 2 }}>
                    <button className="btn-ghost" onClick={() => copyMemo(m)} title="내용 복사">
                      {copiedId === m.id ? <Check size={14} color="#10b981" /> : <Copy size={14} />}
                    </button>
                    <button className="btn-ghost" onClick={() => togglePin(m)} title="상단 고정">
                      <Pin size={14} color={m.pinned ? 'var(--accent)' : '#9ca3af'} />
                    </button>
                    <button className="btn-ghost" onClick={() => { setEditingId(m.id); setEditDraft(m.content); setEditPhotos(m.photos || []); }} title="수정">
                      <Pencil size={14} />
                    </button>
                    <button className="btn-ghost" onClick={() => removeMemo(m.id)} title="삭제">
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
