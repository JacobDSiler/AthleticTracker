import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const G = require('../fd-gym.js');
const NOW = Date.UTC(2026, 10, 30, 8, 0, 0), H = 36e5, DAY = 864e5;
const ex = G.byId;

test('library is complete and consistent', () => {
  const D = G.DATA;
  assert.ok(D.EX.length >= 60);
  const ids = new Set(D.EX.map(e => e.id));
  assert.equal(ids.size, D.EX.length, 'unique ids');
  for (const m of ['lift', 'cali', 'prehab']) assert.ok(D.EX.filter(e => e.mod === m).length >= 15, m);
  for (const e of D.EX) {
    assert.ok(e.cues.length >= 3 && e.mist && e.lo < e.hi && e.rest > 0, e.id);
    assert.ok(D.GRP[e.g], e.id + ' group');
    for (const i of e.img) assert.match(i, /^[\w\-]+\/\d\.jpg$/);
  }
  for (const t of D.TPL) for (const [id, n] of t.ex) { assert.ok(ids.has(id), t.id + ' ' + id); assert.ok(n >= 1 && n <= 5); }
});

test('first time: no weight guess, rep floor', () => {
  const s = G.suggest(ex('squat'), null, NOW, 'kg');
  assert.equal(s.first, true); assert.equal(s.sets.length, 4); assert.equal(s.sets[0].w, null); assert.equal(s.sets[0].r, 5);
  assert.equal(G.suggest(ex('pullup'), null, NOW, 'kg').sets[0].w, 0, 'bodyweight starts at 0 added');
});

test('under 24h: repeat last numbers, no progression', () => {
  const last = { ts: NOW - 5 * H, sets: [{ w: 80, r: 8 }, { w: 80, r: 8 }, { w: 80, r: 8 }] };
  const s = G.suggest(ex('squat'), last, NOW, 'kg');
  assert.deepEqual(s.sets.map(x => [x.w, x.r]), [[80, 8], [80, 8], [80, 8]]);
  assert.equal(s.bump, false); assert.match(s.note, /24 hours/);
});

test('24h+: all sets at top of range adds weight and resets reps', () => {
  const last = { ts: NOW - 30 * H, sets: [{ w: 80, r: 8 }, { w: 80, r: 8 }, { w: 80, r: 8 }, { w: 80, r: 8 }] };
  const s = G.suggest(ex('squat'), last, NOW, 'kg');
  assert.equal(s.bump, true); assert.ok(s.sets.every(x => x.w === 82.5 && x.r === 5));
});

test('24h+: otherwise +1 rep per set, capped at top of range', () => {
  const last = { ts: NOW - 3 * DAY, sets: [{ w: 60, r: 6 }, { w: 60, r: 5 }, { w: 60, r: 8 }] };
  const s = G.suggest(ex('squat'), last, NOW, 'kg');
  assert.deepEqual(s.sets.map(x => [x.w, x.r]), [[60, 7], [60, 6], [60, 8]]);
  assert.equal(s.bump, false);
});

test('pounds use sensible plate steps', () => {
  assert.equal(G.incFor(ex('squat'), 'kg'), 2.5); assert.equal(G.incFor(ex('squat'), 'lb'), 5);
  assert.equal(G.incFor(ex('curl'), 'lb'), 2.5); assert.equal(G.incFor(ex('goblet'), 'lb'), 5);
  const last = { ts: NOW - 2 * DAY, sets: [{ w: 185, r: 8 }, { w: 185, r: 8 }] };
  assert.equal(G.suggest(ex('squat'), last, NOW, 'lb').sets[0].w, 190);
});

test('bodyweight pull-up progresses reps then adds belt weight', () => {
  const part = G.suggest(ex('pullup'), { ts: NOW - 2 * DAY, sets: [{ w: 0, r: 6 }, { w: 0, r: 5 }] }, NOW, 'kg');
  assert.deepEqual(part.sets.map(x => [x.w, x.r]), [[0, 7], [0, 6]]);
  const top = G.suggest(ex('pullup'), { ts: NOW - 2 * DAY, sets: [{ w: 0, r: 10 }, { w: 0, r: 10 }] }, NOW, 'kg');
  assert.equal(top.bump, true); assert.equal(top.sets[0].w, 2.5); assert.equal(top.sets[0].r, 4);
});

