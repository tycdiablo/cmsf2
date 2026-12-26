// Publica cada versión del motor como archivo estático e inmutable: /sim/cmsf2-sim-N.js
// La Edge Function importa exactamente ese archivo y cualquiera puede leerlo.
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
const dir = new URL('../src/sim/', import.meta.url);
const out = new URL('../public/sim/', import.meta.url);
for (const f of readdirSync(dir).filter((x) => /^(engine(-v\d+)?|live)\.js$/.test(x))) {
  const src = readFileSync(new URL(f, dir), 'utf8');
  const v = src.match(/ENGINE_VERSION = 'cmsf2-sim\/(\d+)'/)?.[1];
  if (!v) continue;
  const target = new URL(`cmsf2-sim-${v}.js`, out);
  if (f === 'engine.js' || f === 'live.js' || !existsSync(target)) writeFileSync(target, src);
}
// Motor paso a paso (cmsf2-rt): tal cual, para leerlo
for (const f of ['rt.js']) { const src = readFileSync(new URL(f, dir), 'utf8'), v = src.match(/ENGINE_VERSION = 'cmsf2-rt\/(\d+)'/)?.[1]; if (v) writeFileSync(new URL(`cmsf2-rt-${v}.js`, out), src.replace("'./live.js'", "'./cmsf2-sim-9.js'")); }
console.log(readdirSync(out).join(' '));
