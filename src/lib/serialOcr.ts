export type OcrCandidate = {
  kind: '바코드' | '제품번호' | '시리얼(S/N)' | '모델명' | '제품명';
  value: string;
};

export const GEMINI_OCR_KEY_STORAGE = 'sidenote_gemini_api_key';

export function getSavedGeminiKey(): string {
  try {
    return (localStorage.getItem(GEMINI_OCR_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function saveGeminiKey(key: string) {
  try {
    const clean = key.trim();
    if (clean) localStorage.setItem(GEMINI_OCR_KEY_STORAGE, clean);
    else localStorage.removeItem(GEMINI_OCR_KEY_STORAGE);
  } catch {
    // ignore
  }
}

export async function saveGeminiKeyCloud(
  key: string,
  supabaseClient: { auth: { updateUser: (arg: { data: Record<string, unknown> }) => Promise<{ error: any }> } }
): Promise<{ synced: boolean; error?: string }> {
  const clean = key.trim();
  saveGeminiKey(clean);
  try {
    const { error } = await supabaseClient.auth.updateUser({
      data: { sidenote_gemini_api_key: clean }
    });
    if (error) return { synced: false, error: error.message };
    return { synced: true };
  } catch (err: any) {
    return { synced: false, error: String(err?.message || err) };
  }
}

export async function syncGeminiKeyFromSession(
  session: { user?: { user_metadata?: Record<string, any> } } | null,
  supabaseClient: { auth: { updateUser: (arg: { data: Record<string, unknown> }) => Promise<{ error: any }> } }
): Promise<void> {
  if (!session?.user) return;
  const cloudKey = String(session.user.user_metadata?.sidenote_gemini_api_key || '').trim();
  const localKey = getSavedGeminiKey();
  if (cloudKey) {
    if (cloudKey !== localKey) saveGeminiKey(cloudKey);
  } else if (localKey) {
    // 기존 기기에만 저장돼 있던 키를 계정 클라우드로 자동 백업해 다른 기기와 공유
    try {
      await supabaseClient.auth.updateUser({ data: { sidenote_gemini_api_key: localKey } });
    } catch {
      // ignore offline
    }
  }

  // 카카오 로컬 REST API 키도 동일하게 전 기기 클라우드 동기화
  const cloudKakao = String(session.user.user_metadata?.sidenote_kakao_rest_key || '').trim();
  const localKakao = getSavedKakaoKey();
  if (cloudKakao) {
    if (cloudKakao !== localKakao) saveKakaoKey(cloudKakao);
  } else if (localKakao) {
    try {
      await supabaseClient.auth.updateUser({ data: { sidenote_kakao_rest_key: localKakao } });
    } catch {
      // ignore offline
    }
  }
}

export const KAKAO_KEY_STORAGE = 'sidenote_kakao_rest_key';

export function getSavedKakaoKey(): string {
  try {
    return (localStorage.getItem(KAKAO_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function saveKakaoKey(key: string) {
  try {
    const clean = key.trim();
    if (clean) localStorage.setItem(KAKAO_KEY_STORAGE, clean);
    else localStorage.removeItem(KAKAO_KEY_STORAGE);
  } catch {
    // ignore
  }
}

export async function saveKakaoKeyCloud(
  key: string,
  supabaseClient: { auth: { updateUser: (arg: { data: Record<string, unknown> }) => Promise<{ error: any }> } }
): Promise<{ synced: boolean; error?: string }> {
  const clean = key.trim();
  saveKakaoKey(clean);
  try {
    const { error } = await supabaseClient.auth.updateUser({
      data: { sidenote_kakao_rest_key: clean }
    });
    if (error) return { synced: false, error: error.message };
    return { synced: true };
  } catch (err: any) {
    return { synced: false, error: String(err?.message || err) };
  }
}

let tesseractLoadPromise: Promise<any> | null = null;

function loadTesseractFromCdn(): Promise<any> {
  if ((window as any).Tesseract) return Promise.resolve((window as any).Tesseract);
  if (tesseractLoadPromise) return tesseractLoadPromise;
  tesseractLoadPromise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    script.async = true;
    script.onload = () => {
      if ((window as any).Tesseract) resolve((window as any).Tesseract);
      else reject(new Error('Tesseract 로드 실패'));
    };
    script.onerror = () => reject(new Error('OCR 엔진 다운로드 실패'));
    document.head.appendChild(script);
  });
  return tesseractLoadPromise;
}

function isMacOrDateOrPhone(v: string): boolean {
  const s = v.replace(/\s+/g, '');
  if (/^([0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}$/.test(s)) return true;
  if (/^20[12]\d[.\-\/년]?\d{1,2}([.\-\/월]?\d{1,2})?$/.test(s)) return true;
  if (/^(010|02|031|032|033|041|042|043|051|052|053|054|055|061|062|063|064|1544|1588|1670|1577|1644|1800)[\-\d]*$/.test(s)) return true;
  if (/^DC\d|^AC\d|^\d+V\d*A$/i.test(s)) return true;
  return false;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || '');
      const idx = res.indexOf(',');
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/** Resize & enhance image for Vision API or Tesseract */
async function buildEnhancedCanvas(
  file: File,
  opts: {
    targetLongEdge: number;
    grayscale?: boolean;
    contrastStretch?: boolean;
    sharpen?: boolean;
    cropCenter?: { x: number; y: number; w: number; h: number };
    rotateDeg?: 0 | 90;
  }
): Promise<HTMLCanvasElement> {
  const bitmap = await createImageBitmap(file);
  const sx = opts.cropCenter ? Math.round(bitmap.width * opts.cropCenter.x) : 0;
  const sy = opts.cropCenter ? Math.round(bitmap.height * opts.cropCenter.y) : 0;
  const sw = opts.cropCenter ? Math.max(1, Math.round(bitmap.width * opts.cropCenter.w)) : bitmap.width;
  const sh = opts.cropCenter ? Math.max(1, Math.round(bitmap.height * opts.cropCenter.h)) : bitmap.height;

  const scale = opts.targetLongEdge / Math.max(sw, sh);
  const clampedScale = Math.min(2.5, Math.max(0.5, scale));
  const dw = Math.max(1, Math.round(sw * clampedScale));
  const dh = Math.max(1, Math.round(sh * clampedScale));

  const canvas = document.createElement('canvas');
  if (opts.rotateDeg === 90) {
    canvas.width = dh;
    canvas.height = dw;
  } else {
    canvas.width = dw;
    canvas.height = dh;
  }
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  if (opts.rotateDeg === 90) {
    ctx.translate(dh, 0);
    ctx.rotate(Math.PI / 2);
  }
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, dw, dh);
  bitmap.close();

  if (opts.grayscale || opts.contrastStretch || opts.sharpen) {
    const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = imgData.data;
    const len = data.length;

    // 1) Grayscale + histogram for percentile contrast stretch
    const hist = new Uint32Array(256);
    const gray = new Uint8ClampedArray(len / 4);
    for (let i = 0, p = 0; i < len; i += 4, p++) {
      const g = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      gray[p] = g;
      hist[g]++;
    }

    let lo = 0;
    let hi = 255;
    if (opts.contrastStretch) {
      const total = gray.length;
      const loCut = total * 0.03;
      const hiCut = total * 0.97;
      let acc = 0;
      for (let v = 0; v < 256; v++) {
        acc += hist[v];
        if (acc >= loCut) {
          lo = v;
          break;
        }
      }
      acc = 0;
      for (let v = 255; v >= 0; v--) {
        acc += hist[v];
        if (acc >= total - hiCut) {
          hi = v;
          break;
        }
      }
      if (hi - lo < 20) {
        lo = 0;
        hi = 255;
      }
    }

    const span = Math.max(1, hi - lo);
    for (let p = 0; p < gray.length; p++) {
      let v = ((gray[p] - lo) * 255) / span;
      if (v < 0) v = 0;
      else if (v > 255) v = 255;
      gray[p] = v;
    }

    // 2) Mild 3x3 unsharp sharpen kernel
    const w = canvas.width;
    const h = canvas.height;
    const finalGray = opts.sharpen ? new Uint8ClampedArray(gray.length) : gray;
    if (opts.sharpen) {
      for (let y = 1; y < h - 1; y++) {
        const row = y * w;
        for (let x = 1; x < w - 1; x++) {
          const idx = row + x;
          const sharp =
            gray[idx] * 5 -
            gray[idx - 1] -
            gray[idx + 1] -
            gray[idx - w] -
            gray[idx + w];
          finalGray[idx] = sharp < 0 ? 0 : sharp > 255 ? 255 : sharp;
        }
      }
    }

    for (let i = 0, p = 0; i < len; i += 4, p++) {
      const v = finalGray[p];
      data[i] = v;
      data[i + 1] = v;
      data[i + 2] = v;
    }
    ctx.putImageData(imgData, 0, 0);
  }

  return canvas;
}

function canvasToBlob(canvas: HTMLCanvasElement, type = 'image/png', quality = 0.92): Promise<Blob> {
  return new Promise((resolve) => {
    canvas.toBlob((b) => resolve(b || new Blob()), type, quality);
  });
}

/** Stage 1: Native Chromium BarcodeDetector on original + enhanced + rotated canvases */
async function detectBarcodes(file: File): Promise<OcrCandidate[]> {
  const out: OcrCandidate[] = [];
  const seen = new Set<string>();
  try {
    const BD = (window as any).BarcodeDetector;
    if (!BD) return out;
    const detector = new BD({
      formats: ['code_128', 'code_39', 'code_93', 'ean_13', 'qr_code', 'codabar', 'itf', 'data_matrix']
    });

    const scanSource = async (src: ImageBitmap | HTMLCanvasElement) => {
      try {
        const hits = await detector.detect(src);
        for (const h of hits || []) {
          const val = String(h.rawValue || '').trim();
          const key = val.toUpperCase();
          if (val.length >= 4 && !isMacOrDateOrPhone(val) && !seen.has(key)) {
            seen.add(key);
            out.push({ kind: '바코드', value: val });
          }
        }
      } catch {
        // ignore
      }
    };

    const bitmap = await createImageBitmap(file);
    await scanSource(bitmap);
    bitmap.close();

    // Upscaled sharpened pass catches smaller barcodes on stickers
    const enhanced = await buildEnhancedCanvas(file, {
      targetLongEdge: 2000,
      grayscale: true,
      contrastStretch: true,
      sharpen: true
    });
    await scanSource(enhanced);

    // 90-degree rotated pass if nothing found yet (vertical stickers)
    if (out.length === 0) {
      const rot = await buildEnhancedCanvas(file, {
        targetLongEdge: 1800,
        grayscale: true,
        contrastStretch: true,
        rotateDeg: 90
      });
      await scanSource(rot);
    }
  } catch {
    // BarcodeDetector unsupported
  }
  return out;
}

/** Stage 2 (Optional): Gemini Vision AI OCR when user configured a free Gemini API key */
async function analyzeWithGeminiVision(
  file: File,
  apiKey: string
): Promise<{ candidates: OcrCandidate[]; rawText: string } | null> {
  try {
    const canvas = await buildEnhancedCanvas(file, { targetLongEdge: 1600 });
    const blob = await canvasToBlob(canvas, 'image/jpeg', 0.88);
    const b64 = await blobToBase64(blob);

    const prompt = [
      '이 사진은 카드단말기/포스(POS)/리더기/키오스크/프린터 등의 장비 라벨(스티커) 사진입니다.',
      '라벨에 적힌 아래 항목을 정확히 읽어 순수 JSON으로만 응답하세요. (마크다운 코드블록 없이 JSON만)',
      '제조년월, MAC주소, 전화번호, KC인증번호, 정격전압은 제외하세요.',
      '{',
      '  "productNames": ["기기명/제품명 (예: 신용카드조회 단말기, 이동형 신용카드단말기, POS SYSTEM)"],',
      '  "modelNames": ["모델명 (예: NPM-4000K, TS-201, K300, MPOS-1901AE)"],',
      '  "productNos": ["제품번호/P/N (예: WA50100504, P826010400)"],',
      '  "serialNos": ["시리얼번호/S/N/일련번호/바코드번호 (예: 1370373526, 1021500, TS201WA-KC60447, K300-B0L-070-05HL)"],',
      '  "rawText": "라벨에서 읽은 주요 텍스트 한두 줄 요약"',
      '}'
    ].join('\n');

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [
          {
            parts: [
              { text: prompt },
              { inline_data: { mime_type: 'image/jpeg', data: b64 } }
            ]
          }
        ],
        generationConfig: { temperature: 0.1 }
      })
    });
    if (!res.ok) return null;
    const data = await res.json();
    const text = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || '').trim();
    const jsonMatch = text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]);

    const candidates: OcrCandidate[] = [];
    const pushArr = (kind: OcrCandidate['kind'], arr: unknown) => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        const v = String(item || '').trim();
        if (v.length >= 2 && !isMacOrDateOrPhone(v)) {
          candidates.push({ kind, value: v });
        }
      }
    };
    pushArr('제품번호', parsed.productNos);
    pushArr('시리얼(S/N)', parsed.serialNos);
    pushArr('모델명', parsed.modelNames);
    pushArr('제품명', parsed.productNames);
    return { candidates, rawText: String(parsed.rawText || text) };
  } catch {
    return null;
  }
}

