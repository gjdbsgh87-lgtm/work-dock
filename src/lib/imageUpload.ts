import { supabase } from './supabase';

export type PhotoItem = {
  url: string;
  label?: string;
};

export type WatermarkCorner = 'tl' | 'tr' | 'bl' | 'br';

export type WatermarkOptions = {
  text: string;
  corner: WatermarkCorner;
};

function drawCornerWatermark(ctx: CanvasRenderingContext2D, w: number, h: number, wm: WatermarkOptions) {
  const text = (wm.text || '').trim();
  if (!text) return;

  const fontSize = Math.max(15, Math.round(Math.min(w, h) * 0.036));
  const padX = Math.round(fontSize * 0.65);
  const padY = Math.round(fontSize * 0.42);
  const margin = Math.max(12, Math.round(Math.min(w, h) * 0.025));

  ctx.save();
  ctx.font = `700 ${fontSize}px 'Malgun Gothic', 'Pretendard', sans-serif`;
  const metrics = ctx.measureText(text);
  const maxBoxW = w - margin * 2;
  const boxW = Math.min(maxBoxW, Math.ceil(metrics.width) + padX * 2);
  const boxH = fontSize + padY * 2;

  let x = margin;
  let y = margin;
  if (wm.corner === 'tr') { x = w - boxW - margin; y = margin; }
  else if (wm.corner === 'bl') { x = margin; y = h - boxH - margin; }
  else if (wm.corner === 'br') { x = w - boxW - margin; y = h - boxH - margin; }

  const r = Math.min(10, Math.round(boxH * 0.28));
  ctx.fillStyle = 'rgba(17, 24, 39, 0.78)';
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + boxW - r, y);
  ctx.quadraticCurveTo(x + boxW, y, x + boxW, y + r);
  ctx.lineTo(x + boxW, y + boxH - r);
  ctx.quadraticCurveTo(x + boxW, y + boxH, x + boxW - r, y + boxH);
  ctx.lineTo(x + r, y + boxH);
  ctx.quadraticCurveTo(x, y + boxH, x, y + boxH - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x + padX, y + boxH / 2 + 1, boxW - padX * 2);
  ctx.restore();
}

async function compressImage(
  file: File,
  maxDim = 1280,
  quality = 0.75,
  watermark?: WatermarkOptions,
  forceJpeg = false
): Promise<{ blob: Blob; ext: string; mime: string }> {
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

  if (watermark && watermark.text.trim()) {
    drawCornerWatermark(ctx, w, h, watermark);
  }

  const tryEncode = (mime: string) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), mime, quality));

  if (!forceJpeg) {
    const webp = await tryEncode('image/webp');
    if (webp && webp.type === 'image/webp') {
      return { blob: webp, ext: 'webp', mime: 'image/webp' };
    }
  }
  const jpg = await tryEncode('image/jpeg');
  if (!jpg) throw new Error('이미지 압축 실패');
  return { blob: jpg, ext: 'jpg', mime: 'image/jpeg' };
}

export async function createWatermarkedFile(
  file: File,
  watermark?: WatermarkOptions,
  filePrefix = 'sidenote'
): Promise<File> {
  const { blob, ext, mime } = await compressImage(file, 1440, 0.82, watermark, true);
  const safeName = filePrefix.replace(/[^0-9A-Za-z가-힣_-]+/g, '_').slice(0, 32) || 'photo';
  return new File([blob], `${safeName}_${Date.now()}.${ext}`, { type: mime });
}

export async function uploadCompressedPhoto(
  file: File,
  folder: string,
  label?: string,
  watermark?: WatermarkOptions
): Promise<PhotoItem> {
  const { data: userData } = await supabase.auth.getUser();
  const uid = userData.user?.id || 'anon';
  const { blob, ext, mime } = await compressImage(file, 1280, 0.72, watermark, false);
  const path = `${uid}/${folder}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;

  const { error } = await supabase.storage.from('sidenote-photos').upload(path, blob, {
    contentType: mime,
    upsert: false
  });
  if (error) throw error;

  const { data: pub } = supabase.storage.from('sidenote-photos').getPublicUrl(path);
  return { url: pub.publicUrl, ...(label ? { label } : {}) };
}
