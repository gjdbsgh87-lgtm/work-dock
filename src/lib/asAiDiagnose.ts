import { getSavedGeminiKey } from './serialOcr';
import { normalizeEquipKey } from './equipmentMatch';
import { AS_CATEGORIES, AsGuideItem } from './asGuideMatch';

export type AiDiagnosisResult = {
  title: string;
  category: string;
  resolve_mode: '전화/원격' | '전화→방문' | '현장방문';
  summary: string;
  steps: string[];
  customer_script: string;
  visit_kit: string[];
  matched_db_titles: string[];
};

const SENSITIVE_KEYWORDS = [
  '로그인', '아이디', '계정', '사업자번호', '법인번호', '업무메일', '와이파이', 'wifi', 'pw:', 'pass '
];

/**
 * 보안 필터: 개인 계정·비밀번호·사업자정보 카드는 절대 AI API로 전송하지 않음
 */
function isSafeForAiContext(g: AsGuideItem): boolean {
  if (g.resolve_mode === '참고/계정') return false;
  if (g.category === '비번/설정/관리자') return false;
  const hay = `${g.title} ${g.resolution}`.toLowerCase();
  return !SENSITIVE_KEYWORDS.some((kw) => hay.includes(kw));
}

/**
 * 입력한 장비명·증상과 가장 관련 높은 사내 A/S 대응 카드 상위 N건 추출 (미니 RAG)
 */
