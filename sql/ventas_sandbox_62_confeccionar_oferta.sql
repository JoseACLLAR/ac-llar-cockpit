-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 62 (= sección 48 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 22/12/2026. Requiere los scripts anteriores (hasta 61).
-- ======================================================================
-- CONFECCIONAR OFERTA, PARTE 1 (Jose 22/12/2026): ventana «Confeccionar oferta» en la pestaña Ofertas, con la línea
-- del vehículo calculada al momento, como en la oferta 2180 de BC, y guardada como BORRADOR en el CRM. Todavía no se
-- envía a BC (eso es la parte 6). Los accesorios, el pack AC-000 y los textos llegan en la parte 2; el IEDMT en la 3.
--
-- Línea del vehículo (nuevos y ocasión; alquiler y gestión de venta más adelante):
--   coste unitario BC − promociones del fabricante (todo lo que se reclama) + intereses Cetelem acumulados
--   + horas de preparación × coste hora = coste soportado
--   PVP de BC (IVA incl.; REBU = precio final) − descuento al cliente = precio IVA incl. → precio sin IVA (REBU: IVA
--   solo del margen) → margen = precio sin IVA − coste soportado (calculado, no editable) y % sobre el precio sin IVA.
-- Precio, horas y coste hora son LOS MISMOS datos de la oportunidad («Vehículo y precio»): al guardar el borrador se
-- graban allí. Las promociones se marcan en «Vehículo y precio» (ventas_oportunidad_promocion).
--
-- Todo nuevo (prefijo ventas_). No toca tablas ajenas. RLS con mi_rol(). Se puede repetir.
-- ======================================================================

-- ---------------------------------------------------------------- 1. Cálculo de la línea del vehículo
create or replace function public.ventas_oferta_vehiculo(p_op uuid, p_vehiculo text default null, p_precio_con_iva numeric default null,
                                                         p_horas numeric default null, p_coste_hora numeric default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); iva_t numeric; veh text; d record; p record;
  modal text; rebu boolean; pvp_iva numeric; precio numeric; origen text; sin_iva numeric; aj jsonb;
  horas numeric; ch numeric; mo numeric; intereses numeric; pf numeric; pc numeric; soportado numeric; margen numeric;
begin
  if not ((select public.mi_rol()) in ('admin','comercial') or public.ventas_es_gestor()) then
    raise exception 'Sin permiso'; end if;
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(p_vehiculo, o.vehiculo_bc_no, o.precio_vehiculo_bc_no);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Elige antes el vehículo de la oportunidad (pestaña Interés).'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.intereses_cetelem into d from public.ventas_vehiculo_datos vd where vd.no = veh;
  select x.descripcion, x.marca, x.modelo, x.coste_unitario, x.precio_venta, x.empresa into p from public.ventas_producto x where x.no = veh;
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  if modal is null or modal not in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo,
      'motivo', 'De momento la oferta confeccionada es para nuevos y ocasión. Alquiler (con su IEDMT) y gestión de venta llegan en una parte posterior.');
  end if;
  iva_t := coalesce((par ->> 'iva')::numeric, 0.21);
  rebu := public.ventas_es_rebu(veh);
  pvp_iva := coalesce(p.precio_venta, d.precio_venta);
  if pvp_iva is not null and not rebu then pvp_iva := round(pvp_iva * (1 + iva_t), 2); end if;   -- REBU: el PVP ya es el precio final
  if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
  elsif coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) is not null then
    precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto);
    origen := case when o.importe_final is not null then 'factura' when o.importe_compromiso is not null then 'compromiso' else 'oportunidad' end;
  else precio := pvp_iva; origen := 'pvp'; end if;
  sin_iva := case when precio is null then null when rebu then public.ventas_precio_sin_iva(veh, precio) else round(precio / (1 + iva_t), 2) end;
  aj := public.ventas_op_ajustes(p_op, veh);
  horas := coalesce(p_horas, o.mo_horas_vehiculo, 0);
  ch := coalesce(p_coste_hora, o.mo_coste_hora, (par ->> 'mo_coste_hora')::numeric, 20);
  mo := round(horas * ch, 2);
  intereses := case when modal like 'nuevo%' then coalesce(d.intereses_cetelem, 0) else 0 end;
  pf := coalesce((aj ->> 'promo_fabricante')::numeric, 0);
  pc := coalesce((aj ->> 'promo_cliente')::numeric, 0);
  soportado := case when p.coste_unitario is null then null else round(p.coste_unitario - pf + intereses + mo, 2) end;
  margen := case when sin_iva is null or soportado is null then null else round(sin_iva - soportado, 2) end;
  return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
    'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
    'rebu', rebu, 'iva', iva_t,
    'coste_unitario', p.coste_unitario, 'promo_fabricante', pf, 'promo_cliente', pc, 'promociones', aj -> 'promociones',
    'intereses', intereses, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', soportado,
    'pvp_con_iva', pvp_iva, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
    'iva_importe', case when precio is not null and sin_iva is not null then round(precio - sin_iva, 2) end,
    'descuento_con_iva', case when pvp_iva is not null and precio is not null then round(pvp_iva - precio, 2) end,
    'margen', margen, 'margen_pct', case when margen is not null and sin_iva > 0 then round(margen / sin_iva, 4) end,
    'precio_fijado', o.importe_final is not null or o.importe_compromiso is not null);
