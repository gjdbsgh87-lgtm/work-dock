export type OcrCandidate = {
  kind: '시리얼(S/N)' | '제품번호' | '모델명' | '바코드';
  value: string;
};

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

async function detectBarcodes(file: File): Promise<OcrCandidate[]> {
  const out: OcrCandidate[] = [];
  try {
    const BD = (window as any).BarcodeDetector;
    if (!BD) return out;
    const detector = new BD({
      formats: ['code_128', 'code_39', 'ean_13', 'qr_code', 'codabar', 'itf', 'data_matrix']
    });
    const bitmap = await createImageBitmap(file);
    const hits = await detector.detect(bitmap);
    bitmap.close();
    for (const h of hits || []) {
      const val = String(h.rawValue || '').trim();
      if (val.length >= 4 && !/^([0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}$/.test(val)) {
        out.push({ kind: '바코드', value: val });
      }
    }
  } catch {
    // BarcodeDetector 미지원 브라우저 무시
  }
  return out;
}

function preprocessForOcr(file: File): Promise<Blob> {
  return new Promise(async (resolve) => {
    try {
      const bitmap = await createImageBitmap(file);
      const maxDim = 1800;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.filter = 'contrast(1.4) grayscale(1)';
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      canvas.toBlob((b) => resolve(b || file), 'image/png');
    } catch {
      resolve(file);
    }
  });
}

function isMacOrDateOrPhone(v: string): boolean {
  if (/^([0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}$/.test(v)) return true;
  if (/^20[12]\d[.\-\/년]?\d{1,2}([.\-\/월]?\d{1,2})?$/.test(v)) return true;
  if (/^(010|02|031|032|033|041|042|043|051|052|053|054|055|061|062|063|064|1544|1588|1670|1577|1644|1800)/.test(v)) return true;
  return false;
}

function parseLabelText(rawText: string): OcrCandidate[] {
  const candidates: OcrCandidate[] = [];
  const seenVal = new Set<string>();
  const push = (kind: OcrCandidate['kind'], val: string) => {
    const clean = val.replace(/^[:\s\-–—.]+|[:\s\-–—.,;]+$/g, '').trim().toUpperCase();
    if (!clean || clean.length < 4) return;
    if (isMacOrDateOrPhone(clean)) return;
    if (seenVal.has(clean)) return;
    seenVal.add(clean);
    candidates.push({ kind, value: clean });
  };

  const text = rawText.replace(/\r/g, '\n');

  // 1) 제품번호 (한글 오인식 패턴까지 폭넓게 매칭: 제품번호/제폼번호/제품빈호/P/N/PART NO)
  for (const m of text.matchAll(/(?:제\s*[품폼몸]\s*[번빈변]\s*[호흐]|P\s*\/?\s*N|PART\s*NO)\s*[:.#\-]?\s*([A-Z0-9][A-Z0-9\-]{4,24})/gi)) {
    push('제품번호', m[1]);
  }

  // 2) 시리얼번호 (S/N, SRNO, SR_NO, SERIAL, 일련번호)
  for (const m of text.matchAll(/(?:S\s*\/?\s*N|SR[_\s]?NO|SERIAL(?:\s*NO)?|일\s*련\s*[번빈변]\s*[호흐])\s*[:.#\-]?\s*([A-Z0-9][A-Z0-9\-]{4,24})/gi)) {
    push('시리얼(S/N)', m[1]);
  }

  // 3) 모델명 (Model No, 모델명, 기기명 또는 흔한 단말기/포스 모델 패턴)
  for (const m of text.matchAll(/(?:MODEL(?:\s*NO)?|모\s*델\s*명?)\s*[:.#\-]?\s*([A-Z0-9][A-Z0-9\-]{2,20})/gi)) {
    push('모델명', m[1]);
  }
  for (const m of text.matchAll(/\b((?:NPM|KTC|KMT|KIS|KSP|NVCN|MPOS|TS|OK|ZED|HIT|APEXA|K|N|SMT|SMT\-T|JT|LC|SP|NC|TF)[A-Z0-9]*-[A-Z0-9\-]{2,14})\b/gi)) {
    const v = m[1].toUpperCase();
    // 긴 시리얼(예: TS201WA-KC60447, K300-B0L-070-05HL)은 시리얼로, 짧은 모델명(예: NPM-4000K, TS-201)은 모델명으로
    if (v.length >= 13) push('시리얼(S/N)', v);
    else push('모델명', v);
  }

  // 4) 라벨 글자가 흐려도 제품번호/시리얼 특유의 영문+숫자 코드 자동 포착 (예: WA50100504, P826010400, TS201WA-KC60447)
  for (const m of text.matchAll(/\b([A-Z]{1,3}\d{6,12})\b/g)) {
    push('제품번호', m[1]);
  }
  for (const m of text.matchAll(/\b([A-Z0-9]{2,8}-[A-Z0-9\-]{4,18})\b/g)) {
    const v = m[1];
    if (!/\d/.test(v)) continue;
    if (/^(R-R|R-C|MSIP|KC-|DC-|AC-)/i.test(v)) continue;
    push('시리얼(S/N)', v);
  }

  // 5) 7~14자리 숫자 일련번호 (전화번호·날짜 제외)
  for (const m of text.matchAll(/\b(\d{7,14})\b/g)) {
    push('시리얼(S/N)', m[1]);
  }

  return candidates;
}

export async function analyzeSerialPhoto(
  file: File,
  onProgress?: (statusText: string) => void
): Promise<{ candidates: OcrCandidate[]; rawText: string }> {
  const all: OcrCandidate[] = [];
  const seenVal = new Set<string>();
  const addUnique = (items: OcrCandidate[]) => {
    for (const item of items) {
      const k = item.value.toUpperCase();
      if (seenVal.has(k)) continue;
      seenVal.add(k);
      all.push(item);
    }
  };

  onProgress?.('바코드 스캔 중...');
  addUnique(await detectBarcodes(file));

  let rawText = '';
  try {
    onProgress?.('라벨 글자 OCR 분석 중...');
    const Tesseract = await loadTesseractFromCdn();
    const prepped = await preprocessForOcr(file);
    const result = await Tesseract.recognize(prepped, 'kor+eng', {
      logger: (m: any) => {
        if (m?.status === 'recognizing text' && typeof m.progress === 'number') {
          onProgress?.(`OCR 인식 중 ${Math.round(m.progress * 100)}%`);
        }
      }
    });
    rawText = String(result?.data?.text || '').trim();
    addUnique(parseLabelText(rawText));
  } catch {
    // 오프라인이거나 CDN 로드 실패 시 바코드 결과만 반환
  }

  return { candidates: all, rawText };
}