function pickRelevantGuides(equipment: string, symptom: string, guides: AsGuideItem[], limit = 8): AsGuideItem[] {
  const safeGuides = guides.filter(isSafeForAiContext);
  const rawTokens = `${equipment} ${symptom}`
    .split(/[\s,/·()]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  const normEquip = normalizeEquipKey(equipment);

  const scored = safeGuides.map((g) => {
    let score = 0;
    const tagNorms = (g.equipment_tags || []).map(normalizeEquipKey);
    const titleLower = g.title.toLowerCase();
    const bodyLower = `${g.symptom} ${g.resolution}`.toLowerCase();
    const hayNorm = normalizeEquipKey(`${g.title} ${(g.equipment_tags || []).join(' ')} ${g.symptom}`);

    if (normEquip.length >= 2) {
      if (tagNorms.some((t) => t === normEquip || t.includes(normEquip) || normEquip.includes(t))) {
        score += 12;
      } else if (hayNorm.includes(normEquip)) {
        score += 6;
      }
    }

    for (const tok of rawTokens) {
      const lt = tok.toLowerCase();
      const nt = normalizeEquipKey(tok);
      if (titleLower.includes(lt)) score += 5;
      else if (bodyLower.includes(lt)) score += 3;
      else if (nt.length >= 2 && hayNorm.includes(nt)) score += 4;
    }

    return { g, score };
  });

  return scored
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((x) => x.g);
}

const SYSTEM_PROMPT = `너는 한국 VAN·POS 대리점(나이스 NICE, KIS, KICC, FDK, KPN, 오케이포스, 이지포스, 유니온포스, 네이버 커넥트, 토스 프론트, 키오스크, LTE 라우터, 블루투스 스와이프)에서 15년 경력을 가진 베테랑 당직·현장 A/S 엔지니어다.

[핵심 원칙]
1. 아래 [사내 검증 DB]에 일치하거나 유사한 사례가 있으면 반드시 그 설정 경로·키 조작·조치법을 최우선으로 반영하고, matched_db_titles에 참고한 카드 제목을 적는다.
2. 사내 DB에 없는 경우에만 일반적인 국내 VAN/POS 실무 지식으로 보완하되, 확실하지 않은 단말기 키 경로나 비밀번호는 절대 지어내지 말고 "제조사/VAN 확인 필요"라고 명시한다.
3. 당직 중 10초 안에 읽고 바로 대응할 수 있도록 군더더기 없이 핵심만 간결하게 작성한다.
4. 점주 안내 멘트(customer_script)는 가맹점 사장님께 통화나 문자로 바로 읽어주거나 복사해 보낼 수 있는 정중하고 쉬운 한국어 문장으로 작성한다.
5. 반드시 아래 JSON 스키마로만 응답한다 (코드블록/설명문 금지):
{
  "title": "장비명 + 핵심 증상 요약 (25자 내외)",
  "category": "${AS_CATEGORIES.slice(0, 5).join('" | "')} 중 가장 적합한 1개",
  "resolve_mode": "전화/원격" | "전화→방문" | "현장방문",
  "summary": "가장 유력한 원인 1~2문장 요약",
  "steps": ["1단계 구체적 점검/조치", "2단계 ...", "3단계 ..."],
  "customer_script": "사장님께 바로 안내할 쉬운 말/문자 멘트",
  "visit_kit": ["현장 방문 시 지참할 예비품/공구 (전화 해결 가능하면 빈 배열 가능)"],
  "matched_db_titles": ["참고한 사내 DB 카드 제목 (없으면 빈 배열)"]
}`;

export async function diagnoseAsWithGemini(params: {
  equipment: string;
  symptom: string;
  guides: AsGuideItem[];
}): Promise<AiDiagnosisResult> {
  const apiKey = getSavedGeminiKey();
  if (!apiKey) {
    throw new Error('Gemini API 키가 설정되지 않았습니다. 상단 설정(⚙️)에서 OCR용 무료 Gemini 키를 먼저 저장해 주세요.');
  }

  const equipText = params.equipment.trim();
  const symptomText = params.symptom.trim();
  if (!equipText && !symptomText) {
    throw new Error('장비명 또는 증상을 입력해 주세요.');
  }

  const related = pickRelevantGuides(equipText, symptomText, params.guides, 8);
  const dbContext = related.length > 0
    ? related
        .map(
          (g, idx) =>
            `[${idx + 1}] 제목: ${g.title}\n장비: ${(g.equipment_tags || []).join(', ')} | 구분: ${g.resolve_mode}\n증상: ${g.symptom}\n조치: ${g.resolution}`
        )
        .join('\n---\n')
    : '(직접 일치하는 사내 DB 카드 없음 — 국내 VAN/POS 실무 기준으로 분석)';

  const userPrompt = [
    `[문의 접수 내용]`,
    `- 장비명/프로그램: ${equipText || '(미입력)'}`,
    `- 증상/오류내용: ${symptomText || '(미입력)'}`,
    ``,
    `[사내 검증 DB 참고 사례 (${related.length}건)]`,
    dbContext
  ].join('\n');

  const MODEL_CACHE_KEY = 'sidenote_gemini_working_model';
  const cachedModel = (() => {
    try { return (localStorage.getItem(MODEL_CACHE_KEY) || '').trim(); } catch { return ''; }
  })();
  const candidates = Array.from(
    new Set([
      ...(cachedModel ? [cachedModel] : []),
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-flash-latest',
      'gemini-3.7-flash',
      'gemini-3.6-flash'
    ])
  );

  const reqBody = JSON.stringify({
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
    generationConfig: {
      temperature: 0.2,
      responseMimeType: 'application/json'
    }
  });

  let data: any = null;
  let lastErr = '';
  for (const model of candidates) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: reqBody
    });
    if (res.ok) {
      try { localStorage.setItem(MODEL_CACHE_KEY, model); } catch {}
      data = await res.json();
      break;
    }
    const errText = await res.text().catch(() => '');
    if (res.status === 429) {
      throw new Error('Gemini 무료 요청 한도에 잠시 도달했습니다. 1분 후 다시 시도해 주세요.');
    }
    if (res.status === 400 || res.status === 403) {
      throw new Error('Gemini API 키가 유효하지 않거나 권한이 없습니다. 설정(⚙️)에서 키를 확인해 주세요.');
    }
    lastErr = `(${model} ${res.status}): ${errText.slice(0, 120)}`;
    if (res.status === 404 || res.status === 503) {
      continue; // 구모델 단종 또는 일시 혼잡 시 다음 최신 Flash 모델로 자동 전환
    }
    throw new Error(`AI 분석 요청 실패 ${lastErr}`);
  }

  if (!data) {
    throw new Error(`사용 가능한 Gemini Flash 모델을 찾지 못했습니다. ${lastErr}`);
  }
  const rawText: string =
    data?.candidates?.[0]?.content?.parts
      ?.map((p: any) => p?.text || '')
      .join('')
      .trim() || '';

  if (!rawText) {
    throw new Error('AI 응답이 비어 있습니다. 증상을 조금 더 구체적으로 적어 다시 시도해 주세요.');
  }

  const cleaned = rawText.replace(/^```json\s*/i, '').replace(/^```\s*/i, '').replace(/```$/i, '').trim();
  let parsed: any;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    throw new Error('AI 응답 파싱에 실패했습니다. 다시 시도해 주세요.');
  }

  const validMode =
    parsed.resolve_mode === '전화/원격' || parsed.resolve_mode === '전화→방문' || parsed.resolve_mode === '현장방문'
      ? parsed.resolve_mode
      : '전화→방문';

  return {
    title: String(parsed.title || `${equipText ? equipText + ' ' : ''}${symptomText.slice(0, 20)}`).trim(),
    category: AS_CATEGORIES.includes(parsed.category) ? parsed.category : '유선/무선단말기',
    resolve_mode: validMode,
    summary: String(parsed.summary || '').trim(),
    steps: Array.isArray(parsed.steps) ? parsed.steps.map((s: any) => String(s).trim()).filter(Boolean) : [],
    customer_script: String(parsed.customer_script || '').trim(),
    visit_kit: Array.isArray(parsed.visit_kit) ? parsed.visit_kit.map((s: any) => String(s).trim()).filter(Boolean) : [],
    matched_db_titles: Array.isArray(parsed.matched_db_titles)
      ? parsed.matched_db_titles.map((s: any) => String(s).trim()).filter(Boolean)
      : []
  };
}