end $$;
revoke execute on function public.ventas_oferta_vehiculo(uuid, text, numeric, numeric, numeric) from public, anon;
grant execute on function public.ventas_oferta_vehiculo(uuid, text, numeric, numeric, numeric) to authenticated;

-- ---------------------------------------------------------------- 2. Borradores de oferta y sus líneas
create table if not exists public.ventas_oferta_conf (
  id uuid not null default gen_random_uuid(),
  oportunidad_id uuid not null,
  vehiculo_bc_no text not null,
  estado text not null default 'borrador',      -- borrador | enviada (parte 6) | anulada
  notas text,
  total_con_iva numeric(12,2),
  total_sin_iva numeric(12,2),
  margen numeric(12,2),
  oferta_id uuid,                               -- la oferta registrada (ventas_oferta) cuando se envíe a BC
  created_at timestamptz not null default now(),
  created_by text not null default 'sistema',
  updated_at timestamptz not null default now(),
  updated_by text not null default 'sistema',
  constraint ventas_oferta_conf_pkey primary key (id),
  constraint ventas_oferta_conf_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id),
  constraint ventas_oferta_conf_of_fkey foreign key (oferta_id) references public.ventas_oferta(id),
  constraint ventas_oferta_conf_estado_check check (estado in ('borrador', 'enviada', 'anulada'))
);
create index if not exists ventas_oferta_conf_op_idx on public.ventas_oferta_conf (oportunidad_id);

create table if not exists public.ventas_oferta_conf_linea (
  id uuid not null default gen_random_uuid(),
  conf_id uuid not null,
  orden int not null default 0,
  tipo text not null,                           -- vehiculo | accesorio | texto | iedmt (las tres últimas, partes 2 y 3)
  bc_no text,
  descripcion text,
  cantidad numeric(10,2) not null default 1,
  coste numeric(12,2),                          -- coste unitario de BC
  promo_fabricante numeric(12,2),
  intereses numeric(12,2),
  horas numeric(6,2),
  coste_hora numeric(8,2),
  coste_soportado numeric(12,2),
  pvp_con_iva numeric(12,2),
  precio_con_iva numeric(12,2),
  precio_sin_iva numeric(12,2),
  margen numeric(12,2),
  detalle jsonb,                                -- el cálculo completo del momento
  constraint ventas_oferta_conf_linea_pkey primary key (id),
  constraint ventas_oferta_conf_linea_conf_fkey foreign key (conf_id) references public.ventas_oferta_conf(id) on delete cascade,
  constraint ventas_oferta_conf_linea_tipo_check check (tipo in ('vehiculo', 'accesorio', 'texto', 'iedmt'))
);
create index if not exists ventas_oferta_conf_linea_conf_idx on public.ventas_oferta_conf_linea (conf_id, orden);

alter table public.ventas_oferta_conf enable row level security;
alter table public.ventas_oferta_conf_linea enable row level security;
revoke all on public.ventas_oferta_conf, public.ventas_oferta_conf_linea from anon;
grant select, insert, update, delete on public.ventas_oferta_conf, public.ventas_oferta_conf_linea to authenticated;

drop policy if exists "ventas_oferta_conf leer" on public.ventas_oferta_conf;
create policy "ventas_oferta_conf leer" on public.ventas_oferta_conf for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_oferta_conf crear" on public.ventas_oferta_conf;
create policy "ventas_oferta_conf crear" on public.ventas_oferta_conf for insert to authenticated
  with check (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor()));
drop policy if exists "ventas_oferta_conf cambiar" on public.ventas_oferta_conf;
create policy "ventas_oferta_conf cambiar" on public.ventas_oferta_conf for update to authenticated
  using (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor()))
  with check (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor()));
drop policy if exists "ventas_oferta_conf borrar" on public.ventas_oferta_conf;
create policy "ventas_oferta_conf borrar" on public.ventas_oferta_conf for delete to authenticated
  using (estado = 'borrador' and (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor())));

drop policy if exists "ventas_oferta_conf_linea leer" on public.ventas_oferta_conf_linea;
create policy "ventas_oferta_conf_linea leer" on public.ventas_oferta_conf_linea for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_oferta_conf_linea escribir" on public.ventas_oferta_conf_linea;
create policy "ventas_oferta_conf_linea escribir" on public.ventas_oferta_conf_linea for all to authenticated
  using (exists (select 1 from public.ventas_oferta_conf c where c.id = conf_id and c.estado = 'borrador'
                  and (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(c.oportunidad_id)) or (select public.ventas_es_gestor()))))
  with check (exists (select 1 from public.ventas_oferta_conf c where c.id = conf_id and c.estado = 'borrador'
                  and (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(c.oportunidad_id)) or (select public.ventas_es_gestor()))));

