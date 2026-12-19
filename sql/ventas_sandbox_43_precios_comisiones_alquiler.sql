-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 43 (= secciones 27, 28 y 29 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 19/12/2026. UN SOLO SCRIPT: sustituye a los antiguos 43, 44 y 45 (no ejecutados).
-- ======================================================================
-- Parte 1 (= sección 27): factura de compra original e IEDMT de Liberty.
-- Parte 2 (= sección 28): precios de alquiler y comisiones de los comerciales (cálculo en la BD, parámetros, tablas).
-- Parte 3 (= sección 29): comisión con el vehículo de interés y comisión estimada por mes en el cuadro.
-- Regla (Jose 19/12/2026): precio objetivo e incentivo B se miden por el mes de la FACTURA, para los dos tipos
-- de comprador. Repetible: se puede ejecutar más de una vez.

-- ######################################################################  PARTE 1
-- Precios de alquiler: IEDMT que paga Liberty y casilla «el comprador no paga IEDMT» (Jose 18/12/2026).
-- · ventas_vehiculo_compra_origen: factura de compra ORIGINAL de cada vehículo (la del fabricante de la ACT de la que
--   sale un AC/CB al ensamblar), cruzada por bastidor. Su importe sin IVA × 11,2 % es uno de los dos topes del IEDMT.
-- · ventas_oportunidad: iedmt_no_paga (casilla), iedmt_liberty (IEDMT que pagaría Liberty con el precio elegido) e
--   iedmt_mes (mes del cuadro de ese precio). Para el margen; el IEDMT definitivo se fija al facturar
--   (si para entonces han pasado 2 años desde la 1.ª matriculación, es 0).
-- Qué toca: añade 3 columnas a ventas_oportunidad (tabla nuestra) y crea una vista nueva. Nada del cockpit. Repetible.
alter table public.ventas_oportunidad add column if not exists iedmt_no_paga boolean;
alter table public.ventas_oportunidad add column if not exists iedmt_liberty numeric(12,2);
alter table public.ventas_oportunidad add column if not exists iedmt_mes date;

create or replace view public.ventas_vehiculo_compra_origen with (security_invoker = true) as
select distinct on (p.no)
       p.no, f.empresa, coalesce(f.factura_no, f.no) as factura_no, f.fecha, f.importe_sin_iva,
       f.vehiculo_bc_no as producto_factura          -- la ACT original (o el propio vehículo si se compró ya así)
  from public.ventas_bc_producto p
  join public.ventas_bc_factura_compra f
    on f.vehiculo_bc_no = p.no
    or (p.bastidor is not null and public.ventas_norm(f.bastidor) = public.ventas_norm(p.bastidor))
 order by p.no, f.interempresa, f.fecha asc nulls last;   -- la del fabricante y la más antigua: la compra original
revoke all on public.ventas_vehiculo_compra_origen from anon;
grant select on public.ventas_vehiculo_compra_origen to authenticated;

-- Comprobación (debe salir el importe de la factura original de los AC; si sale vacío, esa factura es anterior a 2024
-- y hay que cargar compras más antiguas con la función: {"compras_desde":"2022-01-01"}):
-- select p.no, p.bastidor, c.factura_no, c.fecha, c.importe_sin_iva, c.producto_factura
--   from ventas_bc_producto p left join ventas_vehiculo_compra_origen c on c.no = p.no
--  where p.no in ('AC-281','AC-276');

-- ######################################################################  PARTE 2
-- Precios de venta de los vehículos de ALQUILER y comisiones de sus comerciales (Jose 19/12/2026).
-- Todo el cálculo está AQUÍ, en la base de datos (un solo sitio): la pantalla solo pide y pinta.
--
-- PRECIO (sin IVA; meses NATURALES desde la entrada en HQ):
--   referencia = PVP BC sin IVA × (1 + t) × (1 − 1 % × mes)          t = 16 % × (1 − 30 %) = 11,2 %
--   S (IEDMT de referencia) = t × mín(compra original, referencia)    se recalcula cada mes, también desde el 24
--   Particular: hasta cumplir 2 años de la 1.ª matriculación, sin descuento (Liberty paga el IEDMT real);
--               después, descuento = S × (40 % en el mes 24 … +10 %/mes … 100 % en el 30)
--   Comprador exento (mantiene la exención): descuento = S × máx(90 %, % del particular)  → 100 % en el mes 30
--   IEDMT efectivo de Liberty = t × mín(compra, precio de venta) si particular (o exento SIN confirmar) y la
--   transmisión es antes de cumplir los 2 años; si no, 0.
--   Neto Liberty = precio sin IVA − IEDMT efectivo.   IVA = 21 % del precio sin IVA.
--
-- COMISIÓN (solo alquiler; los nuevos siguen con su 8 % sobre margen, fuera del CRM):
--   A = 0,30 % × neto real
--   B = incentivo del mes (tabla por tipo de comprador) × coeficiente de cumplimiento (neto real / neto objetivo)
--       mes de B: el de la FACTURA (transmisión), para los dos tipos de comprador (Jose 19/12/2026)
--   C = 8 % × máx(0, neto real − neto objetivo)
--   + incentivo extraordinario (solo lo pone el gerente / responsable del CRM / admin, con motivo)
--   Precio objetivo = precio del cuadro del mes de la FACTURA para su tipo de comprador (Jose 19/12/2026): se fija al
--   pasar a Compromiso con la fecha prevista de factura y se recalcula al facturar con la fecha real (y si cambian
--   fecha, vehículo o tipo). Si un gestor o admin lo cambia a mano (con motivo, historial), ya no se recalcula.
--   Al pasar a Facturada se congela la comisión con los parámetros de ese momento (ventas_comision).
--   Cada comercial ve solo sus comisiones; admin y gestores, todas.
--
-- Parámetros en ventas_parametro / ventas_comision_tramo / ventas_comision_coef: los cambia «Dirección»
-- (admin, gerente o responsable del CRM: ventas_fija_objetivos()), con historial.
--
-- Qué toca: tablas y funciones NUEVAS ventas_; añade columnas a ventas_oportunidad (tabla nuestra) y pasa la
-- casilla antigua iedmt_no_paga (solo datos nuestros) a tipo_comprador = 'exento'. Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Parámetros
create table if not exists public.ventas_parametro (
  clave text not null,
  valor numeric not null,
  descripcion text,
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_parametro_pkey primary key (clave)
);
alter table public.ventas_parametro enable row level security;
revoke all on public.ventas_parametro from anon;
grant select, insert, update on public.ventas_parametro to authenticated;
drop policy if exists "ventas_parametro leer" on public.ventas_parametro;
create policy "ventas_parametro leer" on public.ventas_parametro for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_parametro direccion crear" on public.ventas_parametro;
create policy "ventas_parametro direccion crear" on public.ventas_parametro for insert to authenticated
  with check ((select public.ventas_fija_objetivos()));
drop policy if exists "ventas_parametro direccion editar" on public.ventas_parametro;
create policy "ventas_parametro direccion editar" on public.ventas_parametro for update to authenticated
  using ((select public.ventas_fija_objetivos())) with check ((select public.ventas_fija_objetivos()));

insert into public.ventas_parametro (clave, valor, descripcion) values
  ('iedmt_tipo',              0.16,  'Tipo del IEDMT (Comunidad Valenciana)'),
  ('iedmt_reduccion',         0.30,  'Reducción del IEDMT'),
  ('iva',                     0.21,  'Tipo de IVA'),
  ('depreciacion_mes',        0.01,  'Depreciación mensual lineal sobre la referencia inicial'),
  ('exencion_meses',          24,    'Meses desde la 1.ª matriculación para no pagar IEDMT'),
  ('mes_objetivo',            24,    'Mes objetivo de venta'),
  ('mes_maximo',              30,    'Mes máximo de permanencia'),
  ('exento_pct',              0.90,  'Parte del IEDMT de referencia que se descuenta al comprador exento'),
  ('particular_pct_inicial',  0.40,  'Parte que se descuenta al particular al cumplir los 2 años'),
  ('particular_pct_final',    1.00,  'Parte que se descuenta al particular en el mes final'),
  ('particular_mes_inicio',   24,    'Mes en que empieza el descuento al particular'),
  ('particular_mes_fin',      30,    'Mes en que el particular llega al porcentaje final'),
  ('comision_base',           0.003, 'Comisión A: % del neto real'),
  ('comision_mejora',         0.08,  'Comisión C: % de la mejora sobre el neto objetivo')
on conflict (clave) do nothing;

-- Incentivo B por mes y tipo de comprador (mes_hasta vacío = en adelante)
create table if not exists public.ventas_comision_tramo (
  id bigint generated always as identity not null,
  tipo_comprador text not null check (tipo_comprador in ('particular','exento')),
  mes_desde smallint not null,
  mes_hasta smallint,
  importe numeric(10,2) not null,
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_comision_tramo_pkey primary key (id),
  constraint ventas_comision_tramo_key unique (tipo_comprador, mes_desde)
);
-- Coeficiente de cumplimiento: se aplica el del mayor «desde» que alcance el cumplimiento (1 = 100 %)
create table if not exists public.ventas_comision_coef (
  id bigint generated always as identity not null,
  cumplimiento_desde numeric(6,4) not null,
  coeficiente numeric(6,4) not null,
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_comision_coef_pkey primary key (id),
  constraint ventas_comision_coef_key unique (cumplimiento_desde)
);
do $$ declare t text; begin
  foreach t in array array['ventas_comision_tramo','ventas_comision_coef'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists "%s leer" on public.%I', t, t);
    execute format('create policy "%s leer" on public.%I for select to authenticated using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))', t, t);
    execute format('drop policy if exists "%s direccion crear" on public.%I', t, t);
    execute format('create policy "%s direccion crear" on public.%I for insert to authenticated with check ((select public.ventas_fija_objetivos()))', t, t);
    execute format('drop policy if exists "%s direccion editar" on public.%I', t, t);
    execute format('create policy "%s direccion editar" on public.%I for update to authenticated using ((select public.ventas_fija_objetivos())) with check ((select public.ventas_fija_objetivos()))', t, t);
    execute format('drop policy if exists "%s direccion borrar" on public.%I', t, t);
    execute format('create policy "%s direccion borrar" on public.%I for delete to authenticated using ((select public.ventas_fija_objetivos()))', t, t);
  end loop;
end $$;

insert into public.ventas_comision_tramo (tipo_comprador, mes_desde, mes_hasta, importe) values
  ('particular', 0, 18, 0), ('particular', 19, 21, 50), ('particular', 22, 23, 75), ('particular', 24, 24, 300),
  ('particular', 25, 25, 250), ('particular', 26, 26, 200), ('particular', 27, 27, 150), ('particular', 28, 28, 100),
  ('particular', 29, 29, 50), ('particular', 30, null, 0),
  ('exento', 0, 6, 150), ('exento', 7, 12, 125), ('exento', 13, 18, 100), ('exento', 19, 23, 75), ('exento', 24, 24, 300),
  ('exento', 25, 25, 250), ('exento', 26, 26, 200), ('exento', 27, 27, 150), ('exento', 28, 28, 100),
  ('exento', 29, 29, 50), ('exento', 30, null, 0)
on conflict (tipo_comprador, mes_desde) do nothing;
insert into public.ventas_comision_coef (cumplimiento_desde, coeficiente) values
  (0, 0), (0.95, 0.25), (0.97, 0.50), (0.98, 0.75), (0.99, 0.90), (1, 1)
on conflict (cumplimiento_desde) do nothing;

-- Historial de cambios de parámetros, tramos y coeficientes (los cambia Dirección)
create table if not exists public.ventas_parametro_historial (
  id bigint generated always as identity not null,
  tabla text not null,
  clave text not null,
  fecha timestamptz default now() not null,
  autor_email text,
  valor_anterior text,
  valor_nuevo text,
  constraint ventas_parametro_historial_pkey primary key (id)
);
alter table public.ventas_parametro_historial enable row level security;
revoke all on public.ventas_parametro_historial from anon;
grant select on public.ventas_parametro_historial to authenticated;
drop policy if exists "ventas_parametro_historial leer" on public.ventas_parametro_historial;
create policy "ventas_parametro_historial leer" on public.ventas_parametro_historial for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

create or replace function public.ventas_parametro_traza()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; n jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
begin
  if tg_op = 'UPDATE' then
    new.updated_at := now(); new.updated_by := public.ventas_email();
    n := to_jsonb(new);
  end if;
  insert into public.ventas_parametro_historial (tabla, clave, autor_email, valor_anterior, valor_nuevo)
  values (tg_table_name,
          coalesce(n ->> 'clave', o ->> 'clave', n ->> 'tipo_comprador' || ' ' || (n ->> 'mes_desde'), o ->> 'tipo_comprador' || ' ' || (o ->> 'mes_desde'),
                   n ->> 'cumplimiento_desde', o ->> 'cumplimiento_desde', '?'),
          coalesce(public.ventas_email(), 'sistema'),
          (o - 'updated_at' - 'updated_by')::text, (n - 'updated_at' - 'updated_by')::text);
  return case when tg_op = 'DELETE' then old else new end;
end $$;
do $$ declare t text; begin
  foreach t in array array['ventas_parametro','ventas_comision_tramo','ventas_comision_coef'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_traza', t);
    execute format('create trigger %I before insert or update or delete on public.%I for each row execute function public.ventas_parametro_traza()', t || '_traza', t);
  end loop;
end $$;

-- Parámetros como jsonb (con valores por defecto si falta alguno)
create or replace function public.ventas_param()
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select '{"iedmt_tipo":0.16,"iedmt_reduccion":0.30,"iva":0.21,"depreciacion_mes":0.01,"exencion_meses":24,
           "mes_objetivo":24,"mes_maximo":30,"exento_pct":0.90,"particular_pct_inicial":0.40,"particular_pct_final":1,
           "particular_mes_inicio":24,"particular_mes_fin":30,"comision_base":0.003,"comision_mejora":0.08}'::jsonb
         || coalesce((select jsonb_object_agg(clave, valor) from public.ventas_parametro), '{}'::jsonb)
$$;

-- ---------------------------------------------------------------- 2. Columnas de la oportunidad
alter table public.ventas_oportunidad add column if not exists tipo_comprador text;          -- particular (vacío) | exento
alter table public.ventas_oportunidad add column if not exists exencion_confirmada boolean;  -- la confirma un gestor/admin
alter table public.ventas_oportunidad add column if not exists alquiler_puente boolean;      -- alquiler real hasta cumplir 2 años
alter table public.ventas_oportunidad add column if not exists precio_detalle jsonb;         -- el mes del cuadro elegido con «Usar»
alter table public.ventas_oportunidad add column if not exists precio_objetivo numeric(12,2); -- sin IVA, mes del compromiso
alter table public.ventas_oportunidad add column if not exists precio_objetivo_mes date;
alter table public.ventas_oportunidad add column if not exists precio_objetivo_motivo text;
alter table public.ventas_oportunidad add column if not exists incentivo_extra numeric(10,2);
alter table public.ventas_oportunidad add column if not exists incentivo_extra_motivo text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_oportunidad_tipo_comprador_chk') then
    alter table public.ventas_oportunidad add constraint ventas_oportunidad_tipo_comprador_chk
      check (tipo_comprador is null or tipo_comprador in ('particular','exento'));
  end if;
end $$;
-- La casilla antigua «el comprador no paga IEDMT» pasa a comprador exento (solo oportunidades nuestras)
update public.ventas_oportunidad set tipo_comprador = 'exento' where iedmt_no_paga is true and tipo_comprador is null;

-- ---------------------------------------------------------------- 3. Datos del vehículo para el cálculo
create or replace function public.ventas_alq_vehiculo(p_no text)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object(
           'no', d.no, 'alquiler', lower(coalesce(d.tipo, '')) = 'alquiler',
           'pvp', d.precio_venta,
           'entrada', coalesce(d.hq_fecha_entrada, d.fecha_stock),
           'origen_entrada', case when d.hq_fecha_entrada is not null then 'entrada en HQ' else 'entrada en stock' end,
           'matriculacion', coalesce(bc.fecha_matriculacion, d.hq_fecha_entrada, d.fecha_stock),
           'matriculacion_bc', bc.fecha_matriculacion,
           'compra', c.importe_sin_iva, 'compra_factura', c.factura_no, 'compra_producto', c.producto_factura)
    from public.ventas_vehiculo_datos d
    left join public.ventas_bc_producto bc on bc.no = d.no
    left join public.ventas_vehiculo_compra_origen c on c.no = d.no
   where d.no = p_no
   limit 1
$$;

-- Meses naturales entre dos fechas (julio → agosto = 1), nunca negativo
create or replace function public.ventas_meses_naturales(p_desde date, p_hasta date)
 returns integer language sql immutable
as $$ select greatest(0, (extract(year from p_hasta)::int - extract(year from p_desde)::int) * 12
                          + extract(month from p_hasta)::int - extract(month from p_desde)::int) $$;

-- ---------------------------------------------------------------- 4. Precio de un mes (núcleo)
-- p_v: datos del vehículo (ventas_alq_vehiculo); p_par: parámetros (ventas_param)
-- p_mes: cualquier día del mes del cuadro (precio de referencia de ese mes)
-- p_tipo: 'particular' | 'exento' | 'exento_sin_confirmar'
-- p_precio: precio real sin IVA (si se da, se usa en vez del calculado: precio pactado)
-- p_transmision: fecha de la transmisión para el IEDMT efectivo (si no se da: el último día del mes, para el cuadro)
create or replace function public.ventas_alq_calculo(p_v jsonb, p_par jsonb, p_mes date, p_tipo text,
                                                     p_precio numeric default null, p_transmision date default null)
 returns jsonb language plpgsql immutable
as $$
declare
  t numeric := (p_par ->> 'iedmt_tipo')::numeric * (1 - (p_par ->> 'iedmt_reduccion')::numeric);
  iva_t numeric := (p_par ->> 'iva')::numeric;
  pvp numeric := (p_v ->> 'pvp')::numeric;
  compra numeric := nullif((p_v ->> 'compra')::numeric, 0);
  entrada date := (p_v ->> 'entrada')::date;
  matric date := (p_v ->> 'matriculacion')::date;
  mes1 date := date_trunc('month', p_mes)::date;
  trans date := coalesce(p_transmision, (mes1 + interval '1 month - 1 day')::date);
  fin_fiscal date;
  n int; ref numeric; i_compra numeric; i_venta numeric; s numeric; alt text;
  cumplido boolean; k_part numeric := 0; k numeric; desc_ numeric; precio numeric; iedmt numeric; neto numeric;
  ini numeric := (p_par ->> 'particular_pct_inicial')::numeric; fin numeric := (p_par ->> 'particular_pct_final')::numeric;
  mi numeric := (p_par ->> 'particular_mes_inicio')::numeric; mf numeric := (p_par ->> 'particular_mes_fin')::numeric;
  avisos text[] := '{}';
begin
  if pvp is null or pvp <= 0 or entrada is null then
    return jsonb_build_object('ok', false, 'error', case when entrada is null then 'Sin fecha de entrada en HQ ni en stock' else 'Sin PVP de BC' end);
  end if;
  n := public.ventas_meses_naturales(entrada, mes1);
  ref := greatest(0, pvp * (1 + t) * (1 - (p_par ->> 'depreciacion_mes')::numeric * n));
  i_compra := case when compra is not null then compra * t end;
  i_venta := ref * t;
  s := least(coalesce(i_compra, i_venta), i_venta);
  alt := case when i_compra is not null and i_compra <= i_venta then 'compra' else 'venta' end;
  fin_fiscal := (matric + make_interval(months => (p_par ->> 'exencion_meses')::int))::date;
  cumplido := trans >= fin_fiscal;
  if cumplido then
    k_part := ini + (fin - ini) * greatest(0, least(1, case when mf > mi then (n - mi) / (mf - mi) else 1 end));
  end if;
  k := case when p_tipo in ('exento','exento_sin_confirmar') then greatest((p_par ->> 'exento_pct')::numeric, k_part) else k_part end;
  desc_ := s * k;
  precio := coalesce(p_precio, greatest(0, ref - desc_));
  iedmt := case when not cumplido and p_tipo in ('particular','exento_sin_confirmar')
                then t * least(coalesce(compra, precio), precio) else 0 end;
  neto := precio - iedmt;
  if compra is null then avisos := array_append(avisos, 'Sin factura de compra original: el IEDMT se calcula solo sobre el precio'); end if;
  if p_tipo = 'exento_sin_confirmar' then avisos := array_append(avisos, 'Exención del comprador sin confirmar: se calcula como si Liberty pagara el IEDMT'); end if;
  if n > (p_par ->> 'mes_maximo')::int then avisos := array_append(avisos, 'Permanencia excedida'); end if;
  return jsonb_build_object(
    'ok', true, 'mes', mes1, 'n', n, 'tipo', p_tipo,
    'depreciacion', (p_par ->> 'depreciacion_mes')::numeric * n,
    'referencia', round(ref, 2),
    'iedmt_sobre_compra', round(i_compra, 2), 'iedmt_sobre_venta', round(i_venta, 2),
    'iedmt_referencia', round(s, 2), 'alternativa', alt,
    'fin_fiscal', fin_fiscal, 'fiscal_cumplido', cumplido, 'transmision', trans,
    'pct_descuento', round(k, 4), 'descuento', round(desc_, 2),
    'descuento_tipo', case when cumplido or p_tipo = 'particular' then 'comercial' else 'fiscal' end,
    'precio_sin_iva', round(precio, 2), 'iedmt_efectivo', round(iedmt, 2),
    'iva', round(precio * iva_t, 2), 'total', round(precio * (1 + iva_t), 2),
    'neto', round(neto, 2), 'dif_compra', case when compra is not null then round(neto - compra, 2) end,
    'avisos', to_jsonb(avisos));
end $$;

-- Cuadro completo de un vehículo: del mes 0 al máximo (o al actual + 3), para particular y exento
create or replace function public.ventas_cuadro_alquiler(p_no text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v jsonb := public.ventas_alq_vehiculo(p_no); par jsonb := public.ventas_param();
  entrada date; n_hoy int; hasta int; i int; mes date; meses jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or not ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor())) then
    raise exception 'No autorizado';
  end if;
  if v is null then return jsonb_build_object('ok', false, 'error', 'Vehículo no encontrado'); end if;
  entrada := (v ->> 'entrada')::date;
  if entrada is null or (v ->> 'pvp') is null then
    return jsonb_build_object('ok', false, 'vehiculo', v, 'error', case when entrada is null then 'Sin fecha de entrada en HQ ni en stock' else 'Sin PVP de BC' end);
  end if;
  n_hoy := public.ventas_meses_naturales(entrada, current_date);
  hasta := greatest((par ->> 'mes_maximo')::int, n_hoy + 3);
  for i in 0..hasta loop
    mes := (date_trunc('month', entrada) + make_interval(months => i))::date;
    meses := meses || jsonb_build_object(
      'particular', public.ventas_alq_calculo(v, par, mes, 'particular'),
      'exento', public.ventas_alq_calculo(v, par, mes, 'exento'));
  end loop;
  return jsonb_build_object('ok', true, 'vehiculo', v, 'param', par, 'mes_actual', n_hoy,
    'fin_fiscal', ((v ->> 'matriculacion')::date + make_interval(months => (par ->> 'exencion_meses')::int))::date,
    'meses', meses);
end $$;

-- Precio de lista (particular, mes actual) de varios vehículos de alquiler a la vez (columna de Stock)
create or replace function public.ventas_precio_lista_alquiler(p_nos text[])
 returns table (no text, n integer, precio_sin_iva numeric, total numeric, iedmt_efectivo numeric, mes_maximo integer, mes_objetivo integer)
 language plpgsql stable security definer set search_path to 'public'
as $$
declare par jsonb := public.ventas_param(); x text; v jsonb; r jsonb;
begin
  if auth.uid() is null or not ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor())) then
    raise exception 'No autorizado';
  end if;
  foreach x in array coalesce(p_nos, '{}') loop
    v := public.ventas_alq_vehiculo(x);
    continue when v is null or not coalesce((v ->> 'alquiler')::boolean, false);
    r := public.ventas_alq_calculo(v, par, current_date, 'particular');
    continue when not coalesce((r ->> 'ok')::boolean, false);
    no := x; n := (r ->> 'n')::int; precio_sin_iva := (r ->> 'precio_sin_iva')::numeric; total := (r ->> 'total')::numeric;
    iedmt_efectivo := (r ->> 'iedmt_efectivo')::numeric; mes_maximo := (par ->> 'mes_maximo')::int; mes_objetivo := (par ->> 'mes_objetivo')::int;
    return next;
  end loop;
