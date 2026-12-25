-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 82 (= sección 68 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 25/12/2026. Requiere los scripts anteriores (hasta 81).
-- ======================================================================
-- RECIBOS DE LA SEÑAL Y DE LAS ENTREGAS A CUENTA (Jose 24/12/2026; «vamos» 25/12):
--  · Un recibo del CRM por cada cobro, en Compromiso y con una oferta ACEPTADA hecha con «Pasar a oferta».
--  · Nº propio por empresa emisora (la del vehículo en BC) y año: RLR-2026-0001 (LIBERTY ROAD) / RCB-2026-0001
--    (Costa Blanca). PENDIENTE DE DECISIÓN de Jose: formato de la numeración y texto legal.
--  · Se ANULA sin borrar (motivo obligatorio); el número no se reutiliza.
--  · El recibo guarda una copia fija de lo que se imprime: cliente, vehículo, empresa y TODAS las líneas de la oferta
--    aceptada que ve el cliente (sin costes ni márgenes), con lo entregado antes.
--  · No escribe en BC (la factura de reserva 438 va aparte, avisando antes).
-- La tabla solo se lee desde la pantalla; se escribe con dos funciones (emitir y anular).
-- Solo objetos nuevos del CRM de ventas. Nada del compañero. Se puede repetir.
-- ======================================================================

create table if not exists public.ventas_recibo (
  id uuid default gen_random_uuid() not null,
  oportunidad_id uuid not null,
  oferta_id uuid not null,                 -- la oferta aceptada (ventas_oferta)
  conf_id uuid not null,                   -- su copia del cálculo (ventas_oferta_conf, estado enviada)
  empresa text not null,                   -- 'produccion' (LIBERTY ROAD) o 'costa_blanca'
  anio int not null,
  n int not null,
  numero text not null,
  fecha date default current_date not null,
  importe numeric(12,2) not null,          -- cobrado, IVA incluido
  forma_pago text,
  concepto text not null,                  -- «Señal» o «Entrega a cuenta»
  notas text,
  datos jsonb not null,                    -- copia fija para imprimir
  estado text default 'emitido' not null,
  anulado_at timestamptz,
  anulado_por text,
  anulado_motivo text,
  created_at timestamptz default now() not null,
  created_by text not null,
  constraint ventas_recibo_pkey primary key (id),
  constraint ventas_recibo_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id),
  constraint ventas_recibo_oferta_fkey foreign key (oferta_id) references public.ventas_oferta(id),
  constraint ventas_recibo_conf_fkey foreign key (conf_id) references public.ventas_oferta_conf(id),
  constraint ventas_recibo_num_key unique (empresa, anio, n),
  constraint ventas_recibo_empresa_check check (empresa in ('produccion', 'costa_blanca')),
  constraint ventas_recibo_importe_check check (importe > 0),
  constraint ventas_recibo_estado_check check (estado in ('emitido', 'anulado'))
);
create index if not exists ventas_recibo_op_idx on public.ventas_recibo (oportunidad_id);
alter table public.ventas_recibo enable row level security;
revoke all on public.ventas_recibo from anon;
revoke insert, update, delete on public.ventas_recibo from authenticated;
grant select on public.ventas_recibo to authenticated;
drop policy if exists "ventas_recibo leer" on public.ventas_recibo;
create policy "ventas_recibo leer" on public.ventas_recibo for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- Emitir un recibo. p_datos: cliente, vehículo y nº de oferta tal como los enseña la pantalla.
create or replace function public.ventas_recibo_emitir(p_op uuid, p_oferta uuid, p_importe numeric, p_fecha date default null,
                                                       p_forma_pago text default null, p_notas text default null, p_datos jsonb default '{}'::jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; f record; ofe public.ventas_oferta; c public.ventas_oferta_conf; emp text; empbc text;
  v_anio int; v_n int; num text; ant numeric; tot numeric; ied numeric; lin jsonb; ed jsonb; r public.ventas_recibo; yo text := public.ventas_email();
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then raise exception 'Oportunidad no encontrada'; end if;
  if not (public.ventas_puede_editar(p_op) or public.ventas_es_gestor()) then
    raise exception 'Solo el responsable de la oportunidad, sus corresponsables y los gestores emiten recibos'; end if;
  select * into f from public.ventas_fase where id = o.fase_id;
  if f.clave is distinct from 'compromiso' then raise exception 'Los recibos se emiten en Compromiso'; end if;
  select * into ofe from public.ventas_oferta where id = p_oferta and oportunidad_id = p_op;
  if not found or ofe.estado <> 'aceptada' then raise exception 'Elige una oferta aceptada de esta oportunidad (pestaña Ofertas)'; end if;
  select * into c from public.ventas_oferta_conf where oferta_id = p_oferta and estado = 'enviada' order by created_at desc limit 1;
  if not found then raise exception 'La oferta aceptada no está hecha con «Pasar a oferta»: no tiene líneas para el recibo'; end if;
  if p_importe is null or p_importe <= 0 then raise exception 'Pon el importe cobrado'; end if;
  -- Empresa emisora: la del vehículo de la oferta en BC
  select coalesce(l.detalle ->> 'empresa', p.empresa) into empbc
    from public.ventas_oferta_conf_linea l left join public.ventas_producto p on p.no = l.bc_no
   where l.conf_id = c.id and l.tipo = 'vehiculo' limit 1;
  emp := case when empbc ilike '%costa%' then 'costa_blanca' else 'produccion' end;
  -- Lo entregado antes y el total a pagar de la oferta (con el IEDMT, si lo lleva)
  select coalesce(sum(importe), 0) into ant from public.ventas_recibo where oportunidad_id = p_op and estado = 'emitido';
  select coalesce(sum(round(precio_con_iva * coalesce(cantidad, 1), 2)), 0) into ied
    from public.ventas_oferta_conf_linea where conf_id = c.id and tipo = 'iedmt';
  tot := coalesce(c.total_con_iva, 0) + ied;
  if ant + p_importe > tot + 0.005 then
    raise exception 'Con este recibo se cobraría % €, más que el total a pagar de la oferta (% €)', round(ant + p_importe, 2), round(tot, 2); end if;
  -- Líneas que ve el cliente: sin coste, horas ni margen
  select coalesce(jsonb_agg(jsonb_build_object('tipo', l.tipo, 'bc_no', l.bc_no, 'descripcion', l.descripcion, 'cantidad', l.cantidad,
           'precio_con_iva', l.precio_con_iva, 'orden', l.orden,
           'detalle', case when l.tipo in ('descuento', 'iedmt') then l.detalle
                           else coalesce(l.detalle, '{}'::jsonb) - 'pct' - 'coste_hora' - 'tarifa_hora' - 'margen' - 'coste' end)
           order by l.orden), '[]'::jsonb) into lin
    from public.ventas_oferta_conf_linea l where l.conf_id = c.id;
  select to_jsonb(e) - 'updated_at' - 'updated_by' into ed from public.ventas_empresa_doc e where e.empresa = emp;
  v_anio := extract(year from coalesce(p_fecha, current_date))::int;
  perform pg_advisory_xact_lock(hashtext('ventas_recibo|' || emp || '|' || v_anio));
  select coalesce(max(x.n), 0) + 1 into v_n from public.ventas_recibo x where x.empresa = emp and x.anio = v_anio;
  num := 'R' || case when emp = 'costa_blanca' then 'CB' else 'LR' end || '-' || v_anio || '-' || lpad(v_n::text, 4, '0');
  insert into public.ventas_recibo (oportunidad_id, oferta_id, conf_id, empresa, anio, n, numero, fecha, importe, forma_pago, concepto, notas, datos, created_by)
  values (p_op, p_oferta, c.id, emp, v_anio, v_n, num, coalesce(p_fecha, current_date), round(p_importe, 2), nullif(trim(coalesce(p_forma_pago, '')), ''),
          case when ant = 0 then 'Señal' else 'Entrega a cuenta' end, nullif(trim(coalesce(p_notas, '')), ''),
          coalesce(p_datos, '{}'::jsonb) || jsonb_build_object('oportunidad', o.numero, 'lineas', lin, 'empresa_doc', ed,
            'total_con_iva', c.total_con_iva, 'total_sin_iva', c.total_sin_iva, 'iedmt', ied, 'total_a_pagar', tot,
            'entregado_antes', ant, 'entregado_total', round(ant + p_importe, 2), 'pendiente', round(tot - ant - p_importe, 2)),
          coalesce(yo, 'desconocido'))
  returning * into r;
  return to_jsonb(r);
end $$;
revoke execute on function public.ventas_recibo_emitir(uuid, uuid, numeric, date, text, text, jsonb) from public, anon;
grant execute on function public.ventas_recibo_emitir(uuid, uuid, numeric, date, text, text, jsonb) to authenticated;

-- Anular un recibo (no se borra; el número no se reutiliza)
create or replace function public.ventas_recibo_anular(p_recibo uuid, p_motivo text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare r public.ventas_recibo;
begin
  select * into r from public.ventas_recibo where id = p_recibo for update;
  if not found then raise exception 'Recibo no encontrado'; end if;
  if not (public.ventas_puede_editar(r.oportunidad_id) or public.ventas_es_gestor()) then
    raise exception 'Solo el responsable de la oportunidad, sus corresponsables y los gestores anulan recibos'; end if;
  if r.estado = 'anulado' then raise exception 'El recibo ya está anulado'; end if;
  if nullif(trim(coalesce(p_motivo, '')), '') is null then raise exception 'Escribe el motivo de la anulación'; end if;
  update public.ventas_recibo set estado = 'anulado', anulado_at = now(), anulado_por = coalesce(public.ventas_email(), 'desconocido'),
         anulado_motivo = trim(p_motivo)
   where id = p_recibo returning * into r;
  return to_jsonb(r);
end $$;
revoke execute on function public.ventas_recibo_anular(uuid, text) from public, anon;
grant execute on function public.ventas_recibo_anular(uuid, text) to authenticated;
