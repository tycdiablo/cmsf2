-- Reglas deportivas de la F2 (reglamento FIA F2 2026, v3) para el motor cmsf2-rt/2.
-- Puntos: sprint 10-8-6-5-4-3-2-1; +2 al que larga primero la principal; +1 a la vuelta rápida en las dos carreras si termina entre
-- los diez primeros. Las gomas ya no se eligen (3 prime, 2 opción y 3 de lluvia, iguales para todos: las arma simulate-race) y no hay ERS.
do $$
begin
  if exists (select 1 from public.race_sims where status = 'en_vivo') then raise exception 'Hay una sesión en vivo: esperá a que termine.'; end if;
end $$;

create or replace function private.result_points()
returns trigger language plpgsql security definer set search_path = '' as $$
declare s public.seasons;
begin
  select se.* into s from public.seasons se join public.races r on r.season_id = se.id where r.id = new.race_id;
  new.points := 0;
  if new.status = 'fin' and new.position is not null then
    if new.session = 'carrera' and new.position <= coalesce(array_length(s.points_race, 1), 0) then
      new.points := s.points_race[new.position];
    elsif new.session = 'sprint' and new.position <= coalesce(array_length(s.points_sprint, 1), 0) then
      new.points := s.points_sprint[new.position];
    end if;
    if new.session in ('carrera', 'sprint') and new.fastest_lap and s.fastest_lap_point
       and new.position <= s.fastest_lap_max_pos then
      new.points := new.points + 1;
    end if;
  end if;
  -- La pole de la principal suma aunque después abandone
  if new.session = 'carrera' and new.grid = 1 then new.points := new.points + 2; end if;
  return new;
end $$;

alter table public.seasons alter column points_sprint set default '{10,8,6,5,4,3,2,1}';
update public.seasons set points_sprint = '{10,8,6,5,4,3,2,1}', fastest_lap_point = true, fastest_lap_max_pos = 10;
update public.settings set tyre_allocation = '{"S":2,"M":0,"H":3,"I":0,"W":3}', tyre_choice = jsonb_set(tyre_choice, '{enabled}', 'false');
update public.feature_flags set enabled = false where key = 'ers_modes';

-- La goma de la F2 aguanta más: con una sola parada obligatoria tiene que alcanzar. Sólo los circuitos con valores propios.
update public.circuits set tyre_life = tyre_life || (
  select jsonb_object_agg(k, round(least(0.98, (tyre_life ->> k)::numeric * 1.25), 3)) from unnest(array['S','M','H']) k where tyre_life ? k)
where tyre_life ?| array['S','M','H'];