end $$;

-- ---------------------------------------------------------------- 5. Comisión
-- Tipo efectivo de la oportunidad para el cálculo
create or replace function public.ventas_op_tipo_calculo(p_tipo text, p_confirmada boolean)
 returns text language sql immutable
as $$ select case when p_tipo = 'exento' then case when coalesce(p_confirmada, false) then 'exento' else 'exento_sin_confirmar' end
                  else 'particular' end $$;

-- Cálculo interno (sin comprobar quién llama). p_precio: precio de venta sin IVA a simular (vacío = el pactado)
create or replace function public.ventas_comision_interna(p_op uuid, p_precio numeric default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; v jsonb; par jsonb := public.ventas_param();
  tipo text; tipo_tabla text; trans date; comp date; iva_t numeric; precio_real numeric; obj numeric; obj_origen text;
  real_ jsonb; objc jsonb; neto_r numeric; neto_o numeric; mes_b int; tramo numeric; cumpl numeric; coef numeric;
  a numeric; b numeric; c numeric; extra numeric; total numeric;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  if o.vehiculo_bc_no is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo elegido'); end if;
  v := public.ventas_alq_vehiculo(o.vehiculo_bc_no);
  if v is null or not coalesce((v ->> 'alquiler')::boolean, false) then
    return jsonb_build_object('aplica', false, 'motivo', 'Solo vehículos de alquiler');
  end if;
  tipo := public.ventas_op_tipo_calculo(o.tipo_comprador, o.exencion_confirmada);
  tipo_tabla := case when tipo = 'particular' then 'particular' else 'exento' end;
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  comp := coalesce(o.fecha_compromiso, current_date);
  precio_real := coalesce(p_precio, round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2));
  if precio_real is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin precio de venta'); end if;
  -- Precio objetivo: el fijado (mes del compromiso) o, si aún no hay, el del mes del compromiso / hoy
  if o.precio_objetivo is not null then obj := o.precio_objetivo; obj_origen := 'fijado';
  else obj := (public.ventas_alq_calculo(v, par, trans, tipo) ->> 'precio_sin_iva')::numeric; obj_origen := 'calculado';
  end if;
  real_ := public.ventas_alq_calculo(v, par, trans, tipo, precio_real, trans);
  objc  := public.ventas_alq_calculo(v, par, trans, tipo, obj, trans);
  if not coalesce((real_ ->> 'ok')::boolean, false) then return jsonb_build_object('aplica', false, 'motivo', real_ ->> 'error'); end if;
  neto_r := (real_ ->> 'neto')::numeric; neto_o := (objc ->> 'neto')::numeric;
  mes_b := (real_ ->> 'n')::int;   -- mes de la factura para los dos tipos (Jose 19/12/2026)
  select importe into tramo from public.ventas_comision_tramo
   where tipo_comprador = tipo_tabla and mes_desde <= mes_b and (mes_hasta is null or mes_hasta >= mes_b)
   order by mes_desde desc limit 1;
  tramo := coalesce(tramo, 0);
  cumpl := case when neto_o > 0 then neto_r / neto_o end;
  select coeficiente into coef from public.ventas_comision_coef
   where cumpl is not null and cumplimiento_desde <= cumpl order by cumplimiento_desde desc limit 1;
  coef := coalesce(coef, 0);
  a := neto_r * (par ->> 'comision_base')::numeric;
  b := tramo * coef;
  c := case when neto_o > 0 then greatest(0, neto_r - neto_o) * (par ->> 'comision_mejora')::numeric else 0 end;
  extra := coalesce(o.incentivo_extra, 0);
  total := a + b + c + extra;
  return jsonb_build_object(
    'aplica', true, 'oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', o.vehiculo_bc_no,
    'tipo_comprador', tipo, 'mes_venta', (real_ ->> 'n')::int, 'mes_incentivo', mes_b, 'transmision', trans, 'compromiso', o.fecha_compromiso,
    'precio_objetivo', round(obj, 2), 'precio_objetivo_origen', obj_origen, 'precio_real', round(precio_real, 2),
    'iedmt_efectivo', (real_ ->> 'iedmt_efectivo')::numeric, 'iedmt_efectivo_objetivo', (objc ->> 'iedmt_efectivo')::numeric,
    'neto_objetivo', round(neto_o, 2), 'neto_real', round(neto_r, 2), 'cumplimiento', round(cumpl, 4),
    'comision_base', round(a, 2), 'incentivo_temporal', round(tramo, 2), 'coeficiente', coef,
    'incentivo_temporal_efectivo', round(b, 2), 'comision_mejora', round(c, 2),
    'incentivo_extra', round(extra, 2), 'incentivo_extra_motivo', o.incentivo_extra_motivo,
    'comision_total', round(total, 2), 'neto_despues_comision', round(neto_r - total, 2),
    'avisos', real_ -> 'avisos',
    'parametros', par,
    'tramos', (select jsonb_agg(to_jsonb(t) - 'id' - 'updated_at' - 'updated_by' order by t.tipo_comprador, t.mes_desde) from public.ventas_comision_tramo t),
    'coeficientes', (select jsonb_agg(jsonb_build_object('desde', k.cumplimiento_desde, 'coef', k.coeficiente) order by k.cumplimiento_desde) from public.ventas_comision_coef k));
