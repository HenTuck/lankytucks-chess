{
const L = window.LT;
const $ = s => document.querySelector(s);
const esc = L.esc;
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const PNAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const CLS = {
  brilliant: { sym: '!!', name: 'Brilliant', col: '#7b4fe0' },
  great: { sym: '!', name: 'Only move', col: '#2f6fd0' },
  best: { sym: '★', name: 'Best', col: '#2c8a52' },
  excellent: { sym: '✓', name: 'Excellent', col: '#5ba56b' },
  good: { sym: '✓', name: 'Good', col: '#8c9a74' },
  plan: { sym: '≡', name: 'Your plan', col: '#a37945' },
  inaccuracy: { sym: '?!', name: 'Inaccuracy', col: '#d9a521' },
  mistake: { sym: '?', name: 'Mistake', col: '#e9762a' },
  blunder: { sym: '??', name: 'Blunder', col: '#d3352b' },
  missed: { sym: '✗', name: 'Missed chance', col: '#c23d8d' },
  forced: { sym: '→', name: 'Forced', col: '#8b877b' }
};
const ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'plan', 'inaccuracy', 'mistake', 'blunder', 'missed'];
const DEFAULT_COL = Object.fromEntries(Object.entries(CLS).map(([k, v]) => [k, v.col]));
function applyCols() { const saved = L.store.get('lt-colours', {}); for (const k in CLS) CLS[k].col = /^#[0-9a-f]{6}$/i.test(saved[k] || '') ? saved[k] : DEFAULT_COL[k]; }
applyCols();
const BAD = new Set(['inaccuracy', 'mistake', 'blunder', 'missed']);
const ICON = new Set(['brilliant', 'great', 'plan', 'inaccuracy', 'mistake', 'blunder', 'missed']);
const moveNo = i => `${Math.floor(i / 2) + 1}${i % 2 ? '…' : '.'}`;
const art = w => (/^[aeiou]/.test(w) ? 'an ' : 'a ') + w;

/* ---------- engine (Stockfish.js in a worker, loaded only when needed) ---------- */
const Engine = (() => {
  let w = null, ready = null, cur = null, chain = Promise.resolve(), failed = false;
  function onMsg(e) {
    const line = String(e.data); if (!cur) return;
    if (line.startsWith('info') && line.includes(' pv ')) {
      const mp = +(line.match(/ multipv (\d+)/) || [0, 1])[1], m = line.match(/score (cp|mate) (-?\d+)/), d = +(line.match(/ depth (\d+)/) || [0, 0])[1];
      if (m) cur.lines[mp - 1] = { type: m[1], v: +m[2], pv: line.split(' pv ')[1].trim().split(' '), depth: d };
      if (cur.onInfo && mp === 1) cur.onInfo(cur);
    } else if (line.startsWith('bestmove')) { const c = cur; cur = null; c.resolve(c); }
  }
  function start() {
    if (ready) return ready;
    ready = new Promise((res, rej) => {
      const tryLoad = (url, next) => {
        let ok = false, wk;
        const fail = () => { if (ok) return; clearTimeout(to); try { wk.terminate(); } catch (e) {} if (next) tryLoad(next); else { failed = true; rej(new Error('engine')); } };
        try { wk = new Worker(url); } catch (e) { if (next) return tryLoad(next); failed = true; return rej(e); }
        const to = setTimeout(fail, 25000);
        wk.onerror = fail;
        wk.onmessage = e => { if (String(e.data) === 'uciok') { ok = true; clearTimeout(to); w = wk; w.onmessage = onMsg; w.onerror = null; w.postMessage('setoption name Hash value 32'); res(); } };
        wk.postMessage('uci');
      };
      tryLoad('sf/stockfish-18-lite-single.js', 'sf/stockfish-18-asm.js');
    });
    return ready;
  }
  function analyse(fen, { depth = 12, multipv = 1, onInfo } = {}) {
    const job = chain.then(start).then(() => new Promise(resolve => {
      cur = { fen, lines: [], resolve, onInfo, turn: fen.split(' ')[1] };
      w.postMessage('setoption name MultiPV value ' + multipv); w.postMessage('position fen ' + fen); w.postMessage('go depth ' + depth);
    }));
    chain = job.catch(() => {});
    return job;
  }
  return { start, analyse, stop() { if (cur && w) w.postMessage('stop'); }, get failed() { return failed; } };
})();
function lineScore(l, turn) { if (!l) return 0; const v = turn === 'w' ? l.v : -l.v; return l.type === 'mate' ? 'M' + v : v; }
function toRec(job) { const a = job.lines[0], b = job.lines[1]; return [lineScore(a, job.turn), a && a.pv[0], b ? lineScore(b, job.turn) : null, b ? b.pv[0] : null, a ? a.pv.slice(0, 6).join(' ') : '']; }
function terminalRec(c) { return c.in_checkmate() ? [c.turn() === 'w' ? 'M-0' : 'M+0'] : [0]; }

/* ---------- scores ---------- */
const isMate = s => typeof s === 'string';
function cpW(s) { if (s == null) return 0; if (!isMate(s)) return s; const n = Math.abs(parseInt(s.slice(1), 10)) || 0; return (s[1] === '-' ? -1 : 1) * (100000 - n * 100); }
function winW(s) { const cp = Math.max(-4000, Math.min(4000, cpW(s))); return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1); }
const winFor = (s, c) => c === 'w' ? winW(s) : 100 - winW(s);
function mateFor(s, c) { if (!isMate(s)) return null; const n = Math.abs(parseInt(s.slice(1), 10)) || 0; const whiteMates = s[1] !== '-'; return whiteMates === (c === 'w') ? n : -n; }
function fmt(s) {
  if (s == null) return '–';
  if (isMate(s)) { const n = Math.abs(parseInt(s.slice(1), 10)) || 0; return n === 0 ? (s[1] === '-' ? '0-1' : '1-0') : (s[1] === '-' ? '−M' : 'M') + n; }
  return (s > 0 ? '+' : s < 0 ? '−' : '') + (Math.abs(s) / 100).toFixed(1);
}

