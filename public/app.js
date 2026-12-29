/* 분양시장 레이더 — 지도·미분양·향후공급·청약결과 */
(() => {
'use strict';

const ORDER = ['서울','인천','경기','강원','충남','세종','충북','경북','대전','전북','대구','울산','전남광주','경남','부산','제주'];
const LONG = { 서울:'서울특별시', 부산:'부산광역시', 대구:'대구광역시', 인천:'인천광역시', 대전:'대전광역시', 울산:'울산광역시', 세종:'세종특별자치시', 경기:'경기도', 강원:'강원특별자치도', 충북:'충청북도', 충남:'충청남도', 전북:'전북특별자치도', 전남광주:'전남광주통합특별시', 경북:'경상북도', 경남:'경상남도', 제주:'제주특별자치도' };
const GJ = new Set(['서구','동구','남구','북구','광산구']); // 옛 광주광역시 구

const $ = (s) => document.querySelector(s);
const fmt = (n) => n == null || !isFinite(n) ? '–' : Math.round(n).toLocaleString('ko-KR');
const fmtM = (p) => p ? `${p.slice(0,4)}.${p.slice(4,6)}` : '';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function chg(cur, prev, pct = true) {
  if (cur == null || prev == null) return { t: '–', c: 'flat' };
  const d = cur - prev;
  const c = d > 0 ? 'up' : d < 0 ? 'down' : 'flat';
  const sign = d > 0 ? '+' : d < 0 ? '−' : '±';
  let t = `${sign}${fmt(Math.abs(d))}`;
  if (pct && prev > 0) t += ` (${d >= 0 ? '+' : '−'}${Math.abs(d / prev * 100).toFixed(1)}%)`;
  return { t, c };
}

const S = {
  geo: null, supply: null,
  months: [], sido: {}, sgg: {}, nat: [],
  unsoldSrc: '', permit: undefined,
  sel: { sido: null, sgg: null },
  metric: 'level', range: 36, sort: 'date',
  cy: new Map(), cyShow: 20,
  view: null, // 지도 viewBox
};

/* ---------- 데이터 로드 ---------- */
async function getJSON(url) {
  let r;
  try { r = await fetch(url); } catch (_) { const e = new Error('서버에 연결하지 못했습니다'); e.code = 'no_server'; throw e; }
  const t = await r.text();
  let j; try { j = JSON.parse(t); } catch { const e = new Error(`응답 형식 오류 (${r.status})`); e.status = r.status; if (r.status === 404 || r.status === 0) e.code = 'no_server'; throw e; }
  if (!r.ok) { const e = new Error(j.message || `HTTP ${r.status}`); e.code = j.error; e.status = r.status; throw e; }
  return j;
}

function buildUnsold(tab) {
  const months = tab.months; const L = months.length;
  const T = new Map();
  for (const r of tab.rows) T.set(r[0] + '|' + r[1], r.slice(2));
  const get = (a, b) => T.get(a + '|' + b) || null;
  const stitch = (a, b) => a && b ? a.map((v, i) => v ?? b[i]) : (a || b);
  const sumS = (list) => { const ok = list.filter(Boolean); if (!ok.length) return null; return new Array(L).fill(0).map((_, i) => { let s = null; for (const x of ok) if (x[i] != null) s = (s || 0) + x[i]; return s; }); };

  const sido = {}, sgg = {};
  for (const sd of ORDER) {
    let tot = get(sd, '계');
    if (sd === '전남광주') tot = stitch(tot, sumS([get('광주', '계'), get('전남', '계')]));
    const kids = {};
    for (const f of S.geo.sgg.filter((f) => f.sd === sd)) {
      let s = get(sd, f.n);
      if (sd === '전남광주') s = stitch(s, get(GJ.has(f.n) ? '광주' : '전남', f.n));
      if (sd === '대구' && f.n === '군위군') s = stitch(s, get('경북', '군위군'));
      kids[f.n] = s || new Array(L).fill(null);
    }
    if (!tot) tot = sumS(Object.values(kids));
    sido[sd] = tot || new Array(L).fill(null);
    sgg[sd] = kids;
  }
  // 최근 시점이 비어 있으면(공표 전) 잘라냄
  let last = L - 1;
  while (last > 0 && ORDER.every((sd) => sido[sd][last] == null)) last--;
  const cut = (a) => a.slice(0, last + 1);
  S.months = months.slice(0, last + 1);
  for (const sd of ORDER) { sido[sd] = cut(sido[sd]); for (const k in sgg[sd]) sgg[sd][k] = cut(sgg[sd][k]); }
  S.sido = sido; S.sgg = sgg;
  S.nat = S.months.map((_, i) => { let s = 0, any = false; for (const sd of ORDER) if (sido[sd][i] != null) { s += sido[sd][i]; any = true; } return any ? s : null; });
  S.full = { months: S.months, sido: S.sido, sgg: S.sgg, nat: S.nat }; // 기준월을 바꿔도 원본은 그대로 보관
}

// 기준월 바꾸기: 그 달까지만 남겨서 지도·목록·추이·KPI가 모두 그 시점 기준이 되게 함
function applyAsOf(idx) {
  const F = S.full, cut = (a) => a.slice(0, idx + 1);
  S.months = cut(F.months); S.nat = cut(F.nat);
  S.sido = {}; S.sgg = {};
  for (const sd of ORDER) { S.sido[sd] = cut(F.sido[sd]); S.sgg[sd] = {}; for (const k in F.sgg[sd]) S.sgg[sd][k] = cut(F.sgg[sd][k]); }
  S.asOf = idx;
}

function setupAsOf() {
  const sel = $('#asOf'), F = S.full, last = F.months.length - 1;
  // 최근 달이 위로 오도록, 연도별로 묶어서 표시
  let html = '', year = '';
  for (let i = last; i >= 0; i--) {
    const m = F.months[i], y = m.slice(0, 4);
    if (y !== year) { if (year) html += '</optgroup>'; html += `<optgroup label="${y}년">`; year = y; }
    html += `<option value="${i}">${fmtM(m)}${i === last ? ' (최신)' : ''}</option>`;
  }
  sel.innerHTML = html + '</optgroup>';
  sel.value = String(last);
  const go = (idx) => {
    idx = Math.max(0, Math.min(last, idx));
    applyAsOf(idx); sel.value = String(idx);
    $('#asOfPrev').disabled = idx === 0; $('#asOfNext').disabled = idx === last;
    $('#asOfLatest').hidden = idx === last;
    document.body.classList.toggle('past', idx !== last);
    select(S.sel.sido, S.sel.sgg, { push: false });
  };
  sel.onchange = () => go(+sel.value);
  $('#asOfPrev').onclick = () => go(S.asOf - 1);
  $('#asOfNext').onclick = () => go(S.asOf + 1);
  $('#asOfLatest').onclick = () => go(last);
  S.asOf = last; $('#asOfNext').disabled = true; $('#asOfLatest').hidden = true;
}

async function loadUnsold() {
  try {
    const j = await getJSON('data/unsold.json'); // GitHub Actions가 매일 KOSIS에서 받아 저장
    buildUnsold(j);
    S.unsoldSrc = 'live'; S.unsoldManual = /통계누리/.test(j.source || '');
  } catch (e) {
    const j = await getJSON('data/unsold-fallback.json');
    buildUnsold(j);
    S.unsoldSrc = 'fallback';
    S.unsoldErr = e.message;
  }
}

/* ---------- 지도 ---------- */
const K = Math.cos(36 * Math.PI / 180);
const P = (x, y) => [(x - 124) * K * 100, (39 - y) * 100];
function toPath(rings) {
  let d = '';
  for (const r of rings) { d += 'M'; for (let i = 0; i < r.length; i++) { const [x, y] = P(r[i][0], r[i][1]); d += (i ? 'L' : '') + x.toFixed(2) + ',' + y.toFixed(2); } d += 'Z'; }
  return d;
}
function bboxOf(rings) {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const r of rings) for (const p of r) { const [x, y] = P(p[0], p[1]); if (x < a) a = x; if (y < b) b = y; if (x > c) c = x; if (y > d) d = y; }
  return [a, b, c, d];
}
function ringArea(r) { let A = 0; for (let i = 0; i < r.length - 1; i++) { const [x0, y0] = P(...r[i]), [x1, y1] = P(...r[i + 1]); A += x0 * y1 - x1 * y0; } return Math.abs(A / 2); }
function coreBBox(rings) {
  const list = rings.map((r) => [ringArea(r), r]).sort((a, b) => b[0] - a[0]);
  const tot = list.reduce((a, x) => a + x[0], 0); let acc = 0; const keep = [];
  for (const [a, r] of list) { keep.push(r); acc += a; if (acc >= tot * 0.97) break; }
  return bboxOf(keep);
}
function labelPoint(rings) {
  let best = null, ba = 0;
  for (const r of rings) {
    let A = 0, cx = 0, cy = 0;
    for (let i = 0; i < r.length - 1; i++) { const [x0, y0] = P(...r[i]), [x1, y1] = P(...r[i + 1]); const f = x0 * y1 - x1 * y0; A += f; cx += (x0 + x1) * f; cy += (y0 + y1) * f; }
    if (Math.abs(A) > ba) { ba = Math.abs(A); best = [cx / (3 * A), cy / (3 * A)]; }
  }
  return { pt: best, area: ba / 2 };
}
// 전국 지도에서 너무 작아 안에 글자를 못 넣는 시·도: 바다 쪽에 이름표를 두고 선으로 연결 (지도 좌표)
const CALLOUT = { 서울: [178, 108], 세종: [124, 214], 대전: [124, 258] };
const LABEL_NUDGE = { 경기: [24, -34], 인천: [-20, 6], 서울: [2, -2], 대전: [3, 4], 충북: [6, -6], 세종: [-4, -2] };

// 모양 안에서 가장 넓은 지점(가장자리에서 가장 먼 점)과 그 거리 — 이름표 위치용
function poleOf(rings) {
  let best = null, bestA = 0;
  for (const r of rings) { const a = ringArea(r); if (a > bestA) { bestA = a; best = r; } }
  if (!best) return { pole: null, rad: 0 };
  const pts = best.map((q) => P(q[0], q[1]));
  let a0 = Infinity, b0 = Infinity, a1 = -Infinity, b1 = -Infinity;
  for (const [x, y] of pts) { if (x < a0) a0 = x; if (y < b0) b0 = y; if (x > a1) a1 = x; if (y > b1) b1 = y; }
  const inside = (x, y) => { let c = false; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [xi, yi] = pts[i], [xj, yj] = pts[j]; if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c; } return c; };
  const dist = (x, y) => { let m = Infinity; for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) { const [x1, y1] = pts[j], [x2, y2] = pts[i]; const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy; let t = L2 ? ((x - x1) * dx + (y - y1) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); const ex = x1 + t * dx - x, ey = y1 + t * dy - y; const d = ex * ex + ey * ey; if (d < m) m = d; } return Math.sqrt(m); };
  let bx = (a0 + a1) / 2, by = (b0 + b1) / 2, bd = inside(bx, by) ? dist(bx, by) : 0;
  let cw = (a1 - a0), ch = (b1 - b0);
  for (let pass = 0; pass < 3; pass++) {
    const N = pass ? 8 : 18, ox = pass ? bx - cw / 2 : a0, oy = pass ? by - ch / 2 : b0;
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
      const x = ox + cw * i / N, y = oy + ch * j / N;
      if (!inside(x, y)) continue;
      const d = dist(x, y); if (d > bd) { bd = d; bx = x; by = y; }
    }
    cw /= N / 2; ch /= N / 2;
  }
  return { pole: [bx, by], rad: bd };
}

function prepGeo() {
  for (const f of S.geo.sido) { f.d = toPath(f.r); f.bb = bboxOf(f.r); f.core = coreBBox(f.sd === '인천' ? f.r.filter((r) => Math.max(...r.map((q) => q[0])) > 126.35) : f.r); Object.assign(f, labelPoint(f.r)); }
  for (const f of S.geo.sgg) { f.d = toPath(f.r); f.bb = bboxOf(f.r); Object.assign(f, labelPoint(f.r)); }
  for (const f of [...S.geo.sido, ...S.geo.sgg]) Object.assign(f, poleOf(f.r));
  const all = S.geo.sido.map((f) => f.bb);
  S.natBB = [Math.min(...all.map((b) => b[0])), Math.min(...all.map((b) => b[1])), Math.max(...all.map((b) => b[2])), Math.max(...all.map((b) => b[3]))];
}

function bins(values) {
  const v = values.filter((x) => x != null).sort((a, b) => a - b);
  if (!v.length) return [0];
  const q = (p) => v[Math.min(v.length - 1, Math.floor(p * v.length))];
  const t = [q(1/7), q(2/7), q(3/7), q(4/7), q(5/7), q(6/7)];
  return t.map((x, i) => i && x <= t[i - 1] ? t[i - 1] + 1 : x);
}
function colorLevel(v, th) { if (v == null) return 'var(--land)'; let i = 0; while (i < th.length && v >= th[i]) i++; return `var(--s${i})`; }
function colorMom(cur, prev) {
  if (cur == null || prev == null) return 'var(--land)';
  const p = prev > 0 ? (cur - prev) / prev : (cur > 0 ? 1 : 0);
  const k = p >= 0.15 ? 3 : p >= 0.05 ? 2 : p > 0.005 ? 1 : p <= -0.15 ? -3 : p <= -0.05 ? -2 : p < -0.005 ? -1 : 0;
  return `var(--d${k})`;
}

// 인구 (주민등록인구, 최신 월)
function popOf(sido, sgg) { const P = S.pop; if (!P) return null; return sgg ? (P.sgg?.[sido]?.[sgg] ?? null) : (sido ? (P.sido?.[sido] ?? null) : Object.values(P.sido || {}).reduce((a, b) => a + b, 0) || null); }
function incSeries(sd, sgg) { const I = S.inc; if (!I) return null; return sgg ? (I.sgg?.[sd]?.[sgg] || null) : sd ? (I.sido?.[sd] || null) : I.nat; }
function incOf(sd, sgg) { const o = incSeries(sd, sgg); return o ? o.avg.at(-1) : null; }
function mVal(sd, sgg) { return S.metric === 'inc' ? incOf(sd, sgg) : S.metric === 'cy' ? (cyOf(sd, sgg)?.units || null) : popOf(sd, sgg); }
const popLike = () => S.metric === 'pop' || S.metric === 'inc' || S.metric === 'cy';
function fmtPop(v) { if (v == null) return '–'; if (v >= 10000) { const m = v / 10000; return (m >= 100 ? Math.round(m).toLocaleString('ko-KR') : m.toFixed(1)) + '만'; } return fmt(v); }
function curVal(s) { return s ? s[s.length - 1] : null; }
function prevVal(s) { return s ? s[s.length - 2] : null; }

