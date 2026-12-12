import { supabase } from './supabase';

export type TrashTable = 'calendar_events' | 'visit_logs' | 'memos' | 'companies' | 'equipments' | 'as_guides';

export type TrashItem = {
  trashId: string;
  table: TrashTable;
  kindLabel: string;
  title: string;
  deletedAt: string;
  payload: Record<string, unknown>;
};

const STORAGE_KEY = 'sidenote_trash_stack_v1';
const MAX_TRASH_ITEMS = 5;

type Listener = (items: TrashItem[]) => void;
const listeners = new Set<Listener>();

function emit(items: TrashItem[]) {
  listeners.forEach((cb) => {
    try {
      cb(items);
    } catch {
      // ignore listener error
    }
  });
}

export function getTrashStack(): TrashItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, MAX_TRASH_ITEMS) : [];
  } catch {
    return [];
  }
}

function saveStack(items: TrashItem[]) {
  const trimmed = items.slice(0, MAX_TRASH_ITEMS);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // localStorage quota exceeded — keep smaller payloads
    try {
      const lite = trimmed.map((it) => ({
        ...it,
        payload: { ...it.payload, photos: Array.isArray(it.payload.photos) ? (it.payload.photos as unknown[]).slice(0, 3) : it.payload.photos }
      }));
      localStorage.setItem(STORAGE_KEY, JSON.stringify(lite));
    } catch {
      // ignore
    }
  }
  emit(trimmed);
}

export function pushTrashItem(
  table: TrashTable,
  kindLabel: string,
  title: string,
  payload: Record<string, unknown>
): TrashItem {
  const cleanPayload: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    // joined relation objects like companies: { name } are not DB columns
    if (k === 'companies' || k === 'created_at' || k === 'updated_at') continue;
    if (v !== undefined) cleanPayload[k] = v;
  }
  const item: TrashItem = {
    trashId: `tr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    table,
    kindLabel,
    title: (title || '(제목 없음)').slice(0, 60),
    deletedAt: new Date().toISOString(),
    payload: cleanPayload
  };
  const next = [item, ...getTrashStack()].slice(0, MAX_TRASH_ITEMS);
  saveStack(next);
  try {
    window.dispatchEvent(new CustomEvent('sidenote:trashed', { detail: item }));
  } catch {
    // ignore
  }
  return item;
}

export async function restoreTrashItem(trashId: string): Promise<{ ok: boolean; errorMsg?: string; item?: TrashItem }> {
  const stack = getTrashStack();
  const target = stack.find((x) => x.trashId === trashId);
  if (!target) return { ok: false, errorMsg: '복구할 항목을 찾지 못했습니다.' };

  const insertPayload = { ...target.payload };
  // If original id is a pending_ id, remove id so DB assigns a fresh UUID
  if (typeof insertPayload.id === 'string' && insertPayload.id.startsWith('pending_')) {
    delete insertPayload.id;
  }

  let { error } = await supabase.from(target.table).insert(insertPayload);
  if (error && insertPayload.id) {
    // Retry without id in case of primary key conflict
    const retryPayload = { ...insertPayload };
    delete retryPayload.id;
    const retryRes = await supabase.from(target.table).insert(retryPayload);
    error = retryRes.error;
  }
  if (error) {
    return { ok: false, errorMsg: error.message || '복구 중 오류가 발생했습니다.' };
  }

  const next = stack.filter((x) => x.trashId !== trashId);
  saveStack(next);
  try {
    window.dispatchEvent(new CustomEvent('sidenote:restored', { detail: target }));
  } catch {
    // ignore
  }
  return { ok: true, item: target };
}

export function removeTrashItem(trashId: string) {
  saveStack(getTrashStack().filter((x) => x.trashId !== trashId));
}

export function clearTrashStack() {
  saveStack([]);
}

export function onTrashChange(cb: Listener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}
