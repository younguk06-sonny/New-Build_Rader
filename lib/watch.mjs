// 관심 단지 실거래 전체 기록 (아침 브리핑·그래프 페이지용)
// - 국토교통부 아파트 매매 실거래가 API를 해당 시·군·구 하나만 월별로 조회
// - 처음엔 최근 61개월(5년+)을 채우고, 이후엔 최근 3개월만 매일 다시 받음
// - 결과: public/data/watch/<id>.json
import fs from 'node:fs/promises';
import path from 'node:path';
import { env } from './http.mjs';
import { fetchPage } from './trade.mjs';

export const WATCH_LIST = [
  { id: 'sinsung', title: '상동 라일락마을 신성미소지움', code: '41192', apt: '라일락마을(신성미소지움)', dong: '상동', mine: 74000, mineArea: 59.96 },
];

const MONTHS = 61;
const readJSON = async (p, d) => { try { return JSON.parse(await fs.readFile(p, 'utf8')); } catch { return d; } };
const tag = (x, ...names) => { for (const n of names) { const m = x.match(new RegExp(`<${n}>([\\s\\S]*?)</${n}>`)); if (m) return m[1].trim(); } return ''; };
const kst = () => new Date(Date.now() + 9 * 3600e3);
const ym = (d) => `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}`;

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
    const old = await readJSON(file, { got: {}, rows: [] });
    const byMonth = {};
    for (const r of old.rows || []) (byMonth[r[0].slice(0, 7).replace('-', '')] ||= []).push(r);
    const got = old.got || {};
    let calls = 0, fails = 0;
    for (const m of months) {
      if (got[m] && !(recent.has(m) && got[m] !== today)) continue;
      try {
        let page = 1, items = [], total = 0;
        do { const r = await fetchPage(key, w.code, m, page); calls++; items = items.concat(r.items); total = r.total; page++; } while (items.length < total && page <= 10);
        const rows = [];
        for (const x of items) {
          if (tag(x, 'aptNm', '아파트') !== w.apt || tag(x, 'umdNm', '법정동') !== w.dong) continue;
          if (/O/.test(tag(x, 'cdealType', '해제여부'))) continue; // 해제된 거래 제외
          const d = `${m.slice(0, 4)}-${m.slice(4)}-${String(+tag(x, 'dealDay', '일') || 1).padStart(2, '0')}`;
          rows.push([d, +tag(x, 'excluUseAr', '전용면적'), +tag(x, 'floor', '층') || null,
            +tag(x, 'dealAmount', '거래금액').replace(/[^0-9]/g, ''), tag(x, 'aptDong') || '', tag(x, 'dealingGbn') || '', tag(x, 'rgstDate') || '']);
        }
        byMonth[m] = rows; got[m] = today;
      } catch (e) { fails++; log('관심 단지', w.id, m, e.message); if (e.fatal) break; }
    }
    for (const m of Object.keys(byMonth)) if (!months.includes(m)) { delete byMonth[m]; delete got[m]; }
    const rows = Object.values(byMonth).flat().sort((a, b) => b[0].localeCompare(a[0]) || b[3] - a[3]);
    const out = { id: w.id, title: w.title, apt: w.apt, code: w.code, mine: w.mine, mineArea: w.mineArea, updated: today,
      source: '국토교통부 아파트 매매 실거래가(공공데이터포털), 해제 거래 제외',
      cols: ['계약일', '전용㎡', '층', '거래금액(만원)', '동', '거래유형', '등기일'], got, rows };
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, JSON.stringify(out));
    log('관심 단지', w.id, '호출', calls, '실패', fails, '거래', rows.length);
    results.push({ id: w.id, calls, fails, rows: rows.length });
  }
  return results;
}