function renderMap() {
  const svg = $('#map');
  const { sido, sgg } = S.sel;
  const lastM = S.months[S.months.length - 1];
  let html = '';
  let items; // {f, s, key}
  const hugD = [];
  if (!sido) {
    items = S.geo.sido.map((f) => ({ f, s: S.sido[f.sd], key: f.sd, label: f.sd, pop: mVal(f.sd) }));
  } else {
    items = S.geo.sgg.filter((f) => f.sd === sido).map((f) => ({ f, s: S.sgg[sido][f.n], key: f.n, label: f.n, pop: mVal(sido, f.n) }));
    for (const f of S.geo.sido) if (f.sd !== sido) html += `<path class="rg fade" d="${f.d}" data-sido="${esc(f.sd)}"/>`;
  }
  const th = popLike() ? bins(items.map((x) => x.pop)) : bins(items.map((x) => curVal(x.s)));
  for (const it of items) {
    const fill = S.metric === 'level' ? colorLevel(curVal(it.s), th) : popLike() ? colorLevel(it.pop, th) : colorMom(curVal(it.s), prevVal(it.s));
    const sel = sgg && it.key === sgg ? ' sel' : '';
    html += `<path class="rg${sel}" d="${it.f.d}" fill="${fill}" data-key="${esc(it.key)}"/>`;
    if (sido && hugIs(sido, it.key)) hugD.push(it.f.d);
  }
  if (sido) { const o = S.geo.sido.find((f) => f.sd === sido); html += `<path class="outline" d="${o.d}"/>`; }
  for (const d of hugD) html += `<path class="hugz" d="${d}"/>`;
  // 전국 지도: 확대하면 시·군·구 경계·이름표로 전환 (×${SGG_K} 이상)
  S.sggItems = null;
  if (!sido) {
    const sItems = S.geo.sgg.map((f) => ({ f, sd: f.sd, s: S.sgg[f.sd]?.[f.n], key: f.n, label: f.n, pop: mVal(f.sd, f.n) }));
    const sth = popLike() ? bins(sItems.map((x) => x.pop)) : bins(sItems.map((x) => curVal(x.s)));
    html += '<g id="sggLayer" style="display:none">';
    for (const it of sItems) {
      const fill = S.metric === 'level' ? colorLevel(curVal(it.s), sth) : popLike() ? colorLevel(it.pop, sth) : colorMom(curVal(it.s), prevVal(it.s));
      html += `<path class="rg sg" d="${it.f.d}" fill="${fill}" data-sd="${esc(it.sd)}" data-key="${esc(it.key)}"/>`;
    }
    for (const f of S.geo.sido) html += `<path class="outline" d="${f.d}"/>`;
    for (const it of sItems) if (hugIs(it.sd, it.key)) html += `<path class="hugz" d="${it.f.d}"/>`;
    html += '</g>';
    S.sggItems = sItems; S.sggTh = sth; S.sidoTh = th;
  }

  // 보기 영역
  const bb = sido ? S.geo.sido.find((f) => f.sd === sido).core : S.natBB;
  const pad = sido ? 0.06 : 0.03, padY = sido ? 0.09 : 0.03;
  const w = bb[2] - bb[0], h = bb[3] - bb[1];
  let target = [bb[0] - w * pad, bb[1] - h * padY, w * (1 + 2 * pad), h * (1 + 2 * padY)];
  const bw = svg.parentElement.clientWidth || 600;
  const maxH = Math.min(window.innerHeight * 0.64, 620);
  const basePx = bw < 520 ? 10 : 11.5; // 글자 크기(화면 px)

  const valueText = (it) => {
    // 미분양 호수 모드는 호수, 전월 대비 모드는 증감분(+3, −12, ±0), 인구 모드는 인구
    if (S.metric === 'pop') return { t: fmtPop(it.pop), c: '' };
    if (S.metric === 'inc') return { t: it.pop ? fmt(it.pop) + '만' : '–', c: '' };
    if (S.metric === 'cy') { const o = it.sd ? cyOf(it.sd, it.key) : S.sel.sido ? cyOf(S.sel.sido, it.key) : cyOf(it.key, null); return { t: o && o.n ? `${o.n}건·${fmt(o.units)}` : '', c: '' }; }
    const mc = S.metric === 'mom' ? chg(curVal(it.s), prevVal(it.s), false) : null;
    return { t: mc ? mc.t : fmt(curVal(it.s)), c: mc ? ' ' + mc.c : '' };
  };
  // 이름표 배치: 모양 안에 들어가면 안쪽, 아니면 옆 여백에 세우고 선으로 연결
  const layout = (tg) => {
    // 좁은 화면은 옆 이름표 공간까지 고려해 지도를 정사각형 가까이 키움
    const minH = bw < 520 ? Math.min(maxH, bw * (sido ? 0.88 : 0.95)) : Math.min(260, maxH);
    svg.style.height = Math.round(Math.max(minH, Math.min(maxH, bw * tg[3] / tg[2]))) + 'px';
    const box = svg.getBoundingClientRect();
    const scale = Math.max(tg[2] / (box.width || 600), tg[3] / (box.height || 600));
    const fs = basePx * scale;
    const placed = [], inside = [], outs = [];
    if (!sido) for (const it of items) if (CALLOUT[it.key] && it.f.pt) {
      const [lx, ly] = CALLOUT[it.key];
      placed.push([lx - 20 * scale, ly, 22 * scale, fs * 1.2], [it.f.pt[0], it.f.pt[1], 2 * scale, 2 * scale]);
    }
    const order = items.filter((it) => !(!sido && CALLOUT[it.key]) && it.f.pole).sort((a, b) => b.f.rad - a.f.rad);
    for (const it of order) {
      const vt = valueText(it);
      const nud = !sido && LABEL_NUDGE[it.key] ? LABEL_NUDGE[it.key] : [0, 0];
      const x = it.f.pole[0] + nud[0] * scale / 0.9, y = it.f.pole[1] + nud[1] * scale / 0.9;
      const hw = Math.max(it.label.length * fs * 0.5, vt.t.length * fs * 0.3), hh = fs * 1.1;
      const room = nud[0] || nud[1] ? Infinity : it.f.rad;
      const fits = room >= hh * 0.85 && room >= hw * 0.7;
      const hit = placed.some((q) => Math.abs(q[0] - x) < q[2] + hw && Math.abs(q[1] - y) < q[3] + hh);
      if (fits && !hit) { placed.push([x, y, hw, hh]); inside.push({ it, x, y, vt }); }
      else outs.push({ it, vt, w: (it.label.length * 1.1 + vt.t.length * 0.7 + 1.8) * fs });
    }
    return { scale, fs, inside, outs };
  };
  let L = layout(target);
  if (L.outs.length) {
    // 옆 이름표 자리만큼 좌우 여백을 넓힌 뒤 다시 배치
    const cx = (bb[0] + bb[2]) / 2, gap = 1.6 * L.fs;
    const side = (o) => (!sido || o.it.f.pole[0] >= cx ? 'R' : 'L');
    const wl = Math.max(0, ...L.outs.filter((o) => side(o) === 'L').map((o) => o.w)), wr = Math.max(0, ...L.outs.filter((o) => side(o) === 'R').map((o) => o.w));
    target = [target[0] - (wl ? wl + gap : 0), target[1], target[2] + (wl ? wl + gap : 0) + (wr ? wr + gap : 0), target[3]];
    L = layout(target);
  }
  const { scale, fs } = L, sw = (3 * scale).toFixed(2);

  html += '<g id="lbls">';
  S.lbl = { items, valueText, basePx };
  // 고정 이름표(전국 지도의 서울·세종·대전)
  if (!sido) {
    for (const it of items) {
      const pos = CALLOUT[it.key];
      if (!pos || !it.f.pt) continue;
      const [lx, ly] = pos, [px, py] = it.f.pt;
      const vt = valueText(it);
      const tw = Math.max(it.label.length * fs * 0.95, vt.t.length * fs * 0.55);
      html += `<line class="leader" x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${(lx + 3 * scale).toFixed(1)}" y2="${ly.toFixed(1)}"/>`;
      html += `<circle class="leader-dot" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${(2.2 * scale).toFixed(2)}"/>`;
      html += `<rect class="callout-hit" data-key="${esc(it.key)}" x="${(lx - tw).toFixed(1)}" y="${(ly - fs * 1.3).toFixed(1)}" width="${(tw + 4 * scale).toFixed(1)}" height="${(fs * 2.5).toFixed(1)}" rx="${(3 * scale).toFixed(1)}"/>`;
      html += `<text class="co" x="${lx.toFixed(1)}" y="${(ly - fs * 0.55).toFixed(1)}" font-size="${fs.toFixed(2)}" style="stroke-width:${sw}px">${esc(it.label)}</text>`;
      html += `<text class="co v${vt.c}" x="${lx.toFixed(1)}" y="${(ly + fs * 0.6).toFixed(1)}" font-size="${(fs * 0.9).toFixed(2)}" style="stroke-width:${sw}px">${vt.t}</text>`;
    }
  }
  // 안쪽 이름표
  for (const { it, x, y, vt } of L.inside) {
    html += `<text x="${x.toFixed(1)}" y="${(y - fs * 0.55).toFixed(1)}" font-size="${fs.toFixed(2)}" style="stroke-width:${sw}px">${esc(it.label)}</text>`;
    html += `<text class="v${vt.c}" x="${x.toFixed(1)}" y="${(y + fs * 0.6).toFixed(1)}" font-size="${(fs * 0.9).toFixed(2)}" style="stroke-width:${sw}px">${vt.t}</text>`;
  }
  // 옆 이름표: 왼쪽·오른쪽 기둥에 위아래로 겹치지 않게 세움
  if (L.outs.length) {
    const cx = (bb[0] + bb[2]) / 2, gap = 1.2 * fs, sp = fs * 1.5;
    const top = target[1] + fs, bottom = target[1] + target[3] - fs * 0.5;
    for (const sideKey of ['L', 'R']) {
      const col = L.outs.filter((o) => (!sido || o.it.f.pole[0] >= cx ? 'R' : 'L') === sideKey).sort((a, b) => a.it.f.pole[1] - b.it.f.pole[1]);
      if (!col.length) continue;
      const step = Math.min(sp, (bottom - top) / Math.max(1, col.length - 1 || 1));
      let ys = []; let prev = -Infinity;
      for (const o of col) { const yy = Math.max(o.it.f.pole[1], prev + step, top); ys.push(yy); prev = yy; }
      const over = ys[ys.length - 1] - bottom;
      if (over > 0) { ys = ys.map((v) => v - over); for (let i = 0; i < ys.length; i++) ys[i] = Math.max(ys[i], top + i * step); }
      const lx = sideKey === 'L' ? bb[0] - gap : bb[2] + gap, anchor = sideKey === 'L' ? 'end' : 'start';
      col.forEach((o, i) => {
        const [px, py] = o.it.f.pole, ly = ys[i];
        const ex = sideKey === 'L' ? lx + 0.4 * fs : lx - 0.4 * fs;
        html += `<line class="leader" x1="${px.toFixed(1)}" y1="${py.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${(ly - fs * 0.35).toFixed(1)}"/>`;
        html += `<circle class="leader-dot" cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${(1.8 * scale).toFixed(2)}"/>`;
        const rx = sideKey === 'L' ? lx - o.w : lx - 0.2 * fs;
        html += `<rect class="callout-hit" data-key="${esc(o.it.key)}" x="${rx.toFixed(1)}" y="${(ly - fs * 1.05).toFixed(1)}" width="${(o.w + 0.2 * fs).toFixed(1)}" height="${(fs * 1.4).toFixed(1)}" rx="${(3 * scale).toFixed(1)}"/>`;
        html += `<text class="co1 ${sideKey}" x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" font-size="${fs.toFixed(2)}" style="stroke-width:${sw}px">${esc(o.it.label)} <tspan class="v${o.vt.c}" font-size="${(fs * 0.9).toFixed(2)}">${o.vt.t}</tspan></text>`;
      });
    }
  }
  html += '</g>';
  svg.innerHTML = html;
  // 확대 상태 유지: 같은 지역에서 색상 기준만 바꿨으면 확대 그대로, 지역이 바뀌면 전체 보기로
  const zkey = sido || 'nat';
  S.baseView = target;
  if (S.zoom && S.zoom.key === zkey && S.zoom.k > 1) { cancelAnimationFrame(S.raf); S.view = null; applyZoomNoLabel(); renderZoomLabels(); }
  else { S.zoom = { key: zkey, k: 1, cx: target[0] + target[2] / 2, cy: target[1] + target[3] / 2 }; animateView(svg, target); updateZoomUI(); }
  S.sggOn = null; syncSggLayer(); if (!S.sggItems) renderLegend(th);
  S.mapItems = new Map(items.map((x) => [x.key, x]));
}

function animateView(svg, target) {
  const from = S.view || target;
  const t0 = performance.now(), dur = S.view ? 420 : 0;
  const ease = (t) => 1 - Math.pow(1 - t, 3);
  cancelAnimationFrame(S.raf);
  const step = (now) => {
    const t = dur ? Math.min(1, (now - t0) / dur) : 1;
    const v = from.map((a, i) => a + (target[i] - a) * ease(t));
    svg.setAttribute('viewBox', v.join(' '));
    if (t < 1) S.raf = requestAnimationFrame(step); else S.view = target;
  };
  S.raf = requestAnimationFrame(step);
}

function renderLegend(th) {
  const el = $('#legend');
  if (S.metric === 'cy') {
    const m = S.cyMonth, ms = S.cyMonths || [], i = ms.indexOf(m);
    const t = cyOf(S.sel.sido, S.sel.sgg);
    el.innerHTML = `<span class="cy-lg"><button class="cy-mv" data-d="-1" ${i <= 0 ? 'disabled' : ''} aria-label="이전 달">‹</button><b>${m ? fmtM(m) : '–'} 청약</b><button class="cy-mv" data-d="1" ${i < 0 || i >= ms.length - 1 ? 'disabled' : ''} aria-label="다음 달">›</button></span>
      <span class="cy-tot">${t && t.n ? `${fmt(t.n)}건 · ${fmt(t.units)}세대${t.supply ? ` · 1순위 평균 ${(t.r1 / t.supply).toFixed(1)}:1` : ''}${t.su ? ` · <span class="up">미달 ${fmt(t.su)}세대</span>` : ''}` : '이 달 청약 없음'}</span>
      <div class="bar">${[0,1,2,3,4,5,6].map((i) => `<i style="background:var(--s${i})"></i>`).join('')}</div><div class="ticks"><span>적음</span><span>${fmt(th[2])}</span><span>${fmt(th[5])}+ 세대</span></div>`;
    el.querySelectorAll('.cy-mv').forEach((b) => b.onclick = () => { const j = ms.indexOf(S.cyMonth) + +b.dataset.d; if (ms[j]) { S.cyMonth = ms[j]; renderMap(); } });
  } else if (S.metric === 'inc') {
    el.innerHTML = `<span>근로자 평균 총급여 (${esc(S.inc?.years?.at(-1) || '')}년, 만원)</span><div class="bar">${[0,1,2,3,4,5,6].map((i) => `<i style="background:var(--s${i})"></i>`).join('')}</div><div class="ticks"><span>낮음</span><span>${fmt(th[2])}</span><span>${fmt(th[5])}+</span></div>`;
  } else if (S.metric === 'pop') {
    el.innerHTML = `<span>주민등록인구 (${esc(fmtM(S.pop?.month || ''))})</span><div class="bar">${[0,1,2,3,4,5,6].map((i) => `<i style="background:var(--s${i})"></i>`).join('')}</div><div class="ticks"><span>적음</span><span>${fmtPop(th[2])}</span><span>${fmtPop(th[5])}+</span></div>`;
  } else if (S.metric === 'level') {
    el.innerHTML = `<span>미분양 호수 (${fmtM(S.months.at(-1))})</span><div class="bar">${[0,1,2,3,4,5,6].map((i) => `<i style="background:var(--s${i})"></i>`).join('')}</div><div class="ticks"><span>적음</span><span>${fmt(th[2])}</span><span>${fmt(th[5])}+</span></div>`;
  } else {
    el.innerHTML = `<span>전월 대비 증감률</span><div class="bar">${[-3,-2,-1,0,1,2,3].map((i) => `<i style="background:var(--d${i})"></i>`).join('')}</div><div class="ticks"><span>−15%</span><span>0</span><span>+15%</span></div>`;
  }
  if (hugCur()) el.insertAdjacentHTML('beforeend', '<span class="lg-hug">┅ HUG 미분양관리지역</span>');
}

