// Pruebas del motor en tiempo real paso a paso (cmsf2-rt/2).  Uso: node src/sim/rt.test.mjs
import { makeRng } from './live.js';
import { initState, advance, runAll, toOutput, makeRnd, pathOf, radar, ENGINE_VERSION, COMPOUNDS, f2Sets, asF2, context, F2 } from './rt.js';

import { liveTower, keepTrails, trailAt, replayPositions } from '../lib/timing.js';

const fail = (m) => { console.error('✗ ' + m); process.exit(1); };
const ok = (m) => console.log('✓ ' + m);
const rnd = (n) => makeRnd(makeRng((n * 7919 + 99).toString(16).padStart(32, 'c3d4')).u);
const physics = { brakes: true, tyre: true, ers: true, drs: true, dirty: true, evo: true };
export function makeInput({ session = 'carrera', n = 20, laps = 20, rain = 0, kind = 'mixto', sprint = false, extra = {} } = {}) {
  const drivers = [...Array(n)].map((_, i) => ({ id: i + 1, name: 'Piloto ' + (i + 1), team_id: (i >> 1) + 1, rating: 90 - i, number: i + 1 })), teams = [...new Set(drivers.map((d) => d.team_id))];
  return { engine: ENGINE_VERSION, race: { id: 1, name: 'GP de Prueba', round: 1, sprint, session }, grid: drivers.map((d) => d.id), physics, features: { team_orders: true, team_radios: true, defend_v2: true, box_v2: true },
    circuit: { slug: 'x', name: 'X', laps, real_laps: 53, base_lap_ms: 88000, kind, overtaking: 55, pit_loss_ms: 21000, corners: ['la 1'], turns: 14, drs_zones: 2, tyre_life: { S: 0.3, M: 0.5, H: 0.72 } },
    format: session.startsWith('practica') ? { duration_ms: 1500000 } : session.startsWith('clasificacion') ? { q1_ms: 1500000 } : undefined,
    tyre_sets: { default: f2Sets(kind) }, weather: { air_c: 22, track_c: 33, wind_kmh: 6, wind_dir: 90, humidity: 50, rain_prob: rain }, teams: teams.map((id) => ({ id, name: 'Equipo ' + id })), drivers,
    cars: teams.map((id) => ({ team_id: id, power: 60, drag: 45, downforce: 60, grip: 60, efficiency: 55, tyre_wear: 55, reliability: 60, pit_crew: 60 })), ...extra };
}
/** Como lo corre el servidor: cada ~3 s, guardando el estado como JSON y con las órdenes que llegaron hasta ese momento. */
function live(input, seed, decisions, onTick) {
  const R = rnd(seed); let st = JSON.parse(JSON.stringify(initState(input, R)));
  const all = { laps: [], events: [], weather: [] }; let h = 0, steps = 0;
  while (!st.done && steps++ < 20000) {
    h += 3000;
    const got = advance(st, input, R, decisions.filter((d) => d.t <= h), h);
    for (const x of got.laps) if (x.total_ms > h) fail(`vuelta del futuro (${x.total_ms} > ${h})`);
    for (const x of got.events) if (x.t > h && !/reanuda/.test(x.text)) fail(`evento del futuro (${x.t} > ${h}): ${x.text}`);
    for (const k of ['laps', 'events', 'weather']) all[k].push(...got[k]);
    for (const c of Object.values(st.cars)) {
      const p = pathOf(st, c); if (!p) continue;
      for (let i = 1; i < p.length; i++) if (p[i][0] < p[i - 1][0] - 1e-6 || p[i][1] < p[i - 1][1]) fail(`camino para atrás del auto ${c.id}: ${JSON.stringify(p)}`);
    }
    onTick?.(st, h);
    st = JSON.parse(JSON.stringify(st));
  }
  if (!st.done) fail('no terminó');
  return { ...toOutput(st, all), state: st };
}
const base = (o) => { if (new Set(o.events.map((e) => e.seq)).size !== o.events.length) fail('seq repetido'); for (const c of Object.values(o.state?.cars ?? {})) for (const k of ['wear', 'bat', 'brk', 'tt']) if (c[k] != null && !Number.isFinite(c[k])) fail(`${k} inválido`); };