end $$;

-- Simulación desde la pantalla: solo el comercial responsable, admin y gestores
create or replace function public.ventas_comision_simular(p_op uuid, p_precio_sin_iva numeric default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare resp text;
begin
  select responsable_email into resp from public.ventas_oportunidad where id = p_op;
  if auth.uid() is null or not (coalesce((select public.mi_rol()) = 'admin', false) or (select public.ventas_es_gestor())
                                or (lower(resp) = public.ventas_email() and (select public.mi_rol()) = 'comercial')) then
    return jsonb_build_object('aplica', false, 'motivo', 'Solo el comercial responsable, los gestores y el admin ven la comisión');
  end if;
  return public.ventas_comision_interna(p_op, p_precio_sin_iva);
end $$;

-- Comisiones congeladas al facturar (una por oportunidad: sin duplicados)
create table if not exists public.ventas_comision (
  oportunidad_id uuid not null,
  responsable_email text,
  vehiculo_bc_no text,
  fecha date,
  comision_total numeric(10,2),
  detalle jsonb not null,
  calculada_at timestamptz default now() not null,
  constraint ventas_comision_pkey primary key (oportunidad_id),
  constraint ventas_comision_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id)
);
alter table public.ventas_comision enable row level security;
revoke all on public.ventas_comision from anon;
grant select on public.ventas_comision to authenticated;
drop policy if exists "ventas_comision suyas" on public.ventas_comision;
create policy "ventas_comision suyas" on public.ventas_comision for select to authenticated
  using ((select public.mi_rol()) = 'comercial' and lower(responsable_email) = (select public.ventas_email()));
