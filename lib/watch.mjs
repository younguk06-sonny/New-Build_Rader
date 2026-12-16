// 관심 단지 실거래 전체 기록 (아침 브리핑·종합 페이지용)
// - 국토교통부 아파트 매매·전월세 실거래가 API를 해당 시·군·구 하나만 월별로 조회
// - 처음엔 최근 61개월(5년+)을 채우고, 이후엔 최근 3개월만 매일 다시 받음
// - 결과: public/data/watch/<id>.json
//   rows  : 단지 매매 [계약일, 전용, 층, 금액(만원), 동, 거래유형, 등기일]
//   rent  : 단지 전월세 [계약일, 전용, 층, 보증금(만원), 월세(만원), 계약구분(신규/갱신), 계약기간]
//   near  : 같은 법정동 단지별 분기 요약 { '단지|지번': { by, jb, q: { 'YYYY-Qn': [건수, 59㎡대 중위, 평당가 중위(만원/3.3㎡)] } } }
//   gu    : 시·군·구 전체 월별 [건수, 평당가 중위(만원/3.3㎡)]
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from './http.mjs';
import { fetchPage } from './trade.mjs';

export const WATCH_LIST = [
  { id: 'sinsung', title: '상동 라일락마을 신성미소지움', code: '41192', apt: '라일락마을(신성미소지움)', dong: '상동', mine: 74000, mineArea: 59.96,
    siblings: { '원미구': '41192', '소사구': '41194', '오정구': '41196' } },
];

