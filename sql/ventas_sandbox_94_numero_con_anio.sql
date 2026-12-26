-- Script 94 (sandbox) · Nº de oportunidad con el año delante = sección 77 de sql/ventas.sql
-- Solo toca objetos del CRM: 1 columna nueva en ventas_oportunidad (tabla del CRM), 2 funciones, 1 disparador, y rehace la carga
-- de documentos de BC y la emisión de recibos (número con el año corto). Rellena el código de las oportunidades que ya hay; no cambia ningún otro dato. Se puede repetir.

-- ============================================================================
-- 77. Nº de oportunidad con el año delante: 26-0006 (Jose 26/12/2026: el contador empieza en 1 cada año)
-- El año es el de la fecha de entrada. El código se pone al crear la oportunidad y no cambia aunque se corrija esa fecha, porque ya
-- puede estar en un recibo o en BC. «numero» sigue siendo la clave interna que enlaza todo; las que ya había conservan su número.
-- ============================================================================
alter table public.ventas_oportunidad add column if not exists codigo text;
create unique index if not exists ventas_oportunidad_codigo_key on public.ventas_oportunidad (codigo);

create or replace function public.ventas_oportunidad_codigo()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare a text; n bigint;
begin
  if tg_op = 'UPDATE' then new.codigo := coalesce(old.codigo, new.codigo); return new; end if;
  a := to_char(new.fecha_entrada at time zone 'Europe/Madrid', 'YY');
  -- El contador empieza en 1 cada año
  perform pg_advisory_xact_lock(hashtext('ventas_codigo:' || a));
  select coalesce(max(split_part(o.codigo, '-', 2)::bigint), 0) + 1 into n from public.ventas_oportunidad o where o.codigo like a || '-%';
  new.codigo := a || '-' || lpad(n::text, greatest(4, length(n::text)), '0');
  return new;
end $$;
revoke all on function public.ventas_oportunidad_codigo() from public, anon, authenticated;

-- Las que ya hay: su número de siempre con el año delante. Sin disparadores: no es un cambio de nadie, no va al historial.
do $$
begin
  if exists (select 1 from public.ventas_oportunidad where codigo is null) then
    alter table public.ventas_oportunidad disable trigger user;
    update public.ventas_oportunidad set codigo = to_char(fecha_entrada at time zone 'Europe/Madrid', 'YY') || '-'
           || lpad(numero::text, greatest(4, length(numero::text)), '0') where codigo is null;
    alter table public.ventas_oportunidad enable trigger user;
  end if;
end $$;

drop trigger if exists ventas_oportunidad_codigo on public.ventas_oportunidad;
create trigger ventas_oportunidad_codigo before insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_codigo();