// 1) De a pedacitos (como el servidor) = de una, y nada del futuro
for (const [i, cfg] of [{}, { rain: 95 }, { kind: 'lento' }, { kind: 'velocidad', laps: 12, sprint: true, session: 'sprint' }, { session: 'practica1' }, { session: 'practica2', rain: 90 }, { session: 'clasificacion' }, { session: 'clasificacion', rain: 95 }].entries()) {
  const input = makeInput(cfg), a = live(input, i + 1, []), b = runAll(input, rnd(i + 1), []); base(a);
  if (JSON.stringify(a.results) !== JSON.stringify(b.results) || a.events.length !== b.events.length) fail(`caso ${i}: de a pedacitos ≠ de una`);
  if (a.results.length !== 20 || new Set(a.results.map((r) => r.driver_id)).size !== 20) fail('faltan autos en el resultado');
  ok(`${input.race.session}${cfg.rain ? ' con lluvia' : ''} (${cfg.kind ?? 'mixto'}): ${a.laps.length} vueltas, ${a.events.length} eventos`);
}
// 2) Parada pedida, cancelada y cambio de goma
{
  const input = makeInput({ laps: 14 }); let seen = 0;
  for (const seed of [21, 22, 23, 24, 25, 26]) for (const cancel of [false, true]) {
    // Como un jefe: pide la parada al empezar la vuelta 5 y, si cancela, lo hace a mitad de esa vuelta
    const dec = [{ id: 1, t: 10, driver_id: 5, kind: 'manual' }]; let asked = null, off = false;
    const o = live(input, seed, dec, (st, h) => {
      const c = st.cars[5]; if (c.out || c.done || c.laps < 4) return;
      if (!asked && !c.limp && c.k < 6) { asked = c.laps + 1; dec.push({ id: 2, t: h, driver_id: 5, kind: 'box', value: { tyre: 'H' } }); } else if (cancel && asked && !off) { if (c.laps + 1 !== asked || c.k >= 18) fail('la prueba canceló tarde'); off = true; dec.push({ id: 3, t: h, driver_id: 5, kind: 'cancel_box' }); }
    });
    const pits = o.events.filter((e) => e.kind === 'pit' && e.drivers[0] === 5);
    if (!asked || o.state.cars[5].out || o.events.some((e) => e.kind === 'incident' && e.drivers[0] === 5)) continue; // abandonó o pinchó: entra igual
    if (pits.some((e) => /bandera roja/.test(e.text))) continue;
    if (cancel ? pits.length : pits.length !== 1 || !/duro/.test(pits[0].text) || pits[0].lap !== asked) fail(`semilla ${seed}: ${cancel ? 'paró igual después de cancelar' : 'la orden no se cumplió una sola vez'} (${pits.map((e) => e.lap + ' ' + e.text)})`);
    seen++;
  }
  if (seen < 4) fail('muy pocos casos de boxes');
  ok(`boxes: la orden se cumple una vez y la cancelación vale (${seen} casos)`);
}
// 3) Las órdenes pegan enseguida: frenos y ritmo a mitad de vuelta. No hay batería (una orden vieja de ERS no hace nada)
{
  const input = makeInput({ laps: 14 }), at = {};
  live(input, 31, [{ id: 1, t: 100000, driver_id: 8, kind: 'ers', value: 'attack' }, { id: 2, t: 100000, driver_id: 8, kind: 'pace', value: 'push' }, { id: 3, t: 400000, driver_id: 8, kind: 'pace', value: 'conserve' }], (st, h) => { at[h] = { ...st.cars[8] }; });
  if (at[111000].pace !== 'push') fail('la orden no se aplicó en 10 s');
  if (at[111000].bat != null || at[111000].ers != null) fail('un F2 no tiene batería');
  if (!(at[492000].brk < at[399000].brk - 15)) fail(`los frenos no se enfriaron en una vuelta (${at[399000].brk} → ${at[492000].brk})`);
  ok(`frenos: ${at[399000].brk} % atacando → ${at[492000].brk} % una vuelta después de cuidar; sin batería`);
}
// 4) Bandera roja a mano, retiro, dejar pasar, defender y órdenes rotas: no se cuelga
{
  const input = makeInput({ laps: 12, extra: { grid_penalties: [{ team_id: 1, places: 5, driver_id: 1 }], pit_start: [{ driver_id: 2 }] } });
  const o = live(input, 41, [{ id: 1, t: 200000, driver_id: 0, kind: 'red', value: { minutes: 2 } }, { id: 2, t: 500000, driver_id: 9, kind: 'retire' }, { id: 3, t: 450000, driver_id: 3, kind: 'let_pass', value: { for: 4 } }, { id: 4, t: 450000, driver_id: 6, kind: 'defend', value: {} },
    { id: 5, t: 100000, driver_id: 7, kind: 'plan', value: { stints: [{ tyre: 'X' }, null, { tyre: 'H', until: 'a' }] } }, { id: 6, t: 100000, driver_id: 8, kind: 'box', value: null }]);
  if (o.results.find((r) => r.driver_id === 9).status !== 'dnf') fail('no retiró el auto'); if (o.state.grid.at(-1) !== 2) fail('el de boxes no largó último');
  ok('bandera roja, retiro, sanción sólo al auto sancionado y órdenes inválidas');
}
{ // sin autos o sin grilla
  runAll(makeInput({ n: 0 }), rnd(1)); runAll(makeInput({ n: 0, session: 'clasificacion' }), rnd(1)); runAll(makeInput({ n: 1, laps: 5 }), rnd(1)); const i = makeInput(); delete i.grid; runAll(i, rnd(2)); ok('sesiones vacías o sin grilla no rompen');
  const s = initState(makeInput({ rain: 95 }), rnd(3)), r = radar(s, makeInput()); if (!Array.isArray(r) || r.length < 5) fail('radar'); ok('radar');
}
// 5) La transmisión (7 s atrasada): nadie va para atrás ni salta, y el orden en la meta es el oficial
{
  const input = makeInput({ laps: 8 }), by = new Map(); let pos = null; const last = {}; let jump = 0, checked = 0, bad = 0;
  const R = rnd(51), st = initState(input, R), all = { laps: [], events: [], weather: [] }; let h = 0;
  const cars = () => Object.values(st.cars).map((c) => ({ id: c.id, w: c.out ? 'out' : c.done ? 'fin' : 'track', s: c.sec, t0: c.tStart, te: c.tEnd, ls: c.lapStart, sm: c.secMs, lap: c.laps, ...(c.out ? {} : { tr: c.nx ? [...c.tr, c.nx] : c.tr }) }));
  while (!st.done) {
    h += 3000; const g = advance(st, input, R, [], h);
    for (const l of g.laps) { if (l.lap_ms == null) continue; if (!by.has(l.driver_id)) by.set(l.driver_id, []); by.get(l.driver_id).push(l); }
    pos = keepTrails(pos, JSON.parse(JSON.stringify({ kind: 'race', cars: cars() })));
    for (let t = Math.max(0, h - 10000); t < h - 7000; t += 250) {
      const tw = liveTower(pos, by, t);
      for (const [id, x] of tw) { if (x.out) continue; if (last[id] != null) { if (x.p < last[id] - 1e-6) fail(`auto ${id} para atrás en ${t}: ${last[id]} → ${x.p}`); jump = Math.max(jump, x.p - last[id]); } last[id] = x.p; if (x.intMs != null && x.intMs > 60000) bad++; }
      checked++;
    }
  }
  if (jump > 0.02) fail(`salto de ${(jump * 100).toFixed(1)} % de vuelta en un cuarto de segundo`); if (bad) fail(`${bad} diferencias absurdas`);
  ok(`transmisión continua: ${checked} cuadros sin saltos (máximo ${(jump * 100).toFixed(2)} % de vuelta por cuadro)`);
}
{ // Clasificación: una sola tanda, ordenada por tiempo
  for (let k = 0; k < 8; k++) {
    const q = runAll(makeInput({ session: 'clasificacion', extra: { grid: undefined } }), rnd(70 + k)).quali;
    if (q.some((r) => r.q2 != null || r.q3 != null || r.best !== r.q1)) fail('la F2 tiene una sola tanda');
    for (let i = 1; i < q.length; i++) if ((q[i].best ?? 9e9) < (q[i - 1].best ?? 9e9)) fail('clasificación desordenada');
  }
  ok('clasificación: una sola tanda, ordenada por tiempo');
}
{ // Reglas de la F2: gomas, parada obligatoria y dos compuestos
  const { COMPOUNDS: page } = await import('data:text/javascript,' + encodeURIComponent((await import('node:fs')).readFileSync(new URL('../lib/sim.js', import.meta.url), 'utf8').match(/export const COMPOUNDS = .*/)[0]));
  if (JSON.stringify(page) !== JSON.stringify(COMPOUNDS)) fail('los compuestos de la página no son los del motor');
  const idx = (await import('node:fs')).readFileSync(new URL('../../../supabase/functions/simulate-race/index.ts', import.meta.url), 'utf8');
  for (const [k, [o, p]] of Object.entries(COMPOUNDS)) if (!idx.includes(`${k}: ['${o}', '${p}']`)) fail('los compuestos del servidor no son los del motor');
  if (!idx.includes(`'${ENGINE_VERSION}'`)) fail('el servidor pide otra versión del motor');
  if (asF2('M', ['S', 'H']) !== 'H' || asF2('H', ['S', 'M']) !== 'M' || asF2('S', ['M', 'H']) !== 'M' || asF2('I', ['S', 'M']) !== 'W') fail('compuesto equivalente');
  let stops = 0, n = 0, pen = 0, moj = 0;
  for (const kind of ['lento', 'mixto', 'velocidad']) for (let s = 0; s < 8; s++) for (const laps of [15, 30]) for (const rain of [0, s % 2 ? 90 : 0]) {
    const input = makeInput({ kind, laps, rain, extra: s % 3 ? {} : { custom_strategies: [{ driver_id: 4, start: 'M', stops: [{ pct: 0.5, tyre: 'I' }] }] } }), o = runAll(input, rnd(1200 + s * 7 + laps)), X = context(input);
    if (o.weather.some((w) => w.wet > 0.36)) { moj++; if (o.events.some((e) => /\+30 segundos/.test(e.text) && /obligatoria|compuestos/.test(e.text))) fail('sancionó en una carrera de mojado'); continue; } // no obliga a nada
    const by = new Map(); for (const l of o.laps) by.set(l.driver_id, [...(by.get(l.driver_id) ?? []), l]);
    for (const l of o.laps) if (l.tyre && l.tyre !== 'W' && !COMPOUNDS[kind].includes(l.tyre)) fail(`${kind}: ${l.tyre} no existe este fin de semana`);
    for (const x of o.results.filter((y) => y.status === 'fin')) {
      n++; stops += x.pits; const used = new Set(by.get(x.driver_id).map((l) => l.tyre)), plus = o.events.some((e) => /\+30 segundos/.test(e.text) && e.drivers.includes(x.driver_id)); if (plus) pen++;
      if (!plus && (x.pits < 1 || (used.size < 2 && !used.has('W')))) fail(`${kind} ${laps} v: el ${x.driver_id} terminó sin cumplir (${[...used]}, ${x.pits} paradas) y sin sanción`);
    }
    if (X.minStop < 1 || X.minStop > F2.minStop) fail('vuelta de la parada obligatoria');
  }
  if (moj < 5) fail(`pocas carreras de mojado (${moj})`);
  if (pen > n * 0.02) fail(`el automático se olvida de la parada obligatoria (${pen} de ${n})`);
  const one = (value) => runAll(makeInput({ laps: 30, extra: {} }), rnd(1300), [{ id: 1, t: 10, driver_id: 5, kind: 'manual' }, ...value]);
  const none = one([]); if (none.results.find((x) => x.driver_id === 5).status === 'fin' && !none.events.some((e) => /\+30 segundos/.test(e.text) && e.drivers.includes(5)) && none.results.find((x) => x.driver_id === 5).pits === 0) fail('sin parar no hubo sanción');
  for (let s = 0; s < 6; s++) { const o = runAll(makeInput({ session: 'sprint', sprint: true, laps: 20 }), rnd(1400 + s)); if (o.events.some((e) => /\+30 segundos/.test(e.text))) fail('la sprint no tiene parada obligatoria'); }
  ok(`reglas F2: ${n} autos cumplieron (${(stops / n).toFixed(2)} paradas de promedio, ${pen} sancionados), sprint sin parada obligatoria, ninguna sanción en ${moj} carreras de mojado`);
}
{ // Torre de la repetición: en la meta da el resultado oficial, al empezar da la grilla y las diferencias siempre crecen
  const input = makeInput({ laps: 15, rain: 40 }), o = runAll(input, rnd(81)), by = new Map();
  for (const r of o.laps) { if (!by.has(r.driver_id)) by.set(r.driver_id, []); by.get(r.driver_id).push(r); }
  for (const a of by.values()) a.sort((x, y) => x.lap - y.lap);
  const at = (t) => [...liveTower(replayPositions(by, t, input.grid), by, t, input.grid)].sort((a, b) => a[1].pos - b[1].pos);
  const got = at(9e9).map((x) => x[0]).join(), want = o.results.map((r) => r.driver_id).join();
  if (got !== want) fail(`torre final ${got} ≠ resultado ${want}`);
  if (at(0).map((x) => x[0]).join() !== input.grid.join()) fail('al empezar no es la grilla');
  for (let t = 1000; t < 15 * 100000; t += 1700) { let g = -1; for (const [, v] of at(t)) { if (v.out || v.lapsDown || v.gapMs == null) continue; if (v.gapMs < g - 60) fail(`diferencias desordenadas en ${t}`); g = Math.max(g, v.gapMs); } }
  ok('repetición: orden de la grilla al empezar, resultado oficial al final y diferencias ordenadas');
}
{ // Circuito real (sectores y rectas medidos): cada sector dura lo suyo, el auto de motor gana en las rectas y el de carga en las curvas
  const { trazado } = await import('../../../supabase/functions/simulate-race/trazados.js'), med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
  const run = (slug, ex) => runAll(makeInput({ laps: 12, session: 'sprint', sprint: true /* sin paradas: se miden vueltas limpias */, extra: { circuit: { ...makeInput({ laps: 12 }).circuit, ...(slug ? trazado(slug) : {}) }, ...ex } }), rnd(90));
  const share = (o, id) => { const L = o.laps.filter((l) => l.secs && l.lap > 3 && l.lap < 9 && (!id || l.driver_id === id)); return [0, 1, 2].map((k) => med(L.map((l) => l.secs[k] / l.lap_ms))); };
  for (const slug of ['spa-francorchamps', 'suzuka', 'yas-marina', 'montecarlo']) {
    const want = trazado(slug).sectors, got = share(run(slug)); if (want.some((x, k) => Math.abs(x - got[k]) > 0.012)) fail(`sectores de ${slug}: ${got.map((x) => x.toFixed(3))} ≠ ${want}`);
  }
  const { context } = await import('./rt.js'), car = (id, power, downforce) => ({ team_id: id, power, drag: 45, downforce, grip: 60, efficiency: 55, tyre_wear: 55, reliability: 60, pit_crew: 60 });
  for (const slug of [null, 'spa-francorchamps', 'monza', 'montecarlo']) {
    const i = makeInput({ n: 4, extra: { cars: [car(1, 85, 45), car(2, 45, 85)] } }); if (slug) Object.assign(i.circuit, trazado(slug));
    const X = context(i), full = i.circuit.full ?? X.isStraight.map((x) => (x ? 100 : 0)), a = X.cars[1].seg, b = X.cars[3].seg, top = full.indexOf(Math.max(...full)), low = full.indexOf(Math.min(...full));
    if (!(a[top] - b[top] > a[low] - b[low])) fail(`${slug}: el auto de motor no gana en las rectas`);
    const flat = makeInput({ n: 4, extra: { cars: i.cars } }), Y = context(flat), avg = (Z, id) => Z.FR.reduce((s, f, k) => s + f * Z.cars[id].seg[k], 0);
    if (Math.abs(avg(X, 1) - avg(Y, 1)) > 0.5 || Math.abs(avg(X, 3) - avg(Y, 3)) > 0.5) fail(`${slug}: cambió el promedio de la vuelta`);
  }
  ok('sectores y rectas reales: cada sector dura lo del circuito y la vuelta de cada auto no cambia');
}
// Fin del Safety Car y del VSC: siempre se avisa antes, el líder maneja la relanzada y nadie pasa hasta la bandera verde
{
  let sc = 0, vsc = 0;
  for (let i = 0; i < 60; i++) {
    const o = runAll(makeInput({ laps: 14, kind: ['mixto', 'lento', 'velocidad'][i % 3] }), rnd(900 + i), []), E = [...o.events].sort((a, b) => a.t - b.t || a.seq - b.seq);
    let open = null, end = null, lead = null;
    for (const e of E) {
      if (e.kind === 'sc' || e.kind === 'vsc') { open = e.kind; end = lead = null; } else if (e.kind === 'red') open = null;
      else if (e.kind === 'sc_end' || e.kind === 'vsc_end') { if (e.kind !== `${open}_end`) fail('aviso de fin sin neutralización'); end = e; } else if (e.kind === 'restart') lead = e;
      else if (e.kind === 'overtake' && lead) fail(`pasada antes de la bandera verde: ${e.text}`);
      else if (e.kind === 'green' && open) {
        if (!end || end.t >= e.t || end.lap !== e.lap) fail(`${open} terminó sin aviso en la misma vuelta`);
        if (open === 'sc') { if (!lead || lead.t <= end.t || lead.t >= e.t) fail('la relanzada no la maneja el líder'); sc++; } else vsc++;
        open = end = lead = null;
      }
    }
  }
  if (sc < 5 || vsc < 5) fail(`pocos casos (${sc} SC, ${vsc} VSC)`);
  ok(`fin de Safety Car (${sc}) y VSC (${vsc}): avisado antes y relanzada con el líder`);
}
// Ritmo de F2: con el tiempo base de la F2 (F1 × 1,14) las vueltas de carrera duran eso más y sigue terminando la misma cantidad de autos
{
  const run = (base) => { let t = 0, n = 0, fin = 0; for (let s = 1; s <= 12; s++) { const input = makeInput({ laps: 14 }); input.circuit.base_lap_ms = base; const o = runAll(input, rnd(s + 500), []);
    const m = o.laps.map((l) => l.lap_ms).filter(Boolean).sort((a, b) => a - b); t += m[m.length >> 1]; n++; fin += o.results.filter((r) => !r.dnf && r.status !== 'dnf').length; } return { med: t / n, fin }; };
  const f1 = run(90000), f2 = run(102600), k = f2.med / f1.med;
  if (k < 1.11 || k > 1.17) fail(`las vueltas de F2 deberían ser ~14 % más largas (${k.toFixed(3)})`);
  ok(`ritmo de F2: vuelta mediana ${(f1.med / 1000).toFixed(1)} s → ${(f2.med / 1000).toFixed(1)} s (+${((k - 1) * 100).toFixed(1)} %), terminan ${f1.fin} y ${f2.fin} autos`);
}

{ // Cada circuito, con sus tres frenadas reales; los que no están usan las de su tipo
  const at = (slug) => { const i = makeInput({ laps: 12 }); return context({ ...i, circuit: { ...i.circuit, slug } }).pass.join(); };
  if (at('monza') !== '1,6,13' || at('suzuka') !== '9,15,17' || at('no-existe') !== '1,6,11') fail('zonas de pasada por circuito');
  ok('pasadas en las frenadas reales de cada circuito');
}
