import { useRef, useState } from 'react';
import { Camera, Cpu, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { PhotoItem, uploadCompressedPhoto } from '../lib/imageUpload';
import { EquipmentItem, findMatchedEquipments } from '../lib/equipmentMatch';

export function EquipmentPreviewBar({
  text,
  equipments,
  onUpdated
}: {
  text: string;
  equipments: EquipmentItem[];
  onUpdated?: () => void;
}) {
  const [active, setActive] = useState<EquipmentItem | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const matched = findMatchedEquipments(text, equipments);
  if (matched.length === 0) return null;

  const handleQuickPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    if (!active || files.length === 0) return;
    setUploading(true);
    try {
      const added: PhotoItem[] = [];
      for (const f of files) {
        added.push(await uploadCompressedPhoto(f, 'equipments', '장비사진'));
      }
      const nextPhotos = [...(active.photos || []), ...added];
      await supabase.from('equipments').update({ photos: nextPhotos }).eq('id', active.id);
      setActive({ ...active, photos: nextPhotos });
      onUpdated?.();
    } catch {
      alert('사진 업로드 실패. 네트워크를 확인해 주세요.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 5 }} onClick={(e) => e.stopPropagation()}>
        {matched.map((eq) => {
          const thumb = eq.photos && eq.photos.length > 0 ? eq.photos[0].url : null;
          return (
            <button
              key={eq.id}
              type="button"
              onClick={() => setActive(eq)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: thumb ? '2px 7px 2px 3px' : '3px 7px',
                borderRadius: 999,
                background: '#eef2ff',
                border: '1px solid #c7d2fe',
                color: '#3730a3',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer'
              }}
              title={`${eq.model_code} 사진 및 정보 보기`}
            >
              {thumb ? (
                <img
                  src={thumb}
                  alt={eq.model_code}
                  style={{ width: 18, height: 18, borderRadius: '50%', objectFit: 'cover', border: '1px solid #a5b4fc' }}
                />
              ) : (
                <Cpu size={11} />
              )}
              <span>{eq.model_code}</span>
            </button>
          );
        })}
      </div>

      {active && (
        <div
          onClick={() => setActive(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 90, padding: 14 }}
        >
          <div
            className="card"
            onClick={(e) => e.stopPropagation()}
            style={{ width: '100%', maxWidth: 400, maxHeight: '88vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <div style={{ position: 'sticky', top: -12, zIndex: 25, background: '#fff', margin: '-12px -12px 0 -12px', padding: '12px 12px 10px 12px', borderBottom: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <strong style={{ fontSize: 15, color: '#111827' }}>{active.model_code}</strong>
                {active.category && (
                  <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 6, background: '#eef2ff', color: '#4338ca' }}>
                    {active.category}
                  </span>
                )}
                {active.van_maker && (
                  <span style={{ fontSize: 10, fontWeight: 700, padding: '2px 6px', borderRadius: 6, background: '#f3f4f6', color: '#374151' }}>
                    {active.van_maker}
                  </span>
                )}
              </div>
              <button type="button" className="btn-ghost" onClick={() => setActive(null)}><X size={16} /></button>
            </div>

            {active.aliases && active.aliases.length > 0 && (
              <div style={{ fontSize: 11, color: '#6b7280' }}>유사 표기: {active.aliases.join(', ')}</div>
            )}

            {active.photos && active.photos.length > 0 ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {active.photos.map((p, idx) => (
                  <a key={idx} href={p.url} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
                    <img
                      src={p.url}
                      alt={`${active.model_code} ${p.label || ''}`}
                      style={{ width: '100%', maxHeight: 260, objectFit: 'contain', borderRadius: 8, background: '#f9fafb', border: '1px solid #e5e7eb' }}
                    />
                    {p.label && <div style={{ fontSize: 11, color: '#4b5563', marginTop: 2, textAlign: 'center' }}>{p.label}</div>}
                  </a>
                ))}
              </div>
            ) : (
              <div style={{ padding: '20px 12px', textAlign: 'center', borderRadius: 8, background: '#f9fafb', border: '1px dashed #d1d5db', fontSize: 12, color: '#6b7280' }}>
                아직 등록된 장비 사진이 없습니다.
              </div>
            )}

            {active.spec_memo && (
              <div style={{ padding: 9, borderRadius: 8, background: '#fffbeb', border: '1px solid #fde68a', fontSize: 12, color: '#92400e', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
                {active.spec_memo}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6 }}>
              <button
                type="button"
                className="btn-ghost"
                onClick={() => fileRef.current?.click()}
                disabled={uploading}
                style={{ border: '1px solid #d1d5db', fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 4, fontWeight: 600 }}
              >
                <Camera size={13} /> {uploading ? '업로드 중...' : '사진 바로 추가'}
              </button>
              <input ref={fileRef} type="file" accept="image/*" multiple onChange={handleQuickPhoto} style={{ display: 'none' }} />
              <button type="button" className="btn-primary" onClick={() => setActive(null)} style={{ fontSize: 12 }}>닫기</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
