// ============================================================================
// V-ZON 전체 수집기 (업체 리스트 + 설치 장비 + 최근 지원 이력)
// 사용법:
// 1. 로그인된 V-ZON 크롬 탭(https://www.vzon.co.kr/web/app/index.html)에서 F12 -> Console 열기
// 2. 이 파일 내용을 전부 복사해서 붙여넣고 Enter (처음엔 'allow pasting' 입력)
// 3. 화면 왼쪽 상단 '가맹점 검색' 입력창에서 Enter(또는 '고객 - 서비스중' 클릭) 한 번만 누르면 자동 수집 시작!
// 4. 수집 완료 시 'vzon_full_sync.json' 파일이 자동 다운로드됩니다.
//    (중간에 중단하고 지금까지 모은 것만 저장하려면 콘솔에 downloadVzonNow() 입력)
// ============================================================================
(() => {
  if (window.__vzonCollectorActive) {
    console.log('이미 수집기가 대기/실행 중입니다.');
    return;
  }
  window.__vzonCollectorActive = true;
  window.__vzonCollected = [];

  const fmtDate = (ts) => {
    if (!ts) return '';
    const d = new Date(Number(ts));
    if (isNaN(d.getTime())) return String(ts).slice(0, 10);
    const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
    return kst.toISOString().slice(0, 10);
  };

  const extractReadableText = (obj) => {
    if (!obj || typeof obj !== 'object') return '';
    const priorityKeys = [
      'title', 'subject', 'reqTitle', 'reqCn', 'workCn', 'actCn', 'resultCn',
      'content', 'contents', 'cn', 'desc', 'description', 'symptom', 'memo', 'bigo', 'comment'
    ];
    const parts = [];
    for (const k of priorityKeys) {
      if (typeof obj[k] === 'string' && obj[k].trim()) parts.push(obj[k].trim());
    }
    if (parts.length === 0) {
      for (const [k, v] of Object.entries(obj)) {
        if (typeof v === 'string' && v.trim().length >= 3 && !/^(REQ_|WORK_|MRCH_|CNTRCT_|PRIORT_|IST-|SOR-|REQ-)/.test(v) && !/Id$|Cd$|Dt$|Ymd$/.test(k)) {
          parts.push(v.trim());
        }
      }
    }
    if (Array.isArray(obj.works)) {
      for (const w of obj.works) {
        const wt = extractReadableText(w);
        if (wt) parts.push(wt);
      }
    }
    return [...new Set(parts)].join('\n');
  };

  const downloadJson = (rows) => {
    const payload = {
      type: 'vzon_full_sync',
      exportedAt: new Date().toISOString(),
      count: rows.length,
      merchants: rows
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `vzon_full_sync_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    console.log(`✅ 다운로드 완료! 총 ${rows.length}개 업체 -> SideNote [업체] 탭의 [CSV/엑셀/JSON] 버튼으로 올려주세요.`);
  };

  window.downloadVzonNow = () => downloadJson(window.__vzonCollected);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function fetchJson(url, opts = {}) {
    const res = await fetch(url, { credentials: 'include', ...opts });
    if (!res.ok) return null;
    try { return await res.json(); } catch { return null; }
  }

  async function runFullCollection(listUrl, listMethod, rawBody) {
    console.log(`🚀 목록 API 감지됨! (${listMethod} ${listUrl}) 전체 페이지 수집 시작...`);
    let bodyObj = {};
    try { bodyObj = rawBody ? JSON.parse(rawBody) : {}; } catch { bodyObj = {}; }

    const allRows = [];
    const seenIds = new Set();
    let pageNo = 1;
    let maxPageNo = 1;
    const pageSize = 100;

    while (pageNo <= maxPageNo && pageNo <= 200) {
      const reqPayload = { ...bodyObj, pageNo, pageSize };
      const data = await fetchJson(listUrl, {
        method: listMethod,
        headers: { 'Content-Type': 'application/json' },
        body: listMethod === 'GET' ? undefined : JSON.stringify(reqPayload)
      });
      if (!data) break;

      const list = data.results || data.content || data.list ||
        (data._embedded ? Object.values(data._embedded)[0] : null) || [];
      if (!Array.isArray(list) || list.length === 0) break;

      for (const item of list) {
        const mrchId = item.id || item.mrchPartyId || item.mrchId || item.partyId;
        if (!mrchId || seenIds.has(mrchId)) continue;
        seenIds.add(mrchId);
        allRows.push(item);
      }

      if (data.pagingInfo && data.pagingInfo.maxPageNo) {
        maxPageNo = Number(data.pagingInfo.maxPageNo);
      } else if (data.totalPages) {
        maxPageNo = Number(data.totalPages);
      } else if (list.length < pageSize) {
        break;
      } else {
        maxPageNo = pageNo + 1;
      }
      console.log(`📄 목록 페이지 ${pageNo}/${maxPageNo} 수집 중... (누적 ${allRows.length}곳)`);
      pageNo++;
      await sleep(120);
    }

    if (allRows.length === 0) {
      console.warn('목록을 찾지 못했습니다. 다시 시도해 주세요.');
      window.__vzonCollectorActive = false;
      return;
    }

    console.log(`🔧 총 ${allRows.length}개 업체의 [설치 장비] + [최근 지원 이력] 수집 시작...`);
    const results = [];
    let done = 0;
    const CONCURRENCY = 5;

    async function worker(queue) {
      while (queue.length > 0) {
        const item = queue.shift();
        const mrchId = item.id || item.mrchPartyId || item.mrchId || item.partyId;
        const bizNo = String(item.bizrno || item.bizrNo || item.bizNo || '').replace(/[^0-9]/g, '');
        const name = item.mrchNm || item.cmpNm || item.name || '';

        // 1) 설치 장비 목록
        const prodRes = await fetchJson(`https://www.vzon.co.kr/api/merchant/${mrchId}/product/sumlist`);
        const rawProds = prodRes?._embedded?.products || [];
        const installedEquipments = rawProds
          .filter((p) => (Number(p.prodQty || 0) - Number(p.terminatingQty || 0)) > 0 || Number(p.prodQty || 0) > 0)
          .map((p) => ({
            name: String(p.prodNm || '').trim(),
            category: String(p.prodCtgNm || '').trim(),
            qty: Number(p.prodQty || 1),
            old: Boolean(p.prodOld),
            contract: p.cntrctClCd === 'CNTRCT_RENT' ? '임대' : (p.cntrctClCd ? '판매/기타' : '')
          }))
          .filter((p) => p.name);

        // 2) 최근 지원 이력 (최신 15건, 전문 보존)
        const evRes = await fetchJson(`https://www.vzon.co.kr/api/merchant/${mrchId}/eventlist`);
        const rawEvs = (evRes?._embedded?.merchantEventDToes || []).slice(0, 15);
        let supportHistory = [];
        if (rawEvs.length > 0) {
          const sumRes = await fetchJson(`https://www.vzon.co.kr/api/merchant/${mrchId}/history/summary`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              events: rawEvs.map((e) => ({ orderTypeRefCd: e.orderTypeRefCd, orderId: e.orderId }))
            })
          });
          const histList = sumRes?._embedded?.merchantHistories || [];
          if (histList.length > 0) {
            supportHistory = histList.map((h) => {
              const d = h.orderDetail || {};
              return {
                date: fmtDate(h.creatDt || d.creatDt),
                type: String(d.reqTypeNm || d.workTypeNm || d.orderTypeNm || h.orderTypeRefCd || '').trim(),
                status: String(d.stsNm || h.stsId || '').replace(/^REQ_STATUS_/, '').trim(),
                charger: String(h.chargerPartyNm || h.creatPartyNm || '').trim(),
                summary: extractReadableText(d) || String(h.vuuid || '')
              };
            });
          } else {
            supportHistory = rawEvs.map((e) => ({
              date: fmtDate(e.creatDt),
              type: String(e.orderTypeRefCd || '').trim(),
              status: String(e.stsId || '').replace(/^REQ_STATUS_/, '').trim(),
              charger: String(e.chargerPartyNm || e.creatPartyNm || '').trim(),
              summary: String(e.vuuid || '')
            }));
          }
        }

        const record = {
          mrchPartyId: mrchId,
          bizId: item.bizId || null,
          bizNo,
          name,
          owner: item.rprsNm || item.repNm || item.ownerName || '',
          phone: item.telNo || item.mobile || item.phone || '',
          address: item.addr || item.roadAddr || item.address || '',
          van: item.vanCode || '',
          installedEquipments,
          supportHistory
        };
        results.push(record);
        window.__vzonCollected = results;
        done++;
        if (done % 25 === 0 || done === allRows.length) {
          console.log(`📦 진행률: ${done}/${allRows.length} (${Math.round((done / allRows.length) * 100)}%)`);
        }
        await sleep(70);
      }
    }

    const queue = [...allRows];
    await Promise.all(Array.from({ length: CONCURRENCY }, () => worker(queue)));
    downloadJson(results);
    window.__vzonCollectorActive = false;
  }

  let triggered = false;
  const isMerchantListCall = (url, body) => {
    if (!url || !url.includes('/api/merchant')) return false;
    if (url.includes('/tid/') || url.includes('/groupv2/') || url.includes('/product/') || url.includes('/eventlist')) return false;
    return /search|list/i.test(url) && (!body || String(body).includes('pageNo') || String(body).includes('pageSize'));
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) {
    this._vcM = m;
    this._vcU = u;
    return origOpen.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (b) {
    if (!triggered && isMerchantListCall(this._vcU, b)) {
      triggered = true;
      XMLHttpRequest.prototype.open = origOpen;
      XMLHttpRequest.prototype.send = origSend;
      setTimeout(() => runFullCollection(this._vcU, this._vcM, b), 200);
    }
    return origSend.apply(this, arguments);
  };

  const origFetch = window.fetch;
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input?.url;
    if (!triggered && isMerchantListCall(url, init?.body)) {
      triggered = true;
      window.fetch = origFetch;
      setTimeout(() => runFullCollection(url, init?.method || 'PUT', init?.body), 200);
    }
    return origFetch(input, init);
  };

  console.log('✅ V-ZON 전체 수집기 준비 완료! 왼쪽 [가맹점 검색]에서 검색창 엔터(또는 "고객 - 서비스중" 클릭) 한 번만 눌러주세요!');
})();