/* ---------- 지도 확대(돋보기) ---------- */
const ZMAX = 8;
const SGG_K = 2; // 전국 지도에서 이 배율 이상이면 시·군·구로 표시
function sggMode() { return !S.sel.sido && !!S.sggItems && (S.zoom?.k || 1) >= SGG_K; }
function syncSggLayer() {
  const g = document.getElementById('sggLayer'); if (!g) return;
  const on = sggMode(); if (S.sggOn === on && g.style.display === (on ? '' : 'none')) return;
  S.sggOn = on; g.style.display = on ? '' : 'none';
  renderLegend(on ? S.sggTh : S.sidoTh);
}
function applyZoomNoLabel() {
  const B = S.baseView, z = S.zoom; if (!B || !z) return;
  const w = B[2] / z.k, h = B[3] / z.k;
  z.cx = Math.max(B[0] + w / 2, Math.min(B[0] + B[2] - w / 2, z.cx));
  z.cy = Math.max(B[1] + h / 2, Math.min(B[1] + B[3] - h / 2, z.cy));
  const v = [z.cx - w / 2, z.cy - h / 2, w, h];
  $('#map').setAttribute('viewBox', v.join(' ')); S.view = v; updateZoomUI(); syncSggLayer();
}
function applyZoom() {
  const B = S.baseView, z = S.zoom; if (!B || !z) return;
  const w = B[2] / z.k, h = B[3] / z.k;
  // 지도 밖으로 너무 나가지 않게
  z.cx = Math.max(B[0] + w / 2, Math.min(B[0] + B[2] - w / 2, z.cx));
  z.cy = Math.max(B[1] + h / 2, Math.min(B[1] + B[3] - h / 2, z.cy));
  const v = [z.cx - w / 2, z.cy - h / 2, w, h];
  $('#map').setAttribute('viewBox', v.join(' ')); S.view = v;
  updateZoomUI(); syncSggLayer();
  cancelAnimationFrame(S.zraf); S.zraf = requestAnimationFrame(renderZoomLabels);
}
// 확대 중 이름표: 보이는 배율에 맞춘 글자 크기로, 들어가는 지역은 모두 안쪽에 표시
function renderZoomLabels() {
  const g = document.getElementById('lbls'); if (!g || !S.lbl) return;
  if ((S.zoom?.k || 1) <= 1) { renderMap(); return; } // 원래 배치(옆 이름표 포함)로 복귀
  const { valueText, basePx } = S.lbl, v = S.view;
  const items = sggMode() ? S.sggItems : S.lbl.items;
  const sc = toMap(0, 0)[2], fs = basePx * sc, sw = (3 * sc).toFixed(3);
  const placed = []; let html = '';
  const vis = items.filter((it) => it.f.pole && it.f.pole[0] > v[0] && it.f.pole[0] < v[0] + v[2] && it.f.pole[1] > v[1] && it.f.pole[1] < v[1] + v[3]).sort((a, b) => b.f.rad - a.f.rad);
  for (const it of vis) {
    const vt = valueText(it), [x, y] = it.f.pole;
    const hw = Math.max(it.label.length * fs * 0.5, vt.t.length * fs * 0.3), hh = fs * 1.1;
    if (!(it.f.rad >= hh * 0.7 && it.f.rad >= hw * 0.55)) continue;
    if (placed.some((q) => Math.abs(q[0] - x) < q[2] + hw && Math.abs(q[1] - y) < q[3] + hh)) continue;
    placed.push([x, y, hw, hh]);
    html += `<text x="${x}" y="${y - fs * 0.55}" font-size="${fs}" style="stroke-width:${sw}px">${esc(it.label)}</text><text class="v${vt.c}" x="${x}" y="${y + fs * 0.6}" font-size="${fs * 0.9}" style="stroke-width:${sw}px">${vt.t}</text>`;
  }
  g.innerHTML = html;
}
function updateZoomUI() {
  const k = S.zoom?.k || 1;
  $('#zIn').disabled = k >= ZMAX; $('#zOut').disabled = k <= 1; $('#zReset').hidden = k <= 1;
  $('#zLevel').textContent = k > 1 ? `×${k.toFixed(k < 2 ? 1 : 0)}` : '';
  $('#mapWrap').classList.toggle('zoomed', k > 1);
}
// 화면 좌표(px) → 지도 좌표
function toMap(clientX, clientY) {
  const svg = $('#map'), r = svg.getBoundingClientRect(), v = S.view || S.baseView;
  const sc = Math.max(v[2] / r.width, v[3] / r.height); // preserveAspectRatio meet
  const ox = (r.width - v[2] / sc) / 2, oy = (r.height - v[3] / sc) / 2;
  return [v[0] + (clientX - r.left - ox) * sc, v[1] + (clientY - r.top - oy) * sc, sc];
}
function zoomAt(factor, clientX, clientY) {
  const z = S.zoom; if (!z) return;
  const nk = Math.max(1, Math.min(ZMAX, z.k * factor)); if (nk === z.k) return;
  if (clientX != null) {
    // 마우스가 가리키는 지점이 그대로 있도록 중심 이동
    const [mx, my] = toMap(clientX, clientY);
    z.cx = mx + (z.cx - mx) * z.k / nk; z.cy = my + (z.cy - my) * z.k / nk;
  }
  z.k = nk; cancelAnimationFrame(S.raf); applyZoom();
}
function bindZoom() {
  const svg = $('#map'), wrap = $('#mapWrap');
  $('#zIn').onclick = () => zoomAt(1.6);
  $('#zOut').onclick = () => zoomAt(1 / 1.6);
  $('#zReset').onclick = () => { S.zoom.k = 1; applyZoom(); };
  // 휠: 지도 위에서만 확대/축소 (페이지 스크롤과 구분하려고 확대 중이거나 Ctrl/⌘·트랙패드 확대일 때 + 일반 휠 모두 허용)
  svg.addEventListener('wheel', (e) => {
    if (e.deltaY > 0 && (S.zoom?.k || 1) <= 1) return; // 전체 보기에서 아래로 굴리면 페이지 스크롤
    e.preventDefault();
    zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), e.clientX, e.clientY);
  }, { passive: false });
  // 끌어서 이동 + 두 손가락 확대
  const pts = new Map(); let drag = null, pinch = null;
  S.dragMoved = false;
  svg.addEventListener('pointerdown', (e) => {
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 1) { drag = { x: e.clientX, y: e.clientY, cx: S.zoom.cx, cy: S.zoom.cy }; S.dragMoved = false; }
    if (pts.size === 2) { const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), k: S.zoom.k }; drag = null; }
  });
  svg.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pinch && pts.size === 2) {
      const [a, b] = [...pts.values()]; const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const target = Math.max(1, Math.min(ZMAX, pinch.k * d / pinch.d));
      zoomAt(target / S.zoom.k, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); S.dragMoved = true; e.preventDefault(); return;
    }
    if (drag && S.zoom.k > 1) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 4) { S.dragMoved = true; if (!svg.hasPointerCapture(e.pointerId)) svg.setPointerCapture(e.pointerId); }
      if (S.dragMoved) { const sc = toMap(0, 0)[2]; S.zoom.cx = drag.cx - dx * sc; S.zoom.cy = drag.cy - dy * sc; applyZoom(); $('#tip').hidden = true; }
    }
  });
  const end = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; if (!pts.size) drag = null; };
  svg.addEventListener('pointerup', end); svg.addEventListener('pointercancel', end); svg.addEventListener('pointerleave', end);
  // 키보드: + / - / 0
  wrap.addEventListener('keydown', (e) => { if (e.key === '+' || e.key === '=') zoomAt(1.6); else if (e.key === '-') zoomAt(1 / 1.6); else if (e.key === '0') { S.zoom.k = 1; applyZoom(); } });
}

function bindMap() {
  const svg = $('#map'), tip = $('#tip'), wrap = $('#mapWrap');
  bindZoom();
  svg.addEventListener('click', (e) => {
    if (S.dragMoved) { S.dragMoved = false; return; } // 끌어서 이동한 경우는 선택하지 않음
    const p = e.target.closest('path, rect.callout-hit');
    if (!p) return;
    if (p.dataset.sd) return select(p.dataset.sd, p.dataset.key);
    if (p.dataset.sido) return select(p.dataset.sido, null);
    const k = p.dataset.key; if (!k) return;
    if (!S.sel.sido) select(k, null); else select(S.sel.sido, k === S.sel.sgg ? null : k);
  });
  svg.addEventListener('mousemove', (e) => {
    const p = e.target.closest('path[data-key], path[data-sido], rect[data-key]');
    if (!p) { tip.hidden = true; return; }
    const r = wrap.getBoundingClientRect();
    let name, s, pop;
    if (p.dataset.sd) { name = p.dataset.sd + ' ' + p.dataset.key; s = S.sgg[p.dataset.sd]?.[p.dataset.key]; pop = popOf(p.dataset.sd, p.dataset.key); }
    else if (p.dataset.sido) { name = p.dataset.sido; s = S.sido[name]; pop = popOf(name); }
    else { const it = S.mapItems.get(p.dataset.key); name = (S.sel.sido ? S.sel.sido + ' ' : '') + it.key; s = it.s; pop = it.pop; }
    const c = chg(curVal(s), prevVal(s));
    const sdK = p.dataset.sd || p.dataset.sido || S.sel.sido || (p.dataset.key && !S.sel.sido ? p.dataset.key : null), sgK = p.dataset.sd ? p.dataset.key : (!p.dataset.sido && S.sel.sido ? p.dataset.key : null);
    const pjN = S.projects ? S.projects.projects.filter((q) => q.regions.some(([a, b]) => a === sdK && (!sgK || b === sgK))).length : 0;
    pop = popOf(sdK, sgK);
    let extra = '';
    if (S.metric === 'inc') { const v = incOf(sdK, sgK); if (v) extra = `<br>근로자 평균 총급여 ${fmt(v)}만원 (${S.inc.years.at(-1)}년)`; }
    if (S.metric === 'cy') { const o = cyOf(sdK, sgK); extra = `<br>${fmtM(S.cyMonth)} 청약 ` + (o && o.n ? `${o.n}건 · ${fmt(o.units)}세대${o.supply ? ` · 1순위 ${(o.r1 / o.supply).toFixed(1)}:1` : ''}${o.su ? ` · 미달 ${fmt(o.su)}세대` : ''}` : '없음'); }
    tip.innerHTML = `<b>${esc(name)}</b>${pjN ? ` <span class="tip-pj">개발 호재 ${pjN}</span>` : ''}<br>미분양 ${fmt(curVal(s))}호 · 전월 <span>${c.t}</span>${pop ? `<br>인구 ${fmt(pop)}명 · 1만 명당 미분양 ${(curVal(s) / pop * 1e4).toFixed(1)}호` : ''}${extra}`;
    tip.style.left = (e.clientX - r.left) + 'px'; tip.style.top = (e.clientY - r.top) + 'px';
    tip.hidden = false;
  });
  svg.addEventListener('mouseleave', () => { tip.hidden = true; });
  document.querySelectorAll('[data-metric]').forEach((b) => b.addEventListener('click', () => {
    S.metric = b.dataset.metric;
    if (S.metric === 'cy' && !S.cyAgg) { ensureCyAgg().then(() => { if (S.metric === 'cy') renderMap(); }); }
    document.querySelectorAll('[data-metric]').forEach((x) => x.classList.toggle('on', x === b));
    renderMap();
  }));
  let rt; if (window.ResizeObserver) new ResizeObserver(() => { clearTimeout(rt); rt = setTimeout(() => { S.view = null; renderMap(); renderTrend(); renderPermit(); }, 120); }).observe(wrap);
}

/* ---------- 목록 ---------- */
function renderRank() {
  const { sido, sgg } = S.sel;
  const el = $('#rank');
  let rows;
  if (!sido) rows = ORDER.map((k) => ({ k, s: S.sido[k] }));
  else rows = Object.entries(S.sgg[sido]).map(([k, s]) => ({ k, s }));
  rows.sort((a, b) => (curVal(b.s) ?? -1) - (curVal(a.s) ?? -1));
  const max = Math.max(1, ...rows.map((r) => curVal(r.s) || 0));
  $('#listTitle').textContent = sido ? `${sido} 시·군·구별 미분양` : '시·도별 미분양';
  $('#listMonth').textContent = `${fmtM(S.months.at(-1))} 기준 · 호`;
  { const m = $('#rankMore'); if (m) { m.classList.toggle('gone', rows.length <= 5); m.textContent = el.classList.contains('fold') ? `전체 ${rows.length}곳 보기` : '접기'; } }
  el.innerHTML = rows.map((r, i) => {
    const v = curVal(r.s), c = chg(v, prevVal(r.s), false);
    return `<li data-k="${esc(r.k)}" class="${sgg === r.k ? 'sel' : ''}"><span class="i">${i + 1}</span><span class="n">${esc(r.k)}</span><span class="b"><i style="width:${((v || 0) / max * 100).toFixed(1)}%"></i></span><span class="v">${fmt(v)}</span><span class="c ${c.c}">${c.t}</span></li>`;
  }).join('');
  el.onclick = (e) => { const li = e.target.closest('li'); if (!li) return; if (!sido) select(li.dataset.k, null); else select(sido, li.dataset.k === sgg ? null : li.dataset.k); };
}

/* ---------- 상세 ---------- */
function currentSeries() {
  const { sido, sgg } = S.sel;
  if (sgg) return S.sgg[sido][sgg];
  if (sido) return S.sido[sido];
  return S.nat;
}

function renderHero() {
  const { sido, sgg } = S.sel;
  $('#dLevel').textContent = sgg ? `${LONG[sido]} · 시·군·구` : sido ? '시·도' : '전국';
  $('#dName').textContent = sgg || (sido ? LONG[sido] : '대한민국');
  $('#backBtn').hidden = !sido;
  const s = currentSeries(), L = s.length;
  const now = s[L - 1];
  $('#kNow').textContent = fmt(now) + '호';
  $('#kMonth').textContent = fmtM(S.months[L - 1]) + ' 기준';
  const kc = (prev) => { const c = chg(now, prev, false); const p = now != null && prev > 0 ? ((now - prev) / prev * 100) : null; return `<span class="${c.c}">${c.t}</span>` + (p != null ? `<small class="${c.c}">${p >= 0 ? '+' : '−'}${Math.abs(p).toFixed(1)}%</small>` : ''); };
  $('#kMom').innerHTML = kc(s[L - 2]);
  $('#kYoy').innerHTML = kc(s[L - 13]);
  let pk = -1, pi = -1; for (let i = Math.max(0, L - 36); i < L; i++) if (s[i] != null && s[i] > pk) { pk = s[i]; pi = i; }
  const pp = popOf(sido, sgg);
  $('#dPop').textContent = pp ? `인구 ${fmt(pp)}명 (${fmtM(S.pop.month)}) · 1만 명당 미분양 ${now != null ? (now / pp * 1e4).toFixed(1) : '–'}호` : '';
  $('#kPeak').textContent = pk >= 0 ? fmt(pk) + '호' : '–';
  $('#kPeakM').textContent = pi >= 0 ? fmtM(S.months[pi]) + (now != null && pk > 0 ? ` · 현재 ${Math.round(now / pk * 100)}%` : '') : '';
  const nat = S.nat, nc = chg(nat.at(-1), nat.at(-2));
  $('#natVal').textContent = fmt(nat.at(-1)) + '호';
  $('#natChg').className = 'chg ' + nc.c; $('#natChg').textContent = nc.t;
  renderCrumb();
  try { renderHug(); } catch (e) { console.error(e); }
}