/* ---------- analysis data ---------- */
let AN = {};
const anOf = g => AN[g.id] || L.store.get('lt-an-' + g.id, null);
const cache = new Map();
// Each game's accuracy and move counts are remembered in this browser, tied to the analysis they came from,
// so the Games table and Progress chart fill in instantly after a refresh instead of being recomputed.
const SUMS = L.store.get('lt-sums', {});
let sumsDirty = false;
function sigOf(g, R) { return `${AN[g.id] ? 'g' : 'l'}:${R.length}:${JSON.stringify(R[R.length >> 1])}`; }
function sumOf(g) {
  const r = cache.get(g.id); if (r) return { acc: r.acc, counts: r.counts, lw: r.wins[r.wins.length - 1] };
  const R = anOf(g), s = SUMS[g.id];
  return R && s && s.s === sigOf(g, R) ? s : null;
}
function saveSums() {
  if (!sumsDirty) return; sumsDirty = false;
  const keep = new Set(L.games.map(g => g.id));
  for (const k of Object.keys(SUMS)) if (!keep.has(k)) delete SUMS[k];
  L.store.set('lt-sums', SUMS);
}
function material(c, color) { let s = 0; for (const row of c.board()) for (const p of row) if (p) s += (p.color === color ? 1 : -1) * VAL[p.type]; return s; }
function playUci(c, u) { return c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] || 'q' }); }
function line(fen, pv, n) { const c = new Chess(fen), out = []; for (const u of (pv || '').split(' ').filter(Boolean).slice(0, n)) { const m = playUci(c, u); if (!m) break; out.push(m); } return { c, moves: out }; }
function sanOf(fen, uci) { if (!uci) return ''; const m = playUci(new Chess(fen), uci); return m ? m.san : uci; }
function lineText(moves, ply) { return moves.map((m, j) => { const p = ply + j; return p % 2 === 0 ? `${p / 2 + 1}. ${m.san}` : j === 0 ? `${(p + 1) / 2}… ${m.san}` : m.san; }).join(' '); }
function isSac(fen, mv) {
  const v = VAL[mv.piece]; if (v < 3) return false;
  const cv = mv.captured ? VAL[mv.captured] : 0; if (cv >= v) return false;
  const a = new Chess(fen); a.move(mv.san); if (a.in_checkmate()) return false;
  for (const c of a.moves({ verbose: true }).filter(m => m.to === mv.to && m.captured)) {
    const b = new Chess(a.fen()); b.move(c.san);
    const recap = b.moves({ verbose: true }).some(m => m.to === mv.to && m.captured);
    if (cv - v + (recap ? VAL[c.piece] : 0) <= -2) return true;
  }
  return false;
}
function review(g) {
  if (cache.has(g.id)) return cache.get(g.id);
  const R = anOf(g); if (!R || R.length < g.san.length + 1) return null;
  const res = build(g, R, false);
  cache.set(g.id, res);
  SUMS[g.id] = { s: sigOf(g, R), acc: res.acc, counts: res.counts, lw: res.wins[res.wins.length - 1] }; sumsDirty = true;
  return res;
}
// the moves reviewed so far while Stockfish is still working through a game in this browser
function partialReview(g) {
  const R = work.partial[g.id] || L.store.get('lt-anp-' + g.id, null);
  return R && R.length ? build(g, R, true) : null;
}
function build(g, R, partial) {
  const ch = new Chess(), P = [], book = L.BOOK[g.c], wins = R.map(r => winW(r[0])), n = Math.min(g.san.length, R.length - 1);
  let prevLoss = 0, prevTo = null;
  for (let i = 0; i < n; i++) {
    const fen = ch.fen(), turn = ch.turn(), nLegal = ch.in_check() ? ch.moves().length : 2;
    const mv = ch.move(g.san[i]); if (!mv) break;
    const uci = mv.from + mv.to + (mv.promotion || ''), rec = R[i] || [];
    const wb = turn === 'w' ? wins[i] : 100 - wins[i], wa = turn === 'w' ? wins[i + 1] : 100 - wins[i + 1];
    const loss = Math.max(0, wb - wa), isBest = rec[1] === uci;
    const w2 = rec[2] != null ? winFor(rec[2], turn) : null;
    const mine = turn === g.c, bk = mine && book.mine[L.fenKey(fen)];
    let cls;
    if (nLegal === 1) cls = 'forced';
    else if (bk && bk.ok.has(L.norm(g.san[i])) && loss < 10) cls = 'plan';
    else if (loss >= 10 && prevLoss >= 10 && wb >= 55) cls = 'missed';
    else if (loss <= 2 && wb < 95 && wa >= 40 && isSac(fen, mv)) cls = 'brilliant';
    else if (isBest && w2 != null && wb - w2 >= 20 && wb >= 10 && wb <= 95 && !(mv.captured && prevTo === mv.to)) cls = 'great';
    else if (isBest) cls = 'best';
    else if (loss <= 2) cls = 'excellent';
    else if (loss <= 5) cls = 'good';
    else if (loss <= 10) cls = 'inaccuracy';
    else if (loss <= 18) cls = 'mistake';
    else cls = 'blunder';
    P.push({ i, san: g.san[i], uci, from: mv.from, to: mv.to, color: turn, mine, cls, loss, wb, wa, best: isBest, fenBefore: fen, fenAfter: ch.fen() });
    prevLoss = loss; prevTo = mv.to;
  }
  const moveAcc = l => Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * l) - 3.1669 + 1));
  const ws = Math.max(2, Math.min(8, Math.floor(P.length / 10)));
  const weights = P.map((p, i) => { const seg = wins.slice(Math.max(0, i + 1 - ws), i + 2); const m = seg.reduce((a, b) => a + b, 0) / seg.length; return Math.max(0.5, Math.min(12, Math.sqrt(seg.reduce((a, b) => a + (b - m) ** 2, 0) / seg.length))); });
  const acc = {}, counts = {};
  for (const c of ['w', 'b']) {
    counts[c] = Object.fromEntries(ORDER.map(k => [k, 0]));
    const idx = P.map((p, i) => i).filter(i => P[i].color === c);
    idx.forEach(i => { if (counts[c][P[i].cls] != null) counts[c][P[i].cls]++; });
    if (!idx.length || partial) { acc[c] = 0; continue; }
    const a = idx.map(i => moveAcc(P[i].loss)), w = idx.map(i => weights[i]);
    const wm = a.reduce((s, x, j) => s + x * w[j], 0) / w.reduce((s, x) => s + x, 0);
    const hm = a.length / a.reduce((s, x) => s + 1 / Math.max(x, 1), 0);
    acc[c] = (wm + hm) / 2;
  }
  const bookSet = new Set(P.filter(p => { if (!p.mine) return false; const e = book.mine[L.fenKey(p.fenBefore)]; return e && e.ok.has(L.norm(p.san)); }).map(p => p.i));
  return { g, R, P, wins, acc: partial ? null : acc, counts, partial, done: P.length, len: R.length, book: bookSet };
}

/* ---------- explanations ---------- */
function explain(rv, k) {
  const p = rv.P[k], R = rv.R, c = CLS[p.cls], you = p.mine, your = you ? 'your' : 'his';
  const best = sanOf(p.fenBefore, R[k][1]);
  const out = { head: '', body: [], ev: `${fmt(R[k][0])} → ${fmt(R[k + 1][0])}`, line: '' };
  const bestLine = () => { const l = line(p.fenBefore, R[k][4], 6); return l.moves.length ? lineText(l.moves, k) : ''; };
  const lm = londonMissed(rv, k);
  const lonOk = !lm && p.mine && p.cls !== 'plan' && !rv.book.has(k) && (x => x && x.kind === 'setup' && x.uci === p.uci)(london(rv.g, p.fenBefore, rv.R[k], k));
  const leftPlan = () => { if (lonOk) out.body.unshift('It keeps your London setup.'); if (lm) out.body.push(lm.kind === 'plan' ? `This leaves your London plan, which was ${lm.san} (brown arrow).` : `Your London move here was ${lm.san} (brown arrow), keeping your setup at ${fmt(lm.ev)}.`); };
  switch (p.cls) {
    case 'brilliant': out.head = `${p.san} is brilliant!`; out.body.push('A real sacrifice, and the engine says it works.'); break;
    case 'great': out.head = `${p.san} is the only move!`; out.body.push('Everything else lets the position slip.'); break;
    case 'best': out.head = `${p.san} is the best move.`; break;
    case 'excellent': case 'good': {
      out.head = `${p.san} is ${p.cls}.`;
      if (best && !p.best) out.body.push(`Best was ${best} (${fmt(R[k][0])}); after ${p.san} it's ${fmt(R[k + 1][0])}.`);
      const mb = mateFor(R[k][0], p.color), ma = mateFor(R[k + 1][0], p.color);
      if (mb != null && mb > 0 && !(ma != null && ma > 0)) out.body.push(`There was a forced mate in ${mb}, starting with ${best}.`);
      if (!p.best) out.line = bestLine();
      break;
    }
    case 'plan': out.head = `${p.san} follows your opening plan.`; break;
    case 'forced': out.head = `${p.san} was the only legal move.`; break;
    default: {
      out.head = p.cls === 'missed' ? `${p.san} misses a chance.` : `${p.san} is ${art(c.name.toLowerCase())}.`;
      const mt = mateFor(R[k + 1][0], p.color);
      if (mt != null && mt < 0) {
        const l = line(p.fenAfter, R[k + 1][4], Math.min(-mt * 2 - 1, 5));
        out.body.push(`It allows mate in ${-mt}${l.moves.length ? `: ${lineText(l.moves, k + 1)}` : ''}.`);
      } else {
        const l = line(p.fenAfter, R[k + 1][4], 4), drop = material(l.c, p.color) - material(new Chess(p.fenAfter), p.color);
        const cap = l.moves.find(m => m.captured && m.color !== p.color);
        if (drop <= -2 && cap) out.body.push(`It ${l.moves[0] === cap ? 'hangs' : 'loses'} ${your} ${PNAME[cap.captured]}: ${lineText(l.moves.slice(0, l.moves.indexOf(cap) + 1), k + 1)}.`);
        else if (p.cls !== 'missed') out.body.push(`${you ? 'Your' : 'His'} winning chances drop from ${Math.round(p.wb)}% to ${Math.round(p.wa)}%.`);
      }
      if (p.cls === 'missed') out.body.unshift(`${you ? 'He' : 'You'} had just slipped up, and ${best} would have punished it.`);
      if (best && p.cls !== 'missed') {
        const mb = mateFor(R[k][0], p.color);
        if (mb != null && mb > 0) out.body.push(`Best was ${best}, with mate in ${mb}.`);
        else { const l = line(p.fenBefore, R[k][4], 5), gain = material(l.c, p.color) - material(new Chess(p.fenBefore), p.color); const cap = l.moves.find(m => m.captured && m.color === p.color); out.body.push(`Best was ${best}${gain >= 2 && cap ? `, winning ${art(PNAME[cap.captured])}` : ''}.`); }
      }
      out.line = bestLine();
    }
  }
  leftPlan();
  return out;
}