drop policy if exists "ventas_comision todas" on public.ventas_comision;
create policy "ventas_comision todas" on public.ventas_comision for select to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor()));

-- ---------------------------------------------------------------- 6. Reglas en la oportunidad
-- · En Compromiso, Facturada o Ganada con un vehículo de alquiler: precio objetivo = precio del cuadro del mes de la
--   factura (real; si no, prevista; si no, compromiso; si no, hoy) para su tipo de comprador. Se recalcula en cada
--   cambio mientras no lo haya fijado a mano un gestor (precio_objetivo_motivo).
-- · Precio objetivo ya fijado: solo gestor o admin lo cambia, con motivo.
-- · Exención confirmada: solo gestor o admin.  · Incentivo extraordinario: solo Dirección (ventas_fija_objetivos), con motivo.
create or replace function public.ventas_oportunidad_precio_reglas()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare
  f public.ventas_fase; gestor boolean := coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_es_gestor(), false);
  v jsonb; r jsonb;
begin
  if auth.uid() is null then gestor := true; end if;   -- service_role / SQL Editor
  if tg_op = 'UPDATE' then
    if new.exencion_confirmada is distinct from old.exencion_confirmada and not gestor then
      raise exception 'Solo un gestor o un administrador puede confirmar la exención del comprador';
    end if;
    if old.precio_objetivo is not null and new.precio_objetivo is distinct from old.precio_objetivo then
      if not gestor then raise exception 'Solo un gestor o un administrador puede cambiar el precio objetivo'; end if;
      if coalesce(trim(new.precio_objetivo_motivo), '') = '' or new.precio_objetivo_motivo is not distinct from old.precio_objetivo_motivo then
        raise exception 'Indica el motivo del cambio del precio objetivo';
      end if;
    end if;
    if (new.incentivo_extra is distinct from old.incentivo_extra or new.incentivo_extra_motivo is distinct from old.incentivo_extra_motivo) then
      if not (auth.uid() is null or coalesce(public.ventas_fija_objetivos(), false)) then
        raise exception 'Solo el gerente, el responsable del CRM o un administrador pueden poner un incentivo extraordinario';
      end if;
    end if;
  elsif new.exencion_confirmada is true and not gestor then
    raise exception 'Solo un gestor o un administrador puede confirmar la exención del comprador';
  elsif new.precio_objetivo is not null and not gestor then
    new.precio_objetivo := null;
  elsif new.incentivo_extra is not null and not (auth.uid() is null or coalesce(public.ventas_fija_objetivos(), false)) then
    raise exception 'Solo el gerente, el responsable del CRM o un administrador pueden poner un incentivo extraordinario';
  end if;
  if new.incentivo_extra is not null and new.incentivo_extra <> 0 and coalesce(trim(new.incentivo_extra_motivo), '') = '' then
    raise exception 'Indica el motivo del incentivo extraordinario';
  end if;
  -- Precio objetivo = precio del mes de la factura (Compromiso / Facturada / Ganada), salvo fijado a mano por un gestor
  select * into f from public.ventas_fase where id = new.fase_id;
  if coalesce(trim(new.precio_objetivo_motivo), '') = '' and new.vehiculo_bc_no is not null
     and (f.clave in ('compromiso','facturada') or f.tipo = 'ganada') then
    v := public.ventas_alq_vehiculo(new.vehiculo_bc_no);
    if v is not null and coalesce((v ->> 'alquiler')::boolean, false) then
      r := public.ventas_alq_calculo(v, public.ventas_param(),
                                     coalesce(new.fecha_real_factura, new.fecha_prevista_factura, new.fecha_compromiso, current_date),
                                     public.ventas_op_tipo_calculo(new.tipo_comprador, new.exencion_confirmada));
      if coalesce((r ->> 'ok')::boolean, false) then
        new.precio_objetivo := (r ->> 'precio_sin_iva')::numeric;
        new.precio_objetivo_mes := (r ->> 'mes')::date;
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ventas_oportunidad_precio_reglas on public.ventas_oportunidad;
create trigger ventas_oportunidad_precio_reglas before insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_precio_reglas();