function renderCrumb() {
  const { sido, sgg } = S.sel;
  const parts = [];
  parts.push(sido ? `<button data-go="">전국</button>` : `<span class="cur">전국</span>`);
  if (sido) { parts.push('<span class="sep">›</span>'); parts.push(sgg ? `<button data-go="${esc(sido)}">${esc(sido)}</button>` : `<span class="cur">${esc(sido)}</span>`); }
  if (sgg) { parts.push('<span class="sep">›</span>'); parts.push(`<span class="cur">${esc(sgg)}</span>`); }
  const el = $('#crumb'); el.innerHTML = parts.join('');
  el.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; select(b.dataset.go || null, null); };
}

/* ---------- 차트 ---------- */
function niceMax(v) { if (v <= 0) return 10; const p = Math.pow(10, Math.floor(Math.log10(v))); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p; }

function drawChart(el, months, vals, { type = 'line', height = 200, unit = '호', extremes = false, xTick = null, fit = false, label = null } = {}) {
  const W = Math.max(280, el.clientWidth || 600), H = height;
  const m = { l: 44, r: 10, t: extremes ? 30 : 12, b: 24 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const n = vals.length;
  const ok = vals.filter((v) => v != null);
  let lo = 0, max = niceMax(Math.max(1, ...ok)), ticks = [0, 1, 2, 3, 4].map((k) => max * k / 4);
  if (fit && ok.length) {
    // 세로축을 실제 값 범위에 맞춤(인구·가격처럼 0에서 먼 값) — 눈금은 1·2·2.5·5 단위
    const a = Math.min(...ok), b = Math.max(...ok), span = Math.max(b - a, b * 0.02);
    const raw = span * 1.5 / 4, p10 = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / p10;
    const step = (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p10;
    lo = Math.max(0, Math.floor((a - span * 0.2) / step) * step); max = Math.ceil((b + span * 0.2) / step) * step;
    ticks = []; for (let t = lo; t <= max + step / 2; t += step) ticks.push(t);
  }
  const tickLabel = (v) => v >= 10000 ? `${parseFloat((v / 10000).toFixed(2))}만` : fmt(v);
  const x = (i) => m.l + (type === 'bar' ? (i + 0.5) * iw / n : (n === 1 ? iw / 2 : i * iw / (n - 1)));
  const y = (v) => m.t + ih - (v - lo) / (max - lo) * ih;
  let g = '<g class="grid">';
  for (const v of ticks) { const yy = y(v); g += `<line x1="${m.l}" x2="${W - m.r}" y1="${yy}" y2="${yy}"/>`; }
  g += '</g><g class="axis">';
  for (const v of ticks) g += `<text x="${m.l - 6}" y="${y(v) + 4}" text-anchor="end">${tickLabel(v)}</text>`;
  if (xTick) {
    // 정해진 달에만 눈금(예: 6개월·1년 단위)
    for (let i = 0; i < n; i++) { const t = xTick(months[i]); if (t) g += `<line class="xt" x1="${x(i)}" x2="${x(i)}" y1="${m.t + ih}" y2="${m.t + ih + 4}"/><text x="${x(i)}" y="${H - 6}" text-anchor="middle">${t}</text>`; }
  } else {
    const step = Math.ceil(n / (W < 480 ? 4 : 7));
    for (let i = 0; i < n; i += step) g += `<text x="${x(i)}" y="${H - 6}" text-anchor="middle">${months[i].slice(2, 4)}.${months[i].slice(4, 6)}</text>`;
  }
  g += '</g>';
  let body = '';
  if (type === 'line') {
    let d = '', a = '', started = false, first = null, lastX = null;
    vals.forEach((v, i) => { if (v == null) { started = false; return; } d += (started ? 'L' : 'M') + x(i).toFixed(1) + ',' + y(v).toFixed(1); if (first == null) first = i; lastX = i; started = true; });
    if (first != null) { a = d.replace(/^M/, 'M') + `L${x(lastX).toFixed(1)},${y(lo)}L${x(first).toFixed(1)},${y(lo)}Z`; }
    body = `<path class="ar" d="${a}"/><path class="ln" d="${d}"/>`;
    const li = vals.length - 1; if (vals[li] != null) body += `<circle class="dot" cx="${x(li)}" cy="${y(vals[li])}" r="4"/>`;
    if (extremes) {
      // 보이는 기간 안의 최고·최저 지점에 값과 시점 표시
      let hi = -1, lo = -1;
      vals.forEach((v, i) => { if (v == null) return; if (hi < 0 || v > vals[hi]) hi = i; if (lo < 0 || v < vals[lo]) lo = i; });
      const mark = (i, kind) => {
        const cx = x(i), cy = y(vals[i]);
        const anchor = cx < m.l + 50 ? 'start' : cx > W - m.r - 50 ? 'end' : 'middle';
        const below = kind === 'lo' && cy + 30 < m.t + ih;
        const ty = kind === 'hi' ? cy - 10 : below ? cy + 20 : cy - 10;
        return `<circle class="ex-dot ${kind}" cx="${cx}" cy="${cy}" r="4.5"/><text class="ex ${kind}" x="${cx}" y="${ty}" text-anchor="${anchor}">${kind === 'hi' ? '최고' : '최저'} ${fmt(vals[i])}<tspan class="exm"> (${months[i].slice(2, 4)}.${months[i].slice(4, 6)})</tspan></text>`;
      };
      if (hi >= 0) body += mark(hi, 'hi');
      if (lo >= 0 && lo !== hi) body += mark(lo, 'lo');
    }
  } else {
    const bw = Math.max(1, iw / n * 0.7);
    vals.forEach((v, i) => { if (v == null || v < 0) return; body += `<rect class="bar${i === n - 1 ? ' hl' : ''}" x="${(x(i) - bw / 2).toFixed(1)}" y="${y(v).toFixed(1)}" width="${bw.toFixed(1)}" height="${(y(0) - y(v)).toFixed(1)}" rx="1.5"/>`; });
  }
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" height="${H}">${g}${body}<line class="cross" y1="${m.t}" y2="${m.t + ih}" visibility="hidden"/><circle class="dot hv" r="4" visibility="hidden"/></svg><div class="ctip" hidden></div>`;
  const svg = el.querySelector('svg'), cross = svg.querySelector('.cross'), hv = svg.querySelector('.hv'), tip = el.querySelector('.ctip');
  svg.onmousemove = (e) => {
    const r = svg.getBoundingClientRect(); const px = (e.clientX - r.left) * W / r.width;
    let i = type === 'bar' ? Math.floor((px - m.l) / (iw / n)) : Math.round((px - m.l) / (iw / Math.max(1, n - 1)));
    i = Math.max(0, Math.min(n - 1, i));
    const v = vals[i];
    cross.setAttribute('x1', x(i)); cross.setAttribute('x2', x(i)); cross.setAttribute('visibility', 'visible');
    if (v != null && type === 'line') { hv.setAttribute('cx', x(i)); hv.setAttribute('cy', y(v)); hv.setAttribute('visibility', 'visible'); } else hv.setAttribute('visibility', 'hidden');
    tip.hidden = false; tip.style.left = (x(i) / W * r.width) + 'px';
    tip.textContent = `${(label || fmtM)(months[i])}  ${fmt(v)}${unit}`;
  };
  svg.onmouseleave = () => { cross.setAttribute('visibility', 'hidden'); hv.setAttribute('visibility', 'hidden'); tip.hidden = true; };
}

function renderTrend() {
  const s = currentSeries(); if (!s) return;
  const n = Math.min(S.range, s.length);
  // x축 눈금: 1년은 2개월, 3년은 6개월(1월·7월), 5·10년은 1년(1월) 단위
  const narrow = ($('#trend').clientWidth || 600) < 480;
  const xTick = S.range <= 12 ? (m) => (+m.slice(4) % 2 === 1 ? `${m.slice(2, 4)}.${m.slice(4)}` : null)
    : S.range <= 36 ? (m) => (m.slice(4) === '01' || m.slice(4) === '07' ? `${m.slice(2, 4)}.${m.slice(4)}` : null)
    : (m) => (m.slice(4) === '01' ? (narrow && S.range > 60 ? `${m.slice(2, 4)}년` : `${m.slice(0, 4)}`) : null); // 좁은 화면 10년은 '17년'처럼 짧게
  drawChart($('#trend'), S.months.slice(-n), s.slice(-n), { height: 230, extremes: true, xTick });
}

/* ---------- 향후 공급 ---------- */
function renderSupply() {
  const el = $('#supply');
  const sd = S.sel.sido;
  const sup = S.supply;
  if (!sup) { el.innerHTML = '<div class="empty">입주예정 자료를 불러오지 못했습니다.</div>'; return; }
  const rec = sd ? sup.sido[sd] : sup.national;
  const unsold = sd ? curVal(S.sido[sd]) : curVal(S.nat);
  const name = sd ? sd : '전국';
  const by = rec?.byYear;
  const ratio = rec && unsold ? rec.total / unsold : null;
  const yb = by ? `<div class="yearbars">${sup.years.map((y) => { const v = by[y] ?? 0; const mx = Math.max(...Object.values(by)); return `<div><i style="height:${(v / mx * 100) || 4}%"></i>${y.slice(2)}년 ${fmt(v)}</div>`; }).join('')}</div>` : '<div class="s">연도별 값 미공개(2년 합계만 발표)</div>';
  el.innerHTML = `
    <div class="supply-grid">
      <div class="sbox"><span class="k">${esc(name)} 입주예정 (${sup.years[0]}~${sup.years.at(-1)})</span><b>${rec ? fmt(rec.total) + '가구' : '–'}</b>${yb}</div>
      <div class="sbox"><span class="k">현재 미분양 (${esc(name)})</span><b>${fmt(unsold)}호</b><span class="s">${fmtM(S.months.at(-1))} 기준</span></div>
      <div class="sbox"><span class="k">공급 부담 지표</span><b>${ratio ? ratio.toFixed(1) + '배' : '–'}</b><span class="s">입주예정 ÷ 현재 미분양</span></div>
    </div>
    <p class="note">${esc(sup.source)}. ${esc(sup.note)}${S.sel.sgg ? ' 시·군·구를 골라도 상위 시·도 값을 보여줍니다.' : ''} 공급 부담 지표는 비교용 참고값이며 공식 지표가 아닙니다.</p>`;
}

async function loadPermit() {
  if (S.permit !== undefined) return S.permit;
  S.permit = null;
  try {
    const idx = await getJSON('data/supply-index.json'); // 인허가·착공·분양 중 받아진 것
    const list = [];
    for (const name of idx.list || []) { try { list.push(await getJSON(`data/supply-${name}.json`)); } catch (_) {} }
    S.permit = list.length ? { list } : { error: 'not_yet' };
  } catch (e) { S.permit = { error: e.status === 404 || e.code === 'no_server' ? 'not_yet' : 'error', message: e.message }; }
  return S.permit;
}

const TOTALS = new Set(['계', '합계', '총계', '소계', '전체', '']);
const ALL_SIDO_NAMES = new Set([...ORDER.filter((x) => x !== '전남광주'), '광주', '전남', ...Object.values(LONG), '광주광역시', '전라남도', '강원도', '전라북도']);
const AGG_REGIONS = new Set(['전국', '수도권', '지방', '지방소계', '기타광역시', '기타지방']);
// 분류값 하나가 '합계'에 가까운 정도 (높을수록 합계)
function totalScore(c) {
  if (TOTALS.has(c)) return 2;
  if (/가구수/.test(c)) return 3;          // 인허가: 합계(가구수기준)
  if (/동수/.test(c)) return -3;           // 인허가: 합계(동수기준) 제외
  if (c === '순계') return 2;              // 분양: 월 실적
  if (c === '누계') return -5;             // 분양: 누계 제외
  if (/^(합|총계|소계|합계)/.test(c)) return 1;
  return -1;
}
function pickPermitSeries(j, sido, sgg) {
  const rows = j.rows || [];
  const OLD = { 강원: ['강원도'], 전북: ['전라북도'], 제주: ['제주도'] };
  const names = (sd) => [sd, LONG[sd], ...(OLD[sd] || [])];
  const has = (r, list) => list.some((n) => r[0] === n || r[1] === n || r[2] === n);
  const isRegion = (c) => ALL_SIDO_NAMES.has(c) || AGG_REGIONS.has(c) || c === '전남광주';
  let level = null, groupsets = [];
  if (sgg) { const c = rows.filter((r) => has(r, [sgg]) && has(r, names(sido))); if (c.length) { level = 'sgg'; groupsets = [c]; } }
  if (!level && sido === '전남광주') {
    // 통합 뒤는 '전남광주' 행, 통합 전은 광주+전남 행을 이어 붙임
    level = 'sido'; groupsets = [rows.filter((r) => has(r, ['전남광주', '전남광주통합특별시'])), rows.filter((r) => has(r, ['광주', '광주광역시', '전남', '전라남도']))];
  } else if (!level && sido) { level = 'sido'; groupsets = [rows.filter((r) => has(r, names(sido)))]; }
  if (!level) {
    level = 'nat';
    const n = rows.filter((r) => has(r, ['전국']));
    groupsets = [n.length ? n : rows.filter((r) => !r.slice(0, 3).some(isRegion))];
  }
  const series = (cand) => {
    if (!cand.length) return null;
    const groups = new Map();
    for (const r of cand) {
      const other = r.slice(0, 3).filter((c) => c && !isRegion(c) && c !== sgg);
      const key = other.join('|') + '#' + r[3];
      if (!groups.has(key)) {
        const score = other.reduce((a, c) => a + totalScore(c), 0) + (/(합계|계|전체)/.test(r[3]) ? 1 : 0);
        groups.set(key, { score, rows: [], label: other.filter((c) => totalScore(c) < 2 && !/가구수/.test(c)).concat(/(합계|계)/.test(r[3]) ? [] : [r[3]]).join(' · ') });
      }
      groups.get(key).rows.push(r);
    }
    const best = [...groups.values()].sort((a, b) => b.score - a.score)[0];
    const byM = new Map();
    for (const r of best.rows) if (r[5] != null) byM.set(r[4], (byM.get(r[4]) || 0) + r[5]);
    return { byM, label: best.label };
  };
  const parts = groupsets.map(series).filter(Boolean);
  if (!parts.length) return null;
  const byM = new Map(parts[parts.length - 1].byM);
  if (parts.length > 1) for (const [m, v] of parts[0].byM) byM.set(m, v); // 앞쪽(통합 뒤) 값을 우선
  const months = [...byM.keys()].sort();
  return { level, months, vals: months.map((mm) => byM.get(mm)), label: parts[0].label };
}

const SUPPLY_NOTE = {
  permit: '인허가 후 보통 수개월~1년 안에 착공·분양으로 이어집니다.',
  start: '착공 후 보통 수개월 안에 분양(선분양), 2~3년 뒤 입주합니다.',
  sale: '실제 분양(입주자 모집) 실적입니다. 분양이 늘면 이후 미분양·입주 물량에 영향을 줍니다.',
};
async function renderPermit() {
  const el = $('#permit');
  const j = await loadPermit();
  if (!j) return;
  if (j.error) {
    const msg = window.PREVIEW ? '미리보기에는 공급 선행지표 자료가 들어 있지 않습니다. GitHub 사이트에서 표시됩니다.' : j.error === 'not_yet' ? '아직 공급 선행지표 자료가 없습니다. KOSIS_KEY를 넣고 데이터 수집을 실행하면 표시됩니다.' : `공급 선행지표를 불러오지 못했습니다: ${esc(j.message)}`;
    el.innerHTML = `<div class="sub-h">공급 선행지표</div><div class="empty">${msg}</div>`;
    return;
  }
  const blocks = [];
  const charts = [];
  j.list.forEach((d, i) => {
    const ps = pickPermitSeries(d, S.sel.sido, S.sel.sgg);
    if (!ps || !ps.months.length) { blocks.push(`<div class="sub-h">${esc(d.label)}</div><div class="empty">이 지역의 ${esc(d.label)} 자료가 통계표에 없습니다.</div>`); return; }
    const lv = { sgg: S.sel.sgg, sido: S.sel.sido, nat: '전국' }[ps.level];
    const last12 = ps.vals.slice(-12).reduce((a, b) => a + (b || 0), 0), prev12 = ps.vals.slice(-24, -12).reduce((a, b) => a + (b || 0), 0);
    const c = chg(last12, prev12);
    const unit = d.unit || '호';
    blocks.push(`<div class="sub-h"><span>${esc(d.label)} <span class="muted">${esc(lv)}${ps.level === 'sido' && S.sel.sgg ? ' · 시·도 단위' : ''} · 월별</span></span><span class="muted">최근 12개월 ${fmt(last12)}${esc(unit)} · 전년 대비 <span class="${c.c}">${c.t}</span></span></div><div class="chart" id="supChart${i}"></div><p class="note">${esc(d.tblNm || '')}${ps.label ? ' · ' + esc(ps.label) : ''} · ${esc(fmtM(ps.months.at(-1)))}까지 · ${SUPPLY_NOTE[d.src] || ''}</p>`);
    charts.push([i, ps, unit]);
  });
  el.innerHTML = `<div class="sub-h" style="margin-top:18px">공급 선행지표 <span class="muted">국토교통부 주택건설실적통계</span></div>` + blocks.join('');
  for (const [i, ps, unit] of charts) drawChart($('#supChart' + i), ps.months.slice(-36), ps.vals.slice(-36), { type: 'bar', height: 130, unit });
}

/* ---------- 월별 분양 · 미분양 ---------- */
// 청약은 민영주택만 집계(국민·공공분양과 임대 제외)
const isMinyeong = (it) => /민영/.test(it.kind || '');
async function loadCy(sd) {
  if (S.cy.has(sd)) return S.cy.get(sd);
  const d = (window.PRELOAD_CY && window.PRELOAD_CY[sd]) || await getJSON(`data/cheongyak/${encodeURIComponent(sd)}.json`);
  S.cy.set(sd, d); return d;
}
// 월별·지역별 청약 집계 (민영주택만, 공고월 기준)
async function ensureCyAgg() {
  if (S.cyAgg) return S.cyAgg;
  const lists = await Promise.all(ORDER.map((sd) => loadCy(sd).catch(() => null)));
  const agg = new Map(); const months = new Set();
  const add = (k, m, it) => {
    let byM = agg.get(k); if (!byM) agg.set(k, byM = new Map());
    const o = byM.get(m) || { n: 0, units: 0, supply: 0, r1: 0, su: 0 };
    o.n++; o.units += it.total || 0;
    if (it.comp && it.comp.supply > 0) { o.supply += it.comp.supply; o.r1 += it.comp.r1 || 0; o.su += it.comp.shortUnits || 0; }
    byM.set(m, o);
  };
  ORDER.forEach((sd, idx) => {
    for (const it of lists[idx]?.items || []) {
      if (!isMinyeong(it)) continue;
      const m = String(it.date || '').replace(/-/g, '').slice(0, 6); if (!m) continue;
      months.add(m); add('', m, it); add(sd, m, it); if (it.sgg) add(sd + '|' + it.sgg, m, it);
    }
  });
  S.cyAgg = agg; S.cyMonths = [...months].sort();
  const now = new Date(Date.now() + 9 * 3600e3), cm = `${now.getUTCFullYear()}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  S.cyMonth = S.cyMonths.filter((m) => m < cm).at(-1) || S.cyMonths.at(-1); // 기본은 지난달(경쟁률까지 나온 달)
  return agg;
}
function cyOf(sd, sgg) { if (!S.cyAgg || !S.cyMonth) return null; const k = sgg ? sd + '|' + sgg : (sd || ''); return S.cyAgg.get(k)?.get(S.cyMonth) || null; }

async function renderFlow() {
  const el = $('#flow'), { sido, sgg } = S.sel;
  const sds = sido ? [sido] : ORDER;
  let lists;
  try { lists = await Promise.all(sds.map(loadCy)); }
  catch (e) { el.innerHTML = `<div class="empty">청약 자료를 불러오지 못했습니다.${window.PREVIEW ? '' : ' 다음 자동 수집 뒤 다시 확인해 주세요.'}</div>`; return; }
  if (S.sel.sido !== sido || S.sel.sgg !== sgg) return;
  // 분양(입주자모집공고) 단지 — 임대는 제외
  const items = lists.flatMap((d, i) => d.items.map((it) => ({ ...it, sd: sds[i] }))).filter((it) => (!sgg || it.sgg === sgg) && isMinyeong(it));
  const from = (lists[0]?.from || '').replace(/-/g, '').slice(0, 6);
  const by = new Map();
  for (const it of items) {
    const m = String(it.date || '').replace(/-/g, '').slice(0, 6); if (!m) continue;
    const o = by.get(m) || { n: 0, units: 0, sn: 0, su: 0, nc: 0, items: [] };
    o.n++; o.units += it.total || 0; o.items.push(it);
    if (it.comp && it.comp.supply > 0) { o.nc++; if (it.comp.shortModels > 0) { o.sn++; o.su += it.comp.shortUnits || 0; } }
    by.set(m, o);
  }
  S.flowBy = by;
  const ser = currentSeries(), M = S.months, L = M.length;
  const rows = [];
  // 최근 3년: 기준월이 속한 해와 그 앞 2년(1월부터) — 연도별로 접고 펼침
  const Y0 = +String(M[L - 1]).slice(0, 4), first = `${Y0 - 2}01`;
  for (let k = 0; L - 1 - k >= 0 && M[L - 1 - k] >= first; k++) {
    const i = L - 1 - k, m = M[i], o = by.get(m);
    rows.push({ m, o: o || (m >= from ? { n: 0, units: 0, sn: 0, su: 0, nc: 0 } : null), u: ser[i], du: ser[i] != null && ser[i - 1] != null ? ser[i] - ser[i - 1] : null });
  }
  const cur = rows[0];
  const tot = rows.reduce((a, r) => { if (r.o) { a.n += r.o.n; a.units += r.o.units; a.sn += r.o.sn; a.su += r.o.su; } return a; }, { n: 0, units: 0, sn: 0, su: 0 });
  const place = sgg || sido || '전국';
  const signed = (v) => v == null ? '–' : `<span class="${v > 0 ? 'up' : v < 0 ? 'down' : 'flat'}">${v > 0 ? '+' : v < 0 ? '−' : '±'}${fmt(Math.abs(v))}</span>`;
  const ch = cur.o;
  const rowHtml = (r) => `<tr class="fr${r === cur ? ' cur' : ''}"><td>${fmtM(r.m).slice(2)}</td>
        ${r.o ? `<td class="r${r.o.n ? ' fl-go' : ''}" data-m="${r.m}" data-k="all">${fmt(r.o.n)}</td><td class="r${r.o.n ? ' fl-go' : ''}" data-m="${r.m}" data-k="all">${fmt(r.o.units)}</td><td class="r${r.o.sn ? ' fl-go' : ''}" data-m="${r.m}" data-k="short">${r.o.sn ? `<b class="up">${fmt(r.o.sn)}</b>` : '0'}</td><td class="r${r.o.sn ? ' fl-go' : ''}" data-m="${r.m}" data-k="short">${r.o.su ? `<b class="up">${fmt(r.o.su)}</b>` : '0'}</td>` : '<td class="r muted" colspan="4">청약 자료 범위 밖</td>'}
        <td class="r">${fmt(r.u)}</td><td class="r">${signed(r.du)}</td></tr>`;
  const sumRows = (g) => g.reduce((a, r) => { if (r.o) { a.n += r.o.n; a.units += r.o.units; a.sn += r.o.sn; a.su += r.o.su; } return a; }, { n: 0, units: 0, sn: 0, su: 0 });
  const years = [...new Set(rows.map((r) => r.m.slice(0, 4)))];
  if (!S.flowOpen) S.flowOpen = new Set([years[0]]);
  el.innerHTML = `
    <div class="flow-kpis">
      <div><span class="k">${fmtM(cur.m)} 분양</span><b>${ch ? `${fmt(ch.n)}건 · ${fmt(ch.units)}세대` : '자료 없음'}</b><span class="s">입주자모집공고 기준</span></div>
      <div><span class="k">그중 청약 미달</span><b class="${ch && ch.sn ? 'up' : ''}">${ch ? `${fmt(ch.sn)}건 · ${fmt(ch.su)}세대` : '–'}</b><span class="s">1·2순위 접수 부족분</span></div>
      <div><span class="k">${fmtM(cur.m)} 말 미분양</span><b>${fmt(cur.u)}호</b><span class="s">전월 대비 ${signed(cur.du)}</span></div>
    </div>
    <div class="tr-wrap flow-wrap"><table class="tr-table flow-table">
      <colgroup><col style="width:10%"><col style="width:13%"><col style="width:15%"><col style="width:13%"><col style="width:14%"><col style="width:17%"><col style="width:18%"></colgroup>
      <thead><tr><th>월</th><th class="r">분양 단지</th><th class="r">분양 세대</th><th class="r">미달 단지</th><th class="r">미달 세대</th><th class="r">월말 미분양</th><th class="r">증감</th></tr></thead>
      ${years.map((y) => { const g = rows.filter((r) => r.m.startsWith(y)), t = sumRows(g), open = S.flowOpen.has(y), last = g[0], firstR = g.at(-1);
        const dy = last && last.u != null && firstR ? (last.u - (ser[M.indexOf(firstR.m) - 1] ?? firstR.u)) : null;
        return `<tbody class="fy${open ? ' open' : ''}" data-y="${y}"><tr class="fy-h"><td><span class="fy-t">${y}년</span></td><td class="r">${fmt(t.n)}</td><td class="r">${fmt(t.units)}</td><td class="r">${t.sn ? `<b class="up">${fmt(t.sn)}</b>` : '0'}</td><td class="r">${t.su ? `<b class="up">${fmt(t.su)}</b>` : '0'}</td><td class="r">${fmt(last?.u)}</td><td class="r">${signed(dy)}<i class="fy-ar">${open ? '▴' : '▾'}</i></td></tr>
        ${g.map(rowHtml).join('')}</tbody>`; }).join('')}
      <tfoot><tr><td>3년 합계</td><td class="r">${fmt(tot.n)}</td><td class="r">${fmt(tot.units)}</td><td class="r">${fmt(tot.sn)}</td><td class="r">${fmt(tot.su)}</td><td class="r" colspan="2">${rows.length > 1 && cur.u != null ? `${fmtM(rows.at(-1).m).slice(2)} 이후 ${signed(cur.u - (ser[L - 1 - rows.length] ?? rows.at(-1).u))}` : ''}</td></tr></tfoot>
    </table></div>
    <p class="note">${esc(place)} 기준. 분양은 청약홈 입주자모집공고(공고일 기준, 민영주택만), 청약 미달은 일반공급 1·2순위 접수가 공급 세대보다 적은 만큼입니다. 미분양은 국토교통부 지역 합계로, 단지별로는 공표되지 않아 개별 단지와 직접 연결되지는 않습니다.</p>`;
}

/* ---------- 지역 여건: 거래량 · 인구·세대 · 연령 ---------- */
function rsSeries(name) {
  const d = S.rs?.series?.[name]; if (!d) return null;
  const { sido, sgg } = S.sel;
  let v = null, level = 'sgg';
  if (sgg) { v = d.sgg?.[sido]?.[sgg] || (sido === '세종' ? d.sido?.['세종'] : null); }
  if (!v && sido) { v = d.sido?.[sido]; level = 'sido'; }
  if (!sido) { level = 'nat'; v = d.nat && d.nat.some((x) => x != null) ? d.nat : d.months.map((_, i) => { let t = null; for (const k in d.sido) if (d.sido[k][i] != null) t = (t || 0) + d.sido[k][i]; return t; }); }
  return v ? { months: d.months, vals: v, level, unit: d.unit, label: d.label, partial: sgg && level === 'sido' } : null;
}
const yearTick = (m) => (m.slice(4) === '01' ? `${m.slice(2, 4)}년` : null);
function sumLast(v, n, off = 0) { let t = 0, ok = false; for (let i = v.length - n - off; i < v.length - off; i++) if (i >= 0 && v[i] != null) { t += v[i]; ok = true; } return ok ? t : null; }

function renderRegion() {
  if (!S.rs) { $('#rsDeal').innerHTML = '<div class="empty">지역 여건 자료를 아직 받지 못했습니다. 다음 자동 수집 후 표시됩니다.</div>'; $('#rsPop').innerHTML = ''; $('#rsAge').innerHTML = ''; return; }
  const place = S.sel.sgg || S.sel.sido || '전국';
  // 1) 매매 거래량
  S.dealKind = S.dealKind || 'aptDeal';
  const deal = rsSeries(S.dealKind);
  const kinds = [['aptDeal', '아파트'], ['houseDeal', '주택 전체']].filter(([k]) => S.rs.series[k]);
  if (deal) {
    const l12 = sumLast(deal.vals, 12), p12 = sumLast(deal.vals, 12, 12), c = chg(l12, p12);
    let avg5 = null; { const t = sumLast(deal.vals, 60); avg5 = t != null ? t / 5 : null; }
    $('#rsDeal').innerHTML = `<div class="sub-h"><span>매매 거래량 <span class="muted">${esc(place)}${deal.partial ? ' · 시·도 단위' : ''} · 월별 실거래 신고 건수</span></span>
      <span class="seg small" id="dealSeg">${kinds.map(([k, t]) => `<button data-k="${k}" class="${k === S.dealKind ? 'on' : ''}">${t}</button>`).join('')}</span></div>
      <div class="rs-kpis"><div><span class="k">최근 12개월</span><b>${fmt(l12)}건</b><span class="${c.c}">${c.t}</span></div><div><span class="k">최근 5년 연평균</span><b>${fmt(avg5)}건</b></div><div><span class="k">최근 달 (${fmtM(deal.months.at(-1))})</span><b>${fmt(deal.vals.at(-1))}건</b></div></div>
      <div class="chart" id="dealChart"></div>`;
    drawChart($('#dealChart'), deal.months, deal.vals, { type: 'bar', height: 150, unit: '건', xTick: yearTick });
    $('#dealSeg').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; S.dealKind = b.dataset.k; renderRegion(); };
  } else $('#rsDeal').innerHTML = `<div class="sub-h">매매 거래량</div><div class="empty">이 지역의 거래량 자료가 없습니다.</div>`;
  // 2) 인구 · 세대수
  const pop = rsSeries('pop'), hh = rsSeries('hh');
  if (pop || hh) {
    const kp = (s, unit) => { if (!s) return ['–', { t: '', c: 'flat' }]; const now = s.vals.at(-1), past = s.vals[0]; return [fmt(now) + unit, chg(now, past)]; };
    const [pn, pc] = kp(pop, '명'), [hn, hc] = kp(hh, '세대');
    const per = pop && hh && hh.vals.at(-1) ? (pop.vals.at(-1) / hh.vals.at(-1)).toFixed(2) : null;
    const m0 = (pop || hh).months[0];
    $('#rsPop').innerHTML = `<div class="sub-h"><span>인구 · 세대수 <span class="muted">${esc(place)} · ${fmtM(m0)} → ${fmtM((pop || hh).months.at(-1))}</span></span></div>
      <div class="rs-kpis"><div><span class="k">인구</span><b>${pn}</b><span class="${pc.c}">5년 ${pc.t}</span></div><div><span class="k">세대수</span><b>${hn}</b><span class="${hc.c}">5년 ${hc.t}</span></div><div><span class="k">세대당 인구</span><b>${per ? per + '명' : '–'}</b></div></div>
      <div class="rs-two"><div><div class="mini-h">인구</div><div class="chart" id="popChart"></div></div><div><div class="mini-h">세대수</div><div class="chart" id="hhChart"></div></div></div>`;
    if (pop) drawChart($('#popChart'), pop.months, pop.vals, { height: 140, unit: '명', xTick: yearTick, extremes: true, fit: true });
    if (hh) drawChart($('#hhChart'), hh.months, hh.vals, { height: 140, unit: '세대', xTick: yearTick, extremes: true, fit: true });
  } else $('#rsPop').innerHTML = '';
  // 소득: 근로자 1인당 평균 총급여
  try { renderIncome(place); } catch (e) { console.error(e); }
  // 3) 연령 분포
  const A = S.rs.age;
  let arr = null;
  if (A) { const { sido, sgg } = S.sel; arr = sgg ? (A.sgg?.[sido]?.[sgg] || (sido === '세종' ? A.sido?.['세종'] : null)) : sido ? A.sido?.[sido] : (A.nat?.some((x) => x) ? A.nat : null); }
  if (arr) {
    // 5세 구간 → 10세 구간(80세 이상은 묶음)
    const labels = ['0~9세', '10대', '20대', '30대', '40대', '50대', '60대', '70대', '80세 이상'], bands = [];
    for (let i = 0; i < 16; i += 2) bands.push((arr[i] || 0) + (arr[i + 1] || 0));
    bands.push(arr.slice(16).reduce((a, b) => a + (b || 0), 0));
    const tot = bands.reduce((a, b) => a + b, 0) || 1;
    const mean = arr.reduce((a, v, i) => a + (v || 0) * (i * 5 + 2.5), 0) / (arr.reduce((a, b) => a + (b || 0), 0) || 1);
    const o65 = arr.slice(13).reduce((a, b) => a + (b || 0), 0) / tot, y2039 = (arr[4] + arr[5] + arr[6] + arr[7]) / tot;
    const mx = Math.max(...bands);
    $('#rsAge').innerHTML = `<div class="sub-h"><span>거주자 연령 <span class="muted">${esc(place)} · ${fmtM(A.month)} 기준</span></span></div>
      <div class="rs-kpis"><div><span class="k">평균 연령(추정)</span><b>${mean.toFixed(1)}세</b></div><div><span class="k">20~39세 비중</span><b>${(y2039 * 100).toFixed(1)}%</b></div><div><span class="k">65세 이상 비중</span><b>${(o65 * 100).toFixed(1)}%</b></div></div>
      <div class="agebars">${bands.map((v, i) => `<div class="ab"><span class="al">${labels[i]}</span><span class="at"><i style="width:${(v / mx * 100).toFixed(1)}%"></i></span><span class="av">${(v / tot * 100).toFixed(1)}%</span><span class="an muted">${fmtPop(v)}</span></div>`).join('')}</div>
      <p class="note">행정안전부 주민등록인구(5세별). 평균 연령은 5세 구간의 가운데 값으로 계산한 추정치입니다.</p>`;
  } else $('#rsAge').innerHTML = '';
  $('#rsMeta').textContent = S.rs.fetchedAt ? `자료 수집 ${S.rs.fetchedAt.slice(0, 10)}` : '';
}

/* ---------- 아파트 실거래가 (국토교통부) ---------- */
function fmtWon(man) { // 만원 → '8억 2,500' / '9,800만'
  if (man == null) return '–';
  const e = Math.floor(man / 10000), r = Math.round(man % 10000);
  return e ? `${e}억${r ? ' ' + r.toLocaleString('ko-KR') : ''}` : `${r.toLocaleString('ko-KR')}만`;
}
function tradeOf() {
  const T = S.trade; if (!T) return null;
  const { sido, sgg } = S.sel;
  if (sgg) return { v: T.sgg?.[sido]?.[sgg], level: 'sgg' };
  if (sido) return { v: T.sido?.[sido], level: 'sido' };
  return { v: T.nat, level: 'nat' };
}
function renderTrade() {
  const el = $('#trBody'), T = S.trade;
  if (!T || !T.complete) { el.innerHTML = `<div class="empty">${window.PREVIEW ? '미리보기에는 실거래가 자료가 들어 있지 않습니다.' : '실거래가 자료를 아직 받지 못했습니다. 공공데이터포털에서 <b>국토교통부_아파트 매매 실거래가 자료</b>를 활용신청하면 다음 자동 수집부터 채워집니다.'}</div>`; $('#trMeta').textContent = ''; return; }
  const { sido, sgg } = S.sel;
  const place = sgg || sido || '전국';
  $('#trMeta').textContent = `수집 ${(T.fetchedAt ? new Date(Date.parse(T.fetchedAt) + 9 * 3600e3).toISOString().slice(0, 10) : '')}`;
  const M = T.months;
  const tick6 = (m) => (m.slice(4) === '01' || m.slice(4) === '07' ? `${m.slice(2, 4)}.${m.slice(4)}` : null);
  const note = '<p class="note">국토교통부 실거래가(공공데이터포털 API) 기준입니다. <b>대장 아파트</b>는 최근 12개월 거래가 10건 이상인 단지 중 평당가(중위값)가 가장 높은 단지로 자동 선정합니다(10건 이상 단지가 없으면 5건·2건 기준). 계약일 기준이며 신고 기한(30일) 때문에 최근 1~2개월은 계속 늘어납니다. 해제된 거래는 제외했습니다.</p>';
  const pyTxt = (v) => v ? fmt(v) + '만' : '–';

  // 시·도 또는 전국: 시·군·구별 대장 아파트 목록
  if (!sgg) {
    const rows = [];
    for (const [sd, m] of Object.entries(T.leader || {})) {
      if (sido && sd !== sido) continue;
      for (const [g, L] of Object.entries(m)) rows.push([sd, g, L]);
    }
    rows.sort((a, b) => b[2].py12 - a[2].py12);
    const shown = sido ? rows : rows.slice(0, 20);
    if (!rows.length) { el.innerHTML = `<div class="empty">대장 아파트 자료를 모으는 중입니다. 1~2일 안에 채워집니다.</div>${note}`; return; }
    el.innerHTML = `<div class="sub-h">${sido ? esc(sido) + ' 시·군·구별 대장 아파트' : '전국 대장 아파트 평당가 상위 20'} <span class="muted">최근 12개월 · 행을 누르면 해당 지역으로 이동</span></div>
      <div class="tr-wrap"><table class="tr-table ld-table"><thead><tr><th>지역</th><th>대장 아파트</th><th class="r">평당가</th><th class="r">거래</th></tr></thead><tbody>
      ${shown.map(([sd, g, L]) => `<tr class="go" data-sd="${esc(sd)}" data-g="${esc(g)}"><td>${sido ? '' : esc(sd) + ' '}${esc(g)}</td><td><b>${esc(L.apt)}</b><span class="muted"> ${esc(L.dong)}${L.by ? ' · ' + L.by + '년' : ''}</span></td><td class="r"><b>${pyTxt(L.py12)}</b></td><td class="r">${fmt(L.n12)}건</td></tr>`).join('')}
      </tbody></table></div>${note}`;
    el.querySelectorAll('tr.go').forEach((tr) => tr.onclick = () => select(tr.dataset.sd, tr.dataset.g));
    return;
  }

  const L = T.leader?.[sido]?.[sgg];
  if (!L) { el.innerHTML = `<div class="empty">${esc(place)}의 대장 아파트 자료가 아직 없습니다.${T.leader && Object.keys(T.leader).length ? '' : ' 1~2일 안에 채워집니다.'}</div>${note}`; return; }
  const sum = (arr, a, b) => { let t = null; for (let i = a; i < b; i++) if (i >= 0 && arr[i] != null) t = (t || 0) + arr[i]; return t; };
  const wavg = (a, b) => { let t = 0, w = 0, k = 0; for (let i = Math.max(0, a); i < b; i++) if (L.py[i] != null) { t += L.py[i] * L.n[i]; w += L.n[i]; k++; } return w && k >= 6 ? t / w : null; }; // 전년 자료가 6개월 이상 있을 때만 비교
  const pyPrev = wavg(M.length - 24, M.length - 12), cp = chg(L.py12, pyPrev);
  const n12p = sum(L.n, M.length - 24, M.length - 12);
  const d84 = L.deals.find((d) => d[1] >= 80 && d[1] < 90);
  // 실거래 목록은 최근 3개월(이번 달 포함)만
  const m3from = M[Math.max(0, M.length - 3)];
  const deals3 = L.deals.filter((d) => d[0].slice(0, 6) >= m3from);
  const area = T.sgg?.[sido]?.[sgg];
  const regPy = area ? (() => { const xs = area.py.slice(-12).filter((x) => x != null); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; })() : null;
  el.innerHTML = `
    <div class="ld-head">
      <span class="ld-badge">대장</span>
      <div><b class="ld-name">${esc(L.apt)}</b><div class="muted small-t">${esc(sgg)} ${esc(L.dong)}${L.by ? ` · ${L.by}년 준공` : ''}</div></div>
    </div>
    <div class="rs-kpis">
      <div><span class="k">평당가 (최근 12개월)</span><b>${pyTxt(L.py12)}</b><span class="${cp.c}">1년 전 대비 ${L.py12 && pyPrev ? ((L.py12 >= pyPrev ? '+' : '−') + Math.abs((L.py12 / pyPrev - 1) * 100).toFixed(1) + '%') : '–'}</span></div>
      <div><span class="k">84㎡대 최근 거래</span><b>${d84 ? fmtWon(d84[3]) : '–'}</b><span class="muted">${d84 ? `${d84[0].slice(2, 4)}.${d84[0].slice(4, 6)}.${d84[0].slice(6, 8)} · ${d84[2] ?? '-'}층` : ''}</span></div>
      <div><span class="k">거래 건수 (최근 12개월)</span><b>${fmt(L.n12)}건</b><span class="muted">${regPy ? `${esc(sgg)} 평균 평당 ${fmt(Math.round(regPy))}만` : (n12p != null ? `전년 ${fmt(n12p)}건` : '')}</span></div>
    </div>
    <div class="mini-h">대장 아파트 평당가 추이 <span class="muted">(월 중위값, 만원/3.3㎡)</span></div>
    <div class="chart" id="trPy"></div>
    <div class="sub-h" style="margin-top:12px">${esc(L.apt)} 실거래 <span class="muted">최근 3개월 ${fmt(deals3.length)}건 (${fmtM(m3from)}~)</span></div>
    ${deals3.length ? `<div class="tr-wrap"><table class="tr-table ld-deals"><thead><tr><th>계약일</th><th class="r">전용</th><th class="r">평형</th><th class="r">층</th><th class="r">거래가</th><th class="r">평당</th></tr></thead><tbody>
    ${deals3.map((d) => `<tr><td>${d[0].slice(2, 4)}.${d[0].slice(4, 6)}.${d[0].slice(6, 8)}</td><td class="r">${d[1]}㎡</td><td class="r">${Math.round(d[1] * 1.3 / 3.3058)}평형</td><td class="r">${d[2] ?? ''}층</td><td class="r"><b>${fmtWon(d[3])}</b></td><td class="r">${fmt(Math.round(d[3] / d[1] * 3.3058))}만</td></tr>`).join('')}
    </tbody></table></div>` : `<div class="empty">최근 3개월 거래가 없습니다.${L.deals[0] ? ` 마지막 거래 ${L.deals[0][0].slice(2, 4)}.${L.deals[0][0].slice(4, 6)}.${L.deals[0][0].slice(6, 8)} · ${fmtWon(L.deals[0][3])}` : ''}</div>`}
    ${L.next?.length ? `<div class="ld-next"><span class="muted">다음 순위</span> ${L.next.map(([a, d, py, n]) => `<span class="ld-chip"><b>${esc(a)}</b> ${esc(d)} · ${fmt(py)}만 · ${n}건</span>`).join('')}</div>` : ''}
    ${note}`;
  drawChart($('#trPy'), M, L.py, { height: 160, unit: '만', extremes: true, xTick: tick6, fit: true });
}

/* ---------- 개발 호재 ---------- */
const PJ_STATUS_CLASS = { '운영': 'st-run', '부분 운영': 'st-run', '공사': 'st-build', '인허가·설계': 'st-plan', '계획': 'st-idea' };
// 8개 권역(팔도 기준): 사업이 여러 권역을 지나면 각 권역에 모두 표시
const PJ_GROUPS = [
  ['서울', ['서울']], ['경기·인천', ['경기', '인천']], ['강원', ['강원']], ['대전·세종·충청', ['대전', '세종', '충북', '충남']],
  ['전남광주·전북', ['전남광주', '전북']], ['대구·경북', ['대구', '경북']], ['부산·울산·경남', ['부산', '울산', '경남']], ['제주', ['제주']],
];
function renderProjects() {
  const el = $('#pjBody'), P = S.projects;
  if (!P) { el.innerHTML = '<div class="empty">개발 호재 자료를 불러오지 못했습니다.</div>'; return; }
  const { sido, sgg } = S.sel;
  const hit = (p) => sgg ? p.regions.some(([a, b]) => a === sido && b === sgg) : sido ? p.regions.some(([a]) => a === sido) : true;
  const order = (s) => { const i = P.statusOrder.indexOf(s); return i < 0 ? 9 : i; };
  const list = P.projects.filter(hit).sort((a, b) => order(a.status) - order(b.status));
  $('#pjMeta').textContent = `${P.asOf.replace(/-/g, '.')} 기준 · ${list.length}건`;
  // 처음엔 선택한 시·도가 속한 권역만 펼침(전국이면 모두 접힘)
  const key = (sido || '') + '|' + (sgg || '');
  if (S.pjKey !== key) { S.pjKey = key; S.pjOpen = new Set(sido ? PJ_GROUPS.filter(([, sds]) => sds.includes(sido)).map(([g]) => g) : []); }
  const card = (p) => {
    const regs = p.regions.map(([a, b]) => `<span class="rg-chip${(sgg ? a === sido && b === sgg : a === sido) ? ' on' : ''}">${esc(a === sido ? b : a + ' ' + b)}</span>`).join('');
    return `<div class="pj">
      <div class="pj-top"><span class="pj-type">${esc(p.type)}</span><a class="pj-name" href="${esc(p.source.url)}" target="_blank" rel="noopener">${esc(p.name)}</a><span class="pj-st ${PJ_STATUS_CLASS[p.status] || ''}">${esc(p.status)}</span></div>
      <div class="pj-sch">${esc(p.schedule)}</div>
      <div class="pj-desc">${esc(p.desc)}</div>
      <div class="pj-regs">${regs}</div>
      <a class="pj-src" href="${esc(p.source.url)}" target="_blank" rel="noopener"><span class="pj-go">기사 보기 ↗</span><span class="pj-st-t">${esc(p.source.title)} · ${esc(p.source.date)}</span></a>
    </div>`;
  };
  const groups = PJ_GROUPS.map(([g, sds]) => {
    const items = list.filter((p) => p.regions.some(([a]) => sds.includes(a)));
    // 시·도를 고른 경우 다른 권역은 숨김
    if (sido && !sds.includes(sido)) return '';
    const st = {}; for (const p of items) st[p.status] = (st[p.status] || 0) + 1;
    const summary = Object.entries(st).sort((a, b) => order(a[0]) - order(b[0])).map(([k, n]) => `<span class="pj-st ${PJ_STATUS_CLASS[k] || ''}">${esc(k)} ${n}</span>`).join('');
    const open = S.pjOpen.has(g);
    return `<details class="pj-group" data-g="${esc(g)}"${open ? ' open' : ''}>
      <summary><span class="pg-name">${esc(g)}</span><span class="pg-n">${items.length}건</span><span class="pg-st">${summary}</span><span class="chev" aria-hidden="true"></span></summary>
      <div class="pj-list">${items.length ? items.map(card).join('') : '<div class="empty">이 권역의 주요 사업이 목록에 없습니다.</div>'}</div>
    </details>`;
  }).join('');
  el.innerHTML = `<div class="pj-groups">${groups}</div><p class="note">${esc(P.note)}</p>`;
  el.querySelectorAll('details.pj-group').forEach((d) => d.addEventListener('toggle', () => { if (d.open) S.pjOpen.add(d.dataset.g); else S.pjOpen.delete(d.dataset.g); }));
}

/* ---------- 청약 결과 ---------- */
async function renderCy() {
  const el = $('#cy');
  const { sido, sgg } = S.sel;
  if (!sido) { el.innerHTML = `<div class="empty">지도나 목록에서 <b>시·도</b>를 고르면 최근 5년 아파트 청약 결과가 나타납니다.</div>`; return; }
  let all = S.cy.get(sido);
  if (!all) {
    el.innerHTML = '<div class="skel" style="width:60%"></div><div class="skel"></div><div class="skel"></div><div class="skel" style="width:80%"></div>';
    try {
      all = await loadCy(sido); // 시·도별 파일(매일 갱신)
    } catch (e) {
      if (S.sel.sido !== sido || S.sel.sgg !== sgg) return;
      const msg = window.PREVIEW ? '미리보기에는 청약 자료가 들어 있지 않습니다.<br><span class="small-t">GitHub에 올려 매일 자료 수집을 돌리면 이 자리에 최근 5년 청약 결과가 나옵니다.</span>' : e.status === 404 || e.code === 'no_server' ? '아직 청약 자료가 없습니다.<br><span class="small-t">저장소 시크릿에 DATA_GO_KR_KEY를 넣고 데이터 수집을 한 번 실행하면 표시됩니다.</span>' : `청약 결과를 불러오지 못했습니다.<br><span class="small-t">${esc(e.message)}</span>`;
      el.innerHTML = `<div class="empty err">${msg}<br><button class="ghost retry">다시 시도</button></div>`;
      el.querySelector('.retry').onclick = () => renderCy();
      return;
    }
    if (S.sel.sido !== sido || S.sel.sgg !== sgg) return;
  }
  const d = { ...all, items: all.items.filter((it) => (!sgg || it.sgg === sgg) && isMinyeong(it)) };
  d.count = d.items.length;
  if (!d.items.length) { el.innerHTML = `<div class="empty">${esc(sgg || sido)}에는 최근 5년(${esc(d.from)} 이후) 민영 아파트 분양 공고가 없습니다.</div>`; return; }

  const items = d.items.slice();
  const rate = (it) => it.comp?.avg1 ?? -1;
  if (S.sort === 'rate') items.sort((a, b) => rate(b) - rate(a));
  else if (S.sort === 'size') items.sort((a, b) => (b.total || 0) - (a.total || 0));

  // 묶음 요약: 단지 수, 공급 세대, 1순위 평균(합산), 미달 단지 수
  const stats = (list) => {
    const withC = list.filter((it) => it.comp && it.comp.supply > 0);
    const sup = withC.reduce((a, it) => a + it.comp.supply, 0), r1 = withC.reduce((a, it) => a + it.comp.r1, 0);
    return { n: list.length, hh: list.reduce((a, it) => a + (it.total || 0), 0), rate: sup ? r1 / sup : null, hasC: withC.length > 0, short: withC.filter((it) => it.comp.shortModels > 0).length };
  };
  const all3 = stats(d.items);
  const focus = new Set((S.cyFocus?.ids || []).map(String));

  const card = (it) => {
    const c = it.comp;
    const chip = !c ? '' : c.shortModels > 0 ? `<span class="chip short">미달 ${c.shortModels}/${c.models}개 타입</span>` : c.avg1 >= 10 ? '<span class="chip hot">1순위 마감</span>' : c.avg1 >= 1 ? '<span class="chip">1순위 마감</span>' : '<span class="chip">2순위</span>';
    const nm = it.url ? `<a href="${esc(it.url)}" target="_blank" rel="noopener">${esc(it.name)}</a>` : esc(it.name);
    const rateHtml = c && c.supply ? `<b>${c.avg1.toFixed(c.avg1 >= 100 ? 0 : 1)} : 1</b><span>1순위 평균 · 최고 ${c.max1.toFixed(c.max1 >= 100 ? 0 : 1)}</span>` : `<b class="muted">–</b><span>경쟁률 없음</span>`;
    // 공급 평형별 분양가·평당가 (같은 전용면적의 A·B·C 타입은 묶어서 최저~최고)
    let typesHtml = '';
    if (it.types && it.types.length) {
      const g = new Map();
      for (const [ex, sup, price, hh] of it.types) {
        const k = Math.floor(ex + 1e-6); const o = g.get(k) || { ex: k, sup: [], price: [], py: [], hh: 0 };
        if (sup) o.sup.push(sup); if (price) o.price.push(price); if (price && sup) o.py.push(price / (sup / 3.3058)); o.hh += hh || 0; g.set(k, o);
      }
      const rng = (a, f) => { if (!a.length) return '–'; const lo = Math.min(...a), hi = Math.max(...a); return lo === hi || Math.abs(hi - lo) / hi < 0.005 ? f(lo) : `${f(lo)}~${f(hi)}`; };
      const rows = [...g.values()].sort((a, b) => a.ex - b.ex).map((o) => `<tr><td>${o.ex}㎡<span class="muted"> · ${o.sup.length ? Math.round(Math.max(...o.sup) / 3.3058) + '평' : ''}</span></td><td class="r">${fmt(o.hh)}세대</td><td class="r"><b>${rng(o.price, (v) => fmtWon(Math.round(v)))}</b></td><td class="r">${rng(o.py, (v) => fmt(Math.round(v)) + '만')}</td></tr>`).join('');
      const mob = window.matchMedia && matchMedia('(max-width: 760px)').matches;
      typesHtml = `<details class="ty-d"${mob ? '' : ' open'}><summary>평형·분양가 <span class="muted">${g.size}개 면적</span></summary><div class="ty"><table><thead><tr><th>전용 · 공급평형</th><th class="r">세대</th><th class="r">분양가(최고)</th><th class="r">평당가</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
    }
    return `<div class="cy-item${focus.has(String(it.id)) ? ' cy-hl' : ''}" data-id="${esc(it.id)}"><div class="nm">${nm}${chip}</div><div class="rate">${rateHtml}</div><div class="meta">${!sgg && it.sgg ? esc(it.sgg) + ' · ' : ''}${esc(it.date || '')} 공고 · ${fmt(it.total)}세대${it.kind ? ' · ' + esc(it.kind) : ''}${it.mvn ? ' · 입주 ' + esc(fmtM(String(it.mvn))) : ''}</div>${typesHtml}</div>`;
  };
  // 공고 연도별 묶음: 올해 / 작년 / 재작년 / 그 이전
  const Y = new Date().getFullYear();
  const yearKey = (it) => { const y = +(String(it.date || '').slice(0, 4)) || 0; return y >= Y - 4 ? String(y) : 'older'; };
  const groupDefs = [String(Y), String(Y - 1), String(Y - 2), String(Y - 3), String(Y - 4), 'older'];
  const groupName = (k) => k === 'older' ? `${Y - 5}년 이하` : `${k}년`;
  const byYear = new Map(groupDefs.map((k) => [k, []]));
  for (const it of items) { const k = yearKey(it); (byYear.get(k) || byYear.get('older')).push(it); }
  if (!S.cyOpen) S.cyOpen = new Set([groupDefs.find((k) => byYear.get(k).length)]); // 처음엔 가장 최근 연도만 펼침
  S.cyShowY = S.cyShowY || {};
  if (focus.size) for (const k of groupDefs) { const list = byYear.get(k); const idx = list.reduce((m, it, i) => (focus.has(String(it.id)) ? i : m), -1); if (idx >= 0) { S.cyOpen.add(k); S.cyShowY[k] = Math.max(S.cyShowY[k] || 20, idx + 1); } }
  S.cyShowY = S.cyShowY || {};
  const rateTxt = (r) => r == null ? '–' : r.toFixed(r >= 100 ? 0 : 1) + ' : 1';
  const groupsHtml = groupDefs.map((k) => {
    const list = byYear.get(k);
    if (!list.length) return '';
    const st = stats(list), show = S.cyShowY[k] || 20, open = S.cyOpen.has(k);
    return `<details class="cy-year" data-y="${k}"${open ? ' open' : ''}>
      <summary>
        <span class="yy">${groupName(k)}</span>
        <span class="ys"><b>${fmt(st.n)}</b>곳 · <b>${fmt(st.hh)}</b>세대 · 1순위 <b>${rateTxt(st.rate)}</b>${st.short ? ` · <span class="up">미달 ${fmt(st.short)}곳</span>` : ''}</span>
        <span class="chev" aria-hidden="true"></span>
      </summary>
      ${open ? `<div class="cy-list">${list.slice(0, show).map(card).join('')}</div>${list.length > show ? `<button class="ghost more" data-y="${k}">${fmt(list.length - show)}개 더 보기</button>` : ''}` : ''}
    </details>`;
  }).join('');
  el.innerHTML = `
    <div class="cy-sum">
      <div><span class="k">분양 단지</span><b>${fmt(all3.n)}곳</b></div>
      <div><span class="k">공급 세대</span><b>${fmt(all3.hh)}</b></div>
      <div><span class="k">1순위 평균 경쟁률</span><b>${rateTxt(all3.rate)}</b></div>
      <div><span class="k">미달 발생 단지</span><b>${all3.hasC ? fmt(all3.short) + '곳' : '–'}</b></div>
    </div>
    <div class="cy-years">${groupsHtml}</div>
    <p class="note">민영주택만 보여 줍니다(국민·공공분양 제외). 1순위 평균 = 1순위 접수 합계 ÷ 일반공급 세대(특별공급 제외). 미달 = 1·2순위 접수가 공급 세대보다 적은 주택형.${all.fetchedAt ? ' 자료 수집 ' + esc(all.fetchedAt.slice(0, 10)) + '.' : ''}</p>`;
  el.querySelectorAll('details.cy-year').forEach((det) => det.addEventListener('toggle', () => {
    const k = det.dataset.y;
    if (det.open) S.cyOpen.add(k); else S.cyOpen.delete(k);
    if (det.open && !det.querySelector('.cy-list')) renderCy(); // 펼칠 때 목록을 그림
  }));
  el.querySelectorAll('.more').forEach((b) => b.onclick = () => { const k = b.dataset.y; S.cyShowY[k] = (S.cyShowY[k] || 20) + 20; renderCy(); });
  fitCyLists(el);
  if (focus.size) scrollToFocus(el);
}
// 월별 분양 표에서 고른 단지로 이동: 청약 카드를 화면에 띄우고 해당 단지를 목록 안에서 맨 위로
function scrollToFocus(root) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const hits = [...root.querySelectorAll('.cy-item.cy-hl')]; if (!hits.length) return;
    const list = hits[0].closest('.cy-list');
    if (list && list.classList.contains('cy-scroll')) list.scrollTop = hits[0].offsetTop - list.offsetTop - 4;
    $('#cyCard').scrollIntoView({ behavior: 'smooth', block: 'start' });
    clearTimeout(S.cyFocusT);
    S.cyFocusT = setTimeout(() => { S.cyFocus = null; root.querySelectorAll('.cy-hl').forEach((x) => x.classList.add('cy-hl-off')); }, 6000);
  }));
}
function flowList(m, k) { const o = S.flowBy?.get(m); if (!o) return []; return o.items.filter((it) => k !== 'short' || (it.comp && it.comp.shortModels > 0)); }
function bindFlowJump() {
  const el = $('#flow'); if (el.dataset.bound) return; el.dataset.bound = '1';
  let tip = document.getElementById('flTip');
  if (!tip) { tip = document.createElement('div'); tip.id = 'flTip'; tip.className = 'fl-tip'; tip.hidden = true; document.body.appendChild(tip); }
  el.addEventListener('mouseover', (e) => {
    const c = e.target.closest('.fl-go'); if (!c) { tip.hidden = true; return; }
    const list = flowList(c.dataset.m, c.dataset.k); if (!list.length) { tip.hidden = true; return; }
    const show = list.slice(0, 8);
    tip.innerHTML = `<b>${fmtM(c.dataset.m)} ${c.dataset.k === 'short' ? '미달 단지' : '분양 단지'} ${list.length}곳</b>` + show.map((it) => `<div><span>${esc(it.name)}</span><em>${fmt(it.total)}세대${it.comp && it.comp.shortUnits ? ` · 미달 ${fmt(it.comp.shortUnits)}` : ''}</em></div>`).join('') + (list.length > show.length ? `<div class="muted">외 ${list.length - show.length}곳</div>` : '') + '<p>눌러서 청약 결과로 이동</p>';
    const r = c.getBoundingClientRect(); tip.hidden = false;
    const w = tip.offsetWidth; tip.style.left = Math.max(8, Math.min(window.innerWidth - w - 8, r.left + r.width / 2 - w / 2)) + 'px'; tip.style.top = (r.bottom + window.scrollY + 6) + 'px';
  });
  el.addEventListener('mouseleave', () => { tip.hidden = true; });
  el.addEventListener('click', (e) => {
    const h = e.target.closest('.fy-h');
    if (h) { const tb = h.parentElement, y = tb.dataset.y; if (S.flowOpen.has(y)) S.flowOpen.delete(y); else S.flowOpen.add(y); tb.classList.toggle('open'); h.querySelector('.fy-ar').textContent = tb.classList.contains('open') ? '▴' : '▾'; return; }
    const c = e.target.closest('.fl-go'); if (!c) return;
    const list = flowList(c.dataset.m, c.dataset.k); if (!list.length) return;
    tip.hidden = true;
    S.cyFocus = { ids: list.map((it) => it.id), m: c.dataset.m };
    if (!S.sel.sido) { select(list[0].sd, null); }
    if (S.tab && S.tab !== 'cy' && getComputedStyle($('#tabs')).display !== 'none') setTab('cy', true); else renderCy();
  });
}

