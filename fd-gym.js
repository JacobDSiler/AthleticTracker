/* Fueld Gym: lifts, calisthenics and prehab with form cues, rest timer, last-time memory and gentle auto-progression.
   Pure logic (suggest, recommend, ...) is unit-tested in test/gym.test.mjs. UI plugs into fd-app.js via window.FD_UI. */
(function (root, factory) {
  var node = typeof module === 'object' && module.exports;
  var D = node ? require('./fd-gym-data.js') : root.FD_GYM_DATA;
  var api = factory(D, root, node);
  if (node) module.exports = api; else root.FD_GYM = api;
})(typeof self !== 'undefined' ? self : this, function (D, root, isNode) {
  'use strict';
  var DAY = 864e5, HOUR = 36e5;
  var BYID = {}; D.EX.forEach(function (e) { BYID[e.id] = e; });
  function byId(id) { return BYID[id] || null; }

  // ---------- pure logic ----------
  function roundTo(x, step) { return Math.round(x / step) * step; }
  function clean(n) { return Math.round(n * 100) / 100; }
  function incFor(ex, unit) {
    if (ex.k !== 'w') return 0;
    if (unit === 'lb') return Math.max(2.5, roundTo(ex.inc * 2.2046, 2.5));
    return ex.inc;
  }
  function isBW(ex) { return ex.k === 'w' && ex.eq === 'bw'; }
  function est1rm(w, r) { return w > 0 && r > 0 ? w * (1 + r / 30) : 0; }

  // Most recent logged entry for an exercise: {ts, sets:[{w,r}]}
  function lastOf(hist, exId) {
    for (var i = (hist || []).length - 1; i >= 0; i--) {
      var h = hist[i];
      for (var j = 0; j < h.ex.length; j++) if (h.ex[j].id === exId && h.ex[j].sets && h.ex[j].sets.length) return { ts: h.ts, sets: h.ex[j].sets };
    }
    return null;
  }

  // Next-time targets. Rule: <24h since last time repeat the numbers; otherwise nudge forward (double progression):
  // +1 rep per set until every set reaches the top of the range, then add weight and drop back to the bottom of the range.
  function suggest(ex, last, now, unit) {
    var inc = incFor(ex, unit), ls = last && last.sets ? last.sets.filter(function (s) { return +s.r > 0; }) : [];
    if (!ls.length) {
      var first = ex.k === 'w' ? (isBW(ex) ? 'First time: start with bodyweight (0 added) and see how many clean reps you get.' : 'First time: choose a weight you could lift for about ' + (ex.hi + 2) + ' clean reps, then stop 2-3 reps short of failure.')
        : ex.k === 't' ? 'First time: hold until your form starts to slip, stopping around ' + ex.lo + ' seconds.' : ex.mod === 'prehab' ? 'First time: go light and slow. Quality over quantity, and stop short of any pain.' : 'First time: do clean reps and stop 2 short of failure.';
      var fs = []; for (var q = 0; q < ex.sets; q++) fs.push({ w: ex.k === 'w' ? (isBW(ex) ? 0 : null) : 0, r: ex.lo });
      return { sets: fs, note: first, first: true, bump: false, level: false };
    }
    var hours = (now - last.ts) / HOUR, days = hours / 24, sets = [], note = '', bump = false, level = false;
    function base(i) { return ls[Math.min(i, ls.length - 1)]; }
    if (hours < 24) {
      sets = ls.map(function (s) { return { w: +s.w || 0, r: +s.r }; });
      note = 'Done ' + (hours < 1 ? 'less than an hour' : Math.round(hours) + 'h') + ' ago, so repeat these numbers. Progression kicks in after 24 hours.';
      return { sets: sets, note: note, bump: false, level: false };
    }
    var allHit = ls.every(function (s) { return +s.r >= ex.hi; });
    if (days > 28) {
      sets = ls.map(function (s) { var w = +s.w || 0; return { w: ex.k === 'w' && w > 0 ? clean(Math.max(inc, roundTo(w * 0.9, inc || 1))) : w, r: +s.r }; });
      return { sets: sets, note: 'Back after ' + Math.round(days) + ' days: starting about 10% lighter to rebuild safely.', bump: false, level: false };
    }
    if (ex.k === 'w') {
      if (allHit) {
        sets = ls.map(function (s) { return { w: clean((+s.w || 0) + inc), r: ex.lo }; }); bump = true;
        note = 'Every set hit ' + ex.hi + ' reps: add ' + inc + ' ' + unit + (isBW(ex) ? ' (belt or backpack)' : '') + ' and drop back to ' + ex.lo + ' reps.';
      } else {
        sets = ls.map(function (s) { return { w: +s.w || 0, r: Math.min(ex.hi, +s.r + 1) }; });
        note = 'Same weight, aim for one more rep per set (top of range is ' + ex.hi + ').';
      }
    } else if (ex.k === 'r') {
      if (allHit && ex.nxt) { sets = ls.map(function () { return { w: 0, r: ex.hi }; }); level = true; note = 'You own ' + ex.hi + ' reps. Level up soon: ' + ex.nxt + '.'; }
      else if (allHit) { sets = ls.map(function (s) { return { w: 0, r: +s.r + 1 }; }); note = 'Add a rep per set again.'; bump = true; }
      else { sets = ls.map(function (s) { return { w: 0, r: Math.min(ex.hi, +s.r + 1) }; }); note = 'Aim for one more rep per set (top of range is ' + ex.hi + ').'; }
    } else {
      if (allHit) { sets = ls.map(function () { return { w: 0, r: ex.hi }; }); level = true; note = 'Solid ' + ex.hi + 's holds. Make it harder' + (ex.nxt ? ': ' + ex.nxt : '') + '.'; }
      else { sets = ls.map(function (s) { return { w: 0, r: Math.min(ex.hi, +s.r + 5) }; }); note = 'Add 5 seconds per hold (top of range is ' + ex.hi + 's).'; }
    }
    return { sets: sets, note: note, bump: bump, level: level };
  }

  function daysSinceGroup(hist, grp, now) {
    var best = 0;
    (hist || []).forEach(function (h) { h.ex.forEach(function (e) { var d = byId(e.id); if (d && d.g === grp && e.sets && e.sets.length && h.ts > best) best = h.ts; }); });
    return best ? Math.max(0, (now - best) / DAY) : 99;
  }
  // Ranked template suggestions: the session whose muscle groups have waited longest.
  function recommend(hist, now) {
    return D.TPL.filter(function (t) { return t.mins >= 30 && !t.aux; }).map(function (t, i) {
      var uniq = t.grps.filter(function (g, j) { return t.grps.indexOf(g) === j; });
      var score = uniq.reduce(function (a, g) { return a + Math.min(14, daysSinceGroup(hist, g, now)); }, 0) / uniq.length;
      return { tpl: t, score: score, idx: i, why: uniq.map(function (g) { var d = daysSinceGroup(hist, g, now); return D.GRP[g] + ': ' + (d >= 99 ? 'not logged yet' : d < 1 ? 'today' : Math.round(d) + 'd ago'); }).join(' · ') };
    }).sort(function (a, b) { return b.score - a.score || a.idx - b.idx; });
  }
  function fmtSets(sets, ex) {
    return (sets || []).map(function (s) { return ex && ex.k === 't' ? s.r + 's' : (s.w ? s.w + '×' : '') + s.r; }).join(', ');
  }
  function ago(ts, now) { var d = (now - ts) / DAY; return d < 1 ? 'today' : d < 2 ? 'yesterday' : Math.round(d) + ' days ago'; }
  function fmtClock(sec) { sec = Math.max(0, Math.round(sec)); return Math.floor(sec / 60) + ':' + ('0' + (sec % 60)).slice(-2); }
  // next time a weekday+time reminder fires, as a Date. days: 0=Mon..6=Sun
  function nextOccurrence(days, time, now) {
    var pr = String(time || '07:30').split(':'), best = null;
    for (var add = 0; add < 8; add++) {
      var d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + add, +pr[0] || 0, +pr[1] || 0, 0, 0);
      if (d <= now) continue;
      if (days.indexOf((d.getDay() + 6) % 7) >= 0) { best = d; break; }
    }
    return best;
  }
  function restFor(ex, prefs) { var r = prefs && prefs.rest && prefs.rest[ex.id]; return r > 0 ? +r : ex.rest; }
  function estMins(ex, sets, prefs) { return sets * ((ex.mod === 'prehab' ? 25 : 40) + restFor(ex, prefs)) / 60; }
  // Fit a list of {id, sets, tier} into a time budget (minutes). Drops the lowest-priority (highest tier, latest) exercises first,
  // never drops tier 1, then trims sets (never below 2) as a last resort. budget falsy = no limit.
  function fitList(items, budget, prefs) {
    var list = items.map(function (it, i) { return { id: it.id, sets: it.sets, tier: it.tier || 2, i: i, ex: byId(it.id) }; });
    function total() { return list.reduce(function (a, x) { return a + estMins(x.ex, x.sets, prefs) * 1.08; }, 0); }
    if (budget) {
      while (total() > budget) { var drop = null; list.forEach(function (x) { if (x.tier > 1 && (!drop || x.tier > drop.tier || (x.tier === drop.tier && x.i > drop.i))) drop = x; }); if (!drop) break; list.splice(list.indexOf(drop), 1); }
      while (total() > budget) { var big = null; list.forEach(function (x) { if (x.sets > 2 && (!big || x.sets > big.sets)) big = x; }); if (!big) break; big.sets--; }
    }
    var out = list.map(function (x) { return { id: x.id, sets: x.sets, tier: x.tier }; }); out.mins = Math.round(total()); return out;
  }
  function fitTpl(tpl, budget, prefs) { return fitList(tpl.ex.map(function (i) { return { id: i[0], sets: i[1], tier: i[2] }; }), budget, prefs); }
  function convertWeight(w, from, to) {
    if (w == null || w === '' || from === to) return w; w = +w; if (!(w > 0)) return w;
    return to === 'lb' ? Math.round(w * 2.20462 * 2) / 2 : Math.round(w / 2.20462 * 4) / 4;
  }
  // When did you last do (most of) this template? An entry counts if it contains at least half of the template's tier-1 exercises.
  function lastTplTs(hist, tpl) {
    var core = tpl.ex.filter(function (i) { return i[2] === 1; }).map(function (i) { return i[0]; }), best = 0;
    (hist || []).forEach(function (h) { var have = h.ex.map(function (e) { return e.id; }), n = core.filter(function (id) { return have.indexOf(id) >= 0; }).length; if (core.length && n * 2 >= core.length && h.ts > best) best = h.ts; });
    return best || null;
  }
  var api = { lastTplTs: lastTplTs, restFor: restFor, estMins: estMins, fitList: fitList, fitTpl: fitTpl, convertWeight: convertWeight, DATA: D, byId: byId, incFor: incFor, isBW: isBW, est1rm: est1rm, lastOf: lastOf, suggest: suggest, daysSinceGroup: daysSinceGroup, recommend: recommend, fmtSets: fmtSets, ago: ago, fmtClock: fmtClock, nextOccurrence: nextOccurrence, roundTo: roundTo };
  if (isNode || typeof window === 'undefined') return api;

  // ---------- UI ----------
  var A = null, DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  var S = { view: 'home', mod: 'lift', q: '', grp: '', exId: null, pick: false, help: {} };
  var R = null, AC = null, WL = null;

  function esc(s) { return A.esc(s); }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }
  function gdb() { var d = A.DB(); var g = d.gym = d.gym || {}; g.hist = g.hist || {}; g.act = g.act || {}; g.routines = g.routines || {}; g.prefs = g.prefs || { sound: true }; return g; }
  function pid() { var p = A.P(); return p ? p.id : null; }
  function hist() { return gdb().hist[pid()] || []; }
  function act() { return gdb().act[pid()] || null; }
  function routines() { return gdb().routines[pid()] || (gdb().routines[pid()] = []); }
  function unit() { return A.wUnit(A.P()); }
  function save() { A.save(); }
  function isYouth(p) { try { return !!A.E.generateRoutine(p).youth; } catch (e) { return false; } }
  function imgTag(ex, i, cls) { return ex.img && ex.img[i] ? '<img class="gy-img ' + (cls || '') + '" loading="lazy" alt="' + esc(ex.n) + (i ? ' end position' : ' start position') + '" src="' + D.IMG + ex.img[i] + '" onerror="this.style.display=\'none\'"/>' : ''; }
  function howto(ex) {
    var imgs = ex.img.length ? '<div class="gy-imgs">' + imgTag(ex, 0) + imgTag(ex, 1) + '</div>' : '';
    return imgs + '<div class="tiny muted" style="margin:6px 0 4px">' + esc(ex.m) + ' · ' + ({ gym: 'Gym', db: 'Dumbbells', bw: 'Bodyweight', band: 'Band' }[ex.eq] || '') + '</div>' +
      '<ol class="gy-cues">' + ex.cues.map(function (c) { return '<li>' + esc(c) + '</li>'; }).join('') + '</ol><div class="tiny gy-warn">⚠️ Common mistake: ' + esc(ex.mist) + '</div>';
  }

  // ----- rest timer (lives outside #view so re-renders never kill it) -----
  function restEl() {
    var el = document.getElementById('gyRest');
    if (!el) { el = document.createElement('div'); el.id = 'gyRest'; el.className = 'gy-rest'; el.style.display = 'none'; document.body.appendChild(el); }
    return el;
  }
  function beep() {
    if (gdb().prefs.sound === false) return;
    try {
      AC = AC || new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === 'suspended') AC.resume();
      [0, 0.28, 0.56].forEach(function (t, i) { var o = AC.createOscillator(), g = AC.createGain(); o.frequency.value = i === 2 ? 1040 : 780; o.connect(g); g.connect(AC.destination); g.gain.setValueAtTime(0.0001, AC.currentTime + t); g.gain.exponentialRampToValueAtTime(0.25, AC.currentTime + t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, AC.currentTime + t + 0.22); o.start(AC.currentTime + t); o.stop(AC.currentTime + t + 0.25); });
    } catch (e) {}
  }
  function restStart(sec, label, exId) {
    restStop(true);
    try { AC = AC || new (window.AudioContext || window.webkitAudioContext)(); if (AC.state === 'suspended') AC.resume(); } catch (e) {}
    R = { end: Date.now() + sec * 1000, total: sec, label: label || 'Rest', exId: exId || null, fired: false, h: setInterval(restTick, 250) }; restTick();
  }
  function restStop(keep) { if (R) { clearInterval(R.h); if (R.hide) clearTimeout(R.hide); R = null; } if (!keep) { restEl().style.display = 'none'; document.body.classList.remove('gy-resting'); } }
  function restTick() {
    if (!R) return; document.body.classList.add('gy-resting'); var el = restEl(), left = Math.ceil((R.end - Date.now()) / 1000);
    if (left <= 0) {
      if (!R.fired) { R.fired = true; beep(); try { if (navigator.vibrate) navigator.vibrate([250, 120, 250]); } catch (e) {} clearInterval(R.h); R.hide = setTimeout(function () { restStop(); }, 5000); }
      el.style.display = 'flex'; el.innerHTML = '<div class="gy-rest-main"><div class="gy-rest-num go">Go! 💪</div><div class="tiny muted">Next set</div></div><button class="btn-pill" data-act="gymRestSkip">Close</button>'; return;
    }
    el.style.display = 'flex'; el.style.flexWrap = 'wrap';
    el.innerHTML = '<div class="gy-rest-main"><div class="tiny muted">' + esc(R.label) + '</div><div class="gy-rest-num">' + fmtClock(left) + '</div><div class="gy-bar"><div style="width:' + Math.max(0, Math.min(100, left / R.total * 100)).toFixed(1) + '%"></div></div></div>' +
      '<div class="gy-rest-btns"><button class="btn-icon" data-act="gymRestAdj" data-v="-15" aria-label="15 seconds less">−</button><button class="btn-icon" data-act="gymRestAdj" data-v="15" aria-label="15 seconds more">+</button><button class="btn-pill" data-act="gymRestSkip">Skip</button></div>' +
      '<div class="gy-presets"><span class="tiny muted">' + (R.exId ? 'Tap to change · remembered for this exercise' : 'Quick rest') + '</span>' + [30, 60, 90, 120, 150, 180].map(function (v) { return '<button class="chip sm" data-act="gymRestSet" data-v="' + v + '">' + fmtClock(v) + '</button>'; }).join('') + '</div>';
  }
  function wakeOn() { try { if (navigator.wakeLock && !WL) navigator.wakeLock.request('screen').then(function (l) { WL = l; l.addEventListener('release', function () { WL = null; }); }).catch(function () {}); } catch (e) {} }
  function wakeOff() { try { if (WL) { WL.release(); WL = null; } } catch (e) {} }

  // ----- workout state -----
  function buildEx(exId) {
    var ex = byId(exId), p = A.P(), sg = suggest(ex, lastOf(hist(), exId), Date.now(), unit());
    return { id: exId, note: sg.note, first: !!sg.first, sets: sg.sets.map(function (s) { return { w: s.w, r: s.r, done: false }; }) };
  }
  function startFromList(name, tplId, list) {
    gdb().act[pid()] = { name: name, tpl: tplId || null, start: Date.now(), ex: list.map(function (i) { var e = buildEx(i[0]); e.tier = i[2] || 2; var n = i[1]; var ex = byId(i[0]); while (e.sets.length < n) e.sets.push({ w: e.sets[e.sets.length - 1] ? e.sets[e.sets.length - 1].w : null, r: ex.lo, done: false }); while (e.sets.length > n && n > 0) e.sets.pop(); return e; }) };
    save(); wakeOn(); S.view = 'work'; A.render(); window.scrollTo(0, 0);
  }
  function setsDone(a) { var d = 0, t = 0; a.ex.forEach(function (e) { e.sets.forEach(function (s) { t++; if (s.done) d++; }); }); return [d, t]; }
  function finish() {
    var a = act(); if (!a) return; var out = [], prs = [], now = Date.now(), h = hist();
    a.ex.forEach(function (e) {
      var sets = e.sets.filter(function (s) { return s.done && +s.r > 0; }).map(function (s) { return { w: +s.w || 0, r: +s.r }; });
      if (!sets.length) return; out.push({ id: e.id, sets: sets });
      var best = 0; h.forEach(function (x) { x.ex.forEach(function (y) { if (y.id === e.id) y.sets.forEach(function (s) { best = Math.max(best, est1rm(s.w, s.r)); }); }); });
      var mine = Math.max.apply(null, sets.map(function (s) { return est1rm(s.w, s.r); })); if (best > 0 && mine > best * 1.005) prs.push(byId(e.id).n);
    });
    if (!out.length) { A.toast('Tick ✓ at least one set first'); return; }
    var G = gdb(), rec = { ts: now, d: A.today(), name: a.name, tpl: a.tpl || null, mins: Math.max(1, Math.round((now - a.start) / 60000)), ex: out };
    G.hist[pid()] = (G.hist[pid()] || []).concat([rec]).slice(-300);
    var D2 = A.DB(); D2.workouts[pid()] = (D2.workouts[pid()] || []).concat([{ d: rec.d, name: rec.name, ex: out.map(function (o) { return { id: o.id, name: byId(o.id).n, sets: o.sets }; }) }]).slice(-80);
    delete G.act[pid()]; save(); restStop(); wakeOff(); S.view = 'home';
    A.toast(prs.length ? '🏆 New best: ' + prs.slice(0, 2).join(', ') : 'Workout saved 💪'); A.render(); window.scrollTo(0, 0);
  }

  // ----- views -----
  function setRow(e, ei, si, ex, u) {
    var s = e.sets[si], inc = incFor(ex, u), id = ei + '_' + si, bw = isBW(ex);
    var wcell = ex.k === 'w' ? '<button class="gy-pm" data-act="gymAdj" data-k="w" data-d="-1" data-ei="' + ei + '" data-si="' + si + '" aria-label="Less weight">−</button><input class="gy-in gy-w" type="number" inputmode="decimal" step="any" id="gw_w_' + id + '" data-gw="w" data-ei="' + ei + '" data-si="' + si + '" value="' + (s.w == null ? '' : s.w) + '" placeholder="' + (bw ? 'BW' : u) + '" aria-label="' + (bw ? 'Added weight ' + u : 'Weight ' + u) + '"/><button class="gy-pm" data-act="gymAdj" data-k="w" data-d="1" data-ei="' + ei + '" data-si="' + si + '" aria-label="More weight">+</button><span class="gy-x">×</span>' : '';
    return '<div class="gy-set' + (s.done ? ' done' : '') + '" id="gs_' + id + '"><span class="gy-sn">' + (si + 1) + '</span>' + wcell +
      '<input class="gy-in gy-r" type="number" inputmode="numeric" id="gw_r_' + id + '" data-gw="r" data-ei="' + ei + '" data-si="' + si + '" value="' + (s.r == null ? '' : s.r) + '" placeholder="' + (ex.k === 't' ? 'sec' : 'reps') + '" aria-label="' + (ex.k === 't' ? 'Seconds' : 'Reps') + '"/>' +
      (ex.k === 't' ? '<span class="gy-x">s</span>' : '') + '<button class="gy-ck" data-act="gymTog" data-ei="' + ei + '" data-si="' + si + '" aria-label="Mark set done">' + (s.done ? '✓' : '○') + '</button></div>';
  }
  function vWork() {
    var a = act(), u = unit(), now = Date.now(); if (!a) { S.view = 'home'; return vHome(); }
    var pr = setsDone(a);
    var h = '<div class="gy-top"><button class="btn-pill" data-act="gymHome">← Gym</button><span class="tiny muted" id="gyProg">' + pr[0] + ' of ' + pr[1] + ' sets · ~' + leftMins(a) + ' min left</span></div>' +
      '<div style="font-size:1.1rem;font-weight:800;margin:10px 0 2px">' + esc(a.name) + '</div><div class="tiny muted" style="margin-bottom:10px">Started ' + new Date(a.start).toTimeString().slice(0, 5) + '. Tick ○ after each set to log it and start the rest timer.</div><div class="gy-btnrow" style="align-items:center;margin-bottom:12px"><span class="tiny muted">Weights in</span>' + unitSeg() + '<span class="tiny muted" style="margin-left:auto">Short on time?</span>' + [20, 30, 45].map(function (m) { return '<button class="chip sm" data-act="gymTrim" data-v="' + m + '">' + m + ' min</button>'; }).join('') + '</div>';
    a.ex.forEach(function (e, ei) {
      var ex = byId(e.id), last = lastOf(hist(), e.id);
      h += '<div class="card gy-ex"><div class="gy-exh" data-act="gymHelp" data-v="' + e.id + '">' + (ex.img[0] ? imgTag(ex, 0, 'gy-thumb') : '<div class="gy-thumb gy-nothumb">' + ({ lift: '🏋️', cali: '🤸', prehab: '🛡️' }[ex.mod]) + '</div>') +
        '<div style="flex:1;min-width:0"><b>' + (ei + 1) + '. ' + esc(ex.n) + '</b><div class="tiny muted">' + esc(ex.m) + '</div><div class="tiny muted">Target ' + ex.sets + '× ' + ex.lo + '-' + ex.hi + (ex.k === 't' ? 's' : '') + ' · rest ' + fmtClock(restFor(ex, gdb().prefs)) + '</div></div><span class="tiny" style="color:#60a5fa">' + (S.help[e.id] ? 'Hide ▲' : 'How ▼') + '</span></div>' +
        (S.help[e.id] ? '<div class="gy-help">' + howto(ex) + '</div>' : '') +
        '<div class="tiny muted" style="margin-top:8px">' + (last ? 'Last time (' + ago(last.ts, now) + '): ' + esc(fmtSets(last.sets, ex)) : 'No history yet') + '</div>' +
        '<div class="tiny" style="color:#4ade80;margin:2px 0 8px">💡 ' + esc(e.note || '') + '</div>';
      e.sets.forEach(function (s, si) { h += setRow(e, ei, si, ex, u); });
      h += '<div class="gy-btnrow"><button class="btn-pill" data-act="gymAddSet" data-ei="' + ei + '">＋ Set</button><button class="btn-pill" data-act="gymDelSet" data-ei="' + ei + '">− Set</button><button class="btn-pill" style="margin-left:auto;background:#3b1111;color:#f87171" data-act="gymDelEx" data-ei="' + ei + '">Remove</button></div></div>';
    });
    h += '<button class="btn-secondary" data-act="gymPick" style="margin-bottom:10px">＋ Add exercise</button>' +
      (isYouth(A.P()) ? '' : '<div class="card"><div class="tiny muted" style="margin-bottom:6px">Add a 10-minute bulletproofing block (rotator cuff, hips, elbows)</div><div class="gy-btnrow">' + D.TPL.filter(function (t) { return t.aux; }).map(function (t) { return '<button class="btn-pill" data-act="gymAddAux" data-v="' + t.id + '" data-m="10">＋ ' + esc(t.short) + '</button>'; }).join('') + '</div></div>') +
      '<div class="card"><div class="tiny muted" style="margin-bottom:6px">Free rest timer</div><div class="gy-btnrow">' + [30, 60, 90, 120, 180].map(function (s) { return '<button class="btn-pill" data-act="gymRest" data-v="' + s + '">' + fmtClock(s) + '</button>'; }).join('') + '<label class="tiny muted" style="margin-left:auto"><input type="checkbox" data-gp="sound"' + (gdb().prefs.sound === false ? '' : ' checked') + '/> sound</label></div></div>' +
      '<button class="btn-primary" data-act="gymFinish">✅ Finish & save workout</button>' +
      '<div class="gy-btnrow" style="margin-top:10px"><button class="btn-secondary" data-act="gymSaveRoutine" data-v="act">💾 Save as routine</button><button class="btn-secondary" data-act="gymDiscard" style="color:#f87171">Discard</button></div>';
    return h;
  }
  function exCard(ex, mode) {
    var thumb = ex.img[0] ? imgTag(ex, 0, 'gy-thumb') : '<div class="gy-thumb gy-nothumb">' + ({ lift: '🏋️', cali: '🤸', prehab: '🛡️' }[ex.mod]) + '</div>';
    return '<div class="gy-lrow">' + thumb + '<div style="flex:1;min-width:0" data-act="gymEx" data-v="' + ex.id + '"><b>' + esc(ex.n) + '</b><div class="tiny muted">' + esc(ex.m) + '</div></div>' +
      (mode ? '<button class="btn-pill" data-act="gymAdd" data-v="' + ex.id + '">Add</button>' : '<button class="btn-pill" data-act="gymEx" data-v="' + ex.id + '">View</button>') + '</div>';
  }
  function libList() {
    var q = S.q.trim().toLowerCase(), pick = S.pick || !!act();
    var list = D.EX.filter(function (e) { return e.mod === S.mod && (!S.grp || e.g === S.grp) && (!q || (e.n + ' ' + e.m).toLowerCase().indexOf(q) >= 0); });
    return list.length ? list.map(function (e) { return exCard(e, S.pick); }).join('') : '<div class="empty-text" style="padding:20px 0">No exercises match.</div>';
  }
  function vLib() {
    var p = A.P(), youth = isYouth(p), mods = D.MODS.filter(function (m) { return !(youth && m[0] === 'lift'); });
    if (youth && S.mod === 'lift') S.mod = 'cali';
    var grps = Object.keys(D.GRP);
    var h = '<div class="gy-top"><button class="btn-pill" data-act="' + (S.pick ? 'gymResume' : 'gymHome') + '">← ' + (S.pick ? 'Back to workout' : 'Gym') + '</button></div><div style="font-size:1.1rem;font-weight:800;margin:10px 0 8px">Exercise library</div>' +
      '<div class="seg">' + mods.map(function (m) { return '<button class="' + (S.mod === m[0] ? 'on' : '') + '" data-act="gymMod" data-v="' + m[0] + '">' + m[2] + ' ' + m[1] + '</button>'; }).join('') + '</div>';
    if (S.mod === 'prehab') h += '<div class="note">🛡️ Prehab and rehab here is general conditioning, not medical treatment. Keep loads light, stop anything that causes sharp or lingering pain, and see a physio or GP for an injury.</div>';
    if (youth) h += '<div class="note">💪 Technique first. Light loads and bodyweight work are best while growing, ideally supervised.</div>';
    h += '<input class="search-input" id="gyQ" type="search" placeholder="Search exercises or muscles" value="' + esc(S.q) + '"/><div class="pills-wrap" style="margin-bottom:12px"><button class="chip' + (!S.grp ? ' on' : '') + '" data-act="gymGrp" data-v="">All</button>' +
      grps.map(function (g) { return '<button class="chip' + (S.grp === g ? ' on' : '') + '" data-act="gymGrp" data-v="' + g + '">' + esc(D.GRP[g]) + '</button>'; }).join('') + '</div><div class="card" id="gyList" style="padding:6px 12px">' + libList() + '</div>' +
      '<div class="tiny muted" style="margin-top:6px">Exercise photos: free-exercise-db (public domain). They load online and are hidden if you are offline.</div>';
    return h;
  }
  function vEx() {
    var ex = byId(S.exId); if (!ex) { S.view = 'lib'; return vLib(); } var last = lastOf(hist(), ex.id), u = unit(), a = act();
    var hh = hist().filter(function (x) { return x.ex.some(function (y) { return y.id === ex.id; }); }).slice(-5).reverse();
    return '<div class="gy-top"><button class="btn-pill" data-act="gymLib">← Library</button></div><div style="font-size:1.15rem;font-weight:800;margin:10px 0 8px">' + esc(ex.n) + '</div><div class="card">' + howto(ex) + '</div>' +
      '<div class="card"><b class="tiny muted">Target</b><div>' + ex.sets + ' sets × ' + ex.lo + '-' + ex.hi + (ex.k === 't' ? ' seconds' : ' reps') + ' · rest ' + fmtClock(ex.rest) + '</div>' +
      (last ? '<div class="tiny muted" style="margin-top:6px">Last time (' + ago(last.ts, Date.now()) + '): ' + esc(fmtSets(last.sets, ex)) + (ex.k === 'w' ? ' ' + u : '') + '</div><div class="tiny" style="color:#4ade80">💡 ' + esc(suggest(ex, last, Date.now(), u).note) + '</div>' : '<div class="tiny muted" style="margin-top:6px">Not logged yet.</div>') + '</div>' +
      (hh.length ? '<div class="card"><b class="tiny muted">Recent</b>' + hh.map(function (x) { var e = x.ex.filter(function (y) { return y.id === ex.id; })[0]; return '<div class="meal-food"><span style="flex:1">' + esc(x.d) + '</span><span class="meal-food-macros">' + esc(fmtSets(e.sets, ex)) + '</span></div>'; }).join('') + '</div>' : '') +
      '<button class="btn-primary" data-act="gymAdd" data-v="' + ex.id + '">' + (a ? '＋ Add to current workout' : '▶ Start a workout with this') + '</button>';
  }
  function weekStrip() {
    var now = new Date(), mon = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7)), rts = routines(), keyOf = function (d) { return A.E.todayKey(d); };
    var done = {}; hist().forEach(function (h) { done[h.d] = true; });
    return '<div class="gy-week">' + DAYS.map(function (n, i) {
      var d = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i), k = keyOf(d), isToday = k === A.today();
      var names = rts.filter(function (r) { return r.days.indexOf(i) >= 0; });
      return '<div class="gy-day' + (isToday ? ' today' : '') + '"><div class="tiny muted">' + n + '</div><div class="gy-dn">' + d.getDate() + '</div><div class="gy-dm">' + (done[k] ? '✅' : names.length ? '🗓️' : '·') + '</div>' + names.map(function (r) { return '<div class="gy-rn" data-act="gymRoutineStart" data-v="' + r.id + '">' + esc(r.name.slice(0, 7)) + '</div>'; }).join('') + '</div>';
    }).join('') + '</div>';
  }
  function vHome() {
    var p = A.P(), youth = isYouth(p), a = act(), now = Date.now(), h = '';
    if (a) { var pr = setsDone(a); h += '<div class="card" style="border:1px solid var(--acc)"><b>Workout in progress</b><div class="tiny muted" style="margin:4px 0 8px">' + esc(a.name) + ' · ' + pr[0] + '/' + pr[1] + ' sets done</div><button class="btn-primary" data-act="gymResume" style="padding:10px">Resume</button></div>'; }
    if (youth) h += '<div class="note">💪 Kids and teens: play first. Keep to bodyweight and prehab, technique over load, with an adult watching.</div>';
    h += '<div class="gy-btnrow" style="align-items:center;margin-bottom:6px"><span class="tiny muted">Time today</span><div class="seg" style="flex:1;margin:0">' + [[30, '30 min'], [45, '45 min'], [60, '60 min'], [0, 'Full']].map(function (m) { return '<button class="' + (minsPref() === m[0] ? 'on' : '') + '" data-act="gymMins" data-v="' + m[0] + '">' + m[1] + '</button>'; }).join('') + '</div></div><div class="gy-btnrow" style="align-items:center;margin-bottom:8px"><span class="tiny muted">Weights in</span>' + unitSeg() + '</div>';
    var rec = recommend(hist(), now).filter(function (r) { return !youth || r.tpl.id.indexOf('cali') === 0; });
    if (rec.length && !a) {
      var t = rec[0].tpl, ft = fitTpl(t, minsPref(), gdb().prefs); h += '<div class="section-label">Suggested today</div><div class="card" style="border:1px solid #7c2d12"><div style="display:flex;justify-content:space-between;gap:8px"><b>' + esc(t.name) + '</b><span class="tiny muted">~' + ft.mins + ' min</span></div><div class="tiny muted" style="margin:4px 0">' + esc(t.blurb) + '</div><div class="tiny muted" style="margin-bottom:8px">' + esc(rec[0].why) + '</div><div class="tiny muted" style="margin-bottom:10px;line-height:1.6">' + ft.map(function (i) { return esc(byId(i.id).n) + ' ' + i.sets; }).join(' · ') + (ft.length < t.ex.length ? '<div style="margin-top:4px;color:#fbbf24">Skipping lower-priority work to fit your time. Switch to Full for everything.</div>' : '') + '</div><button class="btn-primary" data-act="gymStartTpl" data-v="' + t.id + '">▶ Start this workout</button></div>';
    }
    h += '<div class="section-label">This week</div><div class="card" style="padding:10px 8px">' + weekStrip() + '</div>';
    var rts = routines();
    if (rts.length) {
      h += '<div class="section-label">My routines</div>' + rts.map(function (r) {
        return '<div class="card"><input class="inp" data-gr="name" data-id="' + r.id + '" value="' + esc(r.name) + '" aria-label="Routine name"/><div class="tiny muted" style="margin:6px 0">' + r.ex.map(function (i) { return esc(byId(i[0]).n); }).join(' · ') + '</div>' +
          '<div class="pills-wrap" style="margin-bottom:8px">' + DAYS.map(function (n, i) { return '<button class="chip' + (r.days.indexOf(i) >= 0 ? ' on' : '') + '" style="padding:5px 9px" data-act="gymRDay" data-id="' + r.id + '" data-v="' + i + '">' + n + '</button>'; }).join('') + '</div>' +
          '<div class="gy-btnrow" style="align-items:center"><input type="time" class="time-input" style="margin:0" data-gr="time" data-id="' + r.id + '" value="' + esc(r.time || '07:30') + '"/><label class="tiny muted"><input type="checkbox" data-gr="remind" data-id="' + r.id + '"' + (r.remind ? ' checked' : '') + '/> remind me</label></div>' +
          '<div class="gy-btnrow" style="margin-top:8px"><button class="btn-primary" style="padding:9px;flex:2" data-act="gymRoutineStart" data-v="' + r.id + '">▶ Start</button><button class="btn-secondary" style="padding:9px" data-act="gymRoutineDel" data-id="' + r.id + '">Delete</button></div></div>';
      }).join('') + (A.DB().notif.enabled ? '' : '<div class="tiny muted" style="margin-bottom:10px">To get workout reminders, switch notifications on under Family › Reminders.</div>');
    }
    h += '<div class="section-label">Workouts</div>';
    D.TPL.filter(function (t) { return !t.aux && (!youth || t.id.indexOf('cali') === 0 || t.id === 'prehab-10'); }).forEach(function (t) {
      h += '<div class="card"><div style="display:flex;justify-content:space-between;gap:8px"><b>' + esc(t.name) + '</b><span class="muted tiny">~' + fitTpl(t, minsPref(), gdb().prefs).mins + ' min</span></div><div class="tiny muted" style="margin:4px 0 8px">' + esc(t.blurb) + '</div><div class="gy-btnrow"><button class="btn-primary" style="padding:9px;flex:2" data-act="gymStartTpl" data-v="' + t.id + '">Start</button><button class="btn-secondary" style="padding:9px" data-act="gymSaveRoutine" data-v="' + t.id + '">Save as routine</button></div></div>';
    });
    if (!youth) {
      h += '<div class="section-label" style="margin-top:6px">Bulletproofing (auxiliary)</div><div class="note">The small muscles and joints that are rarely trained and often injured: rotator cuff, lower traps, serratus, neck, forearms, glute medius and shins. Do a short block after any session (tap "Add" inside a workout) or a full session on a rest day. Light loads, slow reps, never into sharp pain.</div>';
      D.TPL.filter(function (t) { return t.aux; }).forEach(function (t) {
        var lt = lastTplTs(hist(), t), ft = fitTpl(t, 0, gdb().prefs);
        h += '<div class="card"><div style="display:flex;justify-content:space-between;gap:8px"><b>' + esc(cap(t.name.replace('Bulletproof auxiliary: ', ''))) + '</b><span class="muted tiny">~' + ft.mins + ' min</span></div><div class="tiny muted" style="margin:4px 0">' + esc(t.blurb) + '</div><div class="tiny muted" style="margin-bottom:6px">' + (lt ? 'Last done ' + ago(lt, now) : 'Not done yet') + '</div><div class="tiny muted" style="margin-bottom:8px;line-height:1.6">' + t.ex.map(function (i) { return esc(byId(i[0]).n); }).join(' · ') + '</div><div class="gy-btnrow"><button class="btn-primary" style="padding:9px;flex:2" data-act="gymStartTpl" data-v="' + t.id + '" data-full="1">Start</button><button class="btn-secondary" style="padding:9px" data-act="gymSaveRoutine" data-v="' + t.id + '">Save as routine</button></div></div>';
      });
    }
    h += '<div class="row2"><button class="btn-secondary" data-act="gymStartEmpty">＋ Empty workout</button><button class="btn-secondary" data-act="gymLib">📚 Exercise library</button></div>';
    var hh = hist().slice(-5).reverse();
    if (hh.length) h += '<div class="section-label" style="margin-top:14px">Recent</div><div class="card">' + hh.map(function (w) { return '<div class="meal-food"><span style="flex:1">' + esc(w.name) + '</span><span class="meal-food-macros">' + esc(w.d) + ' · ' + w.ex.length + ' ex · ' + w.mins + ' min</span></div>'; }).join('') + '</div>';
    return h;
  }
  function view() {
    var p = A.P(); if (!p) return '<div class="empty"><div class="empty-text">Add a person first (Family tab).</div></div>';
    if (S.view === 'work' && !act()) S.view = 'home';
    return { home: vHome, lib: vLib, ex: vEx, work: vWork }[S.view]();
  }

  // ----- actions -----
  function minsPref() { var m = gdb().prefs.mins; return m === undefined ? 45 : m; }
  function leftMins(a) { var t = 0, pf = gdb().prefs; a.ex.forEach(function (e) { var u = e.sets.filter(function (s) { return !s.done; }).length; if (u) t += estMins(byId(e.id), u, pf) * 1.08; }); return Math.round(t); }
  function setUnit(to) {
    var p = A.P(), from = unit(); if (to === from) return;
    function cv(sets) { (sets || []).forEach(function (s) { s.w = convertWeight(s.w, from, to); }); }
    var g = gdb(), id = pid(); (g.hist[id] || []).forEach(function (h) { h.ex.forEach(function (e) { cv(e.sets); }); }); if (g.act[id]) g.act[id].ex.forEach(function (e) { cv(e.sets); });
    ((A.DB().workouts || {})[id] || []).forEach(function (h) { h.ex.forEach(function (e) { cv(e.sets); }); });
    p.units = to === 'lb' ? 'imperial' : 'metric'; save(); A.toast('Weights now in ' + to + '. Past numbers converted.'); A.render();
  }
  function unitSeg() { var u = unit(); return '<div class="seg" style="width:130px;margin:0"><button class="' + (u === 'kg' ? 'on' : '') + '" data-act="gymUnit" data-v="kg">kg</button><button class="' + (u === 'lb' ? 'on' : '') + '" data-act="gymUnit" data-v="lb">lb</button></div>'; }
  function tplById(id) { return D.TPL.filter(function (t) { return t.id === id; })[0]; }
  function routineById(id) { return routines().filter(function (r) { return r.id === id; })[0]; }
  function refreshSet(ei, si) {
    var a = act(), s = a.ex[ei].sets[si], row = document.getElementById('gs_' + ei + '_' + si); if (!row) return;
    row.classList.toggle('done', !!s.done); var b = row.querySelector('.gy-ck'); if (b) b.textContent = s.done ? '✓' : '○';
    var pr = setsDone(a), el = document.getElementById('gyProg'); if (el) el.textContent = pr[0] + ' of ' + pr[1] + ' sets · ~' + leftMins(a) + ' min left';
  }
  var ACT = {
    gymHome: function () { S.view = 'home'; S.pick = false; A.render(); window.scrollTo(0, 0); },
    gymLib: function () { S.view = 'lib'; S.pick = false; A.render(); window.scrollTo(0, 0); },
    gymPick: function () { S.view = 'lib'; S.pick = true; A.render(); window.scrollTo(0, 0); },
    gymResume: function () { S.view = 'work'; S.pick = false; wakeOn(); A.render(); window.scrollTo(0, 0); },
    gymMod: function (b) { S.mod = b.dataset.v; S.grp = ''; A.render(); },
    gymGrp: function (b) { S.grp = b.dataset.v; A.render(); },
    gymEx: function (b) { S.exId = b.dataset.v; S.view = 'ex'; A.render(); window.scrollTo(0, 0); },
    gymStartTpl: function (b) {
      var t = tplById(b.dataset.v); if (act() && !window.confirm('Replace the workout in progress?')) return;
      var f = fitTpl(t, b.dataset.full ? 0 : minsPref(), gdb().prefs); startFromList(t.name, t.id, f.map(function (x) { return [x.id, x.sets, x.tier]; }));
      if (f.length < t.ex.length) A.toast('Fitted to about ' + f.mins + ' min');
    },
    gymMins: function (b) { gdb().prefs.mins = +b.dataset.v; save(); A.render(); },
    gymUnit: function (b) { setUnit(b.dataset.v); },
    gymTrim: function (b) {
      var a = act(), budget = +b.dataset.v, pf = gdb().prefs, keep = [], items = [];
      a.ex.forEach(function (e) { var d = e.sets.filter(function (s) { return s.done; }).length; if (d > 0) keep.push(e); else items.push({ id: e.id, sets: e.sets.length, tier: e.tier || 2, e: e }); });
      var fit = fitList(items.map(function (x) { return { id: x.id, sets: x.sets, tier: x.tier }; }), budget, pf);
      var out = []; a.ex.forEach(function (e) { if (keep.indexOf(e) >= 0) { out.push(e); return; } var f = fit.filter(function (x) { return x.id === e.id; })[0]; if (!f) return; while (e.sets.length > f.sets) e.sets.pop(); out.push(e); });
      var dropped = a.ex.length - out.length; a.ex = out; save(); A.toast(dropped ? 'Trimmed: about ' + leftMins(a) + ' min left (dropped ' + dropped + ')' : 'Already about ' + leftMins(a) + ' min left'); A.render();
    },
    gymStartEmpty: function () { if (act() && !window.confirm('Replace the workout in progress?')) return; startFromList('Workout ' + new Date().toLocaleDateString(), null, []); S.view = 'lib'; S.pick = true; A.render(); },
    gymAdd: function (b) {
      var a = act(); if (!a) { var ex = byId(b.dataset.v); startFromList(ex.n, null, [[ex.id, ex.sets]]); return; }
      a.ex.push(buildEx(b.dataset.v)); save(); A.toast('Added ' + byId(b.dataset.v).n); if (S.pick) { S.pick = false; S.view = 'work'; } A.render(); window.scrollTo(0, 0);
    },
    gymHelp: function (b) { S.help[b.dataset.v] = !S.help[b.dataset.v]; A.render(); },
    gymAdj: function (b) {
      var a = act(), ei = +b.dataset.ei, si = +b.dataset.si, e = a.ex[ei], ex = byId(e.id), s = e.sets[si], k = b.dataset.k, d = +b.dataset.d, inp = document.getElementById('gw_' + k + '_' + ei + '_' + si);
      if (k === 'w') { var v = (+s.w || 0) + d * incFor(ex, unit()); s.w = Math.max(0, clean(v)); } else { s.r = Math.max(0, (+s.r || 0) + d); }
      if (inp) inp.value = s[k]; save();
    },
    gymTog: function (b) {
      var a = act(), ei = +b.dataset.ei, si = +b.dataset.si, e = a.ex[ei], ex = byId(e.id), s = e.sets[si];
      if (!s.done && !(+s.r > 0)) { A.toast('Enter the reps first'); return; }
      s.done = !s.done; save(); refreshSet(ei, si);
      if (s.done) { var pr = setsDone(a); if (pr[0] < pr[1]) restStart(restFor(ex, gdb().prefs), 'Rest · ' + ex.n, ex.id); else { restStop(); A.toast('All sets done. Finish & save below 👇'); } }
    },
    gymAddSet: function (b) { var a = act(), e = a.ex[+b.dataset.ei], l = e.sets[e.sets.length - 1] || { w: null, r: byId(e.id).lo }; e.sets.push({ w: l.w, r: l.r, done: false }); save(); A.render(); },
    gymDelSet: function (b) { var e = act().ex[+b.dataset.ei]; if (e.sets.length > 1) { e.sets.pop(); save(); A.render(); } },
    gymDelEx: function (b) { var a = act(); a.ex.splice(+b.dataset.ei, 1); save(); A.render(); },
    gymAddAux: function (b) {
      var a = act(); if (!a) return; var t = tplById(b.dataset.v), f = fitTpl(t, +b.dataset.m || 10, gdb().prefs), have = {}, n = 0;
      a.ex.forEach(function (e) { have[e.id] = 1; });
      f.forEach(function (x) {
        if (have[x.id]) return; var e = buildEx(x.id), ex = byId(x.id); e.tier = 3;
        while (e.sets.length < x.sets) e.sets.push({ w: e.sets.length ? e.sets[e.sets.length - 1].w : null, r: ex.lo, done: false }); while (e.sets.length > x.sets) e.sets.pop();
        a.ex.push(e); n++;
      });
      save(); A.toast(n ? 'Added ' + t.short + ' block: ' + n + ' exercises, about ' + f.mins + ' min' : 'Those exercises are already in this workout'); A.render();
    },
    gymFinish: finish,
    gymDiscard: function () { if (!window.confirm('Discard this workout without saving?')) return; delete gdb().act[pid()]; save(); restStop(); wakeOff(); S.view = 'home'; A.render(); },
    gymRest: function (b) { restStart(+b.dataset.v, 'Rest'); },
    gymRestAdj: function (b) { if (R) { R.end += +b.dataset.v * 1000; R.total = Math.max(R.total, Math.ceil((R.end - Date.now()) / 1000)); if (R.fired) { R.fired = false; R.h = setInterval(restTick, 250); } restTick(); } },
    gymRestSkip: function () { restStop(); },
    gymRestSet: function (b) { var v = +b.dataset.v; if (R && R.exId) { var pf = gdb().prefs; pf.rest = pf.rest || {}; pf.rest[R.exId] = v; save(); A.toast('Rest for ' + byId(R.exId).n + ' set to ' + fmtClock(v)); } restStart(v, R ? R.label : 'Rest', R ? R.exId : null); if (S.view === 'work') A.render(); },
    gymSaveRoutine: function (b) {
      var v = b.dataset.v, name, list;
      if (v === 'act') { var a = act(); name = a.name; list = a.ex.map(function (e) { return [e.id, e.sets.length]; }); } else { var t = tplById(v); name = t.name; list = t.ex.map(function (i) { return [i[0], i[1]]; }); }
      var days = [], today = (new Date().getDay() + 6) % 7; days.push(today);
      routines().push({ id: 'r' + Date.now().toString(36), name: name, ex: list, days: days, time: '07:30', remind: false });
      save(); A.toast('Saved. Set its days and time on the Gym home screen.'); if (v === 'act') { S.view = 'home'; } A.render(); window.scrollTo(0, 0);
    },
    gymRoutineStart: function (b) { var r = routineById(b.dataset.v); if (!r) return; if (act() && !window.confirm('Replace the workout in progress?')) return; startFromList(r.name, null, r.ex); },
    gymRoutineDel: function (b) { if (!window.confirm('Delete this routine?')) return; var g = gdb(); g.routines[pid()] = routines().filter(function (r) { return r.id !== b.dataset.id; }); save(); A.schedule(); A.render(); },
    gymRDay: function (b) { var r = routineById(b.dataset.id), d = +b.dataset.v, i = r.days.indexOf(d); if (i >= 0) r.days.splice(i, 1); else r.days.push(d); r.days.sort(); save(); A.schedule(); A.render(); }
  };

  // ----- reminders (called from fd-app schedule()) -----
  function allRoutines() { var out = [], d = A ? A.DB() : null; if (!d || !d.gym) return out; Object.keys(d.gym.routines || {}).forEach(function (k) { (d.gym.routines[k] || []).forEach(function (r) { if (r.remind && r.days.length) out.push(r); }); }); return out; }
  api.nativeReminders = function () {
    var out = [], n = 0; allRoutines().forEach(function (r, ri) { var pr = String(r.time || '07:30').split(':'); r.days.forEach(function (d) { out.push({ id: 3000 + ri * 10 + d, title: '🏋️ Workout time', body: r.name + ' is on your plan today.', schedule: { on: { weekday: ((d + 1) % 7) + 1, hour: +pr[0], minute: +pr[1] }, allowWhileIdle: true }, smallIcon: 'ic_stat_notify' }); }); }); return out;
  };
  api.webReminders = function () {
    var now = new Date(); return allRoutines().map(function (r) { var d = nextOccurrence(r.days, r.time, now); return d ? { ms: d - now, title: '🏋️ Workout time', body: r.name + ' is on your plan today.' } : null; }).filter(Boolean);
  };

  // ----- wire up -----
  var CSS = '.gy-top{display:flex;justify-content:space-between;align-items:center}.gy-btnrow{display:flex;gap:8px;flex-wrap:wrap}.gy-btnrow>.btn-secondary,.gy-btnrow>.btn-primary{flex:1;width:auto}' +
    '.gy-ex{padding:12px}.gy-exh{display:flex;gap:10px;align-items:center;cursor:pointer}.gy-thumb{width:58px;height:58px;border-radius:10px;object-fit:cover;background:#fff;flex-shrink:0}.gy-nothumb{display:flex;align-items:center;justify-content:center;background:var(--bg);font-size:1.5rem}' +
    '.gy-img{width:100%;border-radius:10px;background:#fff}.gy-img.gy-thumb{width:58px;height:58px;object-fit:cover}body.gy-resting #view{padding-bottom:190px}.gy-imgs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}.gy-imgs .gy-img{max-height:190px;object-fit:contain}.gy-help{margin-top:8px;padding:10px;background:var(--bg);border-radius:10px}' +
    '.gy-cues{padding-left:18px;font-size:.8rem;line-height:1.55;color:#cbd5e1}.gy-cues li{margin-bottom:4px}.gy-warn{color:#fbbf24;line-height:1.5;margin-top:6px}' +
    '.gy-set{display:flex;align-items:center;gap:5px;margin-bottom:7px;padding:3px;border-radius:10px}.gy-set.done{background:#14301f}.gy-sn{width:18px;text-align:center;color:var(--mut);font-size:.75rem}' +
    '.gy-in{background:var(--bg);color:#fff;border:1px solid var(--line);border-radius:8px;padding:9px 4px;font-size:1rem;text-align:center;min-width:0}.gy-w{width:66px}.gy-r{width:58px}.gy-x{color:var(--mut)}' +
    '.gy-pm{background:var(--line);color:#fff;border:none;border-radius:8px;width:30px;height:38px;font-size:1.1rem;font-weight:700;cursor:pointer}.gy-ck{margin-left:auto;background:var(--bg);color:#4ade80;border:1px solid #166534;border-radius:10px;width:44px;height:38px;font-size:1.2rem;font-weight:800;cursor:pointer}.gy-set.done .gy-ck{background:#16a34a;color:#fff}' +
    '.gy-lrow{display:flex;align-items:center;gap:10px;padding:8px 0;border-bottom:1px solid var(--bg)}.gy-lrow:last-child{border-bottom:none}' +
    '.gy-week{display:grid;grid-template-columns:repeat(7,1fr);gap:4px}.gy-day{text-align:center;border-radius:10px;padding:5px 1px;min-height:84px}.gy-day.today{background:#2a1a10;outline:1px solid var(--acc)}.gy-dn{font-weight:700;font-size:.85rem}.gy-dm{font-size:.8rem;margin:2px 0}.gy-rn{background:#1e3a5f;color:#93c5fd;border-radius:6px;font-size:.55rem;padding:2px 1px;margin-top:2px;cursor:pointer;overflow:hidden}' +
    '.gy-rest{position:fixed;left:50%;transform:translateX(-50%);bottom:calc(14px + env(safe-area-inset-bottom));width:min(456px,calc(100% - 24px));background:#0b1220;border:1px solid var(--acc);border-radius:16px;padding:10px 14px;display:flex;align-items:center;justify-content:space-between;gap:10px;z-index:30;box-shadow:0 8px 30px rgba(0,0,0,.5)}.gy-rest-main{flex:1}.gy-rest-num{font-size:1.9rem;font-weight:800;line-height:1.1}.gy-rest-num.go{color:#4ade80}.gy-rest-btns{display:flex;gap:8px;align-items:center}.gy-presets{width:100%;display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:8px}.gy-bar{height:5px;background:var(--line);border-radius:9px;margin-top:6px;overflow:hidden}.gy-bar>div{height:100%;background:var(--acc);transition:width .25s linear}';

  function init() {
    if (!window.FD_UI) return; var u = window.FD_UI;
    A = { DB: u.DB, P: u.P, E: u.E, esc: u.esc, save: u.save, toast: u.toast, today: u.today, wUnit: u.wUnit, render: u.render, schedule: u.schedule };
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    for (var k in ACT) u.ACT[k] = ACT[k];
    document.addEventListener('input', function (e) {
      var t = e.target, a;
      if (t.id === 'gyQ') { S.q = t.value; var l = document.getElementById('gyList'); if (l) l.innerHTML = libList(); return; }
      if (t.dataset && t.dataset.gw && (a = act())) { var s = a.ex[+t.dataset.ei].sets[+t.dataset.si]; s[t.dataset.gw] = t.value === '' ? null : parseFloat(t.value); save(); return; }
      if (t.dataset && t.dataset.gr && (t.dataset.gr === 'name' || t.dataset.gr === 'time')) { var r = routineById(t.dataset.id); if (r) { r[t.dataset.gr] = t.value; save(); if (t.dataset.gr === 'time') A.schedule(); } }
    });
    document.addEventListener('change', function (e) {
      var t = e.target;
      if (t.dataset && t.dataset.gr === 'remind') { var r = routineById(t.dataset.id); if (r) { r.remind = t.checked; save(); A.schedule(); if (t.checked && !A.DB().notif.enabled) A.toast('Switch notifications on under Family › Reminders'); } }
      if (t.dataset && t.dataset.gp === 'sound') { gdb().prefs.sound = t.checked; save(); }
    });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible') { if (act()) wakeOn(); if (R) restTick(); } });
  }
  api.view = view; api.after = function () {}; api.ACT = ACT; api._state = S;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  return api;
});