/** Fix common OCR typos in numeric tail of serial/product codes */
function fixOcrCodeToken(raw: string): string {
  const s = raw.replace(/^[:\s\-–—.]+|[:\s\-–—.,;]+$/g, '').trim().toUpperCase();
  if (!s) return '';
  // Fix O->0 and I/L->1 inside pure digit runs (e.g. WA5O1OO5O4 -> WA50100504)
  return s.replace(/^([A-Z]{0,3})([0-9OIL]{6,14})$/, (_m, prefix, digits) => {
    const fixedDigits = digits.replace(/O/g, '0').replace(/[IL]/g, '1');
    return `${prefix}${fixedDigits}`;
  });
}

function parseLabelText(rawText: string): OcrCandidate[] {
  const candidates: OcrCandidate[] = [];
  const seenVal = new Set<string>();
  const push = (kind: OcrCandidate['kind'], val: string, keepCase = false) => {
    const cleaned = keepCase
      ? val.replace(/^[:\s\-–—.]+|[:\s\-–—.,;]+$/g, '').trim()
      : fixOcrCodeToken(val);
    if (!cleaned || cleaned.length < 3) return;
    if (!keepCase && isMacOrDateOrPhone(cleaned)) return;
    const key = cleaned.toUpperCase();
    if (seenVal.has(key)) return;
    seenVal.add(key);
    candidates.push({ kind, value: cleaned });
  };

  const text = rawText.replace(/\r/g, '\n');

  // 1) 제품명 / 기기명 (Product Name)
  for (const m of text.matchAll(/(?:기\s*기\s*명|제\s*품\s*명|품\s*명|PRODUCT\s*NAME)\s*[:.#\-]?\s*([^\n]{2,36})/gi)) {
    const v = m[1].trim();
    if (v.length >= 2) push('제품명', v, true);
    // Extract model inside parentheses e.g. 신용카드조회 단말기(MPOS-1901AE)
    const paren = v.match(/\(([A-Z0-9][A-Z0-9\-]{2,18})\)/i);
    if (paren) push('모델명', paren[1]);
  }

  // 2) 제품번호 (tolerant Korean + P/N + PART NO)
  for (const m of text.matchAll(/(?:제\s*[품폼몸플]\s*[번빈변벋]\s*[호흐]|P\s*\/?\s*N|PART\s*NO)\s*[:.#\-]?\s*([A-Z0-9][A-Z0-9\-]{4,24})/gi)) {
    push('제품번호', m[1]);
  }

  // 3) 시리얼번호 (S/N, SIN, S/M, SRNO, SR_NO, SERIAL, 일련번호)
  for (const m of text.matchAll(/(?:S\s*[\/|I1]?\s*N|SR[_\s]?NO|SERIAL(?:\s*NO)?|일\s*련\s*[번빈변]\s*[호흐])\s*[:.#\-]?\s*([A-Z0-9][A-Z0-9\-]{4,24})/gi)) {
    push('시리얼(S/N)', m[1]);
  }

  // 4) 모델명 (Model No, 모델명, 흔한 VAN/POS 모델 패턴)
  for (const m of text.matchAll(/(?:MODEL(?:\s*NO)?|모\s*델\s*명?)\s*[:.#\-]?\s*([A-Z0-9][A-Z0-9\-]{2,20})/gi)) {
    push('모델명', m[1]);
  }
  for (const m of text.matchAll(/\b((?:NPM|KTC|KMT|KIS|KSP|NVCN|MPOS|TS|OK|ZED|HIT|APEXA|K|N|SMT|JT|LC|SP|NC|TF|ED|SPCN|KOCES)[A-Z0-9]{0,5}-[A-Z0-9\-]{2,14})\b/gi)) {
    const v = fixOcrCodeToken(m[1]);
    if (v.length >= 13) push('시리얼(S/N)', v);
    else push('모델명', v);
  }

  // 5) 영문1~3자리 + 숫자6~12자리 제품번호 패턴 (WA50100504, P826010400 등, O/I 오인식 보정 포함)
  for (const m of text.matchAll(/\b([A-Z]{1,3}[0-9OIL]{6,12})\b/g)) {
    const v = fixOcrCodeToken(m[1]);
    if (/\d{5,}/.test(v)) push('제품번호', v);
  }

  // 6) 하이픈 포함 시리얼/코드 (TS201WA-KC60447, K300-B0L-070-05HL 등)
  for (const m of text.matchAll(/\b([A-Z0-9]{2,10}-[A-Z0-9\-]{4,18})\b/g)) {
    const v = fixOcrCodeToken(m[1]);
    if (!/\d/.test(v)) continue;
    if (/^(R-R|R-C|MSIP|KC-|DC-|AC-|KCC-)/i.test(v)) continue;
    push('시리얼(S/N)', v);
  }

  // 7) 7~14자리 숫자 일련번호 (1370373526, 1021500 등)
  for (const m of text.matchAll(/\b(\d{7,14})\b/g)) {
    push('시리얼(S/N)', m[1]);
  }

  return candidates;
}

export async function analyzeSerialPhoto(
  file: File,
  onProgress?: (statusText: string) => void
): Promise<{ candidates: OcrCandidate[]; rawText: string; engine: 'ai' | 'local' }> {
  const all: OcrCandidate[] = [];
  const seenVal = new Set<string>();
  const addUnique = (items: OcrCandidate[]) => {
    for (const item of items) {
      const k = item.value.toUpperCase();
      if (!k || seenVal.has(k)) continue;
      seenVal.add(k);
      all.push(item);
    }
  };

  // Stage 1: Native BarcodeDetector (100% accurate for 1D/2D barcodes)
  onProgress?.('바코드 스캔 중...');
  addUnique(await detectBarcodes(file));

  // Stage 2: Optional Gemini Vision AI OCR (if key saved in Settings)
  const apiKey = getSavedGeminiKey();
  if (apiKey) {
    onProgress?.('AI 정밀 라벨 분석 중...');
    const aiRes = await analyzeWithGeminiVision(file, apiKey);
    if (aiRes && aiRes.candidates.length > 0) {
      addUnique(aiRes.candidates);
      return { candidates: all, rawText: aiRes.rawText, engine: 'ai' };
    }
  }

  // Stage 3: Multi-Pass Local Tesseract OCR (Enhanced Image + eng-only Pass + kor+eng Pass + Center Crop)
  const rawChunks: string[] = [];
  try {
    const Tesseract = await loadTesseractFromCdn();

    onProgress?.('이미지 선명화 및 영문/숫자 정밀 스캔 중...');
    const enhancedCanvas = await buildEnhancedCanvas(file, {
      targetLongEdge: 2200,
      grayscale: true,
      contrastStretch: true,
      sharpen: true
    });
    const enhancedBlob = await canvasToBlob(enhancedCanvas, 'image/png');

    // Pass A: eng-only pass (much cleaner for WA50100504, P826010400, TS-201, 1370373526)
    const engRes = await Tesseract.recognize(enhancedBlob, 'eng', {
      logger: (m: any) => {
        if (m?.status === 'recognizing text' && typeof m.progress === 'number') {
          onProgress?.(`코드(영문/숫자) 인식 ${Math.round(m.progress * 100)}%`);
        }
      }
    });
    const engText = String(engRes?.data?.text || '').trim();
    if (engText) {
      rawChunks.push(`[영문/숫자 스캔]\n${engText}`);
      addUnique(parseLabelText(engText));
    }

    // Pass B: kor+eng pass (captures 기기명, 제품번호, 일련번호, 모델명)
    onProgress?.('한글 라벨(제품명·제품번호) 스캔 중...');
    const korRes = await Tesseract.recognize(enhancedBlob, 'kor+eng', {
      logger: (m: any) => {
        if (m?.status === 'recognizing text' && typeof m.progress === 'number') {
          onProgress?.(`한글 라벨 인식 ${Math.round(m.progress * 100)}%`);
        }
      }
    });
    const korText = String(korRes?.data?.text || '').trim();
    if (korText) {
      rawChunks.push(`[한글+영문 스캔]\n${korText}`);
      addUnique(parseLabelText(korText));
    }

    // Pass C: Center 65% zoom pass if few candidates were found (stickers often sit in the middle)
    if (all.length < 2) {
      onProgress?.('중앙 라벨 확대 재스캔 중...');
      const cropCanvas = await buildEnhancedCanvas(file, {
        targetLongEdge: 2200,
        grayscale: true,
        contrastStretch: true,
        sharpen: true,
        cropCenter: { x: 0.15, y: 0.15, w: 0.7, h: 0.7 }
      });
      const cropBlob = await canvasToBlob(cropCanvas, 'image/png');
      const cropRes = await Tesseract.recognize(cropBlob, 'eng');
      const cropText = String(cropRes?.data?.text || '').trim();
      if (cropText) {
        rawChunks.push(`[확대 스캔]\n${cropText}`);
        addUnique(parseLabelText(cropText));
      }
    }
  } catch {
    // 오프라인이거나 CDN 로드 실패 시 바코드 결과만 반환
  }

  return { candidates: all, rawText: rawChunks.join('\n\n'), engine: 'local' };
}
