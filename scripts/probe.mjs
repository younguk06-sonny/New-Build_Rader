// 임시: 지자체 미분양 게시판 접속 시험 → cache/probe.json
import fs from 'node:fs/promises';
const urls = {
  경북: 'https://www.gb.go.kr/page/12811/11895.do',
  인천: 'https://www.incheon.go.kr/build/BU050301',
  대구: 'https://www.daegu.go.kr/index.do?menu_id=00002214',
  서울: 'https://land.seoul.go.kr/land/rent/rentCivilHouse.do',
  전남: 'https://www.jeonnam.go.kr/M5004/boardList.do?menuId=jeonnam0505040100',
  경기: 'https://www.gg.go.kr/',
  오산: 'https://www.osan.go.kr/',
  경남: 'https://www.gyeongnam.go.kr/',
  충남: 'https://www.chungnam.go.kr/',
  부산: 'https://www.busan.go.kr/',
};
const out = {};
for (const [k, u] of Object.entries(urls)) {
  const t0 = Date.now();
  try {
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), 20000);
    const r = await fetch(u, { signal: ctl.signal, headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BunyangRadar/1.0)', 'Accept-Language': 'ko-KR,ko' } });
    clearTimeout(tm);
    const txt = await r.text();
    out[k] = { status: r.status, ms: Date.now() - t0, bytes: txt.length, title: (txt.match(/<title>([\s\S]*?)<\/title>/i) || [])[1]?.trim().slice(0, 80), hasUnsold: /미분양/.test(txt), files: [...txt.matchAll(/[^"'<>]*미분양[^"'<>]*\.(xlsx?|hwpx?|pdf)/g)].slice(0, 5).map((m) => m[0].slice(-120)) };
  } catch (e) { out[k] = { error: String(e.cause?.code || e.message), ms: Date.now() - t0 }; }
}
await fs.mkdir('cache', { recursive: true });
await fs.writeFile('cache/probe.json', JSON.stringify(out, null, 1));