/* ---------- review board ---------- */
const rvEl = $('#rvboard');
let RV = { g: null, rv: null, cur: 0, mode: 'review', flip: false, showBest: false };
const cg2 = Chessground(rvEl, {
  coordinates: true, animation: { duration: 150 }, highlight: { lastMove: true, check: true },
  movable: { free: false, color: 'both', showDests: true, events: { after: (o, d) => onRvMove(o, d) } },
  premovable: { enabled: false }, draggable: { showGhost: true },
  drawable: { enabled: true, visible: true, brushes: { brown: { key: 'br', color: '#a37945', opacity: 1, lineWidth: 10 } } }
});
const rvRO = new ResizeObserver(() => { if (!rvEl.clientWidth) return; cg2.redrawAll(); drawGraph(); }); rvRO.observe(rvEl);
function posAt(i) { const c = new Chess(); for (let j = 0; j < i; j++) c.move(RV.g.san[j]); return c; }
function destsOf(ch) { const m = new Map(); for (const mv of ch.moves({ verbose: true })) { if (!m.has(mv.from)) m.set(mv.from, []); m.get(mv.from).push(mv.to); } return m; }
function lastOf(ch) { const h = ch.history({ verbose: true }); const m = h[h.length - 1]; return m ? [m.from, m.to] : undefined; }
const orient = () => (RV.g.c === 'w') !== RV.flip ? 'white' : 'black';
/* ---------- your London: the move that keeps you in it ----------
   In a position from your repertoire it's the plan move. Off the book, in the first 12 moves, it's the next
   London setup move (d4, Bf4, e3, Nf3, c3, Bd3, Nbd2, O-O, h3, mirrored for Black), if Stockfish rates it
   within 6% win chance of its own best move. Those checks run in the browser and are remembered. */
const SETUP = { w: [['p', 'd4'], ['b', 'f4'], ['p', 'e3'], ['n', 'f3'], ['p', 'c3'], ['b', 'd3'], ['n', 'd2'], ['k', 'g1'], ['p', 'h3']],
                b: [['p', 'd5'], ['b', 'f5'], ['p', 'e6'], ['n', 'f6'], ['p', 'c6'], ['b', 'd6'], ['n', 'd7'], ['k', 'g8'], ['p', 'h6']] };
const setupMemo = (m => Object.keys(m).length > 3000 ? {} : m)(L.store.get('lt-setup', {})), setupBusy = new Set();
const uciOf = m => m.from + m.to + (m.promotion || '');
function setupCands(c, color) {
  const out = [], moves = c.moves({ verbose: true });
  for (const [pc, sq] of SETUP[color]) {
    const there = c.get(sq); if (there && there.type === pc && there.color === color) continue;
    const m = moves.find(x => x.piece === pc && x.to === sq && (pc !== 'k' || x.flags.includes('k')));
    if (m) out.push(m); if (out.length === 2) break;
  }
  return out;
}
function london(g, fen, rec, ply) {
  const e = L.BOOK[g.c].mine[L.fenKey(fen)];
  if (e) { const m = new Chess(fen).move(e.main); return m ? { uci: uciOf(m), san: m.san, kind: 'plan' } : null; }
  if (ply >= 24 || !rec || !rec[1]) return null;
  const key = fen.split(' ').slice(0, 4).join(' ');
  if (key in setupMemo) return setupMemo[key];
  const c = new Chess(fen); if (c.in_check()) return null;
  const cands = setupCands(c, g.c), wb = winFor(rec[0], g.c); if (!cands.length) { setupMemo[key] = null; return null; }
  for (const m of cands) {
    if (uciOf(m) === rec[1]) return (setupMemo[key] = { uci: uciOf(m), san: m.san, kind: 'setup', ev: rec[0] });
    if (uciOf(m) === rec[3] && rec[2] != null && wb - winFor(rec[2], g.c) <= 6) return (setupMemo[key] = { uci: uciOf(m), san: m.san, kind: 'setup', ev: rec[2] });
  }
  if (!setupBusy.has(key)) {
    setupBusy.add(key);
    (async () => {
      let res = null;
      try {
        for (const m of cands) {
          const a = new Chess(fen); a.move(m.san);
          const ev = a.game_over() ? terminalRec(a)[0] : toRec(await Engine.analyse(a.fen(), { depth: 12 }))[0];
          if (wb - winFor(ev, g.c) <= 6) { res = { uci: uciOf(m), san: m.san, kind: 'setup', ev }; break; }
        }
      } catch (err) { setupBusy.delete(key); return; }
      setupMemo[key] = res; setupBusy.delete(key); L.store.set('lt-setup', setupMemo);
      if (RV.g === g && RV.mode === 'review') decorate(posAt(RV.cur));
    })();
  }
  return null;
}
// the London move you should have played instead of move k (null if you played it, or it was already in your plan)
function londonMissed(rv, k) {
  const p = rv.P[k]; if (!p || !p.mine || p.cls === 'plan' || rv.book.has(k)) return null;
  const m = london(rv.g, p.fenBefore, rv.R[k], k); return m && m.uci !== p.uci ? m : null;
}
function arrow(fen, uci, brush) { if (!uci) return []; const m = playUci(new Chess(fen), uci); return m ? [{ orig: m.from, dest: m.to, brush }] : []; }

function render() {
  const { g, rv } = RV; if (!g) return;
  if (RV.mode === 'line') return renderLine();
  const ch = RV.mode === 'explore' ? RV.ex.ch : posAt(RV.cur);
  const fen = ch.fen(), turn = ch.turn();
  const movable = RV.mode === 'retry' ? (RV.retry.solved ? undefined : (g.c === 'w' ? 'white' : 'black')) : 'both';
  cg2.set({ fen, orientation: orient(), turnColor: turn === 'w' ? 'white' : 'black', lastMove: lastOf(ch), check: ch.in_check(),
    movable: { color: movable, dests: movable ? destsOf(ch) : new Map() } });
  decorate(ch);
}
function decorate(ch) {
  const { g, rv } = RV, fen = ch.fen(), turn = ch.turn();
  let shapes = [], badge = null;
  if (RV.mode === 'review' && rv && RV.cur > 0 && rv.P[RV.cur - 1]) {
    const p = rv.P[RV.cur - 1]; badge = p;
    const lm = londonMissed(rv, RV.cur - 1), lu = lm ? lm.uci : null;
    if (lu) shapes = arrow(p.fenBefore, lu, 'brown');
    if (BAD.has(p.cls) && p.mine && rv.R[RV.cur - 1][1] !== lu) shapes = shapes.concat(arrow(p.fenBefore, rv.R[RV.cur - 1][1], 'green'));
  }
  const bestHere = RV.mode === 'review' && rv && rv.R[RV.cur] && rv.R[RV.cur][1] && !ch.game_over();
  const lonHere = bestHere && turn === g.c ? london(g, fen, rv.R[RV.cur], RV.cur) : null;
  if (bestHere && (turn === g.c || RV.showBest)) shapes = shapes.concat(arrow(fen, lonHere ? lonHere.uci : rv.R[RV.cur][1], 'blue'));
  if (RV.mode === 'explore' && RV.ex.rec && RV.ex.rec[1]) shapes = arrow(fen, RV.ex.rec[1], 'blue');
  if (RV.mode === 'retry' && RV.retry.hintShown) shapes = arrow(fen, rv.R[RV.cur][1], 'green');
  cg2.setAutoShapes(shapes);
  placeBadge(badge);
  const score = RV.mode === 'explore' ? (RV.ex.rec ? RV.ex.rec[0] : null) : rv && rv.R[RV.cur] ? rv.R[RV.cur][0] : null;
  renderEvalBar(score);
  document.querySelectorAll('#rvMoves button').forEach(b => b.setAttribute('aria-current', String(RV.mode !== 'explore' && +b.dataset.p === RV.cur)));
  const curBtn = $('#rvMoves button[aria-current=true]'); if (curBtn) { const box = $('#rvMoves'); const top = curBtn.offsetTop - box.offsetTop; if (top < box.scrollTop || top > box.scrollTop + box.clientHeight - 40) box.scrollTop = top - box.clientHeight / 2; }
  drawGraph();
  renderCoach();
}
function placeBadge(p) {
  const el = $('#rvbadge');
  if (!p || p.cls === 'forced') { el.hidden = true; return; }
  const c = CLS[p.cls], f = p.to.charCodeAt(0) - 97, r = +p.to[1] - 1, white = orient() === 'white';
  const col = white ? f : 7 - f, row = white ? 7 - r : r;
  el.style.left = `${(col + 1) * 12.5}%`; el.style.top = `${row * 12.5}%`; el.style.background = c.col; el.textContent = c.sym; el.title = c.name; el.hidden = false;
}
function renderEvalBar(score) {
  const bar = $('#evalbar'), fill = bar.querySelector('i'), lab = bar.querySelector('b');
  const w = score == null ? 50 : winW(score), whiteBottom = orient() === 'white';
  bar.classList.toggle('flip', !whiteBottom); fill.style.height = `${w}%`;
  lab.textContent = score == null ? '' : fmt(score).replace(/^[+−]/, '');
  const whiteAhead = w >= 50; lab.className = whiteAhead === whiteBottom ? '' : 'top';
  lab.style.color = whiteAhead ? '#262521' : '#f4f1e8';
  bar.setAttribute('aria-label', `Evaluation ${score == null ? 'unknown' : fmt(score)}`);
}