const VER = 2;
const MONTHS = 61;
const RENT_BASE = () => env('RENT_BASE') || 'https://apis.data.go.kr/1613000/RTMSDataSvcAptRent/getRTMSDataSvcAptRent';
const readJSON = async (p, d) => { try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return d; } };
const tag = (x, ...names) => { for (const n of names) { const m = x.match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`)); if (m) return m[1].trim(); } return ''; };
const kst = () => new Date(Date.now() + 9 * 3600e3);
const ym = (d) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), k = s.length >> 1; return s.length % 2 ? s[k] : Math.round((s[k - 1] + s[k]) / 2); };
const num = (v) => +String(v || '').replace(/[^0-9.]/g, '') || 0;
const PY = 3.305785;

async function fetchRentPage(key, code, month, page) {
  const q = new URLSearchParams({ LAWD_CD: code, DEAL_YMD: month, pageNo: String(page), numOfRows: '1000' });
  const url = `${RENT_BASE()}?serviceKey=${encodeURIComponent(key)}&${q}`;
  let last;
  for (let t = 0; t < 3; t++) {
    try {
      const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 30000);
      const res = await fetch(url, { signal: ctl.signal }); clearTimeout(tm);
      const text = await res.text();
      const c0 = tag(text, 'resultCode');
      if (/returnAuthMsg|SERVICE_KEY|SERVICE ACCESS DENIED|LIMITED_NUMBER/.test(text) || (c0 && !/^0+$/.test(c0))) { const e = new Error(tag(text, 'resultMsg', 'returnAuthMsg') || `오류 ${c0}`); e.fatal = true; throw e; }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const items = [...text.matchAll(/<item>([\s\S]*?)<\/item>/g)].map((m) => m[1]);
      return { items, total: +tag(text, 'totalCount') || items.length };
    } catch (e) { last = e; if (e.fatal) throw e; }
  }
  throw last;
}
async function fetchAll(fn, key, code, m) {
  let page = 1, items = [], total = 0, calls = 0;
  do { const r = await fn(key, code, m, page); calls++; items = items.concat(r.items); total = r.total; page++; } while (items.length < total && page <= 10);
  return { items, calls };
}
const qKey = (m) => `${m.slice(0, 4)}-Q${Math.floor((+m.slice(4) - 1) / 3) + 1}`;

export async function collectWatch({ root, log }) {
  const key = env('DATA_GO_KR_KEY');
  if (!key) return [];
  const today = kst().toISOString().slice(0, 10);
  const now = kst(); const months = [];
  for (let k = MONTHS - 1; k >= 0; k--) months.push(ym(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - k, 1))));
  const recent = new Set(months.slice(-3));
  const results = [];
  for (const w of WATCH_LIST) {
    const file = path.join(root, 'public', 'data', 'watch', `${w.id}.json`);
    const cacheFile = path.join(root, 'cache', 'watch', `${w.id}.json`);
    const old = await readJSON(cacheFile, {});
    const fresh = old.ver === VER;
    // 월별 보관 (다시 받은 달만 교체)
    const M = fresh ? (old.monthly || {}) : {};
    const got = fresh ? (old.got || {}) : {};
    let calls = 0, fails = 0, streak = 0;
    for (const m of months) {
      if (streak >= 3) break; // 연속 실패 시 중단(API 장애 때 시간 낭비 방지)
      if (got[m] && !(recent.has(m) && got[m] !== today)) continue;
      try {
        const t = await fetchAll(fetchPage, key, w.code, m); calls += t.calls;
        const r = await fetchAll(fetchRentPage, key, w.code, m); calls += r.calls;
        const rec = { rows: [], rent: [], near: {}, gu: null };
        const guPy = [];
        for (const x of t.items) {
          if (/O/.test(tag(x, 'cdealType', '해제여부'))) continue;
          const apt = tag(x, 'aptNm', '아파트'), dong = tag(x, 'umdNm', '법정동');
          const area = num(tag(x, 'excluUseAr', '전용면적')), amt = num(tag(x, 'dealAmount', '거래금액'));
          if (!area || !amt) continue;
          const py = Math.round(amt / area * PY);
          guPy.push(py);
          const d = `${m.slice(0, 4)}-${m.slice(4)}-${String(+tag(x, 'dealDay', '일') || 1).padStart(2, '0')}`;
          const fl = +tag(x, 'floor', '층') || null;
          if (apt === w.apt && dong === w.dong) {
            rec.rows.push([d, area, fl, amt, tag(x, 'aptDong') || '', tag(x, 'dealingGbn') || '', tag(x, 'rgstDate') || '']);
          }
          if (dong === w.dong) {
            const jb = tag(x, 'jibun', '지번');
            const k = apt + '|' + jb;
            const n = (rec.near[k] ||= { by: +tag(x, 'buildYear', '건축년도') || null, a59: [], py: [] });
            n.py.push(py); if (area >= 55 && area < 63) n.a59.push(amt);
          }
        }
        rec.gu = [guPy.length, median(guPy)];
        for (const x of r.items) {
          if (tag(x, 'aptNm', '아파트') !== w.apt || tag(x, 'umdNm', '법정동') !== w.dong) continue;
          const d = `${m.slice(0, 4)}-${m.slice(4)}-${String(+tag(x, 'dealDay', '일') || 1).padStart(2, '0')}`;
          rec.rent.push([d, num(tag(x, 'excluUseAr', '전용면적')), +tag(x, 'floor', '층') || null,
            num(tag(x, 'deposit', '보증금액')), num(tag(x, 'monthlyRent', '월세금액')), tag(x, 'contractType') || '', tag(x, 'contractTerm') || '']);
        }
        M[m] = rec; got[m] = today; streak = 0;
      } catch (e) { fails++; streak++; log('관심 단지', w.id, m, e.message); if (e.fatal) break; }
    }
    for (const m of Object.keys(M)) if (!months.includes(m)) { delete M[m]; delete got[m]; }
    // 합치기
    const rows = [], rent = [], near = {}, gu = {};
    const nearRaw = {};
    for (const m of Object.keys(M).sort()) {
      const rec = M[m];
      rows.push(...rec.rows); rent.push(...rec.rent); gu[m] = rec.gu;
      const q = qKey(m);
      for (const [k, v] of Object.entries(rec.near)) {
        const o = (nearRaw[k] ||= { by: v.by, q: {} });
        const qq = (o.q[q] ||= { a59: [], py: [] });
        qq.a59.push(...v.a59); qq.py.push(...v.py);
      }
    }
    for (const [k, o] of Object.entries(nearRaw)) {
      const qs = {};
      for (const [q, v] of Object.entries(o.q)) qs[q] = [v.py.length, median(v.a59), median(v.py)];
      near[k] = { by: o.by, jb: k.split('|')[1], q: qs };
    }
    rows.sort((a, b) => b[0].localeCompare(a[0]) || b[3] - a[3]);
    // 같은 시의 다른 구(전국 수집 캐시 cache/rt 활용, 최근 36개월): { 구이름: { YYYYMM: [건수, 평당가 중위(만원/3.3㎡)] } }
    const gus = {}, tops = {};
    for (const [name, code] of Object.entries(w.siblings || {})) {
      gus[name] = {};
      const cx = {}; // 단지별 분기 [건수, 평당가 합(건수 가중)]
      for (const m of months) {
        const rt = await readJSON(path.join(root, 'cache', 'rt', `${m}.json`), null);
        const part = rt && rt[code] && rt[code].parts && Object.values(rt[code].parts)[0];
        if (!part) continue;
        if (part.p && part.p.length) gus[name][m] = [part.p.length, Math.round(median(part.p) / 10 * PY)];
        const q = qKey(m);
        for (const [k, v] of Object.entries(part.c || {})) { // v = [건축년도, 건수, 평당 중위(만원/㎡×10), 거래가 중위]
          if (!v[1] || !v[2]) continue;
          const o = (cx[k] ||= { by: v[0], q: {} }); const a = (o.q[q] ||= [0, 0]);
          a[0] += v[1]; a[1] += v[1] * v[2] / 10 * PY;
        }
      }
      const qs = [...new Set(months.map(qKey))].sort(), last4 = qs.slice(-4);
      tops[name] = Object.entries(cx).map(([k, o]) => {
        const n4 = last4.reduce((s, q) => s + (o.q[q] ? o.q[q][0] : 0), 0);
        const py4 = last4.reduce((s, q) => s + (o.q[q] ? o.q[q][1] : 0), 0) / (n4 || 1);
        return { k, by: o.by, n4, py4, q: Object.fromEntries(Object.entries(o.q).map(([q, a]) => [q, [a[0], Math.round(a[1] / a[0])]])) };
      }).filter((o) => o.n4 >= 6).sort((a, b) => b.py4 - a.py4).slice(0, 12).map(({ k, by, q }) => ({ k, by, q }));
    }
    rent.sort((a, b) => b[0].localeCompare(a[0]));
    // 월별 원자료(monthly)는 다음 실행용으로 별도 캐시에 보관해 화면용 파일을 가볍게 유지
    await fs.mkdir(path.dirname(cacheFile), { recursive: true });
    await fs.writeFile(cacheFile, JSON.stringify({ ver: VER, got, monthly: M }));
    const out = { ver: VER, id: w.id, title: w.title, apt: w.apt, code: w.code, mine: w.mine, mineArea: w.mineArea, updated: today,
      source: '국토교통부 아파트 매매·전월세 실거래가(공공데이터포털), 해제 거래 제외',
      cols: ['계약일', '전용㎡', '층', '거래금액(만원)', '동', '거래유형', '등기일'],
      rentCols: ['계약일', '전용㎡', '층', '보증금(만원)', '월세(만원)', '계약구분', '계약기간'],
      rows, rent, near, gu, gus, tops };
    const prev = await readJSON(file, {});
    if (rows.length < (prev.rows || []).length * 0.9) { // 받다 만 상태로 기존 화면 자료를 덮어쓰지 않음
      log('관심 단지', w.id, '수집 미완료 — 기존 화면 자료 유지', rows.length, '/', (prev.rows || []).length);
    } else {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, JSON.stringify(out));
    }
    log('관심 단지', w.id, '호출', calls, '실패', fails, '매매', rows.length, '전월세', rent.length, '인근 단지', Object.keys(near).length);
    results.push({ id: w.id, calls, fails, rows: rows.length, rent: rent.length });
  }
  return results;
}
