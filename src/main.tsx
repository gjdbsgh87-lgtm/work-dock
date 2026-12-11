import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './index.css';

// 모바일 PWA 오프라인 실행을 위해 Service Worker 자동 등록
if ('serviceWorker' in navigator && window.location.protocol === 'https:') {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
