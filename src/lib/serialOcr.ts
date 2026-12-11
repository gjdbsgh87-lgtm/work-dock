export type OcrCandidate = {
  kind: '시리얼(S/N)' | '제품번호' | '모델명' | '제조년월' | 'MAC주소' | '바코드' | '코드후보';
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
      if (val.length >= 4) {
        out.push({ kind: '바코드', value: val });
      }
    }
  } catch {
    // BarcodeDetector 미지원 브라우저(iOS Safari 등) 무시
  }
  return out;
}

function preprocessForOcr(file: File): Promise<Blob> {
  return new Promise(async (resolve) => {
    try {
      const bitmap = await createImageBitmap(file);
      const maxDim = 1600;
      const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
      const w = Math.max(1, Math.round(bitmap.width * scale));
      const h = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d')!;
      ctx.filter = 'contrast(1.35) grayscale(1)';
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      canvas.toBlob((b) => resolve(b || file), 'image/png');
    } catch {
      resolve(file);
    }
  });
}

function parseLabelText(rawText: string): OcrCandidate[] {
  const candidates: OcrCandidate[] = [];
  const seen = new Set<string>();
  const push = (kind: OcrCandidate['kind'], val: string) => {
    const clean = val.replace(/^[:\s\-–—]+|[:\s\-–—.,;]+$/g, '').trim();
    if (!clean || clean.length < 4) return;
    const key = `${kind}:${clean.toUpperCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ kind, value: clean });
  };

  const text = rawText.replace(/\r/g, '\n');

  // 1) MAC 주소
  for (const m of text.matchAll(/\b([0-9A-Fa-f]{2}[:\-]){5}[0-9A-Fa-f]{2}\b/g)) {
    push('MAC주소', m[0].toUpperCase());
  }

  // 2) 시리얼(S/N, SRNO, 일련번호)
  for (const m of text.matchAll(/(?:S\s*\/?\s*N|SR[_\s]?NO|SERIAL(?:\s*NO)?|일련번호)\s*[:.#\-]?\s*([A-Z0-9][A-Z0-9\-]{4,24})/gi)) {
    push('시리얼(S/N)', m[1].toUpperCase());
  }

  // 3) 제품번호 (P/N, 제품번호)
  for (const m of text.matchAll(/(?:제품번호|P\s*\/?\s*N|PART\s*NO)\s*[:.#\-]?\s*([A-Z0-9][A-Z0-9\-]{4,24})/gi)) {
    push('제품번호', m[1].toUpperCase());
  }

  // 4) 모델명 (Model No, 모델명, 기기명 등)
  for (const m of text.matchAll(/(?:MODEL(?:\s*NO)?|모델명?)\s*[:.#\-]?\s*([A-Z0-9][A-Z0-9\-]{2,20})/gi)) {
    push('모델명', m[1].toUpperCase());
  }

  // 5) 제조년월 / 제조일자
  for (const m of text.matchAll(/(?:제조[년연]월|제조일자|DATE|MFG)\s*[:.#\-]?\s*(20\d{2}\s*[.\-\/년]\s*\d{1,2}(?:\s*[.\-\/월]\s*\d{1,2})?)/gi)) {
    push('제조년월', m[1].replace(/\s+/g, ''));
  }
  for (const m of text.matchAll(/\b(202[0-9]\s*[.\-\/년]\s*(?:0?[1-9]|1[0-2])(?:월)?)\b/g)) {
    push('제조년월', m[1].replace(/\s+/g, ''));
  }

  // 6) POS/단말기 라벨에 자주 나오는 코드 패턴 (알파벳+숫자 조합 6~24자 또는 7~14자리 숫자)
  for (const m of text.matchAll(/\b([A-Z]{1,6}[0-9]{2,}[A-Z0-9\-]{2,18})\b/g)) {
    const v = m[1];
    if (/^(DC|AC|KC|CE|LAN|MAC|POS|TEL|FAX|HTTP)/i.test(v)) continue;
    push('코드후보', v);
  }
  for (const m of text.matchAll(/\b(\d{7,14})\b/g)) {
    const v = m[1];
    // 전화번호 형태(010..., 1544..., 1670...) 제외
    if (/^(010|02|031|032|1544|1588|1670|1577)/.test(v)) continue;
    push('시리얼(S/N)', v);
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
