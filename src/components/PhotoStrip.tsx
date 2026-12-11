import { useState } from 'react';
import { X } from 'lucide-react';
import type { PhotoItem } from '../lib/imageUpload';

export function PhotoStrip({
  photos,
  onRemove
}: {
  photos?: PhotoItem[];
  onRemove?: (idx: number) => void;
}) {
  const [preview, setPreview] = useState<PhotoItem | null>(null);
  if (!photos || photos.length === 0) return null;

  return (
    <>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
        {photos.map((p, idx) => (
          <div key={`${p.url}-${idx}`} style={{ position: 'relative', width: 58, height: 58 }}>
            <img
              src={p.url}
              alt={p.label || '첨부 사진'}
              onClick={(e) => {
                e.stopPropagation();
                setPreview(p);
              }}
              style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: 8, border: '1px solid #e5e7eb', cursor: 'pointer' }}
            />
            {p.label && (
              <span style={{ position: 'absolute', left: 2, bottom: 2, right: 2, background: 'rgba(17,24,39,0.72)', color: '#fff', fontSize: 9, textAlign: 'center', borderRadius: 4, padding: '1px 2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {p.label}
              </span>
            )}
            {onRemove && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(idx);
                }}
                style={{ position: 'absolute', top: -5, right: -5, width: 17, height: 17, borderRadius: '50%', background: '#111827', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <X size={10} />
              </button>
            )}
          </div>
        ))}
      </div>

      {preview && (
        <div
          onClick={() => setPreview(null)}
          style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.78)', zIndex: 90, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: 16 }}
        >
          {preview.label && <div style={{ color: '#fff', fontSize: 13, fontWeight: 700, marginBottom: 8 }}>{preview.label}</div>}
          <img src={preview.url} alt="확대 보기" style={{ maxWidth: '94vw', maxHeight: '82vh', borderRadius: 10 }} />
          <div style={{ color: '#d1d5db', fontSize: 11, marginTop: 8 }}>화면을 누르면 닫힙니다</div>
        </div>
      )}
    </>
  );
}
