// 임시: 경기·경북 미분양 게시판 첨부 형식 확인 → cache/probe.json
import fs from 'node:fs/promises';
import * as XLSX from 'xlsx';
const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; BunyangRadar/1.0)', 'Accept-Language': 'ko-KR,ko' };
const get1 = async (u, bin) => { const r = await fetch(u, { headers: UA, redirect: 'follow' }); return { status: r.status, type: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), body: bin ? Buffer.from(await r.arrayBuffer()) : await r.text() }; };
const get = async (u, bin) => { let e; for (let t = 0; t < 3; t++) { try { return await get1(u, bin); } catch (x) { e = x; await new Promise((r) => setTimeout(r, 3000)); } } throw e; };
const out = {};
const peek = (buf) => { try { const wb = XLSX.read(buf); return Object.fromEntries(wb.SheetNames.slice(0, 3).map((n) => [n, XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: false }).slice(0, 18)])); } catch (e) { return 'parse fail ' + e.message; } };
// 경기
try {
  const L = await get('https://www.gg.go.kr/bbs/board.do?bsIdx=551&menuId=1799');
  out.gg = { status: L.status, len: L.body.length, links: [...new Set([...L.body.matchAll(/href="([^"]*boardView[^"]*)"/g)].map((m) => m[1]))].slice(0, 6), titles: [...L.body.matchAll(/<a[^>]*boardView[^>]*>([\s\S]*?)<\/a>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim()).slice(0, 6), snippet: L.body.replace(/\s+/g, ' ').match(/미분양[^<]{0,200}/g)?.slice(0, 5) };
  const first = out.gg.links[0];
  if (first) {
    const V = await get(new URL(first.replace(/&amp;/g, '&'), 'https://www.gg.go.kr/bbs/').href);
    const files = [...V.body.matchAll(/href="([^"]*(?:download|fileDown|FileDown)[^"]*)"/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
    out.gg.view = { status: V.status, files: files.slice(0, 5), names: [...V.body.matchAll(/[^"'<>]{2,80}\.(xlsx?|hwpx?|pdf)/g)].map((m) => m[0]).slice(0, 6) };
    if (files[0]) { const F = await get(new URL(files[0], 'https://www.gg.go.kr').href, true); out.gg.file = { status: F.status, type: F.type, disp: F.disp, size: F.body.length, peek: peek(F.body) }; }
  }
} catch (e) { out.gg = { error: String(e.cause?.code || e.message) }; }
// 경북
try {
  const L = await get('https://www.gb.go.kr/page/12811/11895.do');
  const files = [...L.body.matchAll(/href="([^"]*(?:download|fileDown|FileDown|attach)[^"]*)"/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
  const i0 = L.body.indexOf('공동주택 미분양 현황(2026년 10월말'); const j0 = L.body.search(/boardList\s*=|var\s+boardList|view\s*:\s*function/); out.gbjs = j0 >= 0 ? L.body.slice(Math.max(0, j0 - 200), j0 + 800).replace(/\s+/g, ' ') : null; out.gbScripts = [...L.body.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]).filter((x) => /board|bbs/i.test(x)); out.gb = { files: files.slice(0, 5), block: L.body.slice(Math.max(0, i0 - 1500), i0 + 300).replace(/\s+/g, ' '), around: [...L.body.matchAll(/.{0,0}/g)].map((m) => m[0]).slice(0, 2) };
  if (files[0]) { const F = await get(new URL(files[0], 'https://www.gb.go.kr').href, true); out.gb.file = { status: F.status, type: F.type, disp: F.disp, size: F.body.length, peek: peek(F.body) }; }
} catch (e) { out.gb = { error: String(e.cause?.code || e.message) }; }
try { out.ca = await fs.readFile('extra-ca.log', 'utf8'); } catch (_) {}
await fs.mkdir('cache', { recursive: true });
await fs.writeFile('cache/probe.json', JSON.stringify(out, null, 1));