-- Qué oportunidad dice el «Nº documento externo» de BC. Vale el formato nuevo (26-0006, CRM-26-0006, o el nº de una oferta, 26-0006-01;
-- siempre con los cuatro dígitos, para no confundir otras referencias) y el de antes, sin año (6, #6, CRM-6, CRM 6): la que tenga
-- ese número en el año del documento y, si no hay, la única que lo tenga. Con varias posibles no se enlaza. Devuelve el número interno.
create or replace function public.ventas_oportunidad_de_referencia(p_ref text, p_fecha date)
 returns bigint language plpgsql stable set search_path to 'public'
as $$
declare m text[]; r bigint; k integer;
begin
  m := regexp_match(p_ref, '^\s*(?:CRM|OP|OPORTUNIDAD)?[\s#:.-]*(\d{2})\s*-\s*(\d{4,9})(?:\s*-\s*\d{1,3})?\s*$', 'i');
  if m is not null then
    select o.numero into r from public.ventas_oportunidad o where o.codigo = m[1] || '-' || m[2];
    return r;
  end if;
  m := regexp_match(p_ref, '^\s*(?:CRM|OP|OPORTUNIDAD)?[\s#:.-]*(\d{1,9})\s*$', 'i');
  if m is null then return null; end if;
  select o.numero into r from public.ventas_oportunidad o
   where o.codigo = to_char(coalesce(p_fecha, current_date), 'YY') || '-' || lpad(m[1]::bigint::text, greatest(4, length(m[1]::bigint::text)), '0');
  if found then return r; end if;
  select min(o.numero), count(*) into r, k from public.ventas_oportunidad o where split_part(o.codigo, '-', 2)::bigint = m[1]::bigint;
  return case when k = 1 then r end;
end $$;
revoke all on function public.ventas_oportunidad_de_referencia(text, date) from public, anon, authenticated;
grant execute on function public.ventas_oportunidad_de_referencia(text, date) to service_role;

-- Carga de ofertas y pedidos de BC: igual que antes, con esa lectura
create or replace function public.ventas_bc_sync_documentos(p_filas jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer; nb integer; ahora timestamptz := now(); r jsonb;
begin
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Formato no válido'; end if;
  with x as (
    select trim(e ->> 'Tipo') as tipo, trim(e ->> 'Empresa') as empresa, trim(e ->> 'number') as numero,
           nullif(trim(e ->> 'customerNumber'), '') as cliente_no,
           nullif(nullif(coalesce(e ->> 'documentDate', e ->> 'orderDate'), ''), '0001-01-01')::date as fecha,
           nullif(nullif(e ->> 'validUntilDate', ''), '0001-01-01')::date as valida_hasta,
           nullif(trim(e ->> 'status'), '') as estado_bc,
           (e ->> 'totalAmountExcludingTax')::numeric as importe_sin_iva,
           (e ->> 'totalAmountIncludingTax')::numeric as importe_con_iva,
           nullif(trim(e ->> 'lineObjectNumber'), '') as vehiculo_bc_no,
           nullif(trim(e ->> 'salesperson'), '') as vendedor,
           nullif(e ->> 'lastModifiedDateTime', '')::timestamptz as modificado_bc,
           nullif(trim(e ->> 'externalDocumentNumber'), '') as referencia
      from jsonb_array_elements(p_filas) e
     where coalesce(e ->> 'number', '') <> '' and e ->> 'Tipo' in ('oferta', 'pedido') and coalesce(e ->> 'Empresa', '') <> '')
  insert into public.ventas_bc_documento as d (tipo, empresa, numero, cliente_no, fecha, valida_hasta, estado_bc,
         importe_sin_iva, importe_con_iva, vehiculo_bc_no, vendedor, activo, modificado_bc, visto_sync_at, sincronizado_at,
         referencia, oportunidad_numero)
  select distinct on (x.tipo, x.empresa, x.numero) x.tipo, x.empresa, x.numero, x.cliente_no, x.fecha, x.valida_hasta, x.estado_bc,
         x.importe_sin_iva, x.importe_con_iva, x.vehiculo_bc_no, x.vendedor, true, x.modificado_bc, ahora, ahora,
         x.referencia, o.numero
    from x
    left join lateral (select public.ventas_oportunidad_de_referencia(x.referencia, x.fecha) as numero) o on true
   order by x.tipo, x.empresa, x.numero, x.vehiculo_bc_no
  on conflict (tipo, empresa, numero) do update set
         cliente_no = excluded.cliente_no, fecha = excluded.fecha, valida_hasta = excluded.valida_hasta,
         estado_bc = excluded.estado_bc, importe_sin_iva = excluded.importe_sin_iva, importe_con_iva = excluded.importe_con_iva,
         vehiculo_bc_no = excluded.vehiculo_bc_no, vendedor = excluded.vendedor, activo = true,
         modificado_bc = excluded.modificado_bc, visto_sync_at = ahora, sincronizado_at = ahora,
         referencia = excluded.referencia,
         -- Si en BC no han cambiado la referencia, se conserva el enlace que ya tenía
         oportunidad_numero = case when d.referencia is not distinct from excluded.referencia and d.oportunidad_numero is not null
                                   then d.oportunidad_numero else excluded.oportunidad_numero end;
  get diagnostics n = row_count;
  update public.ventas_bc_documento set activo = false, sincronizado_at = ahora
   where activo and visto_sync_at is distinct from ahora;
  get diagnostics nb = row_count;
  r := jsonb_build_object('documentos', n, 'cerrados_en_bc', nb);
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_documentos', ahora, ahora, null, r)
  on conflict (clave) do update set ultimo_ok = ahora, ultimo_intento = ahora, ultimo_error = null, detalle = excluded.detalle;
  return r;
end $$;
revoke all on function public.ventas_bc_sync_documentos(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_documentos(jsonb) to service_role;

-- Recibos con el año corto: RLR-26-0001 y RCB-26-0001 (Jose 26/12/2026). Lo demás, igual. Los ya emitidos conservan su número.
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
  num := 'R' || case when emp = 'costa_blanca' then 'CB' else 'LR' end || '-' || lpad((v_anio % 100)::text, 2, '0') || '-' || lpad(v_n::text, 4, '0');
  insert into public.ventas_recibo (oportunidad_id, oferta_id, conf_id, empresa, anio, n, numero, fecha, importe, forma_pago, concepto, notas, datos, created_by)
  values (p_op, p_oferta, c.id, emp, v_anio, v_n, num, coalesce(p_fecha, current_date), round(p_importe, 2), nullif(trim(coalesce(p_forma_pago, '')), ''),
          case when ant = 0 then 'Señal' else 'Entrega a cuenta' end, nullif(trim(coalesce(p_notas, '')), ''),
          coalesce(p_datos, '{}'::jsonb) || jsonb_build_object('oportunidad', coalesce(o.codigo, o.numero::text), 'lineas', lin, 'empresa_doc', ed,
            'total_con_iva', c.total_con_iva, 'total_sin_iva', c.total_sin_iva, 'iedmt', ied, 'total_a_pagar', tot,
            'entregado_antes', ant, 'entregado_total', round(ant + p_importe, 2), 'pendiente', round(tot - ant - p_importe, 2)),
          coalesce(yo, 'desconocido'))
  returning * into r;
  return to_jsonb(r);
end $$;
revoke execute on function public.ventas_recibo_emitir(uuid, uuid, numeric, date, text, text, jsonb) from public, anon;
grant execute on function public.ventas_recibo_emitir(uuid, uuid, numeric, date, text, text, jsonb) to authenticated;