/* ---------- graph ---------- */
const gsvg = $('#egsvg');
function drawGraph() {
  const W = gsvg.clientWidth, H = gsvg.clientHeight; const { g, rv } = RV;
  if (!W || !g) return;
  if (!rv) { gsvg.innerHTML = ''; return; }
  const n = g.san.length, x = i => n ? i * W / n : 0, y = w => H * (1 - w / 100);
  let d = `M0,${H} ` + rv.wins.map((w, i) => `L${x(i).toFixed(1)},${y(w).toFixed(1)}`).join(' ') + ` L${x(rv.wins.length - 1).toFixed(1)},${H} Z`;
  let s = `<path d="${d}" fill="#f1ede3"/><line x1="0" x2="${W}" y1="${H / 2}" y2="${H / 2}" stroke="#8b877b" stroke-dasharray="3 4"/>`;
  rv.P.forEach((p, i) => { if (['blunder', 'mistake', 'missed', 'brilliant', 'great'].includes(p.cls) && (p.mine || ['blunder', 'missed'].includes(p.cls))) s += `<circle cx="${x(i + 1)}" cy="${y(rv.wins[i + 1])}" r="${p.mine ? 4.5 : 3}" fill="${CLS[p.cls].col}" stroke="#fff" stroke-width="${p.mine ? 1.5 : 0}"/>`; });
  if (RV.mode === 'review' || RV.mode === 'retry') s += `<line x1="${x(RV.cur)}" x2="${x(RV.cur)}" y1="0" y2="${H}" stroke="#e7c35a" stroke-width="2"/>`;
  gsvg.innerHTML = s;
}
$('#egraph').addEventListener('click', e => { if (!RV.rv) return; const r = gsvg.getBoundingClientRect(); go(Math.round((e.clientX - r.left) / r.width * RV.g.san.length)); });

