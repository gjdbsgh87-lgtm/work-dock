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

  const fontSize = Math.max(14, Math.round(Math.min(w, h) * 0.035));
  const padX = Math.round(fontSize * 0.65);
  const padY = Math.round(fontSize * 0.42);
  const margin = Math.max(10, Math.round(Math.min(w, h) * 0.024));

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
  maxDim = 1024,
  quality = 0.62,
  watermark?: WatermarkOptions,
  forceJpeg = false,
  targetMaxBytes = 120 * 1024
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

  const tryEncode = (mime: string, q: number) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), mime, q));

  const encodeWithTarget = async (mime: string, ext: string) => {
    let q = quality;
    let blob = await tryEncode(mime, q);
    if (!blob || blob.type !== mime) return null;
    // 용량이 목표치 초과 시 가독성을 해치지 않는 선(최소 0.42)까지 추가 압축
    while (blob.size > targetMaxBytes && q > 0.44) {
      q = Math.max(0.42, Number((q - 0.1).toFixed(2)));
      const smaller = await tryEncode(mime, q);
      if (smaller && smaller.type === mime) blob = smaller;
      else break;
    }
    return { blob, ext, mime };
  };

  if (!forceJpeg) {
    const webp = await encodeWithTarget('image/webp', 'webp');
    if (webp) return webp;
  }
  const jpg = await encodeWithTarget('image/jpeg', 'jpg');
  if (!jpg) throw new Error('이미지 압축 실패');
  return jpg;
}

export async function createWatermarkedFile(
  file: File,
  watermark?: WatermarkOptions,
  filePrefix = 'sidenote'
): Promise<File> {
  // 카톡 공유용: 선명하면서도 모바일 데이터 절약 (1200px, ~150KB 이하)
  const { blob, ext, mime } = await compressImage(file, 1200, 0.72, watermark, true, 160 * 1024);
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
  // 서버 저장용 초절약 압축: 1024px WebP 우선, 110KB 이하 목표 (무료 1GB로 약 9,000~12,000장 저장 가능)
  const { blob, ext, mime } = await compressImage(file, 1024, 0.62, watermark, false, 110 * 1024);
  const path = `${uid}/${folder}/${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;

  const { error } = await supabase.storage.from('sidenote-photos').upload(path, blob, {
    contentType: mime,
    upsert: false
  });
  if (error) throw error;

  const { data: pub } = supabase.storage.from('sidenote-photos').getPublicUrl(path);
  return { url: pub.publicUrl, ...(label ? { label } : {}) };
}
