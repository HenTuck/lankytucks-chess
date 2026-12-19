{
/* ---------- Puzzles from your own games, with spaced repetition ----------
   Every position where you blundered, made a mistake or missed a win becomes a puzzle, as long as
   the position wasn't already lost and there was something clear to find (one standout move, or a
   winning position to keep). Get it right first time, with no hint, and it comes back in 3 days,
   then 7, 16, 35 and 80. Miss it, take a hint or ask for the answer and it comes back tomorrow.
   Progress is saved in this browser. */
const L = window.LT, K = window.REVIEW.kit;
const $ = s => document.querySelector(s), esc = L.esc;
const NEW_PER_DAY = 10, GAPS = [3, 7, 16, 35, 80], TOL = 5, LEARNED = 3;
const today = () => { const d = new Date(); return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000); };
const ST = L.store.get('lt-pz', {});
let DAY = L.store.get('lt-pz-day', null);
function day() { if (!DAY || DAY.d !== today()) DAY = { d: today(), ok: 0, bad: 0, nw: 0, extra: 0 }; return DAY; }
const save = () => { L.store.set('lt-pz', ST); L.store.set('lt-pz-day', day()); };

function candidates() {
  const out = [];
  for (const g of L.games) {
    const R = K.anOf(g); if (!R || R.length < g.san.length + 1) continue;
    let prevLoss = 0;
    for (let i = 0; i < g.san.length; i++) {
      const c = i % 2 ? 'b' : 'w', r = R[i] || [];
      const wb = K.winFor(r[0], c), wa = K.winFor((R[i + 1] || [])[0], c), loss = Math.max(0, wb - wa);
      if (c === g.c && loss >= 10 && wb >= 30 && r[1]) {
        const w2 = r[2] != null ? K.winFor(r[2], c) : null;
        if (w2 == null || wb - w2 >= 10 || wb >= 70) {
          const mate = K.mateFor(r[0], c) || 0;
          out.push({ id: g.id + ':' + i, g, i, R, wb, wa, loss, mate: mate > 0 ? mate : 0, kind: mate > 0 ? 'mate' : prevLoss >= 10 ? 'punish' : 'best' });
        }
      }
      prevLoss = loss;
    }
  }
  return out;
}
function deck() {
  const all = candidates(), t = today(), d = day();
  const due = all.filter(p => ST[p.id] && !ST[p.id].skip && ST[p.id].due <= t).sort((a, b) => ST[a.id].due - ST[b.id].due || b.g.t - a.g.t);
  const fresh = all.filter(p => !ST[p.id]).sort((a, b) => b.g.t - a.g.t || a.i - b.i);
  const left = Math.max(0, NEW_PER_DAY + d.extra - d.nw);
  const learned = all.filter(p => ST[p.id] && !ST[p.id].skip && ST[p.id].b >= LEARNED).length;
  const later = all.map(p => ST[p.id]).filter(s => s && !s.skip && s.due > t).map(s => s.due);
  return { all, due, fresh, learned, list: due.concat(fresh.slice(0, left)), nextDue: later.length ? Math.min(...later) : null };
}

/* ---------- board ---------- */
const el = $('#pzboard');
const cg = Chessground(el, {
  coordinates: true, animation: { duration: 220 }, highlight: { lastMove: true, check: true },
  movable: { free: false, color: undefined, showDests: true, events: { after: (o, d) => onMove(o, d) } },
  premovable: { enabled: false }, draggable: { showGhost: true }, drawable: { enabled: true, visible: true }
});
new ResizeObserver(() => { if (el.clientWidth) cg.redrawAll(); }).observe(el);
const dests = ch => { const m = new Map(); for (const mv of ch.moves({ verbose: true })) { if (!m.has(mv.from)) m.set(mv.from, []); m.get(mv.from).push(mv.to); } return m; };
const side = c => c === 'w' ? 'white' : 'black';
const flash = cls => { el.classList.remove('flash-good', 'flash-bad'); void el.offsetWidth; el.classList.add(cls); setTimeout(() => el.classList.remove(cls), 700); };

