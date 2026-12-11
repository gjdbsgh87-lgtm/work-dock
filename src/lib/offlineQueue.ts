import { supabase } from './supabase';

export type PendingOp = {
  id: string;
  table: 'memos' | 'visit_logs' | 'calendar_events' | 'companies';
  payload: Record<string, unknown>;
  createdAt: string;
  summary: string;
};

const QUEUE_KEY = 'sidenote_offline_queue_v1';
const EVENT_NAME = 'sidenote-queue-changed';

let memoryQueue: PendingOp[] = [];

function loadLocalQueue(): PendingOp[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export async function initOfflineQueue(): Promise<PendingOp[]> {
  const local = loadLocalQueue();
  const api = (window as any).electronAPI;
  if (api?.readOffline) {
    const disk = (await api.readOffline('queue')) as PendingOp[] | null;
    if (Array.isArray(disk)) {
      const map = new Map<string, PendingOp>();
      for (const item of [...disk, ...local]) map.set(item.id, item);
      memoryQueue = Array.from(map.values());
      persistQueue(memoryQueue);
      return memoryQueue;
    }
  }
  memoryQueue = local;
  return memoryQueue;
}

export function getPendingQueue(): PendingOp[] {
  return memoryQueue.length > 0 ? memoryQueue : loadLocalQueue();
}

function persistQueue(items: PendingOp[]) {
  memoryQueue = items;
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
  } catch {}
  const api = (window as any).electronAPI;
  if (api?.writeOffline) {
    api.writeOffline('queue', items).catch(() => {});
  }
  window.dispatchEvent(new Event(EVENT_NAME));
}

export function removePendingOp(pendingId: string) {
  const rawId = pendingId.startsWith('pending_') ? pendingId.slice(8) : pendingId;
  const next = getPendingQueue().filter((op) => op.id !== rawId);
  persistQueue(next);
}

export function onQueueChange(cb: (items: PendingOp[]) => void) {
  const handler = () => cb(getPendingQueue());
  window.addEventListener(EVENT_NAME, handler);
  return () => window.removeEventListener(EVENT_NAME, handler);
}

export async function saveReadCache(key: string, data: unknown) {
  try {
    localStorage.setItem(`sidenote_cache_${key}`, JSON.stringify(data));
  } catch {}
  const api = (window as any).electronAPI;
  if (api?.writeOffline) {
    api.writeOffline(`cache_${key}`, data).catch(() => {});
  }
}

export async function loadReadCache<T>(key: string, fallback: T): Promise<T> {
  const api = (window as any).electronAPI;
  if (api?.readOffline) {
    const disk = await api.readOffline(`cache_${key}`);
    if (disk !== null && disk !== undefined) return disk as T;
  }
  try {
    const raw = localStorage.getItem(`sidenote_cache_${key}`);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function safeInsert(
  table: PendingOp['table'],
  payload: Record<string, unknown>,
  summary: string
): Promise<{ ok: boolean; queued: boolean; errorMsg?: string }> {
  if (!navigator.onLine) {
    const next: PendingOp = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      table,
      payload,
      createdAt: new Date().toISOString(),
      summary
    };
    persistQueue([...getPendingQueue(), next]);
    return { ok: false, queued: true };
  }

  try {
    const { error } = await supabase.from(table).insert(payload);
    if (error) {
      return { ok: false, queued: false, errorMsg: error.message };
    }
    return { ok: true, queued: false };
  } catch (err: any) {
    const next: PendingOp = {
      id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      table,
      payload,
      createdAt: new Date().toISOString(),
      summary
    };
    persistQueue([...getPendingQueue(), next]);
    return { ok: false, queued: true, errorMsg: err?.message };
  }
}

export async function flushPendingQueue(): Promise<{ sent: number; remaining: number }> {
  await initOfflineQueue();
  const items = getPendingQueue();
  if (items.length === 0) return { sent: 0, remaining: 0 };

  const failed: PendingOp[] = [];
  let sent = 0;

  for (const op of items) {
    try {
      const { error } = await supabase.from(op.table).insert(op.payload);
      if (error) throw error;
      sent++;
    } catch {
      failed.push(op);
    }
  }
  persistQueue(failed);
  return { sent, remaining: failed.length };
}