// 청약 결과: 연도마다 최근 3곳까지만 보이고 나머지는 목록 안에서 스크롤
function fitCyLists(root) {
  requestAnimationFrame(() => root.querySelectorAll('.cy-list').forEach((list) => {
    const kids = list.children;
    if (kids.length <= 3 || !kids[3].offsetHeight) { list.style.maxHeight = ''; list.classList.remove('cy-scroll'); return; }
    list.style.maxHeight = (kids[3].offsetTop - list.offsetTop) + 'px';
    list.classList.add('cy-scroll');
  }));
}

/* ---------- 선택 ---------- */
function select(sido, sgg, { push = true } = {}) {
  S.sel = { sido, sgg };
  S.view = S.view || null;
  S.cyShow = 20; S.cyOpen = null; S.cyShowY = {};
  // 주소창에 지역 기록(공유용). 미리보기처럼 막힌 환경에서는 조용히 건너뜀
  if (push && !window.NO_HASH) { try { const h = sido ? '#' + encodeURIComponent(sido) + (sgg ? '/' + encodeURIComponent(sgg) : '') : ''; history.replaceState(null, '', h || location.pathname + location.search); } catch (_) {} }
  // 한 부분이 실패해도 나머지는 그려지도록
  for (const fn of [renderMap, renderRank, renderHero, renderTrend, renderFlow, renderRegion, renderTrade, renderSupply, renderPermit, renderProjects, renderCy]) {
    try { const r = fn(); if (r && r.catch) r.catch((e) => console.error(fn.name, e)); } catch (e) { console.error(fn.name, e); }
  }
}
function fromHash() {
  const [a, b] = location.hash.slice(1).split('/').map((x) => decodeURIComponent(x || ''));
  if (a && S.sido[a]) return [a, b && S.sgg[a][b] ? b : null];
  return [null, null];
}

