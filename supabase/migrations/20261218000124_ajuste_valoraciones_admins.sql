-- 'ajuste' se aplica igual que 'recalculo' (valores finales). En el registro va como 'ajuste_admins' para no pisar el del recálculo.
create or replace function public.review_rating_proposal(p_id bigint, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare p record; it jsonb; v_delta int; v_recent numeric; old_r int; new_r int; cur record; ne numeric; na jsonb; m jsonb; k text; why text;
begin
  if not (select private.is_admin()) then raise exception 'Sólo un admin puede aprobar valoraciones.'; end if;
  if p_status not in ('aprobada', 'rechazada') then raise exception 'Estado inválido: aprobada o rechazada.'; end if;
  select * into p from public.rating_proposals where id = p_id for update;
  if p.id is null then raise exception 'No existe esa propuesta.'; end if;
  if p.status <> 'pendiente' then raise exception 'Esta propuesta ya fue revisada.'; end if;
  if p_status = 'aprobada' and p.kind in ('bloque', 'recalculo', 'ajuste') then
    for it in select * from jsonb_array_elements(p.proposals) loop
      select id, rating, coalesce(rating_exact, rating) as ex, coalesce(attrs, '{}'::jsonb) as attrs into cur
      from public.drivers where id = (it ->> 'driver_id')::smallint for update;
      if cur.id is null then continue; end if;
      if p.kind in ('recalculo', 'ajuste') then
        ne := (it ->> 'final')::numeric; na := coalesce(it -> 'a_final', cur.attrs);
        why := case when p.kind = 'ajuste' then 'Ajuste de los admins: ' else 'Recálculo de la temporada por bloques: ' end || coalesce(it ->> 'summary', '');
      else
        ne := greatest(1, least(99, cur.ex + coalesce((it ->> 'delta')::numeric, 0)));
        na := cur.attrs;
        for m in select * from jsonb_array_elements(coalesce(it -> 'moves', '[]'::jsonb)) loop
          k := m ->> 'k';
          if na ? k and jsonb_typeof(na -> k) = 'number' then
            na := jsonb_set(na, array[k], to_jsonb(greatest(1, least(99, (na ->> k)::numeric::int + (m ->> 'd')::int))));
          end if;
        end loop;
        why := coalesce(p.summary, 'Bloque') || ': ' || coalesce((select string_agg(private.attr_label(m2 ->> 'k') || ' ' ||
          case when (m2 ->> 'd')::int > 0 then '+1' else '−1' end || ' (' || (m2 ->> 'why') || ')', '; ')
          from jsonb_array_elements(coalesce(it -> 'moves', '[]'::jsonb)) m2), coalesce(it ->> 'note', 'sin cambios'));
      end if;
      if ne is null then continue; end if;
      update public.drivers set rating_exact = round(ne, 2), rating = round(ne)::smallint, attrs = na where id = cur.id;
      if p.kind = 'ajuste' then
        insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
        values (cur.id, p.race_id, 'ajuste_admins', round(ne)::int - cur.rating, cur.rating, round(ne)::int,
                left(format('%s → %s. %s', round(cur.ex, 2), round(ne, 2), why), 2000))
        on conflict (driver_id, race_id, session) do update
          set delta = excluded.delta, old_value = excluded.old_value, new_value = excluded.new_value, reason = excluded.reason, at = now();
      else
        insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
        values (cur.id, p.race_id, p.kind, round(ne)::int - cur.rating, cur.rating, round(ne)::int,
                left(format('%s → %s. %s', round(cur.ex, 2), round(ne, 2), why), 2000))
        on conflict (driver_id, race_id, session) do update
          set delta = excluded.delta, old_value = excluded.old_value, new_value = excluded.new_value, reason = excluded.reason, at = now();
      end if;
    end loop;
  elsif p_status = 'aprobada' then
    for it in select * from jsonb_array_elements(p.proposals) loop
      if coalesce(it ->> 'driver_id', '') !~ '^[0-9]+$' then continue; end if;
      select rating into old_r from public.drivers where id = (it ->> 'driver_id')::smallint for update;
      if old_r is null then continue; end if;
      v_delta := least(2, greatest(-2, round(coalesce((it ->> 'delta')::numeric, 0))::int));
      select coalesce(sum(x.delta), 0) into v_recent
      from (select l.delta from public.driver_rating_log l where l.driver_id = (it ->> 'driver_id')::smallint order by l.at desc, l.id desc limit 2) x;
      if v_delta < 0 then v_delta := least(0, greatest(v_delta, -5 - v_recent::int));
      elsif v_delta > 0 then v_delta := least(v_delta, 5 - v_recent::int); end if;
      new_r := greatest(1, least(100, old_r + v_delta));
      insert into public.driver_rating_log (driver_id, race_id, session, delta, old_value, new_value, reason)
      values ((it ->> 'driver_id')::smallint, p.race_id, p.session, new_r - old_r, old_r, new_r, 'IA: ' || coalesce(nullif(trim(it ->> 'reason'), ''), 'Propuesta de valoración'));
      if new_r <> old_r then update public.drivers set rating = new_r, rating_exact = new_r where id = (it ->> 'driver_id')::smallint; end if;
    end loop;
  end if;
  update public.rating_proposals set status = p_status, reviewed_by_name = private.actor_name(), reviewed_at = now() where id = p_id;
end $$;

-- (La propuesta con los pilotos de la F1 no va en la base de la F2.)