-- Quién y cuándo
create or replace function public.ventas_oferta_conf_traza()
 returns trigger language plpgsql set search_path to 'public'
as $$
begin
  if tg_op = 'INSERT' then new.created_at := now(); new.created_by := coalesce(public.ventas_email(), 'sistema'); end if;
  new.updated_at := now(); new.updated_by := coalesce(public.ventas_email(), 'sistema');
  return new;
end $$;
revoke execute on function public.ventas_oferta_conf_traza() from public, anon;
drop trigger if exists ventas_oferta_conf_traza on public.ventas_oferta_conf;
create trigger ventas_oferta_conf_traza before insert or update on public.ventas_oferta_conf
  for each row execute function public.ventas_oferta_conf_traza();
-- Facturada o Ganada: nada se cambia (igual que ofertas y vehículos; script 51)
drop trigger if exists ventas_oferta_conf_vendida on public.ventas_oferta_conf;
create trigger ventas_oferta_conf_vendida before insert or update or delete on public.ventas_oferta_conf
  for each row execute function public.ventas_hijo_vendida();

-- ---------------------------------------------------------------- 3. Guardar el borrador
-- Graba precio, horas y coste hora en la oportunidad (mismo dato) y guarda la línea del vehículo tal como se calcula.
-- Con permisos del usuario (security invoker): RLS de la oportunidad y de los borradores.
create or replace function public.ventas_oferta_borrador_guardar(p_op uuid, p_conf uuid, p_vehiculo text, p_precio_con_iva numeric,
                                                                 p_horas numeric, p_coste_hora numeric, p_notas text)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare o public.ventas_oportunidad; l jsonb; v_conf uuid := p_conf; n int;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then raise exception 'Oportunidad no encontrada'; end if;
  if p_vehiculo is null then raise exception 'Falta el vehículo'; end if;
  -- Precio: solo se cambia aquí mientras sea el previsto (en Compromiso o con factura está fijado)
  if p_precio_con_iva is not null and p_precio_con_iva is distinct from coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) then
    if o.importe_final is not null or o.importe_compromiso is not null then
      raise exception 'El precio está fijado (compromiso o factura): cámbialo en la ficha, no en la oferta.'; end if;
    update public.ventas_oportunidad set importe_previsto = p_precio_con_iva, precio_vehiculo_bc_no = p_vehiculo where id = p_op;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'No puedes cambiar el precio de esta oportunidad.'; end if;
  end if;
  if p_horas is distinct from o.mo_horas_vehiculo or p_coste_hora is distinct from o.mo_coste_hora then
    update public.ventas_oportunidad set mo_horas_vehiculo = p_horas, mo_coste_hora = p_coste_hora where id = p_op;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'No puedes cambiar las horas de esta oportunidad.'; end if;
  end if;
  l := public.ventas_oferta_vehiculo(p_op, p_vehiculo, p_precio_con_iva, p_horas, p_coste_hora);
  if not coalesce((l ->> 'aplica')::boolean, false) then raise exception '%', l ->> 'motivo'; end if;
  if v_conf is null then
    insert into public.ventas_oferta_conf (oportunidad_id, vehiculo_bc_no, notas) values (p_op, p_vehiculo, nullif(trim(p_notas), '')) returning id into v_conf;
  else
    update public.ventas_oferta_conf set vehiculo_bc_no = p_vehiculo, notas = nullif(trim(p_notas), '')
     where id = v_conf and oportunidad_id = p_op and estado = 'borrador';
    get diagnostics n = row_count;
    if n = 0 then raise exception 'Ese borrador ya no se puede cambiar.'; end if;
  end if;
  delete from public.ventas_oferta_conf_linea where conf_id = v_conf and tipo = 'vehiculo';
  insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, promo_fabricante, intereses, horas,
                                               coste_hora, coste_soportado, pvp_con_iva, precio_con_iva, precio_sin_iva, margen, detalle)
  values (v_conf, 0, 'vehiculo', p_vehiculo, l ->> 'descripcion', 1, (l ->> 'coste_unitario')::numeric, (l ->> 'promo_fabricante')::numeric,
          (l ->> 'intereses')::numeric, (l ->> 'horas')::numeric, (l ->> 'coste_hora')::numeric, (l ->> 'coste_soportado')::numeric,
          (l ->> 'pvp_con_iva')::numeric, (l ->> 'precio_con_iva')::numeric, (l ->> 'precio_sin_iva')::numeric, (l ->> 'margen')::numeric, l);
  update public.ventas_oferta_conf c set
    total_con_iva = (select sum(x.precio_con_iva * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id),
    total_sin_iva = (select sum(x.precio_sin_iva * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id),
    margen = (select sum(x.margen * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id)
   where c.id = v_conf;
  return jsonb_build_object('id', v_conf, 'linea', l);
end $$;
revoke execute on function public.ventas_oferta_borrador_guardar(uuid, uuid, text, numeric, numeric, numeric, text) from public, anon;
grant execute on function public.ventas_oferta_borrador_guardar(uuid, uuid, text, numeric, numeric, numeric, text) to authenticated;