test('reps-only and hold exercises level up instead of adding load', () => {
  const pu = G.suggest(ex('pushup'), { ts: NOW - 2 * DAY, sets: [{ w: 0, r: 20 }, { w: 0, r: 20 }] }, NOW, 'kg');
  assert.equal(pu.level, true); assert.match(pu.note, /Decline push-up/);
  const pl = G.suggest(ex('plank'), { ts: NOW - 2 * DAY, sets: [{ w: 0, r: 40 }] }, NOW, 'kg');
  assert.equal(pl.sets[0].r, 45); assert.equal(pl.level, false);
  assert.equal(G.suggest(ex('plank'), { ts: NOW - 2 * DAY, sets: [{ w: 0, r: 60 }] }, NOW, 'kg').level, true);
});

test('long break triggers a gentle deload', () => {
  const s = G.suggest(ex('bench'), { ts: NOW - 40 * DAY, sets: [{ w: 100, r: 5 }, { w: 100, r: 5 }] }, NOW, 'kg');
  assert.equal(s.sets[0].w, 90); assert.match(s.note, /lighter/);
});

test('lastOf finds the most recent entry for an exercise', () => {
  const h = [{ ts: 1, ex: [{ id: 'squat', sets: [{ w: 50, r: 5 }] }] }, { ts: 2, ex: [{ id: 'bench', sets: [{ w: 40, r: 5 }] }] }, { ts: 3, ex: [{ id: 'squat', sets: [{ w: 60, r: 5 }] }] }];
  assert.equal(G.lastOf(h, 'squat').sets[0].w, 60); assert.equal(G.lastOf(h, 'row'), null);
});

test('recommendation: squat day first with no history; legs day recently done pushes it down', () => {
  assert.equal(G.recommend([], NOW)[0].tpl.id, 'squat-scap');
  const hist = [{ ts: NOW - 6 * 36e5, ex: [{ id: 'squat', sets: [{ w: 100, r: 5 }] }, { id: 'facepull', sets: [{ w: 20, r: 15 }] }] }];
  const r = G.recommend(hist, NOW);
  assert.notEqual(r[0].tpl.id, 'squat-scap'); assert.ok(r.every(x => x.tpl.mins >= 30));
  const heavyPull = [{ ts: NOW - 2 * DAY, ex: [{ id: 'dl', sets: [{ w: 140, r: 3 }] }, { id: 'curl', sets: [{ w: 14, r: 10 }] }, { id: 'pulldown', sets: [{ w: 60, r: 10 }] }] }];
  assert.equal(G.recommend(heavyPull, NOW)[0].tpl.id, 'squat-scap', 'legs/scap waiting longest');
});

test('estimated 1RM and formatting helpers', () => {
  assert.ok(Math.abs(G.est1rm(100, 5) - 116.67) < 0.1); assert.equal(G.est1rm(0, 5), 0);
  assert.equal(G.fmtSets([{ w: 80, r: 5 }, { w: 0, r: 12 }], ex('squat')), '80×5, 12');
  assert.equal(G.fmtClock(150), '2:30');
});

test('weekday reminders pick the next matching day', () => {
  const mon = new Date(2026, 10, 30, 9, 0, 0); // Monday 30 Nov 2026
  assert.equal(mon.getDay(), 1);
  const same = G.nextOccurrence([0], '10:30', mon); assert.equal(same.getDate(), 30); assert.equal(same.getHours(), 10);
  const next = G.nextOccurrence([0], '08:00', mon); assert.equal(next.getDate(), 7);
  const wed = G.nextOccurrence([2, 4], '07:30', mon); assert.equal(wed.getDate(), 2);
  assert.equal(G.nextOccurrence([], '07:30', mon), null);
});

