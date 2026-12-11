import { ExternalLink, MapPin, X } from 'lucide-react';

export function getBuiltInMapUrl(): string {
  if (typeof window !== 'undefined' && window.location.origin.startsWith('http')) {
    return `${window.location.origin}/map.html`;
  }
  return 'https://work-dock-phi.vercel.app/map.html';
}

export const DEFAULT_MAP_URL = getBuiltInMapUrl();

export function normalizeToBuiltInMapUrl(url: string): string {
  try {
    const u = new URL(url);
    // 구 haram-store-dashboard의 #r= 해시 링크는 통합된 내장 지도로 바로 연결
    if (u.hostname.includes('haram-store-dashboard.vercel.app') && u.hash && u.hash.includes('r=')) {
      return `${getBuiltInMapUrl()}${u.hash}`;
    }
    return url;
  } catch {
    return url;
  }
}

export function extractHaramMapUrl(text: string): string | null {
  if (!text) return null;
  const match = text.match(/https?:\/\/(?:work-dock-phi\.vercel\.app\/map(?:\.html)?|haram-store-dashboard\.vercel\.app)[^\s"'<>)]*/i);
  if (!match) return null;
  return normalizeToBuiltInMapUrl(match[0].trim());
}

export function isRouteSpecificUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return Boolean(u.search || u.hash);
  } catch {
    return false;
  }
}

export function MapRouteModal({
  copiedUrl,
  recentUrl,
  onOpenUrl,
  onClose
}: {
  copiedUrl: string | null;
  recentUrl: string | null;
  onOpenUrl: (url: string) => void;
  onClose: () => void;
}) {
  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 60, padding: 14 }}>
      <div className="card" style={{ width: '100%', maxWidth: 360, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <MapPin size={15} color="var(--accent)" /> 복사한 경로를 불러올까요?
          </strong>
          <button className="btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        {copiedUrl && (
          <div style={{ fontSize: 11, color: '#374151', background: 'var(--accent-soft)', border: '1px solid var(--accent-border)', borderRadius: 8, padding: 8, wordBreak: 'break-all' }}>
            {copiedUrl}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          {copiedUrl && (
            <button
              className="btn-primary"
              onClick={() => {
                onOpenUrl(copiedUrl);
                onClose();
              }}
              style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 5, padding: '9px 12px' }}
            >
              <ExternalLink size={14} /> 복사한 경로 불러오기
            </button>
          )}

          {recentUrl && recentUrl !== copiedUrl && (
            <button
              className="btn-ghost"
              onClick={() => {
                onOpenUrl(recentUrl);
                onClose();
              }}
              style={{ border: '1px solid #d1d5db', padding: '7px 10px', fontWeight: 600 }}
            >
              최근 열었던 경로 다시 열기
            </button>
          )}

          <button
            className="btn-ghost"
            onClick={() => {
              onOpenUrl(getBuiltInMapUrl());
              onClose();
            }}
            style={{ border: '1px solid #e5e7eb', padding: '7px 10px' }}
          >
            기본 업체지도 열기
          </button>
        </div>
      </div>
    </div>
  );
}