-- Historial de los campos nuevos y comisión congelada al facturar
create or replace function public.ventas_oportunidad_precio_despues()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare
  e text := coalesce(public.ventas_email(), 'sistema'); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  n jsonb := to_jsonb(new); c text; f public.ventas_fase; d jsonb;
begin
  foreach c in array array['tipo_comprador','exencion_confirmada','alquiler_puente','precio_objetivo','precio_objetivo_motivo',
                           'incentivo_extra','incentivo_extra_motivo'] loop
    if (o -> c) is distinct from (n -> c) and not (tg_op = 'INSERT' and n -> c = 'null'::jsonb) then
      insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
      values (new.id, e, c, o ->> c, n ->> c);
    end if;
  end loop;
  select * into f from public.ventas_fase where id = new.fase_id;
  if f.clave = 'facturada' or f.tipo = 'ganada' then
    if not exists (select 1 from public.ventas_comision where oportunidad_id = new.id) then
      d := public.ventas_comision_interna(new.id);
      if coalesce((d ->> 'aplica')::boolean, false) then
        insert into public.ventas_comision (oportunidad_id, responsable_email, vehiculo_bc_no, fecha, comision_total, detalle)
        values (new.id, new.responsable_email, new.vehiculo_bc_no, (d ->> 'transmision')::date, (d ->> 'comision_total')::numeric, d);
      end if;
    end if;
  end if;
  return null;
