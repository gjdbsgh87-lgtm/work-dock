/** Extract image File objects from a ClipboardEvent (Ctrl+V) */
export function extractImagesFromClipboardEvent(
  e: ClipboardEvent | { clipboardData?: DataTransfer | null }
): File[] {
  const dt = e.clipboardData;
  if (!dt) return [];
  const files: File[] = [];
  const items = Array.from(dt.items || []);
  for (const item of items) {
    if (item.kind === 'file' && item.type.startsWith('image/')) {
      const f = item.getAsFile();
      if (f) {
        const ext = (f.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
        const named = f.name && f.name !== 'image.png'
          ? f
          : new File([f], `paste_${Date.now()}_${files.length}.${ext}`, { type: f.type || 'image/png' });
        files.push(named);
      }
    }
  }
  if (files.length === 0 && dt.files && dt.files.length > 0) {
    for (const f of Array.from(dt.files)) {
      if (f.type.startsWith('image/')) files.push(f);
    }
  }
  return files;
}

/** Read image File objects directly from navigator.clipboard.read() (for a Paste button) */
export async function readImagesFromClipboard(): Promise<{ files: File[]; error?: string }> {
  try {
    if (!navigator.clipboard || typeof navigator.clipboard.read !== 'function') {
      return { files: [], error: '이 브라우저에서는 Ctrl+V로 바로 붙여넣어 주세요.' };
    }
    const clipItems = await navigator.clipboard.read();
    const files: File[] = [];
    for (const ci of clipItems) {
      const imgType = ci.types.find((t) => t.startsWith('image/'));
      if (!imgType) continue;
      const blob = await ci.getType(imgType);
      const ext = (imgType.split('/')[1] || 'png').replace('jpeg', 'jpg');
      files.push(new File([blob], `clip_${Date.now()}_${files.length}.${ext}`, { type: imgType }));
    }
    if (files.length === 0) {
      return { files: [], error: '클립보드에 복사된 사진이 없습니다. (카톡/캡처에서 사진 복사 후 시도해 주세요)' };
    }
    return { files };
  } catch {
    return { files: [], error: '클립보드 권한이 필요하거나 지원되지 않습니다. 창 안에서 Ctrl+V를 눌러 붙여넣어 주세요.' };
  }
}
