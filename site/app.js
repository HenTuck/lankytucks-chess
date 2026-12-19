{
const ME = 'lankytucks';
const ERA = 1794598348; // the 357 low on 13 Nov 2026: everything counts from here
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
const norm = s => String(s).replace(/[+#?!]/g, '');
const fenKey = f => f.split(' ').slice(0, 3).join(' ');
const mmss = s => s == null ? '–' : `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
const pct = (a) => a.length ? Math.round(a.reduce((x, g) => x + (g.r === 'W' ? 1 : g.r === 'D' ? .5 : 0), 0) / a.length * 100) : null;
const day = t => new Date(t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const when = t => new Date(t * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const HOW = { checkmated: 'checkmate', resigned: 'resignation', timeout: 'on time', abandoned: 'abandoned', stalemate: 'stalemate', agreed: 'agreement', repetition: 'repetition', insufficient: 'insufficient material', timevsinsufficient: 'time vs insufficient material', '50move': '50-move rule' };

/* ---------- data ---------- */
function parseLine(l) {
  const f = l.split('|');
  const san = f[11] ? f[11].split(' ') : [];
  const spent = f[12] ? f[12].split(',').map(Number) : [];
  const clk = [];
  spent.forEach((s, i) => clk.push((i < 2 ? 600 : clk[i - 2]) - s));
  return { id: f[0], t: +f[1], c: f[2], r: f[3], h: f[4], me: +f[5], op: +f[6], on: f[7], rt: f[8] === '1', acc: f[9] ? f[9].split(',').map(Number) : null, eco: f[10], san, spent, clk, line: l };
}
function apiToLine(g) {
  if (!g || g.rules !== 'chess' || g.time_control !== '600' || !g.pgn) return null;
  const w = (g.white.username || '').toLowerCase() === ME, b = (g.black.username || '').toLowerCase() === ME;
  if (!w && !b) return null;
  const side = w ? 'w' : 'b', mine = w ? g.white : g.black, opp = w ? g.black : g.white;
  const draws = ['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'];
  const r = mine.result === 'win' ? 'W' : draws.includes(mine.result) ? 'D' : 'L';
  const body = g.pgn.split(/\n\n/).slice(1).join(' ');
  const k = [...body.matchAll(/\[%clk (\d+):(\d+):(\d+(?:\.\d+)?)\]/g)].map(m => Math.round(+m[1] * 3600 + +m[2] * 60 + +m[3]));
  const sp = k.map((v, i) => Math.max(0, (i < 2 ? 600 : k[i - 2]) - v));
  const mv = body.replace(/\{[^}]*\}/g, ' ').replace(/\d+\.(\.\.)?/g, ' ').replace(/(1-0|0-1|1\/2-1\/2|\*)\s*$/, '').trim().split(/\s+/).filter(Boolean);
  const eco = (g.pgn.match(/\[ECOUrl "[^"]*\/openings\/([^"]+)"\]/) || [])[1] || '';
  const acc = g.accuracies ? [g.accuracies[w ? 'white' : 'black'], g.accuracies[w ? 'black' : 'white']].map(x => (+x).toFixed(1)).join(',') : '';
  const clean = s => String(s).replace(/[|\n]/g, '');
  return [String(g.url).split('/').pop(), g.end_time, side, r, r === 'W' ? opp.result : mine.result, mine.rating, opp.rating, clean(opp.username), g.rated ? 1 : 0, acc, clean(eco), mv.join(' '), sp.join(',')].join('|');
}
let GAMES = [];
function loadGames() {
  const seen = new Map();
  const built = new Set((window.GAMES_RAW || []).map(l => l.split('|')[0])), imp = store.get('lt-imported', []);
  if (imp.some(l => built.has(l.split('|')[0]))) store.set('lt-imported', imp.filter(l => !built.has(l.split('|')[0])));
  for (const l of [...(window.GAMES_RAW || []), ...store.get('lt-imported', [])]) { const g = parseLine(l); if (g.id && !seen.has(g.id)) seen.set(g.id, g); }
  GAMES = [...seen.values()].filter(g => g.t >= ERA).sort((a, b) => a.t - b.t);
  GAMES.forEach(g => g.chk = checkGame(g));
}
function opening(eco) {
  if (!eco) return '–';
  const out = [];
  for (const p of eco.split('-')) { if (/^\d/.test(p)) break; out.push(p); }
  return out.join(' ').replace(/\b(Queens|Kings|Alekhines|Petrovs|Bishops|Owens|Morphys)\b/g, m => m.slice(0, -1) + "'s");
}

/* ---------- repertoire book ---------- */
function buildBook(side) {
  const mine = {}, opp = {};
  for (const line of REP[side].lines) {
    const ch = new Chess(); let last = null;
    for (const t of line.match(/\{[^}]*\}|[^\s{}]+/g)) {
      if (t[0] === '{') { if (last) last.notes[norm(last.san)] = t.slice(1, -1); continue; }
      const c = t.split('|'), k = fenKey(ch.fen());
      if (ch.turn() === side) {
        const e = mine[k] || (mine[k] = { main: c[0], ok: new Set(), notes: {} });
        c.forEach(x => e.ok.add(norm(x))); last = { notes: e.notes, san: c[0] };
      } else {
        const e = opp[k] || (opp[k] = { replies: [], notes: {} });
        if (!e.replies.includes(c[0])) e.replies.push(c[0]); last = { notes: e.notes, san: c[0] };
      }
      if (!ch.move(c[0])) { console.warn('Bad repertoire move', t, 'in', line); break; }
    }
  }
  return { mine, opp };
}
const BOOK = { w: buildBook('w'), b: buildBook('b') };
function checkGame(g) {
  const B = BOOK[g.c], ch = new Chess();
  let depth = 0, lastMine = null;
  for (let i = 0; i < g.san.length; i++) {
    const k = fenKey(ch.fen());
    if (ch.turn() === g.c) {
      const e = B.mine[k];
      if (!e) return { status: i < 2 ? 'none' : (lastMine && B.opp[lastMine] ? 'opp' : 'end'), ply: i, depth };
      if (!e.ok.has(norm(g.san[i]))) return { status: 'dev', ply: i, played: g.san[i], main: e.main, depth };
      depth++; lastMine = null;
    } else lastMine = k;
    if (!ch.move(g.san[i])) return { status: 'end', ply: i, depth };
  }
  return { status: 'end', ply: g.san.length, depth };
}
const moveNo = ply => `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'}`;
const moveN = ply => `move ${Math.floor(ply / 2) + 1}`;

/* ---------- board ---------- */
const boardEl = $('#board');
const cg = Chessground(boardEl, {
  coordinates: true, animation: { duration: 180 }, highlight: { lastMove: true, check: true },
  movable: { free: false, showDests: true, events: { after: (o, d) => onUserMove(o, d) } },
  premovable: { enabled: false }, draggable: { showGhost: true }, drawable: { enabled: true, visible: true }
});
const boardRO = new ResizeObserver(() => { if (boardEl.clientWidth) cg.redrawAll(); }); boardRO.observe(boardEl);
const col = c => c === 'w' ? 'white' : 'black';
function destsOf(ch) { const m = new Map(); for (const mv of ch.moves({ verbose: true })) { if (!m.has(mv.from)) m.set(mv.from, []); m.get(mv.from).push(mv.to); } return m; }
function lastOf(ch) { const h = ch.history({ verbose: true }); const m = h[h.length - 1]; return m ? [m.from, m.to] : undefined; }
function show(ch, orient, movable) {
  cg.set({ fen: ch.fen(), orientation: col(orient), turnColor: col(ch.turn()), lastMove: lastOf(ch), check: ch.in_check(),
    movable: { color: movable ? col(ch.turn()) : undefined, dests: movable ? destsOf(ch) : new Map() } });
  cg.setAutoShapes([]);
}
function flash(cls) { boardEl.classList.remove('flash-good', 'flash-bad'); void boardEl.offsetWidth; boardEl.classList.add(cls); setTimeout(() => boardEl.classList.remove(cls), 900); }
function arrowFor(ch, san) { const m = ch.moves({ verbose: true }).find(x => norm(x.san) === norm(san)); return m ? [{ orig: m.from, dest: m.to, brush: 'green' }] : []; }

/* ---------- coach panel ---------- */
const say = (html) => { $('#say').innerHTML = html; };
const note = (txt) => { $('#note').innerHTML = txt ? `<p class="note">${esc(txt)}</p>` : ''; };
function actions(list) {
  const el = $('#actions'); el.innerHTML = '';
  for (const [label, fn, ghost] of list) { const b = document.createElement('button'); b.type = 'button'; b.className = 'btn' + (ghost ? ' ghost' : ''); b.textContent = label; b.addEventListener('click', fn); el.appendChild(b); }
}
let S = { mode: 'fix' };
let fixed = new Set(store.get('lt-fixed', []));

function setMode(m) {
  S = { mode: m };
  document.querySelectorAll('.modes button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === m)));
  $('#moves').hidden = m !== 'replay';
  $('#queue').hidden = m !== 'fix';
  note('');
  if (m === 'fix') renderQueue(true);
  if (m === 'practice') startPractice(store.get('lt-pside', 'w'));
  if (m === 'replay') { const g = GAMES[GAMES.length - 1]; if (g) startReplay(g); }
}
document.querySelectorAll('.modes button').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));

/* fix mode */
function fixList() { return GAMES.filter(g => g.chk.status === 'dev' && g.chk.ply >= 2).slice(-30).reverse(); }
function renderQueue(autoPick) {
  const list = fixList(), q = $('#queue');
  q.innerHTML = list.map(g => `<li><button type="button" data-id="${esc(g.id)}" aria-current="${S.game && S.game.id === g.id}"><span class="dot ${g.c}" aria-label="${g.c === 'w' ? 'White' : 'Black'}"></span><span>${esc(moveN(g.chk.ply)[0].toUpperCase() + moveN(g.chk.ply).slice(1))}: you played <b class="mono">${esc(g.chk.played)}</b> · vs ${esc(g.on)}</span>${fixed.has(g.id) ? '<span class="done">Fixed</span>' : `<span class="pill ${g.r}">${g.r}</span>`}<small>${esc(when(g.t))} · ${esc(opening(g.eco))}</small></button></li>`).join('')
    || '<li class="mute">No opening slips in your recent games. Try Practice.</li>';
  const firstMove = GAMES.slice(-30).filter(g => g.chk.status === 'dev' && g.chk.ply < 2);
  if (firstMove.length) q.insertAdjacentHTML('beforeend', `<li class="mute" style="font-size:14px;padding:4px 2px">Plus ${firstMove.length} recent game${firstMove.length === 1 ? '' : 's'} where you didn't start with the plan at all (${[...new Set(firstMove.map(g => (g.c === 'w' ? '1.' : '1…') + g.chk.played))].map(esc).join(', ')}). The plan is 1.d4 as White and 1…d5 as Black.</li>`);
  q.querySelectorAll('button').forEach(b => b.addEventListener('click', () => startFix(GAMES.find(g => g.id === b.dataset.id))));
  if (autoPick) { const g = list.find(x => !fixed.has(x.id)) || list[0]; if (g) startFix(g); else setMode('practice'); }
}
function startFix(g) {
  const ch = new Chess(); for (let i = 0; i < g.chk.ply; i++) ch.move(g.san[i]);
  S = { mode: 'fix', game: g, ch, side: g.c, tries: 0 };
  show(ch, g.c, true); note('');
  say(`${g.c === 'w' ? 'White' : 'Black'} vs ${esc(g.on)}, ${esc(day(g.t))}. On ${esc(moveN(g.chk.ply))} you played <b class="mono">${esc(g.chk.played)}</b> here. What does your plan play?`);
  actions([['Hint', () => hint(), true], ['Next game', () => nextFix(), true], ['Review this game', () => { if (window.REVIEW) REVIEW.pendingPly = g.chk.ply + 1; location.hash = '#game-' + g.id; }, true]]);
  renderQueueCurrent();
}
function renderQueueCurrent() { document.querySelectorAll('#queue button').forEach(b => b.setAttribute('aria-current', String(!!(S.game && b.dataset.id === S.game.id)))); }
function nextFix() { const list = fixList(); const i = list.findIndex(g => S.game && g.id === S.game.id); const rest = [...list.slice(i + 1), ...list.slice(0, i + 1)]; const g = rest.find(x => !fixed.has(x.id)) || rest[0]; if (g) startFix(g); }
function hint() {
  const e = BOOK[S.side].mine[fenKey(S.ch.fen())]; if (!e) return;
  S.tries = Math.max(S.tries, 2);
  cg.setAutoShapes(arrowFor(S.ch, e.main));
  say(`The plan move is <b class="mono">${esc(e.main)}</b>. Play it on the board.`);
}

/* shared drill logic: called after a legal move on the board in fix/practice */
function judge(mv) {
  const k = fenKey(S.ch.fen()), e = BOOK[S.side].mine[k];
  if (e && e.ok.has(norm(mv.san))) {
    S.ch.move(mv.san); flash('flash-good'); S.tries = 0;
    const alt = norm(mv.san) !== norm(e.main);
    note(e.notes[norm(mv.san)] || e.notes[norm(e.main)] || '');
    return { ok: true, msg: alt ? `<b class="mono">${esc(mv.san)}</b> is fine too. The main plan move is <b class="mono">${esc(e.main)}</b>.` : `Yes: <b class="mono">${esc(mv.san)}</b>.` };
  }
  flash('flash-bad'); S.tries++;
  show(S.ch, S.side, true);
  if (S.tries >= 3 && e) cg.setAutoShapes(arrowFor(S.ch, e.main));
  const same = S.mode === 'fix' && S.game && S.ch.history().length === S.game.chk.ply && norm(mv.san) === norm(S.game.chk.played);
  return { ok: false, msg: S.tries >= 3 && e ? `Not quite. Follow the arrow: <b class="mono">${esc(e.main)}</b>.` : same ? `<b class="mono">${esc(mv.san)}</b> is what you played in the game. Your plan does something else here. Try again.` : `<b class="mono">${esc(mv.san)}</b> isn't the plan here. Try again${S.tries >= 2 ? ', or tap Hint' : ''}.` };
}
function oppReply(done) {
  const e = BOOK[S.side].opp[fenKey(S.ch.fen())];
  if (!e || !e.replies.length) return done(null);
  const san = S.mode === 'practice' ? e.replies[Math.floor(Math.random() * e.replies.length)] : e.replies[0];
  setTimeout(() => {
    const m = S.ch.move(san); if (!m) return done(null);
    show(S.ch, S.side, !!BOOK[S.side].mine[fenKey(S.ch.fen())]);
    done(san, e.notes[norm(san)] || '');
  }, 520);
}
function onUserMove(o, d) {
  if (S.mode !== 'fix' && S.mode !== 'practice') return;
  const probe = new Chess(S.ch.fen());
  const mv = probe.move({ from: o, to: d, promotion: 'q' });
  if (!mv) { show(S.ch, S.side, true); return; }
  const res = judge(mv);
  if (!res.ok) { say(res.msg); return; }
  show(S.ch, S.side, false);
  say(res.msg + ' Keep going…');
  oppReply((san, n) => {
    if (!san || !BOOK[S.side].mine[fenKey(S.ch.fen())]) return finishLine(san);
    if (n) note(n);
    say(`${res.msg} He replies <b class="mono">${esc(san)}</b>. Your move.`);
  });
}
function finishLine(lastSan) {
  show(S.ch, S.side, false);
  if (S.mode === 'fix') {
    fixed.add(S.game.id); store.set('lt-fixed', [...fixed]);
    say(`${lastSan ? `He played <b class="mono">${esc(lastSan)}</b>. ` : ''}That's the end of the plan for this line. Game fixed.`);
    actions([['Next game', () => nextFix()], ['Try it again', () => startFix(S.game), true]]);
    renderQueue(false); renderQueueCurrent();
  } else {
    S.streak = (S.streak || 0) + 1;
    say(`${lastSan ? `He played <b class="mono">${esc(lastSan)}</b>. ` : ''}Line complete. That's ${S.streak} in a row.`);
    actions([['Next line', () => startPractice(S.side, S.streak)], ['Switch colour', () => startPractice(S.side === 'w' ? 'b' : 'w'), true]]);
  }
}

/* practice mode */
function startPractice(side, streak) {
  store.set('lt-pside', side);
  S = { mode: 'practice', side, ch: new Chess(), tries: 0, streak: streak || 0 };
  note(REP[side].idea);
  say(`Practice as ${side === 'w' ? 'White: the ' : 'Black: your '}${esc(REP[side].name)}. Play your plan; the opponent picks random book replies.`);
  actions([['Hint', () => hint(), true], ['Switch colour', () => startPractice(side === 'w' ? 'b' : 'w'), true], ['Restart', () => startPractice(side, S.streak), true]]);
  show(S.ch, side, side === 'w');
  if (side === 'b') oppReply((san, n) => { say(`He opens <b class="mono">${esc(san)}</b>. Your move.`); if (n) note(n); });
}

/* replay mode */
function startReplay(g) {
  S = { mode: 'replay', game: g, i: g.san.length };
  document.querySelectorAll('.modes button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === 'replay')));
  $('#moves').hidden = false; $('#queue').hidden = true;
  $('#moves').innerHTML = g.san.map((m, i) => `${i % 2 ? '' : `<b class="mute">${i / 2 + 1}.</b> `}<span data-i="${i + 1}" title="${esc(mmss(g.clk[i]))} left, ${g.spent[i] ?? '?'}s">${esc(m)}${g.chk.status === 'dev' && g.chk.ply === i ? ' ⚠' : ''}</span> `).join('');
  $('#moves').querySelectorAll('span').forEach(s => s.addEventListener('click', () => replayTo(+s.dataset.i)));
  actions([['⏮', () => replayTo(0), true], ['◀', () => replayTo(S.i - 1), true], ['▶', () => replayTo(S.i + 1), true], ['⏭', () => replayTo(g.san.length), true]]);
  document.querySelectorAll('#actions button').forEach((b, i) => b.setAttribute('aria-label', ['First move', 'Previous move', 'Next move', 'Last move'][i]));
  replayTo(Math.min(g.san.length, g.chk.status === 'dev' ? g.chk.ply : g.san.length));
}
function replayTo(i) {
  const g = S.game; if (!g) return;
  i = Math.max(0, Math.min(g.san.length, i)); S.i = i;
  const ch = new Chess(); for (let j = 0; j < i; j++) ch.move(g.san[j]);
  show(ch, g.c, false);
  const res = g.r === 'W' ? 'won' : g.r === 'L' ? 'lost' : 'drew';
  let txt = `${g.c === 'w' ? 'White' : 'Black'} vs ${esc(g.on)} (${g.op}), ${esc(when(g.t))}: you ${res} by ${esc(HOW[g.h] || g.h)}.`;
  if (i > 0) { const mine = (i - 1) % 2 === (g.c === 'w' ? 0 : 1); txt += ` <br>${esc(moveNo(i - 1))} <b class="mono">${esc(g.san[i - 1])}</b>: ${mine ? 'you' : 'he'} spent ${g.spent[i - 1] ?? '?'}s, ${mmss(g.clk[i - 1])} left.`; }
  if (g.chk.status === 'dev' && i === g.chk.ply) note(`This is where you left your plan: you played ${g.chk.played}, the plan plays ${g.chk.main}.`); else note('');
  say(txt);
  $('#moves').querySelectorAll('span').forEach(s => s.classList.toggle('cur', +s.dataset.i === i));
  const cur = $('#moves').querySelector('span.cur'); if (cur) cur.scrollIntoView({ block: 'nearest' });
}
document.addEventListener('keydown', e => {
  if (S.mode !== 'replay' || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
  if (e.key === 'ArrowLeft') { replayTo(S.i - 1); e.preventDefault(); }
  if (e.key === 'ArrowRight') { replayTo(S.i + 1); e.preventDefault(); }
});

/* ---------- header + plan bar ---------- */
function renderTop() {
  const rated = GAMES.filter(g => g.rt), last = rated[rated.length - 1];
  const low = rated[0];
  const now = new Date(), mStart = new Date(now.getFullYear(), now.getMonth(), 1).getTime() / 1000;
  const month = GAMES.filter(g => g.t >= mStart), rec = ['W', 'D', 'L'].map(r => month.filter(g => g.r === r).length);
  // current streak: newest game backwards, draws skipped as if they didn't happen
  let sType = null, sLen = 0;
  for (let i = GAMES.length - 1; i >= 0; i--) { const r = GAMES[i].r; if (r === 'D') continue; if (!sType) sType = r; if (r !== sType) break; sLen++; }
  const ten = GAMES.slice(-10), rec10 = ['W', 'D', 'L'].map(r => ten.filter(g => g.r === r).length);
  $('#kpis').innerHTML = [
    [last ? last.me : '–', 'rating now'],
    [sType ? `${sLen} ${sType === 'W' ? (sLen === 1 ? 'win' : 'wins') : (sLen === 1 ? 'loss' : 'losses')}` : '–', 'current streak (draws skipped)', sType === 'W' ? 'up' : sType === 'L' ? 'dn' : ''],
    [`${rec10[0]}-${rec10[1]}-${rec10[2]}`, `last ${ten.length} games (W-D-L)`],
    [low && last ? `${last.me - low.me >= 0 ? '+' : '−'}${Math.abs(last.me - low.me)}` : '–', low ? `since your low of ${low.me} on ${new Date(low.t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : ''],
    [`${rec[0]}-${rec[1]}-${rec[2]}`, 'this month (W-D-L)'],
    [GAMES.length, 'games since then']
  ].map(([b, s, c]) => `<div class="kpi${c ? ' ' + c : ''}"><b>${esc(b)}</b><span>${esc(s)}</span></div>`).join('');
  const recent = GAMES.slice(-30).filter(g => g.chk.status !== 'none');
  const follow = recent.filter(g => g.chk.status !== 'dev'), left = recent.filter(g => g.chk.status === 'dev');
  const slips = {}; left.forEach(g => { const k = `${g.chk.played} instead of ${g.chk.main}`; slips[k] = (slips[k] || 0) + 1; });
  const top = Object.entries(slips).sort((a, b) => b[1] - a[1])[0];
  $('#planbar').innerHTML = `<div><b>${follow.length} of ${recent.length}</b><span class="mute">recent games where you stuck to the plan</span></div>
    <div><b>${pct(follow) ?? '–'}% vs ${pct(left) ?? '–'}%</b><span class="mute">your score on plan (${follow.length} games) vs off plan (${left.length})</span></div>
    <div><b class="mono" style="font-size:20px">${top ? esc(top[0]) : '–'}</b><span class="mute">${top ? `most common slip (${top[1]}×)` : 'no repeat slips'}</span></div>`;
}

/* ---------- charts ---------- */
// smooth curve through the points that never overshoots them (monotone cubic, Fritsch-Carlson)
function svgCurve(pts) {
  const n = pts.length; if (n < 3) return svgLine(pts);
  const dx = [], sl = [], t = [];
  for (let i = 0; i < n - 1; i++) { dx[i] = pts[i + 1][0] - pts[i][0]; sl[i] = (pts[i + 1][1] - pts[i][1]) / dx[i]; }
  t[0] = sl[0]; t[n - 1] = sl[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = sl[i - 1] * sl[i] <= 0 ? 0 : 3 * (dx[i - 1] + dx[i]) / ((2 * dx[i] + dx[i - 1]) / sl[i - 1] + (dx[i] + 2 * dx[i - 1]) / sl[i]);
  let s = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) { const h = dx[i] / 3; s += `C${(pts[i][0] + h).toFixed(1)},${(pts[i][1] + t[i] * h).toFixed(1)} ${(pts[i + 1][0] - h).toFixed(1)},${(pts[i + 1][1] - t[i + 1] * h).toFixed(1)} ${pts[i + 1][0].toFixed(1)},${pts[i + 1][1].toFixed(1)}`; }
  return s;
}
// centred moving average; the window shrinks evenly near the ends, so the first and last points are your real ratings
const TREND_HALF = 4;
function trend(v) { return v.map((_, i) => { const h = Math.min(TREND_HALF, i, v.length - 1 - i); let a = 0; for (let k = i - h; k <= i + h; k++) a += v[k]; return a / (2 * h + 1); }); }
let rMode = loadRMode();
function loadRMode() { try { return localStorage.getItem('lt-rline') === 'all' ? 'all' : 'trend'; } catch (e) { return 'trend'; } }
function svgLine(pts) { return pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(''); }
const rsvg = $('#rsvg');
function drawRating() {
  const W = rsvg.clientWidth, H = rsvg.clientHeight; if (!W) return;
  const d = GAMES.filter(g => g.rt);
  if (d.length < 2) { rsvg.innerHTML = ''; return; }
  const m = { l: 44, r: 16, t: 18, b: 30 }, small = W < 520;
  const vals = d.map(g => g.me), lo = Math.floor((Math.min(...vals) - 20) / 50) * 50, hi = Math.ceil((Math.max(...vals) + 20) / 50) * 50;
  const x = i => m.l + (W - m.l - m.r) * i / (d.length - 1), y = v => m.t + (H - m.t - m.b) * (1 - (v - lo) / (hi - lo));
  let s = '';
  for (let v = lo; v <= hi; v += (hi - lo > 300 ? 100 : 50)) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
  const nt = small ? 3 : 6;
  for (let k = 0; k < nt; k++) { const i = Math.round(k * (d.length - 1) / (nt - 1)); const lab = new Date(d[i].t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }); s += `<text x="${x(i)}" y="${H - 10}" text-anchor="${k === 0 ? 'start' : k === nt - 1 ? 'end' : 'middle'}">${esc(lab)}</text>`; }
  const raw = svgLine(d.map((g, i) => [x(i), y(g.me)]));
  if (rMode === 'trend') {
    s += `<path d="${raw}" fill="none" stroke="var(--mute)" stroke-opacity=".35" stroke-width="1.2" stroke-linejoin="round"/>`;
    s += `<path d="${svgCurve(trend(vals).map((v, i) => [x(i), y(v)]))}" fill="none" stroke="#21b35b" stroke-width="${small ? 2.6 : 3.2}" stroke-linecap="round"/>`;
  } else s += `<path d="${raw}" fill="none" stroke="#21b35b" stroke-width="${small ? 2.2 : 3}" stroke-linejoin="round" stroke-linecap="round"/>`;
  const iLo = vals.indexOf(Math.min(...vals)), iHi = vals.indexOf(Math.max(...vals)), iN = d.length - 1;
  const tag = (i, t, below) => { const tx = Math.min(Math.max(x(i), m.l + 30), W - m.r - 30); return `<text x="${tx}" y="${y(d[i].me) + (below ? 18 : -10)}" text-anchor="middle" style="fill:var(--ink);font-weight:600">${esc(t)}</text>`; };
  const atHigh = d[iHi].me === d[iN].me;
  s += (atHigh ? '' : tag(iHi, `high ${d[iHi].me}`, false)) + (iLo !== iN ? tag(iLo, `low ${d[iLo].me}`, true) : '') + tag(iN, atHigh ? `now ${d[iN].me}, your best` : `now ${d[iN].me}`, !atHigh && iN === iHi);
  rsvg.innerHTML = s;
  const first = d[0].me, last = d[iN].me;
  $('#rtitle').textContent = `Rating ${last}, ${last >= first ? 'up' : 'down'} ${Math.abs(last - first)} since your low on ${new Date(d[0].t * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}`;
  $('#rsub').textContent = `${d.length} rated 10 min games since you started working on your chess.` + (rMode === 'trend' ? ` Green line: average of the ${2 * TREND_HALF + 1} games around each point. Faint line: every game.` : '');
  document.querySelectorAll('[data-rs]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.rs === rMode)));
}
document.querySelectorAll('[data-rs]').forEach(b => b.addEventListener('click', () => { rMode = b.dataset.rs; try { localStorage.setItem('lt-rline', rMode); } catch (e) {} drawRating(); }));
const rRO = new ResizeObserver(drawRating); rRO.observe(rsvg);

const csvg = $('#csvg');
function pacing(filter, mineSide) {
  const out = [];
  for (let n = 1; n <= 45; n++) {
    const v = [];
    for (const g of GAMES.filter(filter)) { const off = (g.c === 'w') === mineSide ? 0 : 1; const i = (n - 1) * 2 + off; if (g.clk[i] != null) v.push(g.clk[i]); }
    if (v.length >= 8) out.push([n, v.reduce((a, b) => a + b, 0) / v.length]);
  }
  return out;
}
function drawClock() {
  const W = csvg.clientWidth, H = csvg.clientHeight; if (!W) return;
  const m = { l: 44, r: 16, t: 14, b: 30 }, maxN = 45;
  const x = n => m.l + (W - m.l - m.r) * (n - 1) / (maxN - 1), y = v => m.t + (H - m.t - m.b) * (1 - v / 600);
  const series = [
    ['You', pacing(() => true, true), 'var(--felt2)', ''],
    ['Opponents', pacing(() => true, false), 'var(--mute)', '6 5'],
    ['You, in games you lost', pacing(g => g.r === 'L', true), 'var(--acc)', '']
  ];
  let s = '';
  for (let v = 0; v <= 600; v += 120) s += `<line x1="${m.l}" x2="${W - m.r}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${m.l - 8}" y="${y(v) + 4}" text-anchor="end">${v / 60}m</text>`;
  for (let n = 1; n <= maxN; n += (W < 520 ? 10 : 5)) s += `<text x="${x(n)}" y="${H - 10}" text-anchor="middle">${n === 1 ? 'move 1' : n}</text>`;
  for (const [, pts, c, dash] of series) s += `<path d="${svgLine(pts.map(p => [x(p[0]), y(p[1])]))}" fill="none" stroke="${c}" stroke-width="2.5" ${dash ? `stroke-dasharray="${dash}"` : ''}/>`;
  csvg.innerHTML = s;
  $('#clegend').innerHTML = series.map(([n, , c, dash]) => `<span><i style="background:${c};${dash ? 'opacity:.7' : ''}"></i>${esc(n)}</span>`).join('') + '<span>Averages over games that reached each move.</span>';
}
const cRO = new ResizeObserver(drawClock); cRO.observe(csvg);
function renderClock() {
  const left = g => g.clk.filter((_, i) => i % 2 === (g.c === 'w' ? 0 : 1)).pop();
  const avg = a => { a = a.filter(v => v != null && !isNaN(v)); return a.length ? a.reduce((x, y) => x + y, 0) / a.length : null; };
  const W = GAMES.filter(g => g.r === 'W'), L = GAMES.filter(g => g.r === 'L');
  const L5 = L.filter(g => left(g) >= 300), R5 = L5.filter(g => g.h === 'resigned');
  const u60 = GAMES.filter(g => g.clk.some((c, i) => i % 2 === (g.c === 'w' ? 0 : 1) && c < 60));
  const myMoves = GAMES.flatMap(g => g.spent.filter((_, i) => i % 2 === (g.c === 'w' ? 0 : 1)));
  const lL = avg(L.map(left)), lW = avg(W.map(left));
  $('#ctitle').textContent = lL > lW ? `You lose with time to spare: ${mmss(lL)} left on average` : `Your clock: ${mmss(lL)} left on average when you lose`;
  $('#csub').textContent = `In wins you finish with ${mmss(lW)}. With no increment in 10 min games there's no reward for unused time, so slow down in the middlegame when it gets sharp.`;
  $('#ctiles').innerHTML = [
    [`${L5.length} of ${L.length}`, 'losses with 5+ minutes still on your clock', true],
    [`${R5.length}`, 'of those were resignations with 5+ minutes left', true],
    [`${(avg(myMoves) || 0).toFixed(1)}s`, 'your average time per move'],
    [`${u60.length}`, 'games where you dropped under 1 minute']
  ].map(([b, t, hot]) => `<div class="tile${hot ? ' hot' : ''}"><b>${esc(b)}</b><span>${esc(t)}</span></div>`).join('');
}

/* ---------- habits ---------- */
function renderHabits() {
  const hour = g => new Date(g.t * 1000).getHours();
  const tod = [['Morning', g => hour(g) < 12], ['Afternoon', g => hour(g) >= 12 && hour(g) < 17], ['Evening (5–9pm)', g => hour(g) >= 17 && hour(g) < 21], ['Late (after 9pm)', g => hour(g) >= 21]];
  const idx = new Map(), prev = new Map();
  let n = 0; GAMES.forEach((g, i) => { const p = GAMES[i - 1]; if (p && g.t - p.t < 3600) { n++; prev.set(g.id, [p, GAMES[i - 2] && p.t - GAMES[i - 2].t < 3600 ? GAMES[i - 2] : null]); } else n = 1; idx.set(g.id, n); });
  const ses = [['1st game', g => idx.get(g.id) === 1], ['2nd game', g => idx.get(g.id) === 2], ['3rd game', g => idx.get(g.id) === 3], ['4th game or later', g => idx.get(g.id) >= 4]];
  const aft = [['After a win', g => prev.has(g.id) && prev.get(g.id)[0].r === 'W'], ['After a loss', g => prev.has(g.id) && prev.get(g.id)[0].r === 'L'], ['After 2 losses', g => prev.has(g.id) && prev.get(g.id)[0].r === 'L' && prev.get(g.id)[1] && prev.get(g.id)[1].r === 'L'], ['As White', g => g.c === 'w'], ['As Black', g => g.c === 'b']];
  const group = (title, rows) => `<div><h3>${esc(title)}</h3>${rows.map(([lab, f]) => { const a = GAMES.filter(f), p = pct(a); return `<div class="bar"><span>${esc(lab)}</span><span class="t" role="img" aria-label="${esc(lab)} ${p ?? 0}%"><i class="${p != null && p < 35 ? 'low' : ''}" style="width:${p ?? 0}%"></i></span><em>${p ?? '–'}% <small>(${a.length})</small></em></div>`; }).join('')}</div>`;
  $('#hbars').innerHTML = group('Time of day', tod) + group('Game number in a session', ses) + group('Momentum and colour', aft);
  const ev = pct(GAMES.filter(tod[2][1])), late = pct(GAMES.filter(tod[3][1]));
  $('#htitle').textContent = ev != null && late != null && ev > late ? `Evenings are your best time: ${ev}%, against ${late}% after 9pm` : 'Habits';
}

/* ---------- games table ---------- */
let shown = 25;
function pgnOf(g) {
  const w = g.c === 'w' ? 'LankyTucks' : g.on, b = g.c === 'w' ? g.on : 'LankyTucks';
  const res = g.r === 'D' ? '1/2-1/2' : (g.c === 'w') === (g.r === 'W') ? '1-0' : '0-1';
  const d = new Date(g.t * 1000);
  const mv = g.san.map((m, i) => (i % 2 ? '' : `${i / 2 + 1}. `) + m).join(' ');
  return `[Event "Live Chess"]\n[Site "Chess.com"]\n[Date "${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}"]\n[White "${w}"]\n[Black "${b}"]\n[Result "${res}"]\n[TimeControl "600"]\n[Link "https://www.chess.com/game/live/${g.id}"]\n\n${mv} ${res}\n`;
}
function planCell(g) {
  const c = g.chk;
  if (c.status === 'dev') return `<span class="no">Left at ${esc(moveN(c.ply))}</span> <span class="mono">${esc(c.played)}</span> <span class="mute">(plan ${esc(c.main)})</span>`;
  if (c.status === 'none') return '<span class="mute">–</span>';
  return `<span class="ok">✓ ${c.depth} plan move${c.depth === 1 ? '' : 's'}</span>${c.status === 'opp' ? ' <span class="mute">(he left the book)</span>' : ''}`;
}
function revCells(g) {
  const r = window.REVIEW && REVIEW.summary(g);
  if (!r) return '<td class="n mute">–</td><td class="n mute">–</td>';
  return `<td class="n">${r.acc[g.c].toFixed(1)}</td><td class="n" title="blunders / mistakes"><span class="no">${r.mine.blunder}</span> <span class="mute">/ ${r.mine.mistake}</span></td>`;
}
function renderTable() {
  const fs = $('#fside').value, fr = $('#fres').value;
  const rows = GAMES.slice().reverse().filter(g => (!fs || g.c === fs) && (!fr || g.r === fr));
  const left = g => g.clk.filter((_, i) => i % 2 === (g.c === 'w' ? 0 : 1)).pop();
  $('#gtable tbody').innerHTML = rows.slice(0, shown).map(g => `<tr>
    <td>${esc(when(g.t))}</td><td>${g.c === 'w' ? 'White' : 'Black'}</td><td>${esc(g.on)} <span class="mute">${g.op}</span></td>
    <td><span class="pill ${g.r}">${g.r}</span> <span class="mute">${esc(HOW[g.h] || g.h)}</span></td><td>${esc(opening(g.eco))}</td><td>${planCell(g)}</td>${revCells(g)}<td class="n">${mmss(left(g))}</td>
    <td><div class="act"><button type="button" data-a="replay" data-id="${esc(g.id)}">Review</button>${g.chk.status === 'dev' && g.chk.ply >= 2 ? `<button type="button" data-a="fix" data-id="${esc(g.id)}">Fix</button>` : ''}<button type="button" data-a="pgn" data-id="${esc(g.id)}">Copy PGN</button><a href="https://www.chess.com/game/live/${encodeURIComponent(g.id)}" target="_blank" rel="noopener" aria-label="Open on chess.com">↗</a></div></td></tr>`).join('');
  $('#more').hidden = rows.length <= shown;
}
$('#gtable').addEventListener('click', async e => {
  const b = e.target.closest('button[data-a]'); if (!b) return;
  const g = GAMES.find(x => x.id === b.dataset.id); if (!g) return;
  if (b.dataset.a === 'replay') { location.hash = '#game-' + g.id; }
  if (b.dataset.a === 'fix') { location.hash = '#openings'; setMode('fix'); startFix(g); }
  if (b.dataset.a === 'pgn') { try { await navigator.clipboard.writeText(pgnOf(g)); b.textContent = 'Copied'; } catch (err) { b.textContent = 'Copy failed'; } setTimeout(() => b.textContent = 'Copy PGN', 1600); }
});
$('#fside').addEventListener('change', renderTable); $('#fres').addEventListener('change', renderTable);
$('#more').addEventListener('click', () => { shown += 25; renderTable(); });

/* ---------- footer: when the data last changed ---------- */
function renderUpdate() {
  const el = $('#snap'); if (!el) return;
  el.textContent = `New games load from chess.com each time you open this page and are reviewed by Stockfish; GitHub adds its deeper analysis every hour (last new games: ${when(Date.parse(window.GAMES_UPDATED) / 1000)}).`;
}

async function liveCheck() {
  const n = new Date(), months = [n, new Date(n.getFullYear(), n.getMonth() - 1, 1)];
  const have = new Set([...GAMES.map(g => g.id), ...store.get('lt-imported', []).map(l => l.split('|')[0])]);
  const fresh = [];
  try {
    for (const d of months) {
      const r = await fetch(`https://api.chess.com/pub/player/${ME}/games/${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}`);
      if (!r.ok) continue;
      for (const l of ((await r.json()).games || []).map(apiToLine).filter(Boolean)) { const id = l.split('|')[0]; if (!have.has(id) && +l.split('|')[1] >= ERA) { have.add(id); fresh.push(l); } }
    }
  } catch (e) { return; }
  if (fresh.length) { store.set('lt-imported', [...store.get('lt-imported', []), ...fresh]); renderAll(); if (window.REVIEW) REVIEW.refresh(); }
}
setTimeout(liveCheck, 1500);

/* ---------- refresh (the installed app has no browser reload button) ---------- */
// A fresh address for the page skips any cached copy; the scripts carry the deploy's version in their address.
if (/[?&]r=\d/.test(location.search)) history.replaceState(null, '', location.pathname + location.hash);
const refreshBtn = $('#refresh');
refreshBtn.addEventListener('click', () => { refreshBtn.classList.add('busy'); location.replace(location.pathname + '?r=' + Date.now() + location.hash); });
const myVersion = (document.querySelector('script[src^="app.js"]') || {}).src?.split('v=')[1] || '';
let lastLook = Date.now();
async function lookForUpdates() {
  lastLook = Date.now();
  liveCheck(); // new games appear without reloading
  try { // a newer deploy of the site: light up the refresh button
    const html = await (await fetch(location.pathname + '?r=' + Date.now(), { cache: 'no-store' })).text();
    const v = (html.match(/app\.js\?v=([^"']+)/) || [])[1];
    if (v && myVersion && v !== myVersion) { refreshBtn.classList.add('new'); refreshBtn.title = 'A new version is ready: tap to refresh'; }
  } catch (e) {}
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - lastLook > 60000) lookForUpdates(); });
setInterval(() => { if (document.visibilityState === 'visible') lookForUpdates(); }, 15 * 60000);
function renderAll() { loadGames(); renderTop(); drawRating(); renderClock(); drawClock(); renderHabits(); renderTable(); renderUpdate(); if (S.mode === 'fix') renderQueue(!S.game); }
renderAll();
window.LT = { ERA, get games() { return GAMES; }, BOOK, esc, when, day, mmss, HOW, opening, store, norm, fenKey, pct, renderTable, renderAll, cgRedraw: () => { if (boardEl.clientWidth) cg.redrawAll(); } };
}