end $$;
drop trigger if exists ventas_oportunidad_precio_despues on public.ventas_oportunidad;
create trigger ventas_oportunidad_precio_despues after insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_precio_despues();

-- Recalcular una comisión ya congelada (solo Dirección; p. ej. tras corregir la factura). Queda la fecha del cálculo.
create or replace function public.ventas_comision_recalcular(p_op uuid)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare d jsonb; o public.ventas_oportunidad;
begin
  if not coalesce(public.ventas_fija_objetivos(), false) then raise exception 'Solo Dirección puede recalcular una comisión'; end if;
  select * into o from public.ventas_oportunidad where id = p_op;
  d := public.ventas_comision_interna(p_op);
  if not coalesce((d ->> 'aplica')::boolean, false) then return d; end if;
  insert into public.ventas_comision (oportunidad_id, responsable_email, vehiculo_bc_no, fecha, comision_total, detalle, calculada_at)
  values (p_op, o.responsable_email, o.vehiculo_bc_no, (d ->> 'transmision')::date, (d ->> 'comision_total')::numeric, d, now())
  on conflict (oportunidad_id) do update set responsable_email = excluded.responsable_email, vehiculo_bc_no = excluded.vehiculo_bc_no,
    fecha = excluded.fecha, comision_total = excluded.comision_total, detalle = excluded.detalle, calculada_at = now();
  insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_nuevo)
  values (p_op, coalesce(public.ventas_email(), 'sistema'), 'comision_recalculada', d ->> 'comision_total');
  return d;
