import { useEffect, useState } from 'react';
import { Search, X } from 'lucide-react';
import { supabase } from '../lib/supabase';

type Company = { id: string; name: string };
type SearchHit = {
  kind: '업무기록' | '일정' | '메모';
  date: string;
  title: string;
  body: string;
  companyId?: string | null;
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
  const [companyId, setCompanyId] = useState('');
  const [kindFilter, setKindFilter] = useState<string>('전체');
  const [companies, setCompanies] = useState<Company[]>([]);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);

  const runSearch = async () => {
    setLoading(true);
    const [memoRes, recRes, calRes, compRes] = await Promise.all([
      supabase.from('memos').select('content, updated_at').order('updated_at', { ascending: false }),
      supabase.from('visit_logs').select('company_id, visit_date, summary, companies(name)').order('visit_date', { ascending: false }),
      supabase.from('calendar_events').select('event_date, title, done').order('event_date', { ascending: false }),
      supabase.from('companies').select('id, name').order('name')
    ]);

    if (compRes.data) setCompanies(compRes.data);

    const all: SearchHit[] = [];
    for (const r of (recRes.data as any[]) || []) {
      all.push({
        kind: '업무기록',
        date: r.visit_date,
        title: r.companies?.name || '일반 업무',
        body: r.summary || '(방문 기록)',
        companyId: r.company_id
      });
    }
    for (const c of calRes.data || []) {
      all.push({
        kind: '일정',
        date: c.event_date,
        title: c.done ? '[완료] 일정' : '일정',
        body: c.title
      });
    }
    for (const m of memoRes.data || []) {
      all.push({
        kind: '메모',
        date: m.updated_at.slice(0, 10),
        title: '빠른 메모',
        body: m.content
      });
    }

    const kw = keyword.trim().toLowerCase();
    const filtered = all.filter((item) => {
      if (kindFilter !== '전체' && item.kind !== kindFilter) return false;
      if (companyId && item.companyId !== companyId) return false;
      if (fromDate && item.date < fromDate) return false;
      if (toDate && item.date > toDate) return false;
      if (kw && !`${item.title} ${item.body} ${item.date}`.toLowerCase().includes(kw)) return false;
      return true;
    });

    filtered.sort((a, b) => (a.date < b.date ? 1 : -1));
    setHits(filtered);
    setLoading(false);
  };

  useEffect(() => {
    runSearch();
  }, [kindFilter, companyId, fromDate, toDate]);

  return (
    <div style={{ position: 'fixed', inset: 0, background: 'rgba(17,24,39,0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 55, padding: 12 }}>
      <div className="card" style={{ width: '100%', maxWidth: 420, maxHeight: '88vh', display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: 14, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <Search size={15} /> 통합 검색 (키워드 · 일자 · 업체)
          </strong>
          <button className="btn-ghost" onClick={onClose}><X size={16} /></button>
        </div>

        <form onSubmit={(e) => { e.preventDefault(); runSearch(); }} style={{ display: 'flex', gap: 6 }}>
          <input value={keyword} onChange={(e) => setKeyword(e.target.value)} autoFocus placeholder="검색어 입력 후 Enter..." style={{ flex: 1, fontSize: 12 }} />
          <button className="btn-primary" type="submit">검색</button>
        </form>

        <div style={{ display: 'flex', gap: 5, flexWrap: 'wrap' }}>
          {['전체', '업무기록', '일정', '메모'].map((k) => (
            <button
              key={k}
              onClick={() => setKindFilter(k)}
              style={{
                fontSize: 11,
                padding: '3px 9px',
                borderRadius: 999,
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

        <select value={companyId} onChange={(e) => setCompanyId(e.target.value)} style={{ fontSize: 12, padding: '6px 8px' }}>
          <option value="">모든 업체</option>
          {companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>

        <div style={{ fontSize: 11, color: '#6b7280' }}>{loading ? '검색 중...' : `검색 결과 ${hits.length}건`}</div>

        <div style={{ overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 6, flex: 1 }}>
          {hits.map((h, i) => (
            <div key={`${h.kind}-${h.date}-${i}`} style={{ padding: 8, borderRadius: 8, background: '#f9fafb', border: '1px solid #e5e7eb', display: 'flex', flexDirection: 'column', gap: 3 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11 }}>
                <strong style={{ color: 'var(--accent)' }}>[{h.kind}] {h.title}</strong>
                <span style={{ color: '#6b7280' }}>{h.date}</span>
              </div>
              <div style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>{h.body}</div>
              {h.kind !== '메모' && (
                <div style={{ textAlign: 'right' }}>
                  <button
                    className="btn-ghost"
                    onClick={() => {
                      onOpenDate(h.date);
                      onClose();
                    }}
                    style={{ color: 'var(--accent)', fontWeight: 600 }}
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
