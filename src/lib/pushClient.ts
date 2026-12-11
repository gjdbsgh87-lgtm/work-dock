import { supabase } from './supabase';

function urlBase64ToUint8Array(base64String: string) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; ++i) out[i] = raw.charCodeAt(i);
  return out;
}

export function isPushSupported() {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function getCurrentPushSubscription(): Promise<PushSubscription | null> {
  if (!isPushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/sw.js');
  if (!reg) return null;
  return reg.pushManager.getSubscription();
}

export async function enableWebPush(): Promise<string> {
  if (!isPushSupported()) {
    return '이 브라우저에서는 웹 푸시를 지원하지 않습니다. 아이폰은 홈 화면에 추가한 SideNote 앱에서 실행해 주세요.';
  }
  const vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
  if (!vapidKey) {
    return 'VITE_VAPID_PUBLIC_KEY 환경변수가 아직 설정되지 않았습니다.';
  }

  const perm = await Notification.requestPermission();
  if (perm !== 'granted') {
    return '알림 권한이 거부되었습니다. 기기 설정에서 알림을 허용해 주세요.';
  }

  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;

  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    sub = await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(vapidKey)
    });
  }

  const json = sub.toJSON();
  const { error } = await supabase.from('push_subscriptions').upsert(
    {
      endpoint: json.endpoint,
      p256dh: json.keys?.p256dh || '',
      auth: json.keys?.auth || '',
      device_label: navigator.userAgent.slice(0, 60)
    },
    { onConflict: 'endpoint' }
  );

  if (error) return `구독 저장 오류: ${error.message}`;
  return '모바일 푸시 알림이 활성화되었습니다!';
}

export async function disableWebPush(): Promise<string> {
  const sub = await getCurrentPushSubscription();
  if (sub) {
    await supabase.from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    await sub.unsubscribe();
  }
  return '모바일 푸시 알림이 해제되었습니다.';
}

export async function sendTestWebPush(): Promise<string> {
  try {
    const sub = await getCurrentPushSubscription();
    if (!sub) return '\uBA3C\uC800 \uD478\uC2DC \uC54C\uB9BC\uC744 \uCF1C\uC8FC\uC138\uC694.';
    const res = await fetch('/api/test-push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub.toJSON() })
    });
    const raw = await res.text();
    let msg = raw;
    try {
      const parsed = JSON.parse(raw);
      msg = parsed.error || (parsed.ok ? 'OK' : raw);
    } catch {}
    if (!res.ok) return `\uD14C\uC2A4\uD2B8 \uC2E4\uD328 (${res.status}): ${String(msg).slice(0, 120)}`;
    return '\uD14C\uC2A4\uD2B8 \uD478\uC2DC \uBC1C\uC1A1 \uC644\uB8CC!';
  } catch (e: any) {
    return `\uC624\uB958: ${e?.message || String(e)}`;
  }
}