end $$;

-- ---------------------------------------------------------------- 7. Permisos de ejecución (nunca anon)
revoke execute on function public.ventas_param(), public.ventas_alq_vehiculo(text), public.ventas_meses_naturales(date, date),
  public.ventas_alq_calculo(jsonb, jsonb, date, text, numeric, date), public.ventas_cuadro_alquiler(text),
  public.ventas_precio_lista_alquiler(text[]), public.ventas_op_tipo_calculo(text, boolean),
  public.ventas_comision_interna(uuid, numeric), public.ventas_comision_simular(uuid, numeric),
  public.ventas_comision_recalcular(uuid), public.ventas_parametro_traza(),
  public.ventas_oportunidad_precio_reglas(), public.ventas_oportunidad_precio_despues() from public, anon;
grant execute on function public.ventas_param(), public.ventas_cuadro_alquiler(text), public.ventas_precio_lista_alquiler(text[]),
  public.ventas_comision_simular(uuid, numeric), public.ventas_comision_recalcular(uuid),
  public.ventas_meses_naturales(date, date), public.ventas_op_tipo_calculo(text, boolean),
  public.ventas_alq_calculo(jsonb, jsonb, date, text, numeric, date) to authenticated;

-- Comprobación (caso de la Amphitryon: AC con PVP 72.137, compra 63.210, entrada y matriculación 21/07/2024):
-- select m -> 'particular' ->> 'n' as mes, m -> 'particular' ->> 'referencia' as referencia,
--        m -> 'particular' ->> 'iedmt_referencia' as s, m -> 'particular' ->> 'precio_sin_iva' as particular,
--        m -> 'exento' ->> 'precio_sin_iva' as exento
--   from jsonb_array_elements((select public.ventas_cuadro_alquiler('<nº del vehículo>')) -> 'meses') m;

-- ######################################################################  PARTE 3
-- 1. Comisión con el vehículo candidato: si la oportunidad aún no tiene vehículo elegido (solo de interés), la
--    comisión se simula con el que se está mirando (ventas_comision_simular con p_vehiculo).
-- 2. Cuadro de precios con la comisión estimada de cada mes (al precio del cuadro: A + B, sin mejora), para ver en
--    qué mes le conviene cerrar al comercial (prompt de comisiones, apartados 10 y 13).
-- Qué toca: funciones nuevas ventas_ y nueva versión de ventas_cuadro_alquiler (parte 2, nuestra). Repetible.

-- Fórmula A + B + C de alquiler (una sola vez: la usan la comisión de la oportunidad y el comparador histórico)
create or replace function public.ventas_comision_alq_abc(p_par jsonb, p_tipo text, p_mes int, p_neto_r numeric, p_neto_o numeric)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare tramo numeric; cumpl numeric; coef numeric;
begin
  select importe into tramo from public.ventas_comision_tramo
   where tipo_comprador = p_tipo and mes_desde <= p_mes and (mes_hasta is null or mes_hasta >= p_mes)
   order by mes_desde desc limit 1;
  tramo := coalesce(tramo, 0);
  cumpl := case when p_neto_o > 0 then p_neto_r / p_neto_o end;
  select coeficiente into coef from public.ventas_comision_coef
   where cumpl is not null and cumplimiento_desde <= cumpl order by cumplimiento_desde desc limit 1;
  coef := coalesce(coef, 0);
  return jsonb_build_object('tramo', tramo, 'cumplimiento', cumpl, 'coeficiente', coef,
    'a', p_neto_r * (p_par ->> 'comision_base')::numeric, 'b', tramo * coef,
    'c', case when p_neto_o > 0 then greatest(0, p_neto_r - p_neto_o) * (p_par ->> 'comision_mejora')::numeric else 0 end);
end $$;

create or replace function public.ventas_comision_alq_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; v jsonb; par jsonb := public.ventas_param(); veh text;
  tipo text; tipo_tabla text; trans date; comp date; iva_t numeric; precio_real numeric; obj numeric; obj_origen text;
  real_ jsonb; objc jsonb; neto_r numeric; neto_o numeric; mes_b int; tramo numeric; cumpl numeric; coef numeric;
  a numeric; b numeric; c numeric; extra numeric; total numeric; abc jsonb;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  v := public.ventas_alq_vehiculo(veh);
  if v is null or not coalesce((v ->> 'alquiler')::boolean, false) then
    return jsonb_build_object('aplica', false, 'motivo', 'Solo vehículos de alquiler');
  end if;
  tipo := public.ventas_op_tipo_calculo(o.tipo_comprador, o.exencion_confirmada);
  tipo_tabla := case when tipo = 'particular' then 'particular' else 'exento' end;
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  comp := coalesce(o.fecha_compromiso, current_date);
  precio_real := coalesce(p_precio, round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2));
  if o.precio_objetivo is not null then obj := o.precio_objetivo; obj_origen := 'fijado';
  else obj := (public.ventas_alq_calculo(v, par, trans, tipo) ->> 'precio_sin_iva')::numeric; obj_origen := 'calculado';
  end if;
  precio_real := coalesce(precio_real, obj);   -- sin precio todavía: se simula al precio objetivo
  real_ := public.ventas_alq_calculo(v, par, trans, tipo, precio_real, trans);
  objc  := public.ventas_alq_calculo(v, par, trans, tipo, obj, trans);
  if not coalesce((real_ ->> 'ok')::boolean, false) then return jsonb_build_object('aplica', false, 'motivo', real_ ->> 'error'); end if;
  neto_r := (real_ ->> 'neto')::numeric; neto_o := (objc ->> 'neto')::numeric;
  mes_b := (real_ ->> 'n')::int;   -- mes de la factura para los dos tipos (Jose 19/12/2026)
  abc := public.ventas_comision_alq_abc(par, tipo_tabla, mes_b, neto_r, neto_o);
  tramo := (abc ->> 'tramo')::numeric; cumpl := (abc ->> 'cumplimiento')::numeric; coef := (abc ->> 'coeficiente')::numeric;
  a := (abc ->> 'a')::numeric; b := (abc ->> 'b')::numeric; c := (abc ->> 'c')::numeric;
  extra := coalesce(o.incentivo_extra, 0);
  total := a + b + c + extra;
  return jsonb_build_object(
    'aplica', true, 'oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null,
    'tipo_comprador', tipo, 'mes_venta', (real_ ->> 'n')::int, 'mes_incentivo', mes_b, 'transmision', trans, 'compromiso', o.fecha_compromiso,
    'precio_objetivo', round(obj, 2), 'precio_objetivo_origen', obj_origen, 'precio_real', round(precio_real, 2),
    'precio_real_origen', case when p_precio is not null then 'simulado' when coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) is not null then 'oportunidad' else 'objetivo' end,
    'iedmt_efectivo', (real_ ->> 'iedmt_efectivo')::numeric, 'iedmt_efectivo_objetivo', (objc ->> 'iedmt_efectivo')::numeric,
    'neto_objetivo', round(neto_o, 2), 'neto_real', round(neto_r, 2), 'cumplimiento', round(cumpl, 4),
    'comision_base', round(a, 2), 'incentivo_temporal', round(tramo, 2), 'coeficiente', coef,
    'incentivo_temporal_efectivo', round(b, 2), 'comision_mejora', round(c, 2),
    'incentivo_extra', round(extra, 2), 'incentivo_extra_motivo', o.incentivo_extra_motivo,
    'comision_total', round(total, 2), 'neto_despues_comision', round(neto_r - total, 2),
    'avisos', real_ -> 'avisos',
    'parametros', par,
    'tramos', (select jsonb_agg(to_jsonb(t) - 'id' - 'updated_at' - 'updated_by' order by t.tipo_comprador, t.mes_desde) from public.ventas_comision_tramo t),
    'coeficientes', (select jsonb_agg(jsonb_build_object('desde', k.cumplimiento_desde, 'coef', k.coeficiente) order by k.cumplimiento_desde) from public.ventas_comision_coef k));
