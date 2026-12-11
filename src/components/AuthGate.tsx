import { useEffect, useState } from 'react';
import { supabase, isSupabaseConfigured } from '../lib/supabase';

const CREDS_KEY = 'work_dock_saved_creds';

export function AuthGate() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(CREDS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.email) setEmail(parsed.email);
        if (parsed.password) setPassword(parsed.password);
      }
    } catch {
      // ignore
    }
  }, []);

  if (!isSupabaseConfigured) {
    return (
      <div className="panel" style={{ justifyContent: 'center' }}>
        <div className="card">
          <h3 style={{ marginTop: 0 }}>Supabase 환경변수 설정 필요</h3>
          <p style={{ fontSize: 13, color: '#4b5563', lineHeight: 1.5 }}>
            <code>C:\work-dock\.env</code> 파일에 <code>VITE_SUPABASE_URL</code>과{' '}
            <code>VITE_SUPABASE_ANON_KEY</code>를 입력한 뒤 다시 실행해 주세요.
          </p>
        </div>
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setMessage('');

    if (remember) {
      localStorage.setItem(CREDS_KEY, JSON.stringify({ email, password }));
    } else {
      localStorage.removeItem(CREDS_KEY);
    }

    const { error } =
      mode === 'login'
        ? await supabase.auth.signInWithPassword({ email, password })
        : await supabase.auth.signUp({ email, password });

    if (error) {
      setMessage(error.message);
    } else if (mode === 'signup') {
      setMessage('가입 완료! 이메일 인증이 켜져 있다면 메일함을 확인해 주세요.');
    }
    setLoading(false);
  };

  return (
    <div className="panel" style={{ justifyContent: 'center' }}>
      <form className="card" onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <h3 style={{ margin: 0 }}>SideNote {mode === 'login' ? '로그인' : '계정 생성'}</h3>
        <p style={{ margin: 0, fontSize: 12, color: '#6b7280' }}>
          PC 독과 모바일 웹에서 같은 계정으로 로그인하면 실시간 동기화됩니다.
        </p>
        <input
          type="email"
          required
          placeholder="이메일"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <input
          type="password"
          required
          minLength={6}
          placeholder="비밀번호 (6자 이상)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: '#4b5563', cursor: 'pointer' }}>
          <input
            type="checkbox"
            checked={remember}
            onChange={(e) => setRemember(e.target.checked)}
          />
          아이디 / 비밀번호 저장 (개인 PC용)
        </label>
        <button className="btn-primary" type="submit" disabled={loading}>
          {loading ? '처리 중...' : mode === 'login' ? '로그인' : '회원가입'}
        </button>
        {message && <div style={{ fontSize: 12, color: '#dc2626' }}>{message}</div>}
        <button
          type="button"
          className="btn-ghost"
          onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}
        >
          {mode === 'login' ? '처음 사용하시나요? 계정 만들기' : '이미 계정이 있나요? 로그인'}
        </button>
      </form>
    </div>
  );
}
