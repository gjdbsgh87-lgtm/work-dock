import { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { fetchAllRows } from '../lib/fetchAll';
import { EquipmentItem, fetchEquipmentsCached, normalizeEquipKey } from '../lib/equipmentMatch';
import { AsGuideItem, fetchAsGuidesCached } from '../lib/asGuideMatch';
import { PhotoItem } from '../lib/imageUpload';
import { PhotoStrip } from './PhotoStrip';

type SearchKind = 'A/S대응' | '업무기록' | '일정' | '업체' | '장비' | '메모';

type SearchHit = {
  kind: SearchKind;
  date: string;
  title: string;
  body: string;
  photos?: PhotoItem[];
};

export function SearchModal({
  onOpenDate,
  onClose
}: {
  onOpenDate: (date: string) => void;
  onClose: () => void;
}) {
  const [keyword, setKeyword] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [kindFilter, setKindFilter] = useState<string>('전체');
  const [allHits, setAllHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const [memoRes, recRes, calRes, comps, equips, asRes] = await Promise.all([
          supabase.from('memos').select('content, photos, updated_at').order('updated_at', { ascending: false }),
          supabase.from('visit_logs').select('visit_date, work_type, summary, photos, companies(name)').order('visit_date', { ascending: false }).limit(1000),
          supabase.from('calendar_events').select('event_date, title, memo, done').order('event_date', { ascending: false }).limit(1000),
          fetchAllRows<any>(
            'companies',
            'id, name, biz_no, owner_name, van, address, tel, mobile, memo, installed_equipments, support_history',
            'name',
            true
          ),
          fetchEquipmentsCached(),
          fetchAsGuidesCached()
        ]);

        const built: SearchHit[] = [];

        for (const g of (asRes.items || []) as AsGuideItem[]) {
          built.push({
            kind: 'A/S대응',
            date: '',
            title: `[${g.resolve_mode}] ${g.title}`,
            body: [
              g.equipment_tags?.length ? `장비: ${g.equipment_tags.join(', ')}` : '',
              g.symptom ? `증상: ${g.symptom}` : '',
              g.resolution || ''
            ].filter(Boolean).join('\n')
          });
        }

        for (const r of (recRes.data as any[]) || []) {
          built.push({
            kind: '업무기록',
            date: r.visit_date || '',
            title: `${r.work_type ? `[${r.work_type}] ` : ''}${r.companies?.name || '일반 업무'}`,
            body: r.summary || '(방문 기록)',
            photos: r.photos || []
          });
        }

        for (const c of (calRes.data as any[]) || []) {
          built.push({
            kind: '일정',
            date: c.event_date || '',
            title: `${c.done ? '[완료] ' : ''}${c.title || ''}`,
            body: c.memo || ''
          });
        }

        for (const m of (memoRes.data as any[]) || []) {
          built.push({
            kind: '메모',
            date: (m.updated_at || '').slice(0, 10),
            title: '빠른 메모',
            body: m.content || '',
            photos: m.photos || []
          });
        }

        for (const c of comps || []) {
          const eqStr = Array.isArray(c.installed_equipments)
            ? c.installed_equipments.map((x: any) => x.name).filter(Boolean).join(', ')
            : '';
          const histStr = Array.isArray(c.support_history)
            ? c.support_history.map((h: any) => `${h.date || ''} ${h.summary || ''}`).join('\n')
            : '';
          const lines = [
            [c.van, c.owner_name, c.biz_no, c.mobile || c.tel].filter(Boolean).join(' · '),
            c.address || '',
            eqStr ? `설치장비: ${eqStr}` : '',
            c.memo ? `메모: ${c.memo}` : '',
            histStr ? `지원이력:\n${histStr}` : ''
          ].filter(Boolean);
          built.push({
            kind: '업체',
            date: '',
            title: c.name || '',
            body: lines.join('\n')
          });
        }

        for (const eq of (equips || []) as EquipmentItem[]) {
          built.push({
            kind: '장비',
            date: '',
            title: `${eq.model_code}${eq.category ? ` (${eq.category})` : ''}`,
            body: [
              eq.aliases?.length ? `별칭: ${eq.aliases.join(', ')}` : '',
              eq.van_maker ? `제조사/VAN: ${eq.van_maker}` : '',
              eq.spec_memo || ''
            ].filter(Boolean).join('\n'),
            photos: eq.photos || []
          });
        }

        setAllHits(built);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const kwTokens = keyword.trim().split(/\s+/).filter(Boolean);

  const filtered = allHits.filter((item) => {
    if (kindFilter !== '전체' && item.kind !== kindFilter) return false;
    if (fromDate && item.date && item.date < fromDate) return false;
    if (toDate && item.date && item.date > toDate) return false;
    if (kwTokens.length > 0) {
      const hay = `${item.title} ${item.body} ${item.date}`;
      const lowerHay = hay.toLowerCase();
      const normHay = normalizeEquipKey(hay);
      const ok = kwTokens.every((tok) => {
        if (lowerHay.includes(tok.toLowerCase())) return true;
        const nt = normalizeEquipKey(tok);
        return nt.length >= 2 && normHay.includes(nt);
      });
      if (!ok) return false;
    } else if (kindFilter === '전체' && (item.kind === '업체' || item.kind === '장비')) {
      return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (a.kind === 'A/S대응' && b.kind !== 'A/S대응' && kwTokens.length > 0) return -1;
    if (b.kind === 'A/S대응' && a.kind !== 'A/S대응' && kwTokens.length > 0) return 1;
    return a.date < b.date ? 1 : a.date > b.date ? -1 : 0;
  });

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 55, padding: 12 }}>
      <div className="card" style={{ width: '100%', maxWidth: 440, maxHeight: '90vh', display: 'flex', flexDirection: 'column', gap: 9 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Search size={15} /> 통합 검색 (A/S대응 · 업체 · 장비 · 일정 · 메모)
          </strong>
          <button className="btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <input
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
          autoFocus
          placeholder="증상·비번(1784)·상호명·장비(k1000)·시리얼 다중검색..."
          style={{ width: '100%', fontSize: 12, padding: '7px 10px' }}
        />

        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {['전체', 'A/S대응', '업무기록', '일정', '업체', '장비', '메모'].map((k) => (
            <button
              key={k}
              onClick={() => setKindFilter(k)}
              style={{
                fontSize: 11,
                padding: '3px 8px',
                borderRadius: 999,
                fontWeight: 700,
                background: kindFilter === k ? 'var(--accent)' : '#f3f4f6',
                color: kindFilter === k ? '#fff' : '#374151'
              }}
            >
              {k}
            </button>
          ))}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
          <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} style={{ fontSize: 11, padding: '4px 6px' }} />
          <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} style={{ fontSize: 11, padding: '4px 6px' }} />
        </div>

        <div style={{ fontSize: 11, color: '#6b7280' }}>
          {loading ? '전체 데이터 불러오는 중...' : `검색 결과 ${filtered.length}건${filtered.length > 80 ? ' (상위 80건 표시)' : ''}`}
        </div>

        <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
          {filtered.slice(0, 80).map((h, i) => (
            <div key={`${h.kind}-${h.date}-${i}`} style={{ padding: 8, borderRadius: 8, background: h.kind === 'A/S대응' ? '#fffbeb' : '#f9fafb', border: h.kind === 'A/S대응' ? '1px solid #fde68a' : '1px solid #e5e7eb', display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, gap: 6 }}>
                <strong style={{ color: h.kind === 'A/S대응' ? '#92400e' : 'var(--accent)' }}>[{h.kind}] {h.title}</strong>
                {h.date && <span style={{ color: '#6b7280', flexShrink: 0 }}>{h.date}</span>}
              </div>
              {h.body && (
                <div style={{ fontSize: 11, whiteSpace: 'pre-wrap', lineHeight: 1.45, maxHeight: 160, overflowY: 'auto', color: '#374151' }}>
                  {h.body}
                </div>
              )}
              <PhotoStrip photos={h.photos} />
              {(h.kind === '업무기록' || h.kind === '일정') && h.date && (
                <div style={{ textAlign: 'right' }}>
                  <button
                    className="btn-ghost"
                    onClick={() => {
                      onOpenDate(h.date);
                      onClose();
                    }}
                    style={{ color: 'var(--accent)', fontWeight: 600, fontSize: 11 }}
                  >
                    달력에서 보기 →
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