/* ---------- panel ---------- */
function resultText(g) { const how = L.HOW[g.h] || g.h; return g.r === 'W' ? `You won by ${how}` : g.r === 'L' ? `You lost by ${how}` : `Draw by ${how}`; }
function endNote(rv) {
  const g = rv.g, n = rv.wins.length - 1, mine = g.c === 'w' ? rv.wins[n] : 100 - rv.wins[n];
  if (g.r === 'L' && g.h === 'resigned') return mine >= 20 ? `You resigned at ${fmt(rv.R[n][0])}, with about a ${Math.round(mine)}% chance by the engine's reckoning. At this level, that's worth playing on.` : `You resigned in a lost position (${fmt(rv.R[n][0])}).`;
  if (g.r === 'W' && g.h === 'resigned') { const his = 100 - mine; return his >= 20 ? `He resigned with chances left (${fmt(rv.R[n][0])}).` : ''; }
  if (g.h === 'timeout') return g.r === 'L' ? `You lost on time with the engine at ${fmt(rv.R[n][0])}.` : `He ran out of time at ${fmt(rv.R[n][0])}.`;
  return '';
}
function renderHead() {
  const { g, rv } = RV;
  const a = rv ? rv.acc : null, opp = g.c === 'w' ? 'b' : 'w';
  $('#rvHead').innerHTML = `<div class="p"><span>You (${g.me})</span><b>${a ? a[g.c].toFixed(1) : '–'}</b><span>accuracy</span></div>
    <div class="mid"><strong>${esc(resultText(g))}</strong>${esc(L.when(g.t))}<br>${esc(L.opening(g.eco))}</div>
    <div class="p"><span>${esc(g.on)} (${g.op})</span><b>${a ? a[opp].toFixed(1) : '–'}</b><span>accuracy</span></div>`;
  $('#rvTitle').textContent = `${g.r === 'W' ? 'Win' : g.r === 'L' ? 'Loss' : 'Draw'} vs ${g.on}, ${L.day(g.t)}`;
}
function buildMoves() {
  const { g, rv } = RV;
  const cell = i => `<button type="button" data-p="${i + 1}" aria-current="false"${rv && !rv.P[i] ? ' class="pend"' : ''}>${icon(rv && rv.P[i])}${esc(g.san[i])}</button>`;
  let h = ''; for (let i = 0; i < g.san.length; i += 2) h += `<span class="no">${i / 2 + 1}.</span>${cell(i)}${i + 1 < g.san.length ? cell(i + 1) : '<span></span>'}`;
  $('#rvMoves').innerHTML = h;
  $('#rvMoves').querySelectorAll('button').forEach(b => b.addEventListener('click', () => go(+b.dataset.p)));
}
function icon(p) { const c = p && ICON.has(p.cls) && CLS[p.cls]; return c ? `<i style="background:${c.col}" title="${c.name}">${c.sym}</i>` : ''; }
function buildSummary() {
  const { g, rv } = RV, opp = g.c === 'w' ? 'b' : 'w';
  if (!rv) { $('#rvQual').innerHTML = ''; $('#rvKeys').innerHTML = ''; buildSummary.sig = null; return; }
  $('#rvQual').innerHTML = `<thead><tr><th>Move</th><th class="n">You</th><th class="n">${esc(g.on)}</th></tr></thead><tbody>` +
    ORDER.filter(k => k !== 'plan' || rv.counts[g.c].plan).map(k => `<tr><td><i style="background:${CLS[k].col}">${CLS[k].sym}</i>${CLS[k].name}</td><td class="n">${rv.counts[g.c][k]}</td><td class="n">${k === 'plan' ? '' : rv.counts[opp][k]}</td></tr>`).join('') + '</tbody>';
  const keys = rv.P.filter(p => p.mine && ['blunder', 'mistake', 'missed', 'brilliant'].includes(p.cls));
  const sig = keys.slice(0, 12).map(p => p.i).join(','); if (buildSummary.sig === RV.g.id + sig) return; buildSummary.sig = RV.g.id + sig;
  $('#rvKeys').innerHTML = keys.length ? '<span style="width:100%;font-size:14px;color:#b9c4b4">Your key moments</span>' + keys.slice(0, 12).map(p => `<button type="button" data-p="${p.i + 1}"><b style="color:${CLS[p.cls].col}">${CLS[p.cls].sym}</b> ${esc(moveNo(p.i))} ${esc(p.san)}</button>`).join('') : '';
  $('#rvKeys').querySelectorAll('button').forEach(b => b.addEventListener('click', () => { go(+b.dataset.p); if (innerWidth > 900) $('#review').scrollIntoView({ block: 'start' }); }));
}
function acts(list) {
  const el = $('#rvActs'); el.innerHTML = '';
  for (const [label, fn, ghost] of list) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn' + (ghost ? ' ghost' : ''); b.textContent = label; b.addEventListener('click', fn); el.appendChild(b); }
}
function nextHint() {
  const { g, rv } = RV; if (!rv || RV.mode !== 'review') return '';
  const ch = posAt(RV.cur), r = rv.R[RV.cur]; if (ch.turn() !== g.c || ch.game_over() || !r || !r[1]) return '';
  const best = sanOf(ch.fen(), r[1]), mt = mateFor(r[0], g.c), l = line(ch.fen(), r[4], 5), lon = london(g, ch.fen(), r, RV.cur);
  if (lon && !(mt != null && mt > 0) && lon.uci !== r[1]) return `<p class="next"><b>Your move.</b> ${lon.kind === 'plan' ? 'Your London plan' : 'Your London setup move'}: <b>${esc(lon.san)}</b>${lon.ev != null ? ` (${esc(fmt(lon.ev))})` : ''}, shown by the blue arrow. The engine's first choice is ${esc(best)} (${esc(fmt(r[0]))}).</p>`;
  if (lon && lon.uci === r[1] && !(mt != null && mt > 0)) return `<p class="next"><b>Your move.</b> Best here: <b>${esc(best)}</b> (${esc(fmt(r[0]))}), and it's ${lon.kind === 'plan' ? 'your London plan' : 'a London setup move'} too. Shown by the blue arrow.</p>`;
  return `<p class="next"><b>Your move.</b> Best here: <b>${esc(best)}</b> (${esc(fmt(r[0]))}${mt != null && mt > 0 ? `, mate in ${mt}` : ''}), shown by the blue arrow.${l.moves.length > 1 ? `<br><span class="pv">${esc(lineText(l.moves, RV.cur))}</span>` : ''}</p>`;
}
const myMistakes = () => RV.rv ? RV.rv.P.filter(p => p.mine && ['mistake', 'blunder', 'missed'].includes(p.cls)).map(p => p.i) : [];
function renderCoach() {
  const { g, rv } = RV, say = $('#rvSay');
  if (RV.mode === 'retry') return;
  if (RV.mode === 'explore') {
    const r = RV.ex.rec, l = r && r[4] ? line(RV.ex.ch.fen(), r[4], 6) : null;
    say.innerHTML = `<p class="cls">Your own line</p><p>Trying ${esc(lineText(RV.ex.moves.map(san => ({ san })), RV.ex.base))} instead of the game. Move pieces for either side; the engine follows along.</p>
      <p class="ev">${r ? `Engine ${fmt(r[0])}${RV.ex.depth ? ` · depth ${RV.ex.depth}` : ''}` : Engine.failed ? 'The engine could not start in this browser.' : 'Engine thinking…'}</p>${l && l.moves.length ? `<p class="line">${esc(lineText(l.moves, RV.ex.base + RV.ex.moves.length))}</p>` : ''}`;
    acts([['Back to the game', () => { RV.mode = 'review'; render(); }], ['Undo', () => exUndo(), true]]);
    return;
  }
  if (!rv) {
    const p = work.partial[g.id] || L.store.get('lt-anp-' + g.id, null), n = g.san.length + 1, done = p ? p.length : 0;
    if (work.failed) {
      say.innerHTML = '<p class="cls">Stockfish could not start</p><p>The engine did not load in this browser, so this game has no review yet. The hourly update on GitHub will add one.</p>';
      acts([['Try again', () => { work.failed = false; wantAnalysis(g, true); renderCoach(); }]]);
      return;
    }
    say.innerHTML = `<p class="cls">Stockfish is reviewing this game…</p><p id="anTxt">${done ? `${done} of ${n} positions` : !anLoaded ? 'Loading…' : 'Starting the engine…'}</p><div class="progress" id="anProg"><i style="width:${done / n * 100}%"></i></div><p class="ev">It runs in your browser and takes about half a minute. You can step through the moves while you wait.</p>`;
    acts([]);
    return;
  }
  const mist = myMistakes();
  if (rv.partial && (RV.cur === 0 || RV.cur - 1 >= rv.done)) {
    const n = g.san.length + 1, done = rv.R.length;
    if (work.failed) {
      say.innerHTML = `<p class="cls">Stockfish stopped</p><p>It reviewed ${rv.done} of ${g.san.length} moves before the engine failed in this browser. The hourly update on GitHub will add the rest.</p>`;
      acts([['Try again', () => { work.failed = false; wantAnalysis(g, true); renderCoach(); }], ...(RV.cur === 0 && rv.done ? [['Start review', () => go(1), true]] : [])]);
      return;
    }
    const k = RV.cur - 1;
    say.innerHTML = (RV.cur === 0 ? `<p class="cls">Stockfish is reviewing this game…</p>` : `<p class="cls">${esc(moveNo(k))} ${esc(g.san[k])}</p><p>Not reviewed yet: Stockfish is working through the moves in order.</p>`)
      + `<p id="anTxt">${done} of ${n} positions</p><div class="progress" id="anProg"><i style="width:${done / n * 100}%"></i></div>`
      + (RV.cur === 0 ? `<p class="ev">${rv.done ? `The first ${rv.done} moves are ready, so you can start now; the rest fill in as you go.` : 'Moves appear here as soon as they are reviewed.'}</p>` : '');
    acts(RV.cur === 0 && rv.done ? [['Start review', () => go(1)]] : []);
    return;
  }
  if (RV.cur === 0) {
    const note = endNote(rv);
    say.innerHTML = `<p class="cls">${esc(resultText(g))}</p><p>Your accuracy ${rv.acc[g.c].toFixed(1)}, his ${rv.acc[g.c === 'w' ? 'b' : 'w'].toFixed(1)}. You made ${rv.counts[g.c].blunder} blunder${rv.counts[g.c].blunder === 1 ? '' : 's'} and ${rv.counts[g.c].mistake} mistake${rv.counts[g.c].mistake === 1 ? '' : 's'}${rv.counts[g.c].missed ? `, and missed ${rv.counts[g.c].missed} chance${rv.counts[g.c].missed === 1 ? '' : 's'}` : ''}.</p>${note ? `<p>${esc(note)}</p>` : ''}<p class="ev">Step through with ▶ or the arrow keys, click the graph, or jump to a key moment.</p>${nextHint()}`;
    acts([['Start review', () => go(1)], ...(mist.length ? [[`Practise my mistakes (${mist.length})`, () => startRetry(mist), true]] : [])]);
    return;
  }
  const k = RV.cur - 1, p = rv.P[k], c = CLS[p.cls], x = explain(rv, k);
  say.innerHTML = `<p class="cls"><i style="background:${c.col}">${c.sym}</i>${esc(moveNo(k))} ${esc(x.head)}</p>${x.body.map(t => `<p>${esc(t)}</p>`).join('')}<p class="ev">${esc(x.ev)}${p.mine ? '' : ` · ${esc(g.on)}'s move`}</p>${x.line ? `<p class="line">Best line: ${esc(x.line)}</p>` : ''}${RV.cur === g.san.length && endNote(rv) ? `<p>${esc(endNote(rv))}</p>` : ''}${nextHint()}`;
  const list = [];
  const why = p.mine && BAD.has(p.cls) ? whyLine(rv, k) : null;
  if (why) list.push([why.label, () => showWhy(k)]);
  if (p.mine && ['mistake', 'blunder', 'missed', 'inaccuracy'].includes(p.cls)) list.push(['Try to find a better move', () => startRetry([k], true), !!why]);
  if (mist.length && !(p.mine && BAD.has(p.cls))) list.push([`Practise my mistakes (${mist.length})`, () => startRetry(mist), true]);
  acts(list);
}
/* ---------- play out why a move loses (or what it missed) ---------- */
function cutLine(fen, pv, kind) {
  const ms = line(fen, pv, 12).moves;
  if (kind === 'mate') return ms;
  let last = -1; ms.forEach((m, i) => { if (m.captured) last = i; });
  return last < 0 ? ms.slice(0, 4) : ms.slice(0, last + 1);
}
function whyLine(rv, k) {
  const p = rv.P[k], you = p.color;
  if (p.cls === 'missed') {
    const ms = cutLine(p.fenBefore, rv.R[k][4], 'loss'), c = line(p.fenBefore, ms.map(m => m.from + m.to + (m.promotion || '')).join(' '), 12).c;
    const gain = material(c, you) - material(new Chess(p.fenBefore), you), mb = mateFor(rv.R[k][0], you);
    if (!(mb != null && mb > 0) && (gain < 2 || ms.length < 2)) return null;
    return { kind: 'missed', fen: p.fenBefore, pv: rv.R[k][4], label: 'Show what I missed' };
  }
  const pv = rv.R[k + 1][4]; if (!pv) return null;
  const mt = mateFor(rv.R[k + 1][0], you);
  if (mt != null && mt < 0) return mt <= -2 ? { kind: 'mate', fen: p.fenAfter, pv, label: 'Show how it gets mated' } : null;
  const ms = cutLine(p.fenAfter, pv, 'loss'); if (ms.length < 2) return null;
  const c0 = new Chess(p.fenAfter), m0 = material(c0, you), c1 = new Chess(p.fenAfter); c1.move(ms[0].san);
  const cEnd = new Chess(p.fenAfter); ms.forEach(m => cEnd.move(m.san));
  const total = material(cEnd, you) - m0, first = material(c1, you) - m0;
  if (total > -2) return null; // nothing much is lost along the line
  if (ms[0].captured && first <= total && !(ms[1] && ms[1].captured)) return null; // a plain hanging piece: the text already says it
  const lost = ms.filter(m => m.captured && m.color !== you).sort((a, b) => VAL[b.captured] - VAL[a.captured])[0];
  return { kind: 'loss', fen: p.fenAfter, pv, label: lost ? `Show how I lose the ${PNAME[lost.captured]}` : 'Show how it loses material' };
}
async function showWhy(k) {
  const rv = RV.rv, w = whyLine(rv, k); if (!w) return;
  $('#rvSay').insertAdjacentHTML('beforeend', '<p class="ev" id="whyLoad">Working out the line…</p>');
  let pv = w.pv;
  try {
    const job = await Promise.race([Engine.analyse(w.fen, { depth: 16 }), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 3500))]);
    if (job.lines[0] && job.lines[0].pv.length > pv.split(' ').length && (w.kind !== 'missed' || job.lines[0].pv[0] === pv.split(' ')[0])) pv = job.lines[0].pv.join(' ');
  } catch (e) {}
  if (!RV.rv || RV.rv.g !== rv.g) return;
  const moves = cutLine(w.fen, pv, w.kind);
  stopLine();
  RV.mode = 'line';
  RV.ln = { k, kind: w.kind, fen0: w.fen, moves, i: 0, timer: null };
  playLine();
}
function stopLine() { if (RV.ln && RV.ln.timer) { clearInterval(RV.ln.timer); RV.ln.timer = null; } }
function playLine() {
  const ln = RV.ln; stopLine(); if (ln.i >= ln.moves.length) ln.i = 0;
  renderLine();
  ln.timer = setInterval(() => { if (RV.mode !== 'line') return stopLine(); if (ln.i < ln.moves.length) ln.i++; if (ln.i >= ln.moves.length) stopLine(); renderLine(); }, 1300);
}
function stepLine(d) { const ln = RV.ln; stopLine(); ln.i = Math.max(0, Math.min(ln.moves.length, ln.i + d)); renderLine(); }
function renderLine() {
  const { g, rv } = RV, ln = RV.ln, you = g.c, p = rv.P[ln.k];
  const c = new Chess(ln.fen0); for (let j = 0; j < ln.i; j++) c.move(ln.moves[j].san);
  const last = ln.moves[ln.i - 1], nxt = ln.moves[ln.i];
  cg2.set({ fen: c.fen(), orientation: orient(), turnColor: c.turn() === 'w' ? 'white' : 'black', lastMove: last ? [last.from, last.to] : undefined, check: c.in_check(), movable: { color: undefined, dests: new Map() } });
  cg2.setAutoShapes(nxt ? [{ orig: nxt.from, dest: nxt.to, brush: nxt.color === you ? 'green' : 'red' }] : []);
  placeBadge(null); drawGraph();
  const start = ln.kind === 'missed' ? ln.k : ln.k + 1;
  const desc = m => m.san.includes('#') ? 'checkmate' : m.captured ? (m.color === you ? `you take his ${PNAME[m.captured]}` : `takes your ${PNAME[m.captured]}`) : m.san.includes('+') ? 'check' : '';
  const items = ln.moves.map((m, j) => { const t = m.san; const num = (start + j) % 2 === 0 ? `${(start + j) / 2 + 1}.` : `${Math.ceil((start + j) / 2)}…`; const d = desc(m); return `<li class="${j < ln.i ? 'done' : ''}${j === ln.i - 1 ? ' now' : ''}"><span class="n">${num}</span> <b>${esc(t)}</b>${d ? ` <span>${esc(d)}</span>` : ''}</li>`; }).join('');
  const diff = material(c, you) - material(new Chess(ln.fen0), you);
  const status = ln.i === 0 ? 'Press play, or step through with ◀ ▶.' : c.in_checkmate() ? 'Checkmate.' : diff < 0 ? `So far you're down ${-diff} point${diff === -1 ? '' : 's'} of material.` : diff > 0 ? `So far you're up ${diff} point${diff === 1 ? '' : 's'} of material.` : 'Material is level so far.';
  const head = ln.kind === 'missed' ? `What ${sanOf(p.fenBefore, rv.R[ln.k][1])} would have won` : ln.kind === 'mate' ? `How ${moveNo(ln.k)} ${p.san} gets you mated` : `Why ${moveNo(ln.k)} ${p.san} loses material`;
  $('#rvSay').innerHTML = `<p class="cls"><i style="background:${CLS[p.cls].col}">${CLS[p.cls].sym}</i>${esc(head)}</p><ol class="why">${items}</ol><p class="ev">${esc(status)}</p>`;
  acts([['◀', () => stepLine(-1), true], [ln.timer ? '❚❚ Pause' : (ln.i >= ln.moves.length ? '↻ Replay' : '▶ Play'), () => { if (ln.timer) { stopLine(); renderLine(); } else playLine(); }], ['▶|', () => stepLine(1), true], ['Back to the review', () => { stopLine(); RV.mode = 'review'; render(); }, true]]);
  const b = $('#rvActs').querySelectorAll('button'); if (b[0]) b[0].setAttribute('aria-label', 'Previous move in the line'); if (b[2]) b[2].setAttribute('aria-label', 'Next move in the line');
}
function go(i) {
  if (!RV.g) return;
  stopLine();
  if (RV.mode !== 'review') RV.mode = 'review';
  RV.cur = Math.max(0, Math.min(RV.g.san.length, i)); render();
}