end $$;

-- Punto de entrada único de la comisión (el script 44 lo amplía a nuevos, ocasión y gestión de venta)
create or replace function public.ventas_comision_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$ select public.ventas_comision_alq_calc(p_op, p_precio, p_vehiculo) $$;

-- La versión de la parte 2 pasa a usar esta (mismo resultado cuando hay vehículo elegido)
create or replace function public.ventas_comision_interna(p_op uuid, p_precio numeric default null)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$ select public.ventas_comision_calc(p_op, p_precio, null) $$;

-- Simulación con vehículo candidato (3 parámetros, sin valores por defecto para no chocar con la de 2)
create or replace function public.ventas_comision_simular(p_op uuid, p_precio_sin_iva numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare resp text;
begin
  select responsable_email into resp from public.ventas_oportunidad where id = p_op;
  if auth.uid() is null or not (coalesce((select public.mi_rol()) = 'admin', false) or (select public.ventas_es_gestor())
                                or (lower(resp) = public.ventas_email() and (select public.mi_rol()) = 'comercial')) then
    return jsonb_build_object('aplica', false, 'motivo', 'Solo el comercial responsable, los gestores y el admin ven la comisión');
  end if;
  return public.ventas_comision_calc(p_op, p_precio_sin_iva, p_vehiculo);
end $$;

-- Comisión estimada de un mes al precio del cuadro (A + B; sin mejora ni extraordinario)
create or replace function public.ventas_comision_mes(p_par jsonb, p_calc jsonb)
 returns numeric language sql stable security definer set search_path to 'public'
as $$
  select round(coalesce((p_calc ->> 'neto')::numeric, 0) * (p_par ->> 'comision_base')::numeric
         + coalesce((select t.importe from public.ventas_comision_tramo t
                      where t.tipo_comprador = case when p_calc ->> 'tipo' = 'particular' then 'particular' else 'exento' end
                        and t.mes_desde <= (p_calc ->> 'n')::int and (t.mes_hasta is null or t.mes_hasta >= (p_calc ->> 'n')::int)
                      order by t.mes_desde desc limit 1), 0), 2)
$$;

create or replace function public.ventas_cuadro_alquiler(p_no text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  v jsonb := public.ventas_alq_vehiculo(p_no); par jsonb := public.ventas_param();
  entrada date; n_hoy int; hasta int; i int; mes date; meses jsonb := '[]'::jsonb; rp jsonb; re jsonb;
begin
  if auth.uid() is null or not ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor())) then
    raise exception 'No autorizado';
  end if;
  if v is null then return jsonb_build_object('ok', false, 'error', 'Vehículo no encontrado'); end if;
  entrada := (v ->> 'entrada')::date;
  if entrada is null or (v ->> 'pvp') is null then
    return jsonb_build_object('ok', false, 'vehiculo', v, 'error', case when entrada is null then 'Sin fecha de entrada en HQ ni en stock' else 'Sin PVP de BC' end);
  end if;
  n_hoy := public.ventas_meses_naturales(entrada, current_date);
  hasta := greatest((par ->> 'mes_maximo')::int, n_hoy + 3);
  for i in 0..hasta loop
    mes := (date_trunc('month', entrada) + make_interval(months => i))::date;
    rp := public.ventas_alq_calculo(v, par, mes, 'particular');
    re := public.ventas_alq_calculo(v, par, mes, 'exento');
    meses := meses || jsonb_build_object(
      'particular', rp || jsonb_build_object('comision', public.ventas_comision_mes(par, rp)),
      'exento', re || jsonb_build_object('comision', public.ventas_comision_mes(par, re)));
  end loop;
  return jsonb_build_object('ok', true, 'vehiculo', v, 'param', par, 'mes_actual', n_hoy,
    'fin_fiscal', ((v ->> 'matriculacion')::date + make_interval(months => (par ->> 'exencion_meses')::int))::date,
    'meses', meses);
end $$;

revoke execute on function public.ventas_comision_calc(uuid, numeric, text), public.ventas_comision_alq_calc(uuid, numeric, text),
  public.ventas_comision_alq_abc(jsonb, text, int, numeric, numeric),
  public.ventas_comision_simular(uuid, numeric, text),
  public.ventas_comision_mes(jsonb, jsonb), public.ventas_comision_interna(uuid, numeric), public.ventas_cuadro_alquiler(text) from public, anon;
grant execute on function public.ventas_comision_simular(uuid, numeric, text), public.ventas_cuadro_alquiler(text) to authenticated;
