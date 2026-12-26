import { useMemo, useState } from 'react';
import { useBase, teamIn } from '../lib/data';
import { useQuery, must } from '../lib/useQuery';
import { supabase } from '../lib/supabase';
import { fmtMs } from '../lib/sim';
import { Loading, ErrorBox, PageHead } from '../components/ui';
import SimGame from '../components/SimGame';

const LUGARES = 22; // la grilla de la F2: 11 equipos de dos autos
const AZULES = ['#007ac9', '#3fb2ff', '#8fd0ff', '#5b6b7d', '#c7d3de'];
/** Mientras no haya pilotos confirmados se corre con lugares sin nombre. */
const aConfirmar = Array.from({ length: LUGARES }, (_, i) => ({ id: `ac${i + 1}`, name: `A confirmar ${i + 1}`, number: i + 1, rating: 78 - (i % 11), color: AZULES[(i >> 1) % AZULES.length], team: 'Equipo a confirmar' }));

/** Una carrera rápida vista desde arriba, con la física de un F2: elegís circuito, piloto y vueltas. */
function Play({ b }) {
  const sid = b.current?.id;
  const ents = useQuery(sid ? `simentries:${sid}` : null, () => supabase.from('season_entries').select('driver_id, team_id').eq('season_id', sid).then(must), [sid]);
  const [cfg, setCfg] = useState({ circuit: '', driver: '', laps: 3 });
  const [race, setRace] = useState(null);
  const [result, setResult] = useState(null);
  const field = useMemo(() => {
    const list = (ents.data ?? []).map((e) => {
      const d = b.driver[e.driver_id], t = teamIn(b.team[e.team_id], b.current?.number);
      return d ? { id: d.id, name: d.name, number: d.number, rating: Number(d.rating) || 70, color: t?.color_primary ?? '#888', team: t?.name } : null;
    }).filter(Boolean).sort((x, y) => x.name.localeCompare(y.name));
    return list.length ? list : aConfirmar;
  }, [b, ents.data]);
  if (ents.error) return <ErrorBox error={ents.error} />;
  if (sid && !ents.data) return <Loading rows={4} />;
  const circuits = b.circuits.filter((c) => c.layout_path || c.slug).sort((x, y) => x.name.localeCompare(y.name));
  const circuit = b.circuit[cfg.circuit] ?? circuits[0];
  const me = field.find((d) => String(d.id) === String(cfg.driver)) ?? field[0];
  if (race) {
    return (
      <div>
        <div className="btn-row" style={{ marginBottom: 10 }}>
          <button type="button" className="btn small ghost" onClick={() => { setRace(null); setResult(null); }}>← Salir</button>
          <span className="faint">{race.circuit.name} · {race.laps} vueltas · Flechas o WASD para manejar (en el celular, los botones).</span>
        </div>
        <SimGame key={race.key} circuit={race.circuit} me={race.me} rivals={race.rivals} laps={race.laps} onFinish={setResult} />
        {result && (
          <div className="msg ok" style={{ marginTop: 10 }}>
            🏁 Terminaste <b>{result.pos}°</b>{result.best ? <> con mejor vuelta de <b>{fmtMs(Math.round(result.best))}</b></> : null}.{' '}
            <button type="button" className="btn small" onClick={() => { setResult(null); setRace({ ...race, key: Date.now() }); }}>Correr de nuevo</button>
          </div>
        )}
      </div>
    );
  }
  return (
    <section className="panel pad">
      <h2 className="h3" style={{ marginTop: 0 }}>Armá tu carrera</h2>
      <div className="form-row">
        <div className="field"><label htmlFor="sc">Circuito</label>
          <select id="sc" value={circuit?.id ?? ''} onChange={(e) => setCfg({ ...cfg, circuit: e.target.value })}>{circuits.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
        <div className="field"><label htmlFor="sd">Tu piloto</label>
          <select id="sd" value={me.id} onChange={(e) => setCfg({ ...cfg, driver: e.target.value })}>{field.map((d) => <option key={d.id} value={d.id}>{d.name} · {d.team}</option>)}</select></div>
        <div className="field"><label htmlFor="sl">Vueltas</label>
          <select id="sl" value={cfg.laps} onChange={(e) => setCfg({ ...cfg, laps: Number(e.target.value) })}>{[1, 3, 5, 10].map((n) => <option key={n} value={n}>{n}</option>)}</select></div>
      </div>
      <p className="faint" style={{ fontSize: '0.88rem' }}>Corrés contra otros {field.length - 1} autos y largás último. Acelerá con ↑, frená con ↓ y doblá con ← →: si te pasás de velocidad en una curva, te vas al pasto.</p>
      <button type="button" className="btn" disabled={!circuit} onClick={() => setRace({ key: Date.now(), circuit, laps: cfg.laps, me, rivals: field.filter((d) => d.id !== me.id) })}>¡A correr!</button>
    </section>
  );
}

export default function Simulator() {
  const base = useBase();
  return (
    <>
      <PageHead title="Simulador"><p className="lede">Una carrera rápida con la física de un F2: menos potencia, menos carga y menos freno que un F1.</p></PageHead>
      <div className="wrap section" style={{ paddingTop: 16 }}>
        <ErrorBox error={base.error} />
        {base.data ? <Play b={base.data} /> : !base.error && <Loading rows={4} />}
        <p className="muted" style={{ marginTop: 24 }}>El simulador 3D llega cuando estén confirmados los equipos y los pilotos. Lo que hagas acá no cambia nada del campeonato.</p>
      </div>
    </>
  );
}
