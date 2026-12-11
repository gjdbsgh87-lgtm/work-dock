import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Copy, Pencil, Pin, Trash2, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { PhotoItem, uploadCompressedPhoto } from '../lib/imageUpload';
import { getPendingQueue, loadReadCache, saveReadCache, safeInsert } from '../lib/offlineQueue';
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
  { label: '미팅 기록', text: '[미팅 기록]\n- 일시/업체: \n- 주요 논의: \n- 후속 조치: ' },
  { label: '사내 정보', text: '[자주 쓰는 정보]\n- 항목: \n- 내용: ' }
];

export function MemoTab() {
  const [memos, setMemos] = useState<Memo[]>([]);
  const [draft, setDraft] = useState('');
  const [draftPhotos, setDraftPhotos] = useState<PhotoItem[]>([]);
  const [uploading, setUploading] = useState(false);
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const toggleExpand = (id: string) => setExpandedIds((p) => ({ ...p, [id]: !p[id] }));
  const fileRef = useRef<HTMLInputElement | null>(null);

  const loadMemos = async () => {
    const pending = getPendingQueue()
      .filter((op) => op.table === 'memos')
      .map((op) => ({
        id: `pending_${op.id}`,
        content: `[오프라인 대기] ${String(op.payload.content || '')}`,
        pinned: false,
        photos: (op.payload.photos as PhotoItem[]) || [],
        updated_at: op.createdAt
      }));
    try {
      if (!navigator.onLine) throw new Error('offline');
      const { data, error } = await supabase
        .from('memos')
        .select('id, content, pinned, photos, updated_at')
        .order('pinned', { ascending: false })
        .order('updated_at', { ascending: false });
      if (error || !data) throw error;
      saveReadCache('memos', data);
      setMemos([...pending, ...(data as Memo[])]);
    } catch {
      const cached = await loadReadCache<Memo[]>('memos', []);
      setMemos([...pending, ...cached]);
    }
  };

  useEffect(() => {
    loadMemos();
    const channel = supabase
      .channel('realtime-memos-v8')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'memos' }, loadMemos)
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const handlePhotoPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (files.length === 0) return;
    setUploading(true);
    try {
      const uploaded: PhotoItem[] = [];
      for (const f of files) {
        uploaded.push(await uploadCompressedPhoto(f, 'memos'));
      }
      setDraftPhotos((prev) => [...prev, ...uploaded]);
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
    if (!editDraft.trim()) return;
    await supabase.from('memos').update({ content: editDraft.trim(), updated_at: new Date().toISOString() }).eq('id', id);
    setEditingId(null);
    setEditDraft('');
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
          <input ref={fileRef} type="file" accept="image/*" multiple onChange={handlePhotoPick} style={{ display: 'none' }} />
          <button className="btn-primary" onClick={addMemo}>저장</button>
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {filtered.map((m) => (
          <div key={m.id} className="card" style={{ borderColor: m.pinned ? 'var(--accent-border)' : '#e5e7eb' }}>
            {editingId === m.id ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <textarea rows={10} value={editDraft} onChange={(e) => setEditDraft(e.target.value)} onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") saveEdit(m.id); }} style={{ width: "100%", minHeight: 200, resize: "vertical", lineHeight: 1.6, fontSize: 13 }} autoFocus />
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 4 }}>
                  <button className="btn-ghost" onClick={() => setEditingId(null)}><X size={14} /></button>
                  <button className="btn-primary" onClick={() => saveEdit(m.id)} style={{ padding: '4px 10px' }}><Check size={14} /></button>
                </div>
              </div>
            ) : (
              <>
                {(() => {
                  const isOpen = Boolean(expandedIds[m.id]);
                  const hasLong = m.content.length > 70 || m.content.includes('\n') || (m.photos && m.photos.length > 0);
                  return (
                    <>
                      <div
                        
                        style={{
                          whiteSpace: 'pre-wrap',
                          fontSize: 13,
                          lineHeight: 1.5,
                          userSelect: 'text',
                          ...(isOpen
                            ? {}
                            : {
                                display: '-webkit-box',
                                WebkitLineClamp: 2,
                                WebkitBoxOrient: 'vertical',
                                overflow: 'hidden',
                                minHeight: '3em'
                              })
                        }}
                      >
                        {m.content}
                      </div>
                      {isOpen ? (
                        <PhotoStrip photos={m.photos} />
                      ) : (
                        m.photos && m.photos.length > 0 && (
                          <div style={{ fontSize: 11, color: 'var(--accent)', marginTop: 4 }}>
                            [\uC0AC\uC9C4 {m.photos.length}\uC7A5]
                          </div>
                        )
                      )}
                      {hasLong && (
                        <button
                          type="button"
                          onClick={() => toggleExpand(m.id)}
                          style={{ marginTop: 4, fontSize: 11, color: 'var(--accent)', fontWeight: 600, padding: 0 }}
                        >
                          {isOpen ? '\uC811\uAE30 \u25B2' : '\uD3BC\uCE58\uAE30 \u25BC'}
                        </button>
                      )}
                    </>
                  );
                })()}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 8, fontSize: 11, color: '#9ca3af' }}>
                  <span>{new Date(m.updated_at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                  <div style={{ display: 'flex', gap: 2 }}>
                    <button className="btn-ghost" onClick={() => copyMemo(m)} title="내용 복사">
                      {copiedId === m.id ? <Check size={14} color="#10b981" /> : <Copy size={14} />}
                    </button>
                    <button className="btn-ghost" onClick={() => togglePin(m)} title="상단 고정">
                      <Pin size={14} color={m.pinned ? 'var(--accent)' : '#9ca3af'} />
                    </button>
                    <button className="btn-ghost" onClick={() => { setEditingId(m.id); setEditDraft(m.content); }} title="수정">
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