let PZ = null, token = 0;
function acts(list) {
  const box = $('#pzActs'); box.innerHTML = '';
  for (const [label, fn, ghost] of list) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn' + (ghost ? ' ghost' : ''); b.textContent = label; b.addEventListener('click', fn); box.appendChild(b); }
}
const dateOf = t => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const inDays = n => n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`;

function stats(D) {
  const d = day();
  $('#pzStats').innerHTML = [[D.list.length, 'left today'], [D.due.length, 'due for review'], [D.fresh.length, 'not seen yet'], [D.learned, 'learned']]
    .map(([n, t]) => `<div><b>${n}</b><span>${t}</span></div>`).join('');
  $('#pzNote').textContent = (d.ok + d.bad ? `Today: ${d.ok} right first time, ${d.bad} missed. ` : '') + `${D.all.length} puzzles from ${new Set(D.all.map(p => p.g.id)).size} games. Progress is saved in this browser.`;
  navCount(D.list.length);
}
function navCount(n) {
  const a = document.querySelector('nav.jump a[href="#puzzles"]'); if (!a) return;
  a.innerHTML = 'Puzzles' + (n ? ` <span class="cnt">${n}</span>` : '');
}

function next() {
  stopLine();
  const D = deck(); stats(D);
  const p = D.list[0];
  if (!p) return empty(D);
  show(p, D);
}
function empty(D) {
  PZ = null; cg.set({ movable: { color: undefined, dests: new Map() } }); cg.setAutoShapes([]);
  const d = day();
  const when = D.nextDue != null ? ` Your next review is due ${inDays(D.nextDue - today())}.` : '';
  if (!D.all.length) { $('#pzSay').innerHTML = `<p>${window.REVIEW.loaded ? 'No puzzles yet: they appear once your games have been analysed.' : 'Loading the analysis…'}</p>`; acts([]); return; }
  $('#pzSay').innerHTML = `<p class="cls">That's today's set done.</p><p>${d.ok} right first time, ${d.bad} missed.${when}</p>`;
  acts(D.fresh.length ? [[`Do ${Math.min(NEW_PER_DAY, D.fresh.length)} more`, () => { day().extra += NEW_PER_DAY; save(); next(); }]] : []);
}

function show(p, D) {
  const g = p.g, ch = new Chess();
  for (let j = 0; j < p.i; j++) ch.move(g.san[j]);
  const fen = ch.fen(), hist = ch.history({ verbose: true }), last = hist[hist.length - 1];
  let prevFen = null; if (last) { const b = new Chess(fen); b.undo(); prevFen = b.fen(); }
  const gm = new Chess(fen).move(g.san[p.i]);
  const rec = p.R[p.i];
  if (!gm || gm.from + gm.to + (gm.promotion || '') === rec[1]) { ST[p.id] = { skip: 1 }; save(); return next(); }
  const t = ++token;
  PZ = { p, fen, ch, rec, game: gm, failed: false, hint: false, done: false, checking: false, isNew: !ST[p.id] };
  const title = p.kind === 'mate' ? `Find mate in ${p.mate}` : p.kind === 'punish' ? 'Your opponent just slipped. Punish it.' : 'Find the best move';
  const seen = ST[p.id] && ST[p.id].n ? `Review · seen ${ST[p.id].n} time${ST[p.id].n > 1 ? 's' : ''}` : 'New';
  $('#pzSay').innerHTML = `<p class="cls"><i style="background:${g.c === 'w' ? '#f1ecdf;color:#1d3b32' : '#111'}">${g.c === 'w' ? 'W' : 'B'}</i>${esc(title)}</p>`
    + `<p>${g.c === 'w' ? 'White' : 'Black'} to play. From your game vs ${esc(g.on)} on ${esc(dateOf(g.t))}, move ${Math.floor(p.i / 2) + 1}.</p><p class="ev">${esc(seen)}</p>`;
  acts([['Hint', hint, true], ['Show the answer', () => reveal(), true]]);
  cg.setAutoShapes([]);
  const live = () => cg.set({ fen, orientation: side(g.c), turnColor: side(ch.turn()), lastMove: last ? [last.from, last.to] : undefined, check: ch.in_check(), movable: { color: side(g.c), dests: dests(ch) } });
  if (prevFen) {
    cg.set({ fen: prevFen, orientation: side(g.c), lastMove: undefined, check: false, movable: { color: undefined, dests: new Map() } });
    setTimeout(() => { if (t === token) live(); }, 550);
  } else live();
}
function resetBoard() {
  if (!PZ || PZ.done) return;
  const { fen, ch } = PZ, h = ch.history({ verbose: true }), last = h[h.length - 1];
  cg.set({ fen, turnColor: side(ch.turn()), lastMove: last ? [last.from, last.to] : undefined, check: ch.in_check(), movable: { color: side(PZ.p.g.c), dests: dests(ch) } });
  if (PZ.hint) showHint();
}
function showHint() { const m = K.playUci(new Chess(PZ.fen), PZ.rec[1]); if (m) cg.setAutoShapes([{ orig: m.from, brush: 'green' }]); }
function hint() { if (!PZ || PZ.done) return; PZ.hint = true; showHint(); say('The highlighted piece is the one to move.', 'tip'); }
function say(text, kind) {
  $('#pzSay').querySelectorAll('.msg').forEach(x => x.remove());
  $('#pzSay').insertAdjacentHTML('beforeend', `<p class="msg ${kind}">${esc(text)}</p>`);
}

async function onMove(o, d) {
  if (!PZ || PZ.done || PZ.checking) return;
  const { p, rec } = PZ, c = new Chess(PZ.fen), mv = c.move({ from: o, to: d, promotion: 'q' });
  if (!mv) return resetBoard();
  const uci = mv.from + mv.to + (mv.promotion || '');
  if (uci === rec[1]) return solved(mv, false, rec[0]);
  if (uci === rec[3] && rec[2] != null && p.wb - K.winFor(rec[2], p.g.c) <= TOL) return solved(mv, true, rec[2]);
  if (L.norm(mv.san) === L.norm(PZ.game.san)) return wrong(mv, `That's what you played in the game (${K.fmt(p.R[p.i + 1][0])}).`);
  const t = token; PZ.checking = true; say('Checking that move…', 'tip');
  try {
    const s = c.game_over() ? K.terminalRec(c)[0] : K.toRec(await K.Engine.analyse(c.fen(), { depth: 12 }))[0];
    if (t !== token) return;
    PZ.checking = false;
    if (p.wb - K.winFor(s, p.g.c) <= TOL) return solved(mv, true, s);
    wrong(mv, `${mv.san} isn't it: the engine has it at ${K.fmt(s)}.`);
  } catch (e) { if (t !== token) return; PZ.checking = false; wrong(mv, `${mv.san} isn't the move. Try again.`); }
}
function wrong(mv, why) {
  PZ.failed = true; flash('flash-bad');
  say(why + ' Try again.', 'fail');
  cg.set({ movable: { color: undefined, dests: new Map() } });
  const t = token; setTimeout(() => { if (t === token) resetBoard(); }, 700);
}
function record(ok) {
  const p = PZ.p, s = ST[p.id] && !ST[p.id].skip ? ST[p.id] : { b: 0, n: 0, ok: 0 }, d = day();
  s.n++;
  if (ok) { s.ok++; s.due = today() + GAPS[Math.min(s.b, GAPS.length - 1)]; s.b++; } else { s.b = 0; s.due = today() + 1; }
  ST[p.id] = s; if (ok) d.ok++; else d.bad++; if (PZ.isNew) d.nw++;
  save(); return s;
}
function gameCls(p) { return p.kind === 'punish' && p.wb >= 55 ? 'missed' : p.loss <= 18 ? 'mistake' : 'blunder'; }
function solved(mv, alt, score) { finish(mv, alt ? 'alt' : 'best', score); }
function reveal() { if (!PZ || PZ.done) return; finish(null, 'shown', PZ.rec[0]); }
function finish(mv, how, score) {
  const { p, rec } = PZ; PZ.done = true; PZ.checking = false; token++;
  const ok = how !== 'shown' && !PZ.failed && !PZ.hint, s = record(ok);
  const c = new Chess(PZ.fen), m = mv ? c.move(mv.san) : K.playUci(c, rec[1]);
  cg.set({ fen: c.fen(), lastMove: m ? [m.from, m.to] : undefined, check: c.in_check(), movable: { color: undefined, dests: new Map() } });
  cg.setAutoShapes(how === 'alt' ? arrowOf(PZ.fen, rec[1], 'blue') : []);
  if (how !== 'shown') flash('flash-good');
  const l = K.line(PZ.fen, rec[4], 6), bestSan = l.moves[0] ? l.moves[0].san : '', C = K.CLS, gc = gameCls(p);
  const head = how === 'shown' ? ['→', C.good.col, `The answer was ${bestSan} (${K.fmt(rec[0])})`]
    : how === 'alt' ? ['✓', C.excellent.col, `${mv.san} works too (${K.fmt(score)})`] : ['★', C.best.col, `Yes! ${mv.san} is the best move (${K.fmt(score)})`];
  const back = ok ? `Solved first time: it comes back ${inDays(s.due - today())}.` : `It comes back tomorrow${how === 'shown' ? '' : PZ.hint ? ', because you used the hint' : ', because the first try missed'}.`;
  $('#pzSay').innerHTML = `<p class="cls"><i style="background:${head[1]}">${head[0]}</i>${esc(head[2])}</p>`
    + (how === 'alt' ? `<p>The engine's first choice was ${esc(bestSan)}.</p>` : '')
    + `<p><i class="gcls" style="background:${C[gc].col}">${C[gc].sym}</i>In the game you played ${esc(PZ.game.san)} (${K.fmt(p.R[p.i + 1][0])}), ${gc === 'missed' ? 'missing the chance' : 'a ' + gc}.</p>`
    + (l.moves.length > 1 ? `<p class="line">Best line: ${esc(K.lineText(l.moves, p.i))}</p>` : '')
    + `<p class="ev">${esc(back)}</p>`;
  const list = [['Next puzzle', next]];
  if (l.moves.length > 1) list.push(['Play the line', () => playLine(l.moves), true]);
  list.push(['Open in Review', () => window.REVIEW.openAt(p.g.id, p.i), true]);
  acts(list);
  const D = deck(); stats(D);
}
function arrowOf(fen, uci, brush) { const m = K.playUci(new Chess(fen), uci); return m ? [{ orig: m.from, dest: m.to, brush }] : []; }