/* ---------- 소득 ---------- */
function renderIncome(place) {
  const el = $('#rsInc'); if (!el) return;
  const I = S.inc, { sido, sgg } = S.sel;
  if (!I) { el.innerHTML = ''; return; }
  const o = incSeries(sido, sgg);
  if (!o) { el.innerHTML = `<div class="sub-h">근로자 평균 급여</div><div class="empty">이 지역의 소득 자료가 없습니다.</div>`; return; }
  const Y = I.years, now = o.avg.at(-1), prev = o.avg.at(-2), nat = I.nat?.avg.at(-1);
  const yoy = now && prev ? (now / prev - 1) * 100 : null;
  // 순위: 시·군·구는 같은 시·도 안에서, 시·도는 전국 17곳 중
  let rank = '';
  if (sgg) { const list = Object.entries(I.sgg[sido] || {}).map(([k, v]) => [k, v.avg.at(-1)]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]); const i = list.findIndex((x) => x[0] === sgg); if (i >= 0) rank = `${list.length}곳 중 ${i + 1}위`; }
  else if (sido) { const list = Object.entries(I.sido).map(([k, v]) => [k, v.avg.at(-1)]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]); const i = list.findIndex((x) => x[0] === sido); if (i >= 0) rank = `시·도 ${list.length}곳 중 ${i + 1}위`; }
  const ratio = now && nat ? Math.round(now / nat * 100) : null;
  el.innerHTML = `<div class="sub-h"><span>근로자 평균 급여 <span class="muted">${esc(place)} · ${Y.at(-1)}년 귀속 · 사는 곳 기준</span></span></div>
    <div class="rs-kpis">
      <div><span class="k">1인당 평균 총급여</span><b>${fmt(now)}만원</b><span class="muted">${yoy == null ? '' : `전년 ${yoy >= 0 ? '+' : '−'}${Math.abs(yoy).toFixed(1)}%`}</span></div>
      <div><span class="k">전국 평균 대비</span><b>${ratio != null ? ratio + '%' : '–'}</b><span class="muted">전국 ${fmt(nat)}만원</span></div>
      <div><span class="k">${sgg || sido ? '순위' : '근로자 수'}</span><b>${sgg || sido ? (rank || '–') : fmtPop(o.n.at(-1)) + '명'}</b><span class="muted">${(sgg || sido) && !o.shared && o.n.at(-1) ? `근로자 ${fmtPop(o.n.at(-1))}명` : ''}</span></div>
    </div>
    <div class="chart" id="incChart"></div>
    <p class="note">국세청 근로소득 연말정산 신고(주소지 기준) 과세대상 근로소득(총급여) ÷ 신고 인원입니다. 사업·임대소득은 빠져 있습니다.${o.shared ? ' 2026.07 인천 행정구역 개편 전 자료라 옛 구(중구·동구·서구) 값을 나눠 쓰지 못하고 그대로 보여 줍니다.' : ''}</p>`;
  drawChart($('#incChart'), Y, o.avg, { height: 140, unit: '만원', extremes: false, fit: true, xTick: (y) => `${y.slice(2)}년`, label: (y) => `${y}년` });
}