test('time budget keeps essentials, drops optional work first, never tier 1', () => {
  const t = G.DATA.TPL.find(x => x.id === 'squat-scap'), pf = {};
  const full = G.fitTpl(t, 0, pf); assert.equal(full.length, t.ex.length);
  const f45 = G.fitTpl(t, 45, pf), ids = f45.map(x => x.id);
  assert.ok(f45.mins <= 45); assert.ok(ids.includes('squat') && ids.includes('facepull') && ids.includes('csrow') && ids.includes('bandpa'));
  assert.ok(!ids.includes('calf') && !ids.includes('pallof') && !ids.includes('yraise'));
  const f30 = G.fitTpl(t, 30, pf); assert.ok(f30.mins <= 32); assert.ok(f30.map(x => x.id).includes('squat'));
  const f10 = G.fitTpl(t, 10, pf); assert.ok(f10.map(x => x.id).includes('squat'), 'tier 1 is never dropped'); assert.ok(f10.every(x => x.sets >= 2));
});

test('remembered rest per exercise overrides the default and changes the time estimate', () => {
  const sq = G.byId('squat');
  assert.equal(G.restFor(sq, {}), 150); assert.equal(G.restFor(sq, { rest: { squat: 90 } }), 90);
  assert.ok(G.estMins(sq, 4, { rest: { squat: 60 } }) < G.estMins(sq, 4, {}));
});

test('unit conversion rounds sensibly and leaves blanks alone', () => {
  assert.equal(G.convertWeight(82.5, 'kg', 'lb'), 182); assert.equal(G.convertWeight(185, 'lb', 'kg'), 84);
  assert.equal(G.convertWeight(0, 'kg', 'lb'), 0); assert.equal(G.convertWeight(null, 'kg', 'lb'), null); assert.equal(G.convertWeight(50, 'kg', 'kg'), 50);
});

test('bulletproofing templates: valid, auxiliary, excluded from daily suggestions, fit into a 10 minute block', () => {
  const aux = G.DATA.TPL.filter(t => t.aux);
  assert.equal(aux.length, 3);
  const ids = G.DATA.TPL.map(t => t.id); assert.ok(ids.includes('bulletproof') && ids.includes('bulletproof-hips') && ids.includes('bulletproof-arms'));
  assert.ok(G.recommend([], NOW).every(r => !r.tpl.aux));
  const shoulders = G.DATA.TPL.find(t => t.id === 'bulletproof').ex.map(i => i[0]);
  for (const need of ['sler', 'bandir', 'yraise', 'ttraise', 'scappush', 'facepull', 'wallslide']) assert.ok(shoulders.includes(need), need);
  for (const t of aux) { const f = G.fitTpl(t, 10, {}); assert.ok(f.length >= 3 && f.mins <= 11, t.id + ' ' + f.mins); assert.equal(f.filter(x => x.tier === 1).length, t.ex.filter(i => i[2] === 1).length, t.id + ' keeps every tier 1 exercise'); }
  for (const id of ['sler', 'bandir', 'ttraise', 'chintuck', 'neckiso', 'wristext', 'wristflex', 'revcurl', 'pronsup', 'sidehip', 'tke', 'tibraise', 'stepdown', 'seatcalf']) { const e = G.byId(id); assert.ok(e && e.mod === 'prehab' && e.cues.length >= 3, id); }
});

test('lastTplTs recognises a completed auxiliary session by its core exercises', () => {
  const t = G.DATA.TPL.find(x => x.id === 'bulletproof');
  assert.equal(G.lastTplTs([], t), null);
  const done = [{ ts: 111, ex: ['wallslide', 'sler', 'yraise', 'scappush', 'facepull'].map(id => ({ id, sets: [{ w: 0, r: 10 }] })) }];
  assert.equal(G.lastTplTs(done, t), 111);
  assert.equal(G.lastTplTs([{ ts: 5, ex: [{ id: 'squat', sets: [{ w: 100, r: 5 }] }] }], t), null);
});