/* ---------- explore your own moves ---------- */
let exToken = 0;
function onRvMove(o, d) {
  if (RV.mode === 'retry') return onRetryMove(o, d);
  const base = RV.mode === 'explore' ? RV.ex.ch : posAt(RV.cur);
  const mv = new Chess(base.fen()).move({ from: o, to: d, promotion: 'q' });
  if (!mv) { render(); return; }
  if (RV.mode === 'review' && RV.cur < RV.g.san.length && L.norm(mv.san) === L.norm(RV.g.san[RV.cur])) { go(RV.cur + 1); return; }
  if (RV.mode !== 'explore') RV.ex = { ch: posAt(RV.cur), base: RV.cur, moves: [] };
  RV.mode = 'explore'; RV.ex.ch.move(mv.san); RV.ex.moves.push(mv.san); RV.ex.rec = null;
  render(); evalExplore();
}
function exUndo() { if (RV.mode !== 'explore') return; RV.ex.ch.undo(); RV.ex.moves.pop(); RV.ex.rec = null; if (!RV.ex.moves.length) { RV.mode = 'review'; render(); return; } render(); evalExplore(); }
function evalExplore() {
  const t = ++exToken, ch = RV.ex.ch, fen = ch.fen();
  if (ch.game_over()) { RV.ex.rec = terminalRec(ch); render(); return; }
  Engine.stop();
  Engine.analyse(fen, { depth: 16, onInfo: job => { if (t !== exToken || RV.mode !== 'explore' || job.lines[0].depth < 8) return; RV.ex.rec = toRec(job); RV.ex.depth = job.lines[0].depth; renderEvalBar(RV.ex.rec[0]); renderCoach(); cg2.setAutoShapes(arrow(fen, RV.ex.rec[1], 'blue')); } })
    .then(job => { if (t !== exToken || RV.mode !== 'explore') return; RV.ex.rec = toRec(job); RV.ex.depth = job.lines[0] && job.lines[0].depth; render(); })
    .catch(() => { if (t === exToken) renderCoach(); });
  renderCoach();
}