/* ---------- HUG 미분양관리지역 ---------- */
function hugCur() { return S.hug?.rounds?.[0] || null; }
function hugIs(sd, sgg) { const r = hugCur(); return !!r && r.zones.some((z) => z.sd === sd && z.sgg === sgg); }
function hugStreak(sd, sgg) { // 연속 지정 횟수와 첫 회차
  let n = 0, first = null;
  for (const r of S.hug?.rounds || []) { if (r.zones.some((z) => z.sd === sd && z.sgg === sgg)) { n++; first = r.round; } else break; }
  return { n, first };
}
function renderHug() {
  const el = $('#hug'); const r = hugCur();
  if (!el) return; if (!r) { el.innerHTML = ''; return; }
  const { sido, sgg } = S.sel;
  const per = `${r.from.slice(2).replace(/-/g, '.')}~${r.to.slice(5).replace(/-/g, '.')}`;
  const more = S.hug.rounds.length;
  const head = `<a class="hug-t" href="${esc(S.hug.page)}" target="_blank" rel="noopener">HUG 미분양관리지역</a><span class="muted">${per}</span>`;
  if (sgg) {
    if (hugIs(sido, sgg)) {
      const st = hugStreak(sido, sgg);
      const z = r.zones.find((x) => x.sd === sido && x.sgg === sgg);
      el.innerHTML = `<div class="hug-on">${head}<b>지정 중</b><span>${z.st === '신규' ? '이번 달 신규 지정' : `연속 ${st.n}회째${st.n >= more ? ' 이상' : ''} (${st.first.replace('-', '.')}~)`}</span></div>`;
    } else {
      const past = (S.hug.rounds || []).find((x) => x.zones.some((z) => z.sd === sido && z.sgg === sgg));
      el.innerHTML = `<div class="hug-off">${head}<span>${past ? `해제 · 최근 지정 ${past.round.replace('-', '.')}` : '지정 아님'}</span></div>`;
    }
    return;
  }
  const list = r.zones.filter((z) => !sido || z.sd === sido);
  const chips = list.map((z) => `<button class="hug-chip" data-sd="${esc(z.sd)}" data-g="${esc(z.sgg)}">${sido ? '' : esc(z.sd) + ' '}${esc(z.sgg)}${z.st === '신규' ? '<i>신규</i>' : ''}</button>`).join('');
  const rm = (r.removed || []).filter((z) => !sido || z.sd === sido).map((z) => `${sido ? '' : z.sd + ' '}${z.sgg}`).join(', ');
  el.innerHTML = `<div class="hug-all">${head}<span class="hug-n">${list.length}곳</span>${chips || '<span class="muted">이 시·도에는 지정된 곳이 없습니다</span>'}${rm ? `<span class="muted hug-rm">해제: ${esc(rm)}</span>` : ''}</div>`;
  el.querySelectorAll('.hug-chip').forEach((b) => b.onclick = () => select(b.dataset.sd, b.dataset.g));
}