let lineTimer = null;
function stopLine() { if (lineTimer) { clearInterval(lineTimer); lineTimer = null; } }
function playLine(moves) {
  if (!PZ) return; stopLine();
  const c = new Chess(PZ.fen); let k = 0;
  cg.set({ fen: PZ.fen, lastMove: undefined, check: c.in_check() }); cg.setAutoShapes([]);
  const mine = PZ.p.g.c;
  lineTimer = setInterval(() => {
    if (k >= moves.length) return stopLine();
    const before = c.fen(), m = c.move(moves[k].san); if (!m) return stopLine();
    cg.set({ fen: c.fen(), lastMove: [m.from, m.to], check: c.in_check() });
    cg.setAutoShapes([{ orig: m.from, dest: m.to, brush: new Chess(before).turn() === mine ? 'green' : 'red' }]);
    k++;
  }, 1100);
}

window.PUZZLES = {
  peek() { return PZ && { fen: PZ.fen, best: PZ.rec[1], second: PZ.rec[3], game: PZ.game.from + PZ.game.to, side: PZ.p.g.c, done: PZ.done }; },
  enter() {
    requestAnimationFrame(() => { if (el.clientWidth) cg.redrawAll(); });
    if (!window.REVIEW.loaded) { $('#pzSay').innerHTML = '<p>Loading the analysis…</p>'; return; }
    if (!PZ) next(); else stats(deck());
  }
};
window.addEventListener('lt-analysis', () => { const D = deck(); navCount(D.list.length); if (!$('#puzzles').hidden && !PZ) next(); });
if (location.hash === '#puzzles') window.PUZZLES.enter();
}