/* ---------- practise your mistakes ---------- */
function startRetry(list, single) { RV.mode = 'retry'; RV.retry = { list, idx: 0, single }; showRetry(); }
function showRetry() {
  const r = RV.retry, k = r.list[r.idx], p = RV.rv.P[k];
  Object.assign(r, { tries: 0, solved: false, hintShown: false, checking: false });
  RV.cur = k; render();
  $('#rvSay').innerHTML = `<p class="cls"><i style="background:${CLS[p.cls].col}">${CLS[p.cls].sym}</i>${r.single ? '' : `${r.idx + 1} of ${r.list.length}: `}${esc(moveNo(k))} find a better move</p><p>In the game you played ${esc(p.san)} here (${esc(CLS[p.cls].name.toLowerCase())}). Play a better move on the board.</p>`;
  acts([['Hint', () => { r.hintShown = true; render(); }, true], ['Show the answer', () => solved(null, true), true], ['Stop', () => { RV.mode = 'review'; go(k + 1); }, true]]);
}
async function onRetryMove(o, d) {
  const r = RV.retry; if (r.solved || r.checking) return;
  const k = r.list[r.idx], p = RV.rv.P[k], rec = RV.rv.R[k];
  const c = new Chess(p.fenBefore), mv = c.move({ from: o, to: d, promotion: 'q' });
  if (!mv) { render(); return; }
  const uci = mv.from + mv.to + (mv.promotion || '');
  if (uci === rec[1] || (uci === rec[3] && rec[2] != null && p.wb - winFor(rec[2], p.color) <= 3)) return solved(mv);
  if (L.norm(mv.san) === L.norm(p.san)) return retryFail(mv, 'That\'s the move you played in the game.');
  r.checking = true; $('#rvSay').insertAdjacentHTML('beforeend', '<p class="ev" id="chk">Checking that move…</p>');
  try {
    const job = await Engine.analyse(c.fen(), { depth: 12 });
    const s = c.game_over() ? terminalRec(c)[0] : toRec(job)[0];
    r.checking = false;
    if (p.wb - winFor(s, p.color) <= 4) return solved(mv, false, true);
    retryFail(mv, `${mv.san} isn't it: the engine has it at ${fmt(s)}.`);
  } catch (e) { r.checking = false; retryFail(mv, `${mv.san} isn't the engine's choice.`); }
}
function retryFail(mv, why) {
  const r = RV.retry; r.tries++; if (r.tries >= 2) r.hintShown = true;
  render(); const el = $('#chk'); if (el) el.remove();
  $('#rvSay').querySelectorAll('.fail').forEach(x => x.remove());
  $('#rvSay').insertAdjacentHTML('beforeend', `<p class="fail" style="color:#f5a27c">${esc(why)} Try again${r.tries >= 2 ? ': the arrow shows the best move' : ''}.</p>`);
}
function solved(mv, shown, alt) {
  const r = RV.retry, k = r.list[r.idx], p = RV.rv.P[k], rec = RV.rv.R[k];
  r.solved = true;
  const c = new Chess(p.fenBefore); const m = mv ? c.move(mv.san) : playUci(c, rec[1]);
  cg2.set({ fen: c.fen(), lastMove: m ? [m.from, m.to] : undefined, movable: { color: undefined, dests: new Map() } }); cg2.setAutoShapes([]);
  const l = line(p.fenBefore, rec[4], 6);
  $('#rvSay').innerHTML = `<p class="cls"><i style="background:${shown ? CLS.good.col : CLS.best.col}">${shown ? '→' : '★'}</i>${shown ? `The answer was ${esc(l.moves[0] ? l.moves[0].san : '')}` : alt ? `${esc(mv.san)} works too!` : `Yes! ${esc(mv.san)} is the best move.`}</p>${l.moves.length ? `<p class="line">Best line: ${esc(lineText(l.moves, k))}</p>` : ''}`;
  const more = !r.single && r.idx + 1 < r.list.length;
  acts([[more ? 'Next mistake' : 'Done', () => { if (more) { r.idx++; showRetry(); } else { RV.mode = 'review'; go(k + 1); } }], ['Back to the review', () => { RV.mode = 'review'; go(k + 1); }, true]]);
}

/* ---------- analyse games in the browser, automatically ---------- */
// Any game without an engine review is analysed here as soon as it is known: the one you are looking at first,
// then any other new games in the background. Results are saved in this browser; the hourly GitHub update
// later replaces them with its own deeper analysis.
let anLoaded = false;
const work = { list: [], partial: {}, busy: false, focus: null, failed: false };
const fensCache = new Map();
function fensOf(g) { if (!fensCache.has(g.id)) { const ch = new Chess(), f = [ch.fen()]; for (const m of g.san) { ch.move(m); f.push(ch.fen()); } fensCache.set(g.id, f); } return fensCache.get(g.id); }
function wantAnalysis(g, focus) {
  if (!g || anOf(g)) return;
  if (!work.list.some(x => x.id === g.id)) work.list.push(g);
  if (focus) work.focus = g.id;
  pump();
}
async function pump() {
  if (work.busy || work.failed) return;
  work.busy = true;
  try {
    while (work.list.length) {
      const g = work.list.find(x => x.id === work.focus) || work.list[0];
      if (anOf(g)) { work.list = work.list.filter(x => x.id !== g.id); continue; }
      const fens = fensOf(g), out = work.partial[g.id] || (work.partial[g.id] = L.store.get('lt-anp-' + g.id, []));
      if (out.length >= fens.length) { finishAnalysis(g); continue; }
      const c = new Chess(fens[out.length]);
      out.push(c.game_over() ? terminalRec(c) : toRec(await Engine.analyse(fens[out.length], { depth: 13, multipv: 2 })));
      if (out.length % 5 === 0) L.store.set('lt-anp-' + g.id, out);
      if (RV.g && RV.g.id === g.id && (!RV.rv || RV.rv.partial)) {
        const pi = $('#anProg i'), t = $('#anTxt');
        if (pi) pi.style.width = `${out.length / fens.length * 100}%`;
        if (t) t.textContent = `${out.length} of ${fens.length} positions`;
        livePartial();
      }
    }
  } catch (e) { work.failed = true; if (RV.g && (!RV.rv || RV.rv.partial)) renderCoach(); }
  finally { work.busy = false; }
}
// show reviewed moves as they arrive (at most twice a second), without touching the board or anything being clicked
let liveTimer = null, liveAt = 0;
function livePartial() {
  if (liveTimer) return;
  liveTimer = setTimeout(() => { liveTimer = null; liveAt = performance.now(); refreshPartial(); }, Math.max(0, 500 - (performance.now() - liveAt)));
}
function refreshPartial() {
  const g = RV.g; if (!g || (RV.rv && !RV.rv.partial)) return;
  const old = RV.rv, rv = partialReview(g); if (!rv || (old && rv.len === old.len)) return;
  RV.rv = rv;
  const was = old ? old.done : 0;
  for (let i = was; i < rv.done; i++) { const b = $(`#rvMoves button[data-p="${i + 1}"]`); if (b) { b.classList.remove('pend'); b.insertAdjacentHTML('afterbegin', icon(rv.P[i])); } }
  if (!old) buildMoves();
  buildSummary();
  if (RV.mode === 'review' && (!old || RV.cur === 0 || RV.cur - 1 >= was || RV.cur >= old.len - 1)) decorate(posAt(RV.cur));
  else drawGraph();
}
function finishAnalysis(g) {
  L.store.set('lt-an-' + g.id, work.partial[g.id]);
  try { localStorage.removeItem('lt-anp-' + g.id); } catch (e) {}
  delete work.partial[g.id];
  work.list = work.list.filter(x => x.id !== g.id);
  if (work.focus === g.id) work.focus = null;
  cache.delete(g.id);
  if (RV.g && RV.g.id === g.id) { RV.rv = review(RV.g); renderHead(); buildMoves(); buildSummary(); if (RV.mode === 'review') decorate(posAt(RV.cur)); else render(); }
  else review(g);
  saveSums(); L.renderTable(); drawAcc(); analysed();
}
function queueMissing() { if (anLoaded) L.games.slice().reverse().forEach(g => wantAnalysis(g, false)); }

/* ---------- your own badge colours ---------- */
function buildColours() {
  const el = $('#rvCols');
  el.innerHTML = [...ORDER, 'forced'].map(k => `<label><input type="color" value="${CLS[k].col}" data-k="${k}" aria-label="${CLS[k].name} colour"><span><b style="color:${CLS[k].col}">${CLS[k].sym}</b> ${CLS[k].name}</span></label>`).join('') + '<button type="button" class="btn ghost" id="colReset">Reset to default colours</button>';
  el.querySelectorAll('input').forEach(inp => inp.addEventListener('input', () => {
    const saved = L.store.get('lt-colours', {}); saved[inp.dataset.k] = inp.value; L.store.set('lt-colours', saved);
    applyCols(); inp.nextElementSibling.querySelector('b').style.color = inp.value; refreshBadges();
  }));
  $('#colReset').addEventListener('click', () => { L.store.set('lt-colours', {}); applyCols(); buildColours(); refreshBadges(); });
}
function refreshBadges() { if (!RV.g) return; buildMoves(); buildSummary(); render(); }
buildColours();

