import { supabase } from './supabase';

export type PhotoItem = {
  url: string;
  label?: string;
};

/**
 * 스마트폰 4~8MB 사진을 최대 1024px WebP(품질 0.65)로 초경량 압축 (~50KB)
 */
async function compressImage(file: File, maxDim = 1024, quality = 0.65): Promise<{ blob: Blob; ext: string; mime: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const tryEncode = (mime: string) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), mime, quality));

  const webp = await tryEncode('image/webp');
  if (webp && webp.type === 'image/webp') {
    return { blob: webp, ext: 'webp', mime: 'image/webp' };
  }
  const jpg = await tryEncode('image/jpeg');
  if (!jpg) throw new Error('이미지 압축 실패');
  return { blob: jpg, ext: 'jpg', mime: 'image/jpeg' };
}

export async function uploadCompressedPhoto(file: File, folder: string, label?: string): Promise<PhotoItem> {
  const { data: userData } = await supabase.auth.getUser();
  const uid = userData.user?.id || 'anon';
  const { blob, ext, mime } = await compressImage(file);
  const path = `${uid}/${folder}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;

  const { error } = await supabase.storage.from('sidenote-photos').upload(path, blob, {
    contentType: mime,
    upsert: false
  });
  if (error) throw error;

  const { data: pub } = supabase.storage.from('sidenote-photos').getPublicUrl(path);
  return { url: pub.publicUrl, ...(label ? { label } : {}) };
}