/* ---------- 휴대폰 탭 ---------- */
const TAB_RENDER = { unsold: () => [renderTrend, renderFlow], cy: () => [renderCy], price: () => [renderTrade, renderRegion], supply: () => [renderSupply, renderPermit, renderProjects] };
function setTab(t, rerender) {
  S.tab = t;
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === t));
  document.querySelectorAll('.detail > .card[data-tab]').forEach((c) => c.classList.toggle('tab-on', c.dataset.tab === t));
  document.querySelector('.detail').classList.toggle('show-foot', t === 'supply');
  try { localStorage.setItem('br.tab', t); } catch (_) {}
  // 숨겨져 있던 카드의 그래프는 폭이 0이라 보이게 된 뒤 다시 그림
  if (rerender) for (const fn of TAB_RENDER[t]()) { try { fn(); } catch (e) { console.error(e); } }
}
function bindTabs() {
  let t = 'unsold'; try { t = localStorage.getItem('br.tab') || t; } catch (_) {}
  if (!TAB_RENDER[t]) t = 'unsold';
  setTab(t, false);
  const nav = $('#tabs');
  nav.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]'); if (!b || b.dataset.tab === S.tab) return;
    setTab(b.dataset.tab, true);
    const top = nav.getBoundingClientRect().top;
    if (top < 0 || top > window.innerHeight * 0.6) nav.scrollIntoView({ block: 'start' });
  });
  const more = $('#rankMore'), rank = $('#rank');
  more.onclick = () => { const f = rank.classList.toggle('fold'); more.textContent = f ? `전체 ${rank.children.length}곳 보기` : '접기'; };
}

/* ---------- 지역 검색 ---------- */
const SIDO_FULL = { 서울: '서울특별시', 부산: '부산광역시', 대구: '대구광역시', 인천: '인천광역시', 대전: '대전광역시', 울산: '울산광역시', 세종: '세종특별자치시', 경기: '경기도', 강원: '강원특별자치도', 충북: '충청북도', 충남: '충청남도', 전북: '전북특별자치도', 전남광주: '전남광주통합특별시 광주광역시 전라남도 광주 전남', 경북: '경상북도', 경남: '경상남도', 제주: '제주특별자치도' };
function bindSearch() {
  const inp = $('#q'), list = $('#qList');
  const norm = (t) => String(t || '').replace(/\s+/g, '').toLowerCase();
  const entries = [];
  for (const f of S.geo.sido) entries.push({ sd: f.sd, sgg: null, name: f.sd, sub: '시·도', keys: [f.sd, ...(SIDO_FULL[f.sd] || '').split(' ')].map(norm) });
  for (const f of S.geo.sgg) {
    const base = f.n.replace(/(시|군|구)$/, '');
    entries.push({ sd: f.sd, sgg: f.n, name: f.n, sub: f.sd, keys: [f.n, base].map(norm), combo: [f.sd, (SIDO_FULL[f.sd] || '').split(' ')[0]].map((x) => [norm(x), norm(x + f.n)]) });
  }
  let res = [], cur = -1;
  const valOf = (e) => { const s = e.sgg ? S.sgg[e.sd]?.[e.sgg] : S.sido[e.sd]; const v = curVal(s); return v == null ? '' : `미분양 ${fmt(v)}호`; };
  const close = () => { list.hidden = true; cur = -1; inp.setAttribute('aria-expanded', 'false'); };
  const draw = () => {
    list.innerHTML = res.length ? res.map((e, i) => `<li role="option" data-i="${i}" class="${i === cur ? 'on' : ''}"><b>${esc(e.name)}</b><span class="qs">${esc(e.sub)}</span><span class="qv">${valOf(e)}</span></li>`).join('') : '<li class="none">일치하는 지역이 없습니다</li>';
    list.hidden = false; inp.setAttribute('aria-expanded', 'true');
  };
  const search = () => {
    const q = norm(inp.value); if (!q) { close(); return; }
    const score = (e) => { let b = 0; for (const [pre, k] of e.combo || []) if (q.length > pre.length && k.startsWith(q)) b = 3; for (const k of e.keys) { if (k === q) b = Math.max(b, 3); else if (k.startsWith(q)) b = Math.max(b, 2); else if (k.includes(q)) b = Math.max(b, 1); } return b; };
    res = entries.map((e) => [e, score(e)]).filter((x) => x[1]).sort((a, b) => b[1] - a[1] || (a[0].sgg ? 1 : 0) - (b[0].sgg ? 1 : 0)).slice(0, 10).map((x) => x[0]);
    cur = res.length ? 0 : -1; draw();
  };
  const pick = (e) => { if (!e) return; inp.value = ''; close(); inp.blur(); S.zoom && (S.zoom.k = 1); select(e.sd, e.sgg); $('.mapcard').scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  inp.addEventListener('input', search);
  inp.addEventListener('focus', () => { if (inp.value) search(); });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && res.length) { cur = (cur + 1) % res.length; draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp' && res.length) { cur = (cur - 1 + res.length) % res.length; draw(); e.preventDefault(); }
    else if (e.key === 'Enter') { pick(res[cur] || res[0]); e.preventDefault(); }
    else if (e.key === 'Escape') { close(); }
  });
  list.addEventListener('pointerdown', (e) => { const li = e.target.closest('li[data-i]'); if (li) { e.preventDefault(); pick(res[+li.dataset.i]); } });
  document.addEventListener('pointerdown', (e) => { if (!e.target.closest('.search')) close(); });
}

async function init() {
  try {
    const [geo, sup] = await Promise.all([getJSON('data/geo.json'), getJSON('data/supply.json').catch(() => null)]);
    S.geo = geo; S.supply = sup;
    prepGeo();
    await loadUnsold();
    try { S.pop = await getJSON('data/population.json'); } catch (_) { S.pop = null; }
    try { S.rs = await getJSON('data/region-stats.json'); } catch (_) { S.rs = null; }
    try { S.trade = await getJSON('data/trade.json'); } catch (_) { S.trade = null; }
    try { S.projects = await getJSON('data/projects.json'); } catch (_) { S.projects = null; }
    try { S.hug = await getJSON('data/hug-zones.json'); } catch (_) { S.hug = null; }
    try { S.inc = await getJSON('data/income.json'); } catch (_) { S.inc = null; }
  } catch (e) {
    $('#srcBadge').textContent = '데이터를 불러오지 못했습니다'; $('#srcBadge').classList.add('warn');
    console.error(e); return;
  }
  const b = $('#srcBadge');
  if (S.unsoldSrc === 'live') b.textContent = `미분양 ${S.unsoldManual ? '국토부 통계누리' : 'KOSIS'} · ${fmtM(S.months.at(-1))} · 매일 자동 갱신`;
  else { b.textContent = `미분양 내장자료 · ${fmtM(S.months.at(-1))}`; b.classList.add('warn'); b.title = 'KOSIS 실시간 조회 실패: ' + (S.unsoldErr || ''); }

  setupAsOf();
  if (!S.pop) document.querySelector('[data-metric="pop"]').hidden = true; // 인구 자료가 아직 없으면 버튼 숨김
  bindMap();
  bindSearch();
  bindTabs();
  bindFlowJump();
  $('#backBtn').onclick = () => select(S.sel.sgg ? S.sel.sido : null, null);
  document.querySelectorAll('#rangeSeg button').forEach((x) => x.onclick = () => { S.range = +x.dataset.range; document.querySelectorAll('#rangeSeg button').forEach((y) => y.classList.toggle('on', y === x)); renderTrend(); });
  $('#sortSel').onchange = (e) => { S.sort = e.target.value; renderCy(); };
  window.addEventListener('hashchange', () => { const [a, c] = fromHash(); if (a !== S.sel.sido || c !== S.sel.sgg) select(a, c, { push: false }); });
  let a = null, c = null;
  try { [a, c] = fromHash(); } catch (_) {}
  select(a, c, { push: false });
}
init().catch((e) => {
  console.error(e);
  const b = $('#srcBadge'); b.textContent = '화면을 그리지 못했습니다: ' + (e.message || e); b.classList.add('warn');
});
})();
