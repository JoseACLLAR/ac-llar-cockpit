-- finanzas_evolucion: datos de la pestaña «Evolución» del módulo Finanzas (finanzas-cfo.js).
-- Solo CREA una función nueva de solo lectura. Usa las mismas funciones internas que finanzas_kpi
-- (finanzas.pyg_totales y finanzas.balance_a), así que las cifras coinciden con el resumen del CFO.
-- Filas tipo 'anual': un año por fila desde 2021 (año completo y hasta el mismo día que hoy) y balance al cierre
-- (el año en curso, a hoy). Filas tipo 'mensual': cifra de negocio y resultado de cada mes del año en curso y los dos anteriores.
create function public.finanzas_evolucion(p_empresa text)
returns table(tipo text, anio integer, mes integer, fecha date, ventas numeric, ebitda numeric, resultado numeric,
              ventas_ytd numeric, ebitda_ytd numeric, resultado_ytd numeric,
              activo numeric, activo_corriente numeric, pasivo_corriente numeric, pasivo numeric,
              patrimonio_neto numeric, tesoreria numeric, deuda_financiera numeric)
language plpgsql stable security definer set search_path to ''
as $function$
#variable_conflict use_column
declare v_emp text[] := finanzas.empresas(p_empresa);
        hoy date := current_date;
        cy int := extract(year from current_date)::int;
begin
  perform finanzas.exigir();
  return query
  with f as (
    select g::int a, least(make_date(g::int, 12, 31), hoy) fin, (hoy - make_interval(years => cy - g::int))::date fin_ytd
      from generate_series(2021, cy) g)
  select 'anual'::text, f.a, null::int, f.fin,
         round(p.v, 2), round(p.e, 2), round(p.r, 2), round(q.v, 2), round(q.e, 2), round(q.r, 2),
         round(b.act, 2), round(b.ac, 2), round(b.pc, 2), round(b.pas, 2), round(b.pn, 2), round(b.tes, 2), round(b.deu, 2)
    from f
    cross join lateral (select max(importe) filter (where concepto = 'cifra') v, max(importe) filter (where concepto = 'ebitda') e,
                               max(importe) filter (where concepto = 'resultado') r
                          from finanzas.pyg_totales(v_emp, make_date(f.a, 1, 1), f.fin)) p
    cross join lateral (select max(importe) filter (where concepto = 'cifra') v, max(importe) filter (where concepto = 'ebitda') e,
                               max(importe) filter (where concepto = 'resultado') r
                          from finanzas.pyg_totales(v_emp, make_date(f.a, 1, 1), f.fin_ytd)) q
    cross join lateral (select sum(importe) filter (where seccion like 'Activo%') act, sum(importe) filter (where seccion = 'Activo corriente') ac,
                               sum(importe) filter (where seccion = 'Pasivo corriente') pc, sum(importe) filter (where seccion like 'Pasivo%') pas,
                               sum(importe) filter (where seccion = 'Patrimonio neto') pn, sum(importe) filter (where orden = 270) tes,
                               sum(importe) filter (where orden in (421, 422, 521, 522, 523) or linea_cfo like 'Proveedor financiero%') deu
                          from finanzas.balance_a(v_emp, f.fin)) b
  union all
  select 'mensual'::text, extract(year from m.ini)::int, extract(month from m.ini)::int, m.fin,
         round(p.v, 2), null, round(p.r, 2), null, null, null, null, null, null, null, null, null, null
    from (select d::date ini, least((d + interval '1 month - 1 day')::date, hoy) fin
            from generate_series(make_date(cy - 2, 1, 1), date_trunc('month', hoy), interval '1 month') d) m
    cross join lateral (select max(importe) filter (where concepto = 'cifra') v, max(importe) filter (where concepto = 'resultado') r
                          from finanzas.pyg_totales(v_emp, m.ini, m.fin)) p
  order by 1, 2, 3;
end $function$;

revoke all on function public.finanzas_evolucion(text) from public, anon;
grant execute on function public.finanzas_evolucion(text) to authenticated;