/* ---------- open a game ---------- */
function fillSelect() {
  const gs = L.games.slice().reverse();
  $('#rvSelect').innerHTML = gs.map(g => `<option value="${esc(g.id)}">${esc(L.when(g.t))} · ${g.r} vs ${esc(g.on)} · ${g.c === 'w' ? 'White' : 'Black'}</option>`).join('');
  if (RV.g) $('#rvSelect').value = RV.g.id;
}
function open(g) {
  RV.g = g; RV.rv = review(g) || partialReview(g); RV.mode = 'review'; RV.flip = false;
  RV.cur = REVIEW.pendingPly != null ? Math.min(REVIEW.pendingPly, g.san.length) : 0; REVIEW.pendingPly = null;
  $('#rvSelect').value = g.id;
  renderHead(); buildMoves(); buildSummary(); render();
  if ((!RV.rv || RV.rv.partial) && anLoaded) wantAnalysis(g, true);
}
function stepGame(dir) { const gs = L.games.slice().reverse(); const i = gs.findIndex(x => RV.g && x.id === RV.g.id); const g = gs[i + dir]; if (g) location.hash = '#game-' + g.id; }
$('#rvSelect').addEventListener('change', e => { location.hash = '#game-' + e.target.value; });
$('#rvPrevG').addEventListener('click', () => stepGame(1));
$('#rvNextG').addEventListener('click', () => stepGame(-1));
document.querySelectorAll('[data-nav]').forEach(b => b.addEventListener('click', () => {
  if (RV.mode === 'explore' && b.dataset.nav === 'prev') return exUndo();
  if (RV.mode === 'line') { const ln = RV.ln; return b.dataset.nav === 'prev' ? stepLine(-1) : b.dataset.nav === 'next' ? stepLine(1) : stepLine(b.dataset.nav === 'first' ? -99 : 99); }
  const n = RV.g ? RV.g.san.length : 0;
  go({ first: 0, prev: RV.cur - 1, next: RV.cur + 1, last: n }[b.dataset.nav]);
}));
$('#rvFlip').addEventListener('click', () => { RV.flip = !RV.flip; render(); });
$('#rvBest').addEventListener('click', () => { RV.showBest = !RV.showBest; $('#rvBest').setAttribute('aria-pressed', String(RV.showBest)); render(); });
document.addEventListener('keydown', e => {
  if ($('#review').hidden || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || !RV.g || RV.mode === 'retry') return;
  if (RV.mode === 'line') { if (e.key === 'ArrowLeft') { stepLine(-1); e.preventDefault(); } if (e.key === 'ArrowRight') { stepLine(1); e.preventDefault(); } return; }
  if (e.key === 'ArrowLeft') { if (RV.mode === 'explore') exUndo(); else go(RV.cur - 1); e.preventDefault(); }
  if (e.key === 'ArrowRight' && RV.mode === 'review') { go(RV.cur + 1); e.preventDefault(); }
});

/* ---------- accuracy over time (Progress view) ---------- */
const asvg = $('#asvg');
function drawAcc() {
  const W = asvg.clientWidth, H = asvg.clientHeight;
  const d = L.games.map(g => ({ g, r: sumOf(g) })).filter(x => x.r);
  const tiles = $('#atiles');
  if (d.length < 2) { asvg.innerHTML = ''; tiles.innerHTML = ''; return; }
  const acc = d.map(x => x.r.acc[x.g.c]), roll = acc.map((_, i) => { const s = acc.slice(Math.max(0, i - 9), i + 1); return s.reduce((a, b) => a + b, 0) / s.length; });
  const half = Math.floor(d.length / 2), avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  const early = d.slice(0, half), late = d.slice(half);
  const aE = avg(early.map(x => x.r.acc[x.g.c])), aL = avg(late.map(x => x.r.acc[x.g.c]));
  const bl = xs => avg(xs.map(x => x.r.counts[x.g.c].blunder));
  const res = d.filter(x => x.g.r === 'L' && x.g.h === 'resigned'), live = res.filter(x => (x.g.c === 'w' ? x.r.lw : 100 - x.r.lw) >= 20);
  const best = d.reduce((a, b) => b.r.acc[b.g.c] > a.r.acc[a.g.c] ? b : a);
  $('#atitle').textContent = `Accuracy ${aL >= aE ? 'up' : 'down'}: ${aL.toFixed(1)} in your last ${late.length} games, from ${aE.toFixed(1)}`;
  tiles.innerHTML = [
    [`${aE.toFixed(1)} → ${aL.toFixed(1)}`, `average accuracy, first ${early.length} games vs last ${late.length}`],
    [`${bl(early).toFixed(1)} → ${bl(late).toFixed(1)}`, 'blunders per game, same split'],
    [`${live.length} of ${res.length}`, 'resignations where the engine still gave you 20%+'],
    [`${best.r.acc[best.g.c].toFixed(1)}`, `best game: vs ${best.g.on}, ${L.day(best.g.t)}`]
  ].map(([b, t], i) => `<div class="tile${i === 2 && live.length ? ' hot' : ''}"><b>${esc(b)}</b><span>${esc(t)}</span></div>`).join('');
  if (!W) return;
  const m = { l: 40, r: 14, t: 14, b: 28 }, x = i => m.l + (W - m.l - m.r) * i / (d.length - 1), y = v => m.t + (H - m.t - m.b) * (1 - v / 100);
  let s = '';
  for (let v = 0; v <= 100; v += 25) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  const nt = W < 520 ? 3 : 6;
  for (let k = 0; k < nt; k++) { const i = Math.round(k * (d.length - 1) / (nt - 1)); s += `<text x="${x(i)}" y="${H - 8}" text-anchor="${k === 0 ? 'start' : k === nt - 1 ? 'end' : 'middle'}">${esc(new Date(d[i].g.t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }))}</text>`; }
  s += d.map((p, i) => `<a href="#game-${esc(p.g.id)}"><circle cx="${x(i)}" cy="${y(acc[i])}" r="4" fill="${p.g.r === 'W' ? 'var(--good)' : p.g.r === 'L' ? 'var(--bad)' : 'var(--mute)'}"><title>${esc(L.when(p.g.t))} vs ${esc(p.g.on)}: ${acc[i].toFixed(1)}</title></circle></a>`).join('');
  s += `<path d="${roll.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('')}" fill="none" stroke="var(--felt2)" stroke-width="3"/>`;
  asvg.innerHTML = s;
}
const aRO = new ResizeObserver(drawAcc); aRO.observe(asvg);
function warm() {
  const gs = L.games.slice().reverse().filter(g => anOf(g) && !sumOf(g)); let i = 0;
  L.renderTable(); drawAcc();
  const step = () => {
    const t0 = performance.now();
    while (i < gs.length && performance.now() - t0 < 30) review(gs[i++]);
    L.renderTable();
    if (i < gs.length) setTimeout(step, 0); else { saveSums(); drawAcc(); if (RV.g && !RV.rv) open(RV.g); }
  };
  if (gs.length) setTimeout(step, 0); else if (RV.g && !RV.rv) open(RV.g);
}

/* ---------- views ---------- */
const VIEWS = ['review', 'puzzles', 'openings', 'progress', 'games'];
function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  const gid = h.startsWith('game-') ? h.slice(5) : null, v = gid ? 'review' : VIEWS.includes(h) ? h : 'review';
  document.querySelectorAll('.view').forEach(el => { el.hidden = el.id !== v; });
  document.querySelectorAll('nav.jump a').forEach(a => a.setAttribute('aria-current', a.getAttribute('href') === '#' + v ? 'page' : 'false'));
  if (v === 'review') {
    const same = RV.g && L.games.find(x => x.id === RV.g.id);
    const g = (gid && L.games.find(x => x.id === gid)) || same || L.games[L.games.length - 1];
    if (g && same && g.id === RV.g.id) RV.g = g;
    if (g && (!RV.g || RV.g.id !== g.id)) open(g); else requestAnimationFrame(() => { if (rvEl.clientWidth) { cg2.redrawAll(); render(); } });
    if (gid) window.scrollTo({ top: 0 });
  }
  if (v === 'openings') requestAnimationFrame(() => L.cgRedraw());
  if (v === 'puzzles' && window.PUZZLES) window.PUZZLES.enter();
}
window.addEventListener('hashchange', route);

window.REVIEW = {
  pendingPly: null,
  summary(g) { const s = sumOf(g); return s ? { acc: s.acc, mine: s.counts[g.c] } : null; },
  refresh() { fillSelect(); warm(); route(); queueMissing(); },
  get loaded() { return anLoaded; },
  openAt(id, ply) { REVIEW.pendingPly = ply; if (RV.g && RV.g.id === id) RV.g = null; location.hash = '#game-' + id; },
  kit: { anOf, Engine, winFor, mateFor, fmt, toRec, terminalRec, playUci, line, lineText, moveNo, CLS }
};
const analysed = () => window.dispatchEvent(new Event('lt-analysis'));
fillSelect(); route();
const afterLoad = () => { anLoaded = true; cache.clear(); warm(); if (RV.g) { const cur = RV.cur; REVIEW.pendingPly = cur; open(RV.g); } queueMissing(); analysed(); };
fetch('analysis.json?v=' + encodeURIComponent(window.GAMES_UPDATED || '')).then(r => r.json()).then(d => { AN = d; afterLoad(); }).catch(afterLoad);
}
