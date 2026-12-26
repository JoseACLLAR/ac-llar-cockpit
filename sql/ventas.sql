-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas.sql
-- BLOQUE 1: catálogos, fichas, oportunidades, actividades, ofertas e historial
-- Versión: PROPUESTA 0.1 (08/12/2026) · PENDIENTE DE APROBACIÓN POR JOSE
-- 09/12/2026 (Jose): sin ventas_ficha.observaciones; actividades editables (autor o admin), sin «resultado»
--   y con valoración del contacto (positivo / indeterminado / negativo → próxima acción «Dar por perdida»).
-- 09/12/2026 noche (Jose, propuesta v3): la fase solo cambia registrando una actividad; criterios por fase;
--   Compromiso de compra exige señal, modelo exacto, tipo de vehículo y precio pactado; acciones de cierre
--   «Facturada» (→ Ganada) y «Dar por perdida» (→ Perdida); próxima acción obligatoria; Aplazada 5 %;
--   enlaces preparados con BC (vehiculo_bc_no, oferta_bc_no); objetivos de dirección (ventas_objetivo).
-- 11/12/2026 (Jose): bloque 2, stock a vender (sección 13): prioridad por coste, Cetelem, vehículos concretos en el
--   interés, bloqueo del vehículo comprometido, vehículos vendidos; la oferta exige cliente de BC.
-- 10/12/2026 (Jose): Compromiso y Ganada sobre un vehículo concreto de la copia de BC (marca, modelo y tipo salen
--   de él); importe de la señal; Ganada con la factura de venta de BC (fecha e importe salen de ella).
--   Copias de BC y HQ (ventas_bc_producto, ventas_hq_vehiculo, ventas_bc_factura) y vista ventas_vehiculo_venta.
-- 13/12/2026 (Jose, v4): fases Nueva 5, Cualificada 25, Negociación 50, Acuerdo verbal 75, Compromiso 90 (señal),
--   Facturada 95 (pago total = factura de venta de BC), Ganada 100 (matriculada y entregada), Perdida, Aplazada.
--   Actividad: nota obligatoria y tipo opcional, sin valoración. Próxima acción = fecha + nota (tipo opcional).
--   Tipos: Llamada, WhatsApp, Correo, Visita, Oferta, Financiación, Otros. Sin acciones de cierre:
--   la fase se elige en la actividad.
-- Base: Diccionario de datos V2.0 (aprobado 07/12/2026)
--
-- Dónde se ejecuta: SOLO en el sandbox «AC-LLAR Sandbox CRM» (SQL Editor),
-- nunca en producción hasta terminar las pruebas.
--
-- Qué hace: solo CREATE de objetos nuevos con prefijo ventas_.
--   * No modifica, renombra ni borra ninguna tabla, función, trigger ni policy existente.
--   * No escribe en bc_*, crm_*, perfiles ni en ninguna otra tabla existente.
--   * Lee (solo lectura) public.mi_rol(), public.bc_clientes y auth.jwt().
--   * Sin claves foráneas hacia bc_* ni crm_* (enlace por identificador).
--   * RLS en todas las tablas; policies con (select public.mi_rol()) in (...).
--     Nunca using (true) ni rol anon.
--   * Roles provisionales: admin y comercial (Diccionario §8). El rol «ventas»
--     NO existe en perfiles y aquí no se usa (pendiente de decisión).
--
-- Fuera de este bloque (bloque 2): ventas_vehiculo, ventas_cetelem_carga,
-- ventas_cetelem_linea, la vista de stock a vender y las columnas que apuntan
-- a ventas_vehiculo (ventas_oportunidad.vehiculo_elegido_id y
-- ventas_oferta.vehiculo_id). Se integrarán en este mismo archivo antes de
-- aplicarlo en producción.
-- ======================================================================


-- ----------------------------------------------------------------------
-- 1. FUNCIONES AUXILIARES (nuevas)
-- ----------------------------------------------------------------------

-- Email del usuario conectado, en minúsculas (mismo criterio que mi_rol()).
create function public.ventas_email()
 returns text
 language sql
 stable
 set search_path to 'public'
as $$ select lower(auth.jwt() ->> 'email') $$;

-- Sellos de auditoría created_* / updated_* (tablas con esas 4 columnas).
create function public.ventas_sello()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
declare e text := public.ventas_email();
begin
  if tg_op = 'INSERT' then
    new.created_at := now();
    new.created_by := coalesce(e, new.created_by, 'sistema');
  else
    new.created_at := old.created_at;
    new.created_by := old.created_by;
  end if;
  new.updated_at := now();
  new.updated_by := coalesce(e, new.updated_by, 'sistema');
  return new;
end $$;


-- ----------------------------------------------------------------------
-- 2. CATÁLOGOS
-- ----------------------------------------------------------------------

create table public.ventas_fase (
  id smallint not null,
  nombre text not null,
  orden integer not null,
  probabilidad numeric(5,2),            -- puntos porcentuales 0-100 (pendiente 4)
  tipo text not null,
  criterio text,                        -- criterio para estar en la fase (Análisis funcional §3)
  compromiso boolean default false not null,   -- vehículo comprometido (Compromiso y Facturada); cuenta como objetivo conseguido
  activo boolean default true not null,
  clave text,                           -- nombre fijo para las reglas (v4, 13/12/2026): nueva, cualificada, negociacion, acuerdo, compromiso, facturada, ganada, perdida, aplazada
  constraint ventas_fase_pkey primary key (id),
  constraint ventas_fase_clave_key unique (clave),
  constraint ventas_fase_nombre_key unique (nombre),
  constraint ventas_fase_tipo_check check (tipo in ('abierta','ganada','perdida','aplazada')),
  constraint ventas_fase_prob_check check (probabilidad is null or probabilidad between 0 and 100)
);

create table public.ventas_catalogo (
  id bigint generated by default as identity not null,
  lista text not null,
  nombre text not null,
  orden integer default 0 not null,
  activo boolean default true not null,
  constraint ventas_catalogo_pkey primary key (id),
  constraint ventas_catalogo_lista_nombre_key unique (lista, nombre),
  constraint ventas_catalogo_lista_check check (lista in (
    'centro','marca','horizonte','canal','campana','estado_vehiculo',
    'carroceria','distribucion','motivo_perdida','base'))   -- base = chasis (Fiat, Ford…), Jose 11/12/2026
);

-- ¿El id de catálogo pertenece a la lista indicada?
create function public.ventas_catalogo_es(p_id bigint, p_lista text)
 returns boolean
 language sql
 stable
 set search_path to 'public'
as $$ select exists (select 1 from public.ventas_catalogo c where c.id = p_id and c.lista = p_lista) $$;

create table public.ventas_modelo (
  id bigint generated by default as identity not null,
  marca_id bigint not null,
  nombre text not null,
  orden integer default 0 not null,
  activo boolean default true not null,
  origen text default 'manual' not null,   -- manual (alta a mano: pedidos o sin pedir) o bc (nuevos de BC, marca+modelo sin repetir; Jose 12/12/2026)
  fusionado_en bigint,                    -- modelo duplicado o mal escrito: apunta al bueno (queda desactivado)
  nota text,
  created_at timestamptz default now(),
  created_by text default lower((auth.jwt() ->> 'email'::text)),
  constraint ventas_modelo_pkey primary key (id),
  constraint ventas_modelo_origen_check check (origen in ('manual','bc')),
  constraint ventas_modelo_fusion_fkey foreign key (fusionado_en) references public.ventas_modelo(id),
  constraint ventas_modelo_marca_fkey foreign key (marca_id) references public.ventas_catalogo(id)
);
create index ventas_modelo_marca_idx on public.ventas_modelo (marca_id);

create table public.ventas_accion (
  id bigint generated by default as identity not null,
  nombre text not null,
  orden integer default 0 not null,
  activo boolean default true not null,
  permitir_actividad boolean default true not null,
  permitir_proxima_accion boolean default true not null,
  fase_destino_id smallint,             -- acción de cierre: al registrarla la oportunidad pasa a esta fase
  constraint ventas_accion_pkey primary key (id),
  constraint ventas_accion_nombre_key unique (nombre),
  constraint ventas_accion_fase_fkey foreign key (fase_destino_id) references public.ventas_fase(id)
);

-- Fases (D-41): confirmadas, se cargan aquí. El resto de catálogos están
-- sin auditar (D-50) y van en sql/ventas_catalogos_propuesta.sql (solo sandbox).
-- v4 (Jose 12/12/2026, aplicada 13/12/2026). Los id 2, 5 y 6 (En exploración, Negociación II y III) ya no existen;
-- en el sandbox quedan desactivados (script 16).
insert into public.ventas_fase (id, nombre, orden, probabilidad, tipo, compromiso, clave, criterio) values
  (1,  'Nueva',           1,   5, 'abierta',  false, 'nueva',       'Entra el contacto'),
  (3,  'Cualificada',     2,  25, 'abierta',  false, 'cualificada', 'Interés real: tipo, plazo y viabilidad (la financiación se puede mirar aquí)'),
  (4,  'Negociación',     3,  50, 'abierta',  false, 'negociacion', 'Se habla de condiciones: precio, usado, financiación. No exige vehículo concreto'),
  (11, 'Acuerdo verbal',  4,  75, 'abierta',  false, 'acuerdo',     'Ha aceptado de palabra; falta la señal'),
  (7,  'Compromiso',      5,  90, 'abierta',  true,  'compromiso',  'Señal cobrada; se fija el vehículo concreto (puede cambiar después)'),
  (12, 'Facturada',       6,  95, 'abierta',  true,  'facturada',   'Pago completo y factura de venta de BC (van juntos)'),
  (8,  'Ganada',          7, 100, 'ganada',   false, 'ganada',      'Matriculada y entregada'),
  (9,  'Perdida',         8,   0, 'perdida',  false, 'perdida',     'Sin venta; motivo obligatorio'),
  (10, 'Aplazada',        9,   5, 'aplazada', false, 'aplazada',    'Compra pospuesta; fecha de reactivación obligatoria');


-- ----------------------------------------------------------------------
-- 3. FICHA COMERCIAL (D-54 a D-57)
-- ----------------------------------------------------------------------

create table public.ventas_ficha (
  id uuid default gen_random_uuid() not null,
  tipo_cliente text default 'particular' not null,
  nombre text,
  persona_contacto text,
  telefono text,
  telefono2 text,
  email text,
  nif text,
  localidad text,
  provincia text,
  cp text,
  cliente_anterior text default 'desconocido' not null,
  preferencia_contacto text default 'desconocido' not null,
  bc_no text,                    -- nº de cliente de BC (ventas_bc_cliente, sección 21; sin clave foránea)
  crm_cliente_id uuid,           -- enlace a crm_clientes.id (sin clave foránea)
  vinculado_bc_at timestamptz,
  vinculado_bc_por text,
  tels text generated always as (
    regexp_replace(coalesce(telefono, ''), '\D', '', 'g') || ' ' ||
    regexp_replace(coalesce(telefono2, ''), '\D', '', 'g')) stored,
  email_norm text generated always as (
    nullif(lower(regexp_replace(coalesce(email, ''), '\s', '', 'g')), '')) stored,
  created_at timestamptz default now() not null,
  created_by text not null,
  updated_at timestamptz default now() not null,
  updated_by text not null,
  constraint ventas_ficha_pkey primary key (id),
  constraint ventas_ficha_tipo_check check (tipo_cliente in ('particular','empresa','alquilador')),
  constraint ventas_ficha_anterior_check check (cliente_anterior in ('si','no_sin_referencias','no_recomendado','desconocido')),
  constraint ventas_ficha_pref_check check (preferencia_contacto in ('telefono','whatsapp','correo','indiferente','desconocido'))
);
create index ventas_ficha_tels_idx on public.ventas_ficha (tels);
create index ventas_ficha_email_idx on public.ventas_ficha (email_norm);
create index ventas_ficha_nif_idx on public.ventas_ficha (nif);
create unique index ventas_ficha_bc_no_key on public.ventas_ficha (bc_no) where bc_no is not null;
create unique index ventas_ficha_crm_cliente_key on public.ventas_ficha (crm_cliente_id) where crm_cliente_id is not null;

create trigger ventas_ficha_sello before insert or update on public.ventas_ficha
  for each row execute function public.ventas_sello();


-- ----------------------------------------------------------------------
-- 4. OPORTUNIDADES
-- ----------------------------------------------------------------------

create table public.ventas_oportunidad (
  id uuid default gen_random_uuid() not null,
  numero bigint generated by default as identity not null,
  ficha_id uuid,
  nombre text,
  fecha_entrada timestamptz default now() not null,
  canal_id bigint,
  campana_id bigint,
  centro_origen_id bigint,
  centro_responsable_id bigint,
  horizonte_id bigint,
  responsable_email text,
  fase_id smallint default 1 not null,
  peticiones_especiales text,
  presupuesto_cliente numeric(12,2),
  financiacion boolean,
  entrega_usado boolean,
  observaciones text,
  accion_siguiente_id bigint,
  fecha_proxima_accion timestamptz,
  fecha_reactivacion date,
  importe_previsto numeric(12,2),
  fecha_compromiso date,
  importe_compromiso numeric(12,2),      -- precio de venta pactado, IVA incluido (Jose 13/12/2026)
  vehiculo_elegido_txt text,            -- detalle del vehículo (opcional)
  autocaravana_interes_txt text,        -- autocaravana por la que se interesa, en texto (Jose 11/12/2026)
  vehiculo_modelo_id bigint,            -- marca y modelo exacto (obligatorio en Compromiso de compra)
  tipo_vehiculo_id bigint,              -- lista «estado_vehiculo» (Nuevo, Alquiler, Ocasión, Gestión de venta)
  vehiculo_bc_no text,                  -- vehículo concreto: nº de producto de BC (ventas_bc_producto). Obligatorio en Compromiso
  importe_senal numeric(12,2),          -- importe de la señal (Compromiso de compra)
  factura_bc_no text,                   -- factura de venta de BC (ventas_bc_factura). Obligatoria en Ganada
  fecha_prevista_factura date,
  fecha_real_factura date,
  importe_final numeric(12,2),
  motivo_perdida_id bigint,
  fecha_perdida date,
  anulada boolean default false not null,
  created_at timestamptz default now() not null,
  created_by text not null,
  updated_at timestamptz default now() not null,
  updated_by text not null,
  proxima_accion_nota text,             -- próxima acción: nota corta obligatoria en las activas (v4, 13/12/2026); el tipo es opcional
  fecha_entrega date,                   -- Ganada: matriculada y entregada (v4); por defecto, el día que pasa a Ganada
  constraint ventas_oportunidad_pkey primary key (id),
  constraint ventas_oportunidad_numero_key unique (numero),
  constraint ventas_oportunidad_ficha_fkey foreign key (ficha_id) references public.ventas_ficha(id),   -- sin cascada (D-04)
  constraint ventas_oportunidad_fase_fkey foreign key (fase_id) references public.ventas_fase(id),
  constraint ventas_oportunidad_canal_fkey foreign key (canal_id) references public.ventas_catalogo(id),
  constraint ventas_oportunidad_campana_fkey foreign key (campana_id) references public.ventas_catalogo(id),
  constraint ventas_oportunidad_corigen_fkey foreign key (centro_origen_id) references public.ventas_catalogo(id),
  constraint ventas_oportunidad_cresp_fkey foreign key (centro_responsable_id) references public.ventas_catalogo(id),
  constraint ventas_oportunidad_horizonte_fkey foreign key (horizonte_id) references public.ventas_catalogo(id),
  constraint ventas_oportunidad_motivo_fkey foreign key (motivo_perdida_id) references public.ventas_catalogo(id),
  constraint ventas_oportunidad_accion_fkey foreign key (accion_siguiente_id) references public.ventas_accion(id),
  constraint ventas_oportunidad_modelo_fkey foreign key (vehiculo_modelo_id) references public.ventas_modelo(id),
  constraint ventas_oportunidad_tipoveh_fkey foreign key (tipo_vehiculo_id) references public.ventas_catalogo(id)
);
create index ventas_oportunidad_ficha_idx on public.ventas_oportunidad (ficha_id);
create index ventas_oportunidad_fase_idx on public.ventas_oportunidad (fase_id);
create index ventas_oportunidad_resp_idx on public.ventas_oportunidad (responsable_email);
create index ventas_oportunidad_proxima_idx on public.ventas_oportunidad (fecha_proxima_accion) where not anulada;
create index ventas_oportunidad_entrada_idx on public.ventas_oportunidad (fecha_entrada);

-- Reglas de negocio que un check simple no puede garantizar (Diccionario §4.1).
-- Pendiente 5: trigger (esta propuesta) o función de cierre explícita.
create function public.ventas_oportunidad_reglas()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
declare
  f record;
  pr record;
  fa record;
  v_bc text;
  v_bc_emp text;
  v_tipo bigint;
  v_otra bigint;
  entra boolean;
begin
  new.responsable_email := lower(nullif(trim(new.responsable_email), ''));

  -- La fase solo cambia registrando una actividad (Jose 09/12/2026). El alta puede fijar la fase inicial.
  if tg_op = 'UPDATE' and old.fase_id is distinct from new.fase_id
     and coalesce(current_setting('ventas.cambio_fase', true), '') <> 'actividad' then
    raise exception 'La fase solo se cambia registrando una actividad';
  end if;

  -- Reasignar el comercial responsable: solo admin y gestores del CRM (Jose 09/12/2026; jefe de ventas y
  -- gerente cuando exista su rol). Sin usuario conectado (SQL Editor, procesos) se permite.
  if tg_op = 'UPDATE' and old.responsable_email is distinct from new.responsable_email
     and public.ventas_email() is not null
     and (select public.mi_rol()) is distinct from 'admin' and not public.ventas_es_gestor() then
    raise exception 'Solo el jefe de ventas, el gerente o un administrador pueden cambiar el comercial responsable';
  end if;

  -- Cada id de catálogo debe ser de su lista
  if new.canal_id is not null and not public.ventas_catalogo_es(new.canal_id, 'canal') then
    raise exception 'canal_id no es de la lista canal'; end if;
  if new.campana_id is not null and not public.ventas_catalogo_es(new.campana_id, 'campana') then
    raise exception 'campana_id no es de la lista campana'; end if;
  if new.centro_origen_id is not null and not public.ventas_catalogo_es(new.centro_origen_id, 'centro') then
    raise exception 'centro_origen_id no es de la lista centro'; end if;
  if new.centro_responsable_id is not null and not public.ventas_catalogo_es(new.centro_responsable_id, 'centro') then
    raise exception 'centro_responsable_id no es de la lista centro'; end if;
  if new.horizonte_id is not null and not public.ventas_catalogo_es(new.horizonte_id, 'horizonte') then
    raise exception 'horizonte_id no es de la lista horizonte'; end if;
  if new.motivo_perdida_id is not null and not public.ventas_catalogo_es(new.motivo_perdida_id, 'motivo_perdida') then
    raise exception 'motivo_perdida_id no es de la lista motivo_perdida'; end if;
  if new.tipo_vehiculo_id is not null and not public.ventas_catalogo_es(new.tipo_vehiculo_id, 'estado_vehiculo') then
    raise exception 'tipo_vehiculo_id no es de la lista de tipos de vehículo'; end if;
  if new.accion_siguiente_id is not null and not exists (
       select 1 from public.ventas_accion a where a.id = new.accion_siguiente_id and a.permitir_proxima_accion) then
    raise exception 'La acción elegida no se permite como próxima acción'; end if;

  if new.anulada then return new; end if;   -- una anulada no se valida

  select * into f from public.ventas_fase where id = new.fase_id;
  entra := (tg_op = 'INSERT' or old.fase_id is distinct from new.fase_id);

  -- Al salir de Perdida se borra la fecha de pérdida
  if f.tipo <> 'perdida' then new.fecha_perdida := null; end if;

  -- 1. Activa: responsable y próxima acción con fecha y nota; el tipo es opcional (v4, 13/12/2026)
  new.proxima_accion_nota := nullif(trim(new.proxima_accion_nota), '');
  if f.tipo = 'abierta' and (new.responsable_email is null or new.fecha_proxima_accion is null
                             or new.proxima_accion_nota is null) then
    raise exception 'Oportunidad activa: faltan responsable, fecha o nota de la próxima acción';
  end if;
  -- 2. Aplazada: fecha de reactivación (D-13)
  if f.tipo = 'aplazada' and new.fecha_reactivacion is null then
    raise exception 'Aplazada: falta la fecha de reactivación'; end if;
  -- 3. Perdida: motivo y fecha de pérdida (por defecto, hoy)
  if f.tipo = 'perdida' then
    if new.motivo_perdida_id is null then raise exception 'Perdida: falta el motivo de pérdida'; end if;
    if entra and new.fecha_perdida is null then new.fecha_perdida := current_date; end if;
  end if;
  select fi.bc_no, fi.bc_empresa into v_bc, v_bc_emp from public.ventas_ficha fi where fi.id = new.ficha_id;

  -- 4. Vehículo concreto (Jose 10/12/2026): marca, modelo y tipo salen del vehículo de BC; no se ponen a mano.
  if new.vehiculo_bc_no is not null and (tg_op = 'INSERT' or entra or old.vehiculo_bc_no is distinct from new.vehiculo_bc_no) then
    select * into pr from public.ventas_producto p where p.no = new.vehiculo_bc_no;
    if not found then raise exception 'El vehículo % no está entre los vehículos (BC o alta manual)', new.vehiculo_bc_no; end if;
    select c.id into v_tipo from public.ventas_catalogo c
     where c.lista = 'estado_vehiculo' and lower(c.nombre) = lower(trim(pr.tipo));
    if v_tipo is null then
      raise exception 'El tipo «%» del vehículo % no está en la lista de tipos de vehículo', pr.tipo, pr.no; end if;
    new.tipo_vehiculo_id := v_tipo;
    new.vehiculo_modelo_id := public.ventas_modelo_de(pr.marca, pr.modelo);   -- sigue las fusiones (Jose 12/12/2026)
  end if;
  -- 5. Factura de venta de BC: fecha e importe salen de ella; debe ser del cliente vinculado
  if new.factura_bc_no is not null and (tg_op = 'INSERT' or entra or old.factura_bc_no is distinct from new.factura_bc_no) then
    select * into fa from public.ventas_bc_factura x where x.no = new.factura_bc_no;
    if not found then raise exception 'La factura % no está en la copia de BC', new.factura_bc_no; end if;
    if v_bc is null then
      raise exception 'Para elegir la factura de venta, la ficha debe estar vinculada con un cliente de BC'; end if;
    if fa.cliente_no is distinct from v_bc then
      raise exception 'La factura % es de otro cliente (%)', fa.no, fa.cliente_no; end if;
    new.fecha_real_factura := fa.fecha;
    new.importe_final := fa.importe_con_iva;   -- con IVA (Jose 13/12/2026: precio pactado y ofertas, IVA incluido siempre)
  end if;
  -- 6. Facturada o Ganada sin pasar por Compromiso (paga todo de golpe): cuenta como compromiso en la fecha de factura
  if (f.clave = 'facturada' or f.tipo = 'ganada') and entra and new.fecha_compromiso is null then
    new.fecha_compromiso := new.fecha_real_factura;
  end if;
  -- Ganada = matriculada y entregada (v4): fecha de entrega, por defecto hoy
  if f.tipo = 'ganada' and entra and new.fecha_entrega is null then new.fecha_entrega := current_date; end if;
  -- 7. Compromiso, Facturada y Ganada: vehículo concreto y precio pactado; solo Compromiso pide la señal (v4)
  if (f.compromiso or f.tipo = 'ganada') and entra then
    if new.vehiculo_bc_no is null then
      raise exception '%: elige el vehículo concreto (de BC o de alta manual)', f.nombre; end if;
    if new.importe_compromiso is null then
      raise exception '%: falta el precio de venta pactado', f.nombre; end if;
    if f.clave = 'compromiso' and new.fecha_compromiso is null then
      raise exception 'Compromiso: falta la fecha de la señal'; end if;
    if f.clave = 'compromiso' and new.importe_senal is null then
      raise exception 'Compromiso: falta el importe de la señal'; end if;
  end if;
  -- 7 ter. Un vehículo solo puede estar comprometido o vendido en una oportunidad (Jose 11/12/2026).
  -- Si esa oportunidad pasa a Perdida (señal devuelta), el vehículo queda libre.
  -- (Jose 11/12/2026) Tampoco se puede elegir en ninguna fase un vehículo ya comprometido en otra oportunidad.
  if new.vehiculo_bc_no is not null
     and (((f.compromiso or f.tipo = 'ganada') and entra) or tg_op = 'INSERT' or old.vehiculo_bc_no is distinct from new.vehiculo_bc_no) then
    perform pg_advisory_xact_lock(hashtext('ventas_vehiculo:' || new.vehiculo_bc_no));
    select o2.numero into v_otra from public.ventas_oportunidad o2 join public.ventas_fase f2 on f2.id = o2.fase_id
     where o2.vehiculo_bc_no = new.vehiculo_bc_no and o2.id <> new.id and not o2.anulada
       and (f2.compromiso or f2.tipo = 'ganada') limit 1;
    if v_otra is not null then
      raise exception 'El vehículo % ya está comprometido en la oportunidad %', new.vehiculo_bc_no, v_otra; end if;
  end if;
  -- 7 quater. Cambiar el vehículo ya comprometido (Compromiso, Facturada o Ganada) exige motivo, que queda en el historial
  -- (Jose 12/12/2026). Llega por ventas_cambiar_vehiculo(). Sin usuario conectado (SQL Editor, procesos) se permite.
  if tg_op = 'UPDATE' and old.vehiculo_bc_no is not null and new.vehiculo_bc_no is not null
     and new.vehiculo_bc_no is distinct from old.vehiculo_bc_no
     and public.ventas_email() is not null
     and exists (select 1 from public.ventas_fase f0 where f0.id = old.fase_id and (f0.compromiso or f0.tipo = 'ganada'))
     and coalesce(trim(current_setting('ventas.motivo_vehiculo', true)), '') = '' then
    raise exception 'Para cambiar el vehículo comprometido indica el motivo';
  end if;
  -- 7 bis. Corrección posterior (Jose 09/12/2026): quien puede editar la oportunidad; queda en ventas_historial;
  -- en Compromiso, Facturada o Ganada no se pueden dejar vacíos.
  if tg_op = 'UPDATE' and not entra and (f.compromiso or f.tipo = 'ganada') then
    if (old.fecha_compromiso is not null and new.fecha_compromiso is null)
       or (old.vehiculo_bc_no is not null and new.vehiculo_bc_no is null)
       or (old.importe_senal is not null and new.importe_senal is null)
       or (old.importe_compromiso is not null and new.importe_compromiso is null) then
      raise exception '%: el vehículo, la señal y el precio pactado no se pueden dejar vacíos', f.nombre; end if;
    if (f.clave = 'facturada' or f.tipo = 'ganada') and (new.factura_bc_no is null and old.factura_bc_no is not null) then
      raise exception '%: la factura no se puede quitar', f.nombre; end if;
  end if;
  -- 8. Facturada y Ganada: factura de venta de BC (solo se emite con el pago total; Jose 13/12/2026) y ficha
  -- vinculada a un cliente que ya está en la copia de clientes de BC (D-13, D-55, D-56; sección 21)
  if (f.clave = 'facturada' or f.tipo = 'ganada') and entra then
    if v_bc is null then
      raise exception '%: la ficha debe estar vinculada con un cliente de BC', f.nombre; end if;
    if not public.ventas_cliente_bc_existe(v_bc, v_bc_emp) then
      raise exception '%: el cliente % aún no ha llegado de BC; espera a la sincronización', f.nombre, v_bc; end if;
    if new.factura_bc_no is null then
      raise exception '%: elige la factura de venta (de las importadas de BC)', f.nombre; end if;
  end if;
  return new;
end $$;

create trigger ventas_oportunidad_reglas before insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_reglas();
create trigger ventas_oportunidad_sello before insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_sello();

-- ¿Puede el usuario conectado editar esta oportunidad? (admin, o comercial responsable)
create function public.ventas_puede_editar(p_oportunidad uuid)
 returns boolean
 language sql
 stable
 set search_path to 'public'
as $$
  select exists (
    select 1 from public.ventas_oportunidad o
     where o.id = p_oportunidad
       and ((select public.mi_rol()) = 'admin'
            or ((select public.mi_rol()) = 'comercial' and o.responsable_email = (select public.ventas_email()))))
$$;

-- Intereses múltiples (D-51)
create table public.ventas_oportunidad_catalogo (
  oportunidad_id uuid not null,
  catalogo_id bigint not null,
  constraint ventas_oportunidad_catalogo_pkey primary key (oportunidad_id, catalogo_id),
  constraint ventas_op_cat_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id),
  constraint ventas_op_cat_cat_fkey foreign key (catalogo_id) references public.ventas_catalogo(id)
);
create index ventas_op_cat_cat_idx on public.ventas_oportunidad_catalogo (catalogo_id);

create table public.ventas_oportunidad_modelo (
  oportunidad_id uuid not null,
  modelo_id bigint not null,
  constraint ventas_oportunidad_modelo_pkey primary key (oportunidad_id, modelo_id),
  constraint ventas_op_mod_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id),
  constraint ventas_op_mod_mod_fkey foreign key (modelo_id) references public.ventas_modelo(id)
);
create index ventas_op_mod_mod_idx on public.ventas_oportunidad_modelo (modelo_id);

create function public.ventas_interes_valida()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
begin
  if not exists (select 1 from public.ventas_catalogo c where c.id = new.catalogo_id
                  and c.lista in ('estado_vehiculo','carroceria','distribucion','marca','base')) then
    raise exception 'Interés no válido: solo tipo de vehículo, carrocería, distribución, marca o base';
  end if;
  return new;
end $$;

create trigger ventas_op_cat_valida before insert or update on public.ventas_oportunidad_catalogo
  for each row execute function public.ventas_interes_valida();


-- ----------------------------------------------------------------------
-- 5. HISTORIAL (control automático de cambios)
-- ----------------------------------------------------------------------

create table public.ventas_historial (
  id bigint generated always as identity not null,
  oportunidad_id uuid not null,
  fecha timestamptz default now() not null,
  autor_email text not null,
  campo text not null,
  valor_anterior text,
  valor_nuevo text,
  constraint ventas_historial_pkey primary key (id),
  constraint ventas_historial_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id)
);
create index ventas_historial_op_idx on public.ventas_historial (oportunidad_id, fecha);

-- Registra alta y cambios de los campos relevantes de la oportunidad.
-- SECURITY DEFINER: los usuarios no tienen policy de escritura en ventas_historial;
-- solo este trigger escribe. No toca crm_eventos ni funciones del taller.
create function public.ventas_oportunidad_traza()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare
  e text := coalesce(public.ventas_email(), 'sistema');
  o jsonb; n jsonb; c text;
begin
  if tg_op = 'INSERT' then
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_nuevo)
    values (new.id, e, 'alta', 'fase_id=' || new.fase_id || '; responsable=' || coalesce(new.responsable_email, ''));
    return null;
  end if;
  o := to_jsonb(old); n := to_jsonb(new);
  foreach c in array array[
    'fase_id','responsable_email','ficha_id','canal_id','campana_id','centro_origen_id',
    'centro_responsable_id','horizonte_id','peticiones_especiales','presupuesto_cliente',
    'financiacion','entrega_usado','fecha_reactivacion','importe_previsto','fecha_compromiso',
    'importe_compromiso','vehiculo_elegido_txt','autocaravana_interes_txt','fecha_prevista_factura','fecha_real_factura',
    'importe_final','motivo_perdida_id','anulada','observaciones',
    'fecha_perdida','vehiculo_modelo_id','tipo_vehiculo_id','vehiculo_bc_no','importe_senal','factura_bc_no','fecha_entrega']
  loop
    if o -> c is distinct from n -> c then
      insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
      values (new.id, e, c, o ->> c, n ->> c);
    end if;
  end loop;
  -- Motivo del cambio de vehículo comprometido (Jose 12/12/2026)
  if old.vehiculo_bc_no is distinct from new.vehiculo_bc_no
     and coalesce(trim(current_setting('ventas.motivo_vehiculo', true)), '') <> '' then
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
    values (new.id, e, 'motivo_cambio_vehiculo', old.vehiculo_bc_no, trim(current_setting('ventas.motivo_vehiculo', true)));
  end if;
  return null;
end $$;

create trigger ventas_oportunidad_traza after insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_traza();

-- Registra intereses añadidos o quitados (el cliente cambia de opinión).
create function public.ventas_interes_traza()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare
  e text := coalesce(public.ventas_email(), 'sistema');
  r record; v text; campo text;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  if tg_table_name = 'ventas_oportunidad_catalogo' then
    campo := 'interes';
    select c.lista || ': ' || c.nombre into v from public.ventas_catalogo c where c.id = r.catalogo_id;
  else
    campo := 'interes_modelo';
    select m.nombre into v from public.ventas_modelo m where m.id = r.modelo_id;
  end if;
  insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
  values (r.oportunidad_id, e, campo,
          case when tg_op = 'DELETE' then v end,
          case when tg_op = 'INSERT' then v end);
  return null;
end $$;

create trigger ventas_op_cat_traza after insert or delete on public.ventas_oportunidad_catalogo
  for each row execute function public.ventas_interes_traza();
create trigger ventas_op_mod_traza after insert or delete on public.ventas_oportunidad_modelo
  for each row execute function public.ventas_interes_traza();


-- ----------------------------------------------------------------------
-- 6. ACTIVIDADES (seguimientos)
-- ----------------------------------------------------------------------

create table public.ventas_actividad (
  id uuid default gen_random_uuid() not null,
  oportunidad_id uuid not null,
  fecha timestamptz default now() not null,       -- modificable (D-27)
  autor_email text not null,
  accion_id bigint,                               -- tipo (opcional en v4): Llamada, WhatsApp, Correo, Visita, Oferta, Financiación, Otros
  contacto_efectivo boolean default true not null, -- falso = intento (D-14). Sin uso en pantalla desde la v4
  valoracion text,                                -- sin uso desde la v4 (13/12/2026); se conserva en las antiguas
  comentario text,                                -- nota de lo que ha pasado: obligatoria (v4)
  proxima_accion_id bigint,
  fecha_proxima_accion timestamptz,
  fase_anterior_id smallint,                      -- fase de la oportunidad al registrar
  fase_nueva_id smallint,                         -- fase en que la deja (igual = se mantiene)
  datos_fase jsonb,                               -- datos que pide la fase nueva (señal, modelo, precio, factura, motivo…)
  created_at timestamptz default now() not null,
  proxima_nota text,                              -- nota de la próxima acción (v4): obligatoria junto con la fecha
  constraint ventas_actividad_pkey primary key (id),
  constraint ventas_actividad_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id),
  constraint ventas_actividad_accion_fkey foreign key (accion_id) references public.ventas_accion(id),
  constraint ventas_actividad_proxima_fkey foreign key (proxima_accion_id) references public.ventas_accion(id),
  constraint ventas_actividad_fant_fkey foreign key (fase_anterior_id) references public.ventas_fase(id),
  constraint ventas_actividad_fnueva_fkey foreign key (fase_nueva_id) references public.ventas_fase(id)
);
create index ventas_actividad_op_idx on public.ventas_actividad (oportunidad_id, fecha);
create index ventas_actividad_autor_idx on public.ventas_actividad (autor_email);

-- Antes de guardar (alta o edición): autor real y validaciones (v4: nota obligatoria, tipo opcional, próxima acción = fecha + nota).
create function public.ventas_actividad_antes()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
declare
  e text := public.ventas_email();
  a_hecha record; a_prox record; f_nueva record;
  v_fase_actual smallint;
begin
  if tg_op = 'INSERT' then
    -- Autor real: el usuario conectado. Solo admin puede indicar otro (migración del Excel).
    if e is not null and ((select public.mi_rol()) is distinct from 'admin' or new.autor_email is null) then
      new.autor_email := e;
    end if;
    new.autor_email := lower(new.autor_email);
    new.created_at := now();
    select o.fase_id into v_fase_actual from public.ventas_oportunidad o where o.id = new.oportunidad_id;
    new.fase_anterior_id := v_fase_actual;
    if new.fase_nueva_id is null then new.fase_nueva_id := new.fase_anterior_id; end if;
  else
    -- Al editar no cambian la oportunidad, el autor, la fecha de registro ni el cambio de fase.
    new.oportunidad_id := old.oportunidad_id;
    new.autor_email := old.autor_email;
    new.created_at := old.created_at;
    new.fase_anterior_id := old.fase_anterior_id;
    new.fase_nueva_id := old.fase_nueva_id;
    new.datos_fase := old.datos_fase;
  end if;

  -- Tipo (opcional en la v4): si se indica, debe valer como actividad
  if new.accion_id is not null then
    select * into a_hecha from public.ventas_accion a where a.id = new.accion_id;
    if not found or not a_hecha.permitir_actividad then
      raise exception 'El tipo elegido no se permite como actividad'; end if;
  end if;
  -- Nota de lo que ha pasado: obligatoria (v4)
  new.comentario := nullif(trim(new.comentario), '');
  if new.comentario is null then raise exception 'Escribe la nota de la actividad (qué ha pasado)'; end if;

  select * into f_nueva from public.ventas_fase where id = new.fase_nueva_id;

  -- Próxima acción = fecha + nota (tipo opcional), obligatoria salvo si la oportunidad queda Ganada o Perdida.
  new.proxima_nota := nullif(trim(new.proxima_nota), '');
  if f_nueva.tipo in ('ganada','perdida') then
    new.proxima_accion_id := null; new.fecha_proxima_accion := null; new.proxima_nota := null;
  elsif new.fecha_proxima_accion is null and new.proxima_nota is null and new.proxima_accion_id is null then
    if tg_op = 'INSERT' or old.fecha_proxima_accion is not null then
      raise exception 'Indica la próxima acción: fecha y nota'; end if;
  else
    if new.fecha_proxima_accion is null then raise exception 'Indica la fecha de la próxima acción'; end if;
    if new.proxima_nota is null then raise exception 'Escribe la nota de la próxima acción'; end if;
    if new.proxima_accion_id is not null then
      select * into a_prox from public.ventas_accion a where a.id = new.proxima_accion_id;
      if not found or not a_prox.permitir_proxima_accion then
        raise exception 'El tipo elegido no se permite como próxima acción'; end if;
    end if;
  end if;
  return new;
end $$;

create trigger ventas_actividad_antes before insert or update on public.ventas_actividad
  for each row execute function public.ventas_actividad_antes();

-- Si la actividad cambia la fase, la cambia en la oportunidad (única vía, Jose 09/12/2026) con los datos
-- que pide la fase nueva. Si indica próxima acción, se copia a la oportunidad, la registre quien la registre
-- (decisión de Jose 08/12/2026). El responsable NO cambia.
-- Solo se copia si es la actividad más reciente de la oportunidad (registrar o editar una antigua no
-- pisa la próxima acción vigente). Al editar, el cambio queda en ventas_historial (campo «actividad»).
create function public.ventas_actividad_despues()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare
  v_ultima boolean := true;
  d jsonb;
  cambia_fase boolean := false;
begin
  -- Solo manda la actividad más reciente (por fecha): registrar o editar una antigua no pisa la vigente.
  select not exists (select 1 from public.ventas_actividad x
                      where x.oportunidad_id = new.oportunidad_id and x.id <> new.id
                        and (x.fecha, x.created_at) > (new.fecha, new.created_at)) into v_ultima;
  if tg_op = 'UPDATE' then
    if (old.proxima_accion_id is not distinct from new.proxima_accion_id
        and old.fecha_proxima_accion is not distinct from new.fecha_proxima_accion
        and old.proxima_nota is not distinct from new.proxima_nota) then
      v_ultima := false;   -- no cambió la próxima acción: no se copia nada
    end if;
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
    values (new.oportunidad_id, coalesce(public.ventas_email(), 'sistema'), 'actividad',
            to_char(old.fecha at time zone 'Europe/Madrid', 'DD/MM/YYYY HH24:MI') || ' ' ||
            coalesce((select a.nombre from public.ventas_accion a where a.id = old.accion_id), 'Actividad') ||
            coalesce(' · ' || old.comentario, ''),
            to_char(new.fecha at time zone 'Europe/Madrid', 'DD/MM/YYYY HH24:MI') || ' ' ||
            coalesce((select a.nombre from public.ventas_accion a where a.id = new.accion_id), 'Actividad') ||
            coalesce(' · ' || new.comentario, ''));
  else
    cambia_fase := new.fase_nueva_id is distinct from new.fase_anterior_id;
  end if;

  if cambia_fase then
    -- Cambio de fase desde la actividad (única vía permitida). Los datos que pide la fase llegan en datos_fase.
    d := coalesce(new.datos_fase, '{}'::jsonb);
    perform set_config('ventas.cambio_fase', 'actividad', true);
    update public.ventas_oportunidad o set
      fase_id              = new.fase_nueva_id,
      fecha_compromiso     = coalesce((d ->> 'fecha_compromiso')::date, o.fecha_compromiso),
      vehiculo_bc_no       = coalesce(d ->> 'vehiculo_bc_no', o.vehiculo_bc_no),
      importe_senal        = coalesce((d ->> 'importe_senal')::numeric, o.importe_senal),
      factura_bc_no        = coalesce(d ->> 'factura_bc_no', o.factura_bc_no),
      vehiculo_modelo_id   = coalesce((d ->> 'vehiculo_modelo_id')::bigint, o.vehiculo_modelo_id),
      tipo_vehiculo_id     = coalesce((d ->> 'tipo_vehiculo_id')::bigint, o.tipo_vehiculo_id),
      importe_compromiso   = coalesce((d ->> 'importe_compromiso')::numeric, o.importe_compromiso),
      vehiculo_elegido_txt = coalesce(d ->> 'vehiculo_elegido_txt', o.vehiculo_elegido_txt),
      fecha_real_factura   = coalesce((d ->> 'fecha_real_factura')::date, o.fecha_real_factura),
      importe_final        = coalesce((d ->> 'importe_final')::numeric, o.importe_final),
      fecha_entrega        = coalesce((d ->> 'fecha_entrega')::date, o.fecha_entrega),
      fecha_perdida        = coalesce((d ->> 'fecha_perdida')::date, o.fecha_perdida),
      motivo_perdida_id    = coalesce((d ->> 'motivo_perdida_id')::bigint, o.motivo_perdida_id),
      fecha_reactivacion   = coalesce((d ->> 'fecha_reactivacion')::date, o.fecha_reactivacion),
      accion_siguiente_id  = case when v_ultima and new.fecha_proxima_accion is not null then new.proxima_accion_id else o.accion_siguiente_id end,
      fecha_proxima_accion = case when v_ultima and new.fecha_proxima_accion is not null then new.fecha_proxima_accion else o.fecha_proxima_accion end,
      proxima_accion_nota  = case when v_ultima and new.fecha_proxima_accion is not null then new.proxima_nota else o.proxima_accion_nota end
     where o.id = new.oportunidad_id;
    perform set_config('ventas.cambio_fase', '', true);
  elsif v_ultima and new.fecha_proxima_accion is not null then
    -- Una sola próxima acción por oportunidad: la nueva sustituye a la anterior entera (fecha, nota y tipo)
    update public.ventas_oportunidad o
       set accion_siguiente_id  = new.proxima_accion_id,
           fecha_proxima_accion = new.fecha_proxima_accion,
           proxima_accion_nota  = new.proxima_nota
     where o.id = new.oportunidad_id;
  end if;
  return null;
end $$;

create trigger ventas_actividad_despues after insert or update on public.ventas_actividad
  for each row execute function public.ventas_actividad_despues();


-- ----------------------------------------------------------------------
-- 7. OFERTAS
-- ----------------------------------------------------------------------

create table public.ventas_oferta (
  id uuid default gen_random_uuid() not null,
  oportunidad_id uuid not null,
  fecha date default current_date not null,
  marca text not null,
  modelo text not null,
  estado_vehiculo_id bigint,
  presupuesto_bc text,                  -- número manual, no se consulta ni escribe en BC
  oferta_bc_no text,                    -- nº de la oferta de venta en BC cuando se sincronice (solo lectura)
  vehiculo_bc_no text,                  -- vehículo concreto ofertado (ventas_bc_producto); marca y modelo salen de él
  importe numeric(12,2),                -- IVA incluido siempre (Jose 13/12/2026)
  condiciones text,
  estado text default 'presentada' not null,
  created_at timestamptz default now() not null,
  created_by text not null,
  updated_at timestamptz default now() not null,
  updated_by text not null,
  constraint ventas_oferta_pkey primary key (id),
  constraint ventas_oferta_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id),
  constraint ventas_oferta_estveh_fkey foreign key (estado_vehiculo_id) references public.ventas_catalogo(id),
  constraint ventas_oferta_estado_check check (estado in ('presentada','aceptada','rechazada','sustituida'))
);
create index ventas_oferta_op_idx on public.ventas_oferta (oportunidad_id);

create function public.ventas_oferta_valida()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
begin
  if new.estado_vehiculo_id is not null and not public.ventas_catalogo_es(new.estado_vehiculo_id, 'estado_vehiculo') then
    raise exception 'estado_vehiculo_id no es de la lista estado_vehiculo'; end if;
  -- Para registrar una oferta, la ficha debe estar vinculada con un cliente de BC (Jose 11/12/2026)
  if tg_op = 'INSERT' and not exists (
       select 1 from public.ventas_oportunidad o join public.ventas_ficha fi on fi.id = o.ficha_id
        where o.id = new.oportunidad_id and fi.bc_no is not null) then
    raise exception 'Para registrar una oferta, vincula antes la ficha con un cliente de BC'; end if;
  -- Vehículo concreto (Jose 10/12/2026): marca, modelo y tipo salen de él
  if new.vehiculo_bc_no is not null then
    select p.marca, p.modelo, c.id into new.marca, new.modelo, new.estado_vehiculo_id
      from public.ventas_producto p
      left join public.ventas_catalogo c on c.lista = 'estado_vehiculo' and lower(c.nombre) = lower(trim(p.tipo))
     where p.no = new.vehiculo_bc_no;
    if not found then raise exception 'El vehículo % no está entre los vehículos (BC o alta manual)', new.vehiculo_bc_no; end if;
  end if;
  return new;
end $$;

create trigger ventas_oferta_valida before insert or update on public.ventas_oferta
  for each row execute function public.ventas_oferta_valida();
create trigger ventas_oferta_sello before insert or update on public.ventas_oferta
  for each row execute function public.ventas_sello();


-- ----------------------------------------------------------------------
-- 8. VISTA RESUMEN (agenda e indicadores)
-- security_invoker: respeta el RLS de las tablas de quien consulta.
-- ----------------------------------------------------------------------

create view public.ventas_oportunidad_resumen with (security_invoker = true) as
select o.*,
       f.nombre       as fase_nombre,
       f.tipo         as fase_tipo,
       f.probabilidad as fase_probabilidad,
       -- Ponderado: precio pactado si lo hay, si no el importe previsto; abiertas y aplazadas (09/12/2026)
       case when f.tipo in ('abierta','aplazada') and not o.anulada
            then round(coalesce(o.importe_compromiso, o.importe_previsto, 0) * coalesce(f.probabilidad, 0) / 100, 2) end as valor_ponderado,
       (select max(a.fecha) from public.ventas_actividad a
         where a.oportunidad_id = o.id and a.contacto_efectivo)     as ultimo_contacto_efectivo,
       (select max(a.fecha) from public.ventas_actividad a
         where a.oportunidad_id = o.id and not a.contacto_efectivo) as ultimo_intento
  from public.ventas_oportunidad o
  join public.ventas_fase f on f.id = o.fase_id;


-- ----------------------------------------------------------------------
-- 9. SEGURIDAD: RLS y policies (provisional: admin y comercial)
-- Ninguna policy de DELETE salvo en las tablas puente de intereses.
-- ----------------------------------------------------------------------

alter table public.ventas_fase                 enable row level security;
alter table public.ventas_catalogo             enable row level security;
alter table public.ventas_modelo               enable row level security;
alter table public.ventas_accion               enable row level security;
alter table public.ventas_ficha                enable row level security;
alter table public.ventas_oportunidad          enable row level security;
alter table public.ventas_oportunidad_catalogo enable row level security;
alter table public.ventas_oportunidad_modelo   enable row level security;
alter table public.ventas_historial            enable row level security;
alter table public.ventas_actividad            enable row level security;
alter table public.ventas_oferta               enable row level security;

-- Catálogos: leen admin y comercial; escribe admin
create policy "ventas_fase leer" on public.ventas_fase for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_fase crear" on public.ventas_fase for insert to authenticated
  with check ((select public.mi_rol()) in ('admin'));
create policy "ventas_fase editar" on public.ventas_fase for update to authenticated
  using ((select public.mi_rol()) in ('admin')) with check ((select public.mi_rol()) in ('admin'));

create policy "ventas_catalogo leer" on public.ventas_catalogo for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_catalogo crear" on public.ventas_catalogo for insert to authenticated
  with check ((select public.mi_rol()) in ('admin'));
create policy "ventas_catalogo editar" on public.ventas_catalogo for update to authenticated
  using ((select public.mi_rol()) in ('admin')) with check ((select public.mi_rol()) in ('admin'));

create policy "ventas_modelo leer" on public.ventas_modelo for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_modelo crear" on public.ventas_modelo for insert to authenticated
  with check ((select public.mi_rol()) in ('admin'));
create policy "ventas_modelo editar" on public.ventas_modelo for update to authenticated
  using ((select public.mi_rol()) in ('admin')) with check ((select public.mi_rol()) in ('admin'));

create policy "ventas_accion leer" on public.ventas_accion for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_accion crear" on public.ventas_accion for insert to authenticated
  with check ((select public.mi_rol()) in ('admin'));
create policy "ventas_accion editar" on public.ventas_accion for update to authenticated
  using ((select public.mi_rol()) in ('admin')) with check ((select public.mi_rol()) in ('admin'));

-- Fichas: admin y comercial leen, crean y editan
create policy "ventas_ficha leer" on public.ventas_ficha for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_ficha crear" on public.ventas_ficha for insert to authenticated
  with check ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_ficha editar" on public.ventas_ficha for update to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'))
  with check ((select public.mi_rol()) in ('admin','comercial'));

-- Oportunidades: leen todos; edita admin o el comercial responsable.
-- Reasignar el responsable: solo admin y gestores (Jose 09/12/2026; lo controla ventas_oportunidad_reglas).
create policy "ventas_oportunidad leer" on public.ventas_oportunidad for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_oportunidad crear" on public.ventas_oportunidad for insert to authenticated
  with check ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_oportunidad editar" on public.ventas_oportunidad for update to authenticated
  using ((select public.mi_rol()) in ('admin')
         or ((select public.mi_rol()) in ('comercial') and responsable_email = (select public.ventas_email())))
  with check ((select public.mi_rol()) in ('admin','comercial'));

-- Intereses: leen todos; añade o quita quien puede editar la oportunidad
create policy "ventas_op_cat leer" on public.ventas_oportunidad_catalogo for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_op_cat crear" on public.ventas_oportunidad_catalogo for insert to authenticated
  with check ((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id));
create policy "ventas_op_cat quitar" on public.ventas_oportunidad_catalogo for delete to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id));

create policy "ventas_op_mod leer" on public.ventas_oportunidad_modelo for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_op_mod crear" on public.ventas_oportunidad_modelo for insert to authenticated
  with check ((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id));
create policy "ventas_op_mod quitar" on public.ventas_oportunidad_modelo for delete to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id));

-- Historial: solo lectura (escribe el trigger)
create policy "ventas_historial leer" on public.ventas_historial for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));

-- Actividades: leen todos; crean admin y comercial en cualquier oportunidad.
-- Editar (Jose 09/12/2026): el autor de la actividad o admin. Sin borrado.
create policy "ventas_actividad leer" on public.ventas_actividad for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_actividad crear" on public.ventas_actividad for insert to authenticated
  with check ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_actividad editar" on public.ventas_actividad for update to authenticated
  using ((select public.mi_rol()) in ('admin')
         or ((select public.mi_rol()) in ('comercial') and autor_email = (select public.ventas_email())))
  with check ((select public.mi_rol()) in ('admin','comercial'));

-- Ofertas: admin y comercial leen, crean y editan
create policy "ventas_oferta leer" on public.ventas_oferta for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_oferta crear" on public.ventas_oferta for insert to authenticated
  with check ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_oferta editar" on public.ventas_oferta for update to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'))
  with check ((select public.mi_rol()) in ('admin','comercial'));

-- Defensa extra: el rol anon no tiene ningún permiso sobre los objetos nuevos
revoke all on public.ventas_fase, public.ventas_catalogo, public.ventas_modelo, public.ventas_accion,
              public.ventas_ficha, public.ventas_oportunidad, public.ventas_oportunidad_catalogo,
              public.ventas_oportunidad_modelo, public.ventas_historial, public.ventas_actividad,
              public.ventas_oferta, public.ventas_oportunidad_resumen
  from anon;
revoke execute on function public.ventas_email(), public.ventas_catalogo_es(bigint, text),
              public.ventas_puede_editar(uuid)
  from anon;


-- ----------------------------------------------------------------------
-- 10. GESTORES DEL CRM (decisión de Jose 08/12/2026)
-- Control total del CRM de ventas para las personas de esta lista, sin
-- depender de su rol en perfiles (p. ej. Jose tiene rol taller en producción)
-- y sin tocar perfiles ni mi_rol(). Las policies de abajo son ADICIONALES:
-- en Postgres las policies permisivas se suman (OR) a las de la sección 9.
-- Los emails NO van en este archivo (repositorio público): se dan de alta
-- aparte, al aplicar en cada entorno, con un INSERT en ventas_gestor.
-- No se borra a nadie: se desactiva con activo = false.
-- ----------------------------------------------------------------------

create table public.ventas_gestor (
  email text not null,
  nombre text,
  activo boolean default true not null,
  created_at timestamptz default now() not null,
  created_by text,
  cargo text,                                -- jefe_ventas, gerente o responsable_crm (Jose 14/12/2026)
  constraint ventas_gestor_pkey primary key (email),
  constraint ventas_gestor_email_check check (email = lower(trim(email))),
  constraint ventas_gestor_cargo_check check (cargo in ('jefe_ventas','gerente','responsable_crm'))
);

-- ¿El usuario conectado es gestor activo del CRM?
-- SECURITY DEFINER para poder leer la lista sin depender de sus propias policies.
create function public.ventas_es_gestor()
 returns boolean
 language sql
 stable
 security definer
 set search_path to 'public'
as $$
  select auth.uid() is not null and exists (
    select 1 from public.ventas_gestor g
     where g.activo and g.email = lower(auth.jwt() ->> 'email'))
$$;

alter table public.ventas_gestor enable row level security;

create policy "ventas_fase gestor leer" on public.ventas_fase for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_fase gestor crear" on public.ventas_fase for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_fase gestor editar" on public.ventas_fase for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_catalogo gestor leer" on public.ventas_catalogo for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_catalogo gestor crear" on public.ventas_catalogo for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_catalogo gestor editar" on public.ventas_catalogo for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_modelo gestor leer" on public.ventas_modelo for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_modelo gestor crear" on public.ventas_modelo for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_modelo gestor editar" on public.ventas_modelo for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_accion gestor leer" on public.ventas_accion for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_accion gestor crear" on public.ventas_accion for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_accion gestor editar" on public.ventas_accion for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_ficha gestor leer" on public.ventas_ficha for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_ficha gestor crear" on public.ventas_ficha for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_ficha gestor editar" on public.ventas_ficha for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_oportunidad gestor leer" on public.ventas_oportunidad for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_oportunidad gestor crear" on public.ventas_oportunidad for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_oportunidad gestor editar" on public.ventas_oportunidad for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_oferta gestor leer" on public.ventas_oferta for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_oferta gestor crear" on public.ventas_oferta for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_oferta gestor editar" on public.ventas_oferta for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_oportunidad_catalogo gestor leer" on public.ventas_oportunidad_catalogo for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_oportunidad_catalogo gestor crear" on public.ventas_oportunidad_catalogo for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_oportunidad_catalogo gestor quitar" on public.ventas_oportunidad_catalogo for delete to authenticated
  using ((select public.ventas_es_gestor()));

create policy "ventas_oportunidad_modelo gestor leer" on public.ventas_oportunidad_modelo for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_oportunidad_modelo gestor crear" on public.ventas_oportunidad_modelo for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_oportunidad_modelo gestor quitar" on public.ventas_oportunidad_modelo for delete to authenticated
  using ((select public.ventas_es_gestor()));

create policy "ventas_historial gestor leer" on public.ventas_historial for select to authenticated
  using ((select public.ventas_es_gestor()));

create policy "ventas_actividad gestor leer" on public.ventas_actividad for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_actividad gestor crear" on public.ventas_actividad for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_actividad gestor editar" on public.ventas_actividad for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

create policy "ventas_gestor gestor leer" on public.ventas_gestor for select to authenticated
  using ((select public.ventas_es_gestor()));
create policy "ventas_gestor gestor crear" on public.ventas_gestor for insert to authenticated
  with check ((select public.ventas_es_gestor()));
create policy "ventas_gestor gestor editar" on public.ventas_gestor for update to authenticated
  using ((select public.ventas_es_gestor())) with check ((select public.ventas_es_gestor()));

-- Lectura de la lista también para admin del cockpit
create policy "ventas_gestor admin leer" on public.ventas_gestor for select to authenticated
  using ((select public.mi_rol()) in ('admin'));

revoke all on public.ventas_gestor from anon;
revoke execute on function public.ventas_es_gestor() from anon;

-- Fin de la sección 10


-- ----------------------------------------------------------------------
-- 11. OBJETIVOS DE DIRECCIÓN (Jose 09/12/2026)
-- Nº de compromisos de compra previstos por mes y tipo de vehículo. Hoy, de toda
-- la empresa (centro y responsable vacíos); preparado para centro y comercial.
-- Leen admin, comercial y gestores; escriben admin, gerente y responsable del CRM (Jose 14/12/2026,
-- ver sección 17: el jefe de ventas los ve pero no los cambia).
-- ----------------------------------------------------------------------

create table public.ventas_objetivo (
  id bigint generated by default as identity not null,
  mes date not null,                         -- primer día del mes
  tipo_vehiculo_id bigint not null,          -- lista «estado_vehiculo» (tipo de vehículo)
  centro_id bigint,                          -- vacío = toda la empresa (preparado para el futuro)
  responsable_email text,                    -- vacío = toda la empresa (preparado para el futuro)
  unidades integer default 0 not null,       -- nº de compromisos de compra previstos
  created_at timestamptz default now() not null,
  created_by text not null,
  updated_at timestamptz default now() not null,
  updated_by text not null,
  constraint ventas_objetivo_pkey primary key (id),
  constraint ventas_objetivo_mes_check check (extract(day from mes) = 1),
  constraint ventas_objetivo_unidades_check check (unidades >= 0),
  constraint ventas_objetivo_tipo_fkey foreign key (tipo_vehiculo_id) references public.ventas_catalogo(id),
  constraint ventas_objetivo_centro_fkey foreign key (centro_id) references public.ventas_catalogo(id),
  constraint ventas_objetivo_unico unique nulls not distinct (mes, tipo_vehiculo_id, centro_id, responsable_email)
);
create trigger ventas_objetivo_sello before insert or update on public.ventas_objetivo
  for each row execute function public.ventas_sello();
alter table public.ventas_objetivo enable row level security;
create policy "ventas_objetivo leer" on public.ventas_objetivo for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_objetivo crear" on public.ventas_objetivo for insert to authenticated
  with check ((select public.mi_rol()) in ('admin'));
create policy "ventas_objetivo editar" on public.ventas_objetivo for update to authenticated
  using ((select public.mi_rol()) in ('admin')) with check ((select public.mi_rol()) in ('admin'));
create policy "ventas_objetivo gestor leer" on public.ventas_objetivo for select to authenticated
  using ((select public.ventas_es_gestor()));
revoke all on public.ventas_objetivo from anon;

-- ----------------------------------------------------------------------
-- 12. COPIAS DE BC Y HQ PARA EL CRM (Jose 10/12/2026) · PROVISIONAL
-- Las llenará una Edge Function nueva de sincronización (pendiente con el responsable del cockpit;
-- ver NOTA_BC_para_companero.md). Los usuarios solo leen; nadie escribe desde la pantalla.
-- Las columnas pueden ajustarse cuando se sepa qué devuelve BC y HQ.
-- ----------------------------------------------------------------------

-- Autocaravanas de BC: nuevas y de ocasión con inventario ≥ 1 y todas las de alquiler
create table public.ventas_bc_producto (
  no text not null,                     -- nº de producto de BC
  descripcion text,
  marca text,
  modelo text,
  tipo text,                            -- Nuevo, Alquiler, Ocasión, Gestión de venta (nombre de la lista «estado_vehiculo»)
  carroceria text,                      -- campo «Tipo» de la ficha AC-LLAR de BC (Integral, Perfilada…)
  distribucion text,                    -- «Distribución»
  motor text,                           -- sin uso: el motor viene dentro de «Chasis»
  chasis text,                          -- «Chasis» de BC (p. ej. FIAT 180 CV AUTOMAT): base, potencia y cambio
  destino_previsto text,                -- «Destino previsto» de BC (ALQUILER…)
  financiacion text,                    -- «Financiación» de BC (PROPIA…)
  temporada text,
  kilometros numeric(12,2),
  fecha_matriculacion date,             -- «Fecha 1.ª matriculación»
  ubicacion text,                       -- «Ubicación actual»
  url_hq text,
  bastidor text,
  matricula text,
  codigo_ac text,                       -- AC-XXX (alquiler), para cruzar con HQ
  inventario numeric(12,2),
  precio_venta numeric(12,2),
  bloqueado boolean default false not null,
  modificado_bc timestamptz,
  primera_vez date default current_date,  -- día en que llegó a la copia (entrada en stock si no hay otra fecha)
  sincronizado_at timestamptz default now() not null,
  constraint ventas_bc_producto_pkey primary key (no)
);

-- Flota de alquiler de HQ (todas salvo «Vendida»)
create table public.ventas_hq_vehiculo (
  codigo text not null,                 -- AC-XXX
  matricula text,
  bastidor text,
  marca text,
  modelo text,
  fecha_entrada date,
  estatus text,
  fuera_flota_desde date,               -- ya no viene de HQ: no se borra, se marca con la fecha (Jose 11/12/2026)
  sincronizado_at timestamptz default now() not null,
  constraint ventas_hq_vehiculo_pkey primary key (codigo)
);

-- Facturas de venta de vehículos de BC (cabecera; las líneas, cuando lleguen)
create table public.ventas_bc_factura (
  no text not null,
  cliente_no text,
  cliente_nombre text,
  fecha date,
  vencimiento date,
  importe_sin_iva numeric(12,2),
  importe_con_iva numeric(12,2),
  pendiente numeric(12,2),
  vehiculo_bc_no text,                  -- nº de producto de la línea del vehículo, si se puede
  sincronizado_at timestamptz default now() not null,
  constraint ventas_bc_factura_pkey primary key (no)
);
create index ventas_bc_factura_cliente_idx on public.ventas_bc_factura (cliente_no);

alter table public.ventas_bc_producto enable row level security;
alter table public.ventas_hq_vehiculo enable row level security;
alter table public.ventas_bc_factura  enable row level security;
create policy "ventas_bc_producto leer" on public.ventas_bc_producto for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
create policy "ventas_hq_vehiculo leer" on public.ventas_hq_vehiculo for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
create policy "ventas_bc_factura leer" on public.ventas_bc_factura for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- Vehículos dados de alta a mano (Jose 13/12/2026): «Gestión de venta» (no están en BC ni en HQ) y cualquier vehículo
-- concreto que no llegue de BC o HQ. Código automático MAN-0001… Nunca se borran: se dan de baja con motivo.
-- Si luego llega de BC el mismo vehículo, un admin lo pasa a BC (ventas_vehiculo_pasar_a_bc) y queda «sustituido».
create sequence if not exists public.ventas_vehiculo_manual_seq;
create table if not exists public.ventas_vehiculo_manual (
  no text default ('MAN-' || lpad(nextval('public.ventas_vehiculo_manual_seq')::text, 4, '0')) not null,
  tipo text not null,                   -- nombre de la lista «estado_vehiculo» (Nuevo, Alquiler, Ocasión, Gestión de venta)
  marca text not null,
  modelo text not null,
  carroceria text,
  distribucion text,
  chasis text,                          -- base, potencia y cambio (p. ej. FIAT 140 CV)
  bastidor text,
  matricula text,
  codigo_ac text,
  kilometros numeric(12,2),
  fecha_matriculacion date,
  ubicacion text,
  precio_venta numeric(12,2),
  temporada text,
  fecha_entrada date default current_date not null,   -- entrada en stock (editable)
  propietario_ficha_id uuid,            -- Gestión de venta: ficha del CRM del propietario (obligatoria)
  nota text,
  baja boolean default false not null,
  baja_at timestamptz,
  baja_por text,
  baja_motivo text,
  sustituido_por text,                  -- nº de producto de BC cuando un admin lo pasa a BC
  sustituido_at timestamptz,
  sustituido_quien text,
  created_at timestamptz default now() not null,
  created_by text not null,
  updated_at timestamptz default now() not null,
  updated_by text not null,
  constraint ventas_vehiculo_manual_pkey primary key (no),
  constraint ventas_veh_manual_ident_check check (coalesce(bastidor, matricula) is not null),
  constraint ventas_veh_manual_prop_fkey foreign key (propietario_ficha_id) references public.ventas_ficha(id)
);
create index if not exists ventas_veh_manual_prop_idx on public.ventas_vehiculo_manual (propietario_ficha_id);

-- Todos los vehículos que usa el CRM: la copia de BC más los dados de alta a mano (no se les ve diferencia salvo el
-- código MAN-…). Mismas columnas y en el mismo orden que ventas_bc_producto (se construye leyendo sus columnas, porque
-- la copia de BC es provisional y puede cambiar). Los manuales dados de baja o pasados a BC salen como «bloqueado».
do $$
declare c record; lista text := ''; expr text;
  mapa jsonb := jsonb_build_object(
    'no', 'm.no', 'descripcion', '''Alta manual''', 'marca', 'm.marca', 'modelo', 'm.modelo', 'tipo', 'm.tipo',
    'carroceria', 'm.carroceria', 'distribucion', 'm.distribucion', 'chasis', 'm.chasis', 'temporada', 'm.temporada',
    'kilometros', 'm.kilometros', 'fecha_matriculacion', 'm.fecha_matriculacion', 'ubicacion', 'm.ubicacion',
    'bastidor', 'm.bastidor', 'matricula', 'm.matricula', 'codigo_ac', 'm.codigo_ac', 'inventario', '1',
    'precio_venta', 'm.precio_venta', 'bloqueado', '(m.baja or m.sustituido_por is not null)',
    'primera_vez', 'm.fecha_entrada', 'sincronizado_at', 'm.updated_at');
begin
  for c in select a.attname, format_type(a.atttypid, a.atttypmod) as tipo
             from pg_attribute a where a.attrelid = 'public.ventas_bc_producto'::regclass and a.attnum > 0 and not a.attisdropped
            order by a.attnum loop
    expr := coalesce(mapa ->> c.attname, 'null');
    lista := lista || case when lista = '' then '' else ', ' end || format('(%s)::%s as %I', expr, c.tipo, c.attname);
  end loop;
  execute 'create or replace view public.ventas_producto with (security_invoker = true) as '
       || 'select p.* from public.ventas_bc_producto p union all select ' || lista || ' from public.ventas_vehiculo_manual m';
end $$;

-- Vehículos a la venta: nuevos y ocasión con inventario; alquiler si en HQ no está «Vendida»
-- (cruce por código AC-XXX, bastidor o matrícula). Sin los ya comprometidos o vendidos en otra oportunidad.
create view public.ventas_vehiculo_venta with (security_invoker = true) as
select p.*, hq.codigo as hq_codigo, hq.estatus as hq_estatus, hq.fecha_entrada as hq_fecha_entrada,
       (select o.numero from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
         where o.vehiculo_bc_no = p.no and not o.anulada and (f.compromiso or f.tipo = 'ganada') limit 1) as comprometido_en
  from public.ventas_producto p
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (p.codigo_ac is not null and h.codigo = p.codigo_ac)
        or (p.bastidor is not null and h.bastidor = p.bastidor)
        or (p.matricula is not null and h.matricula = p.matricula)
     limit 1) hq on true
 where not p.bloqueado
   and (case when p.no like 'MAN-%' then true   -- alta manual: a la venta mientras no esté de baja (Jose 13/12/2026)
             when lower(coalesce(p.tipo, '')) = 'alquiler'
             then hq.codigo is not null and lower(coalesce(hq.estatus, '')) <> 'vendida' and hq.fuera_flota_desde is null
             else coalesce(p.inventario, 0) >= 1 end);

revoke all on public.ventas_bc_producto, public.ventas_hq_vehiculo, public.ventas_bc_factura,
              public.ventas_vehiculo_venta from anon;

-- ----------------------------------------------------------------------
-- 13. STOCK A VENDER (bloque 2, Jose 11/12/2026; D-58, D-59)
-- Prioridad de los vehículos a la venta por su coste en stock, vehículos concretos en el interés,
-- bloqueo del vehículo comprometido, vehículos vendidos y carga de los extractos de Cetelem.
-- Todo nuevo (ventas_*). No escribe en BC, HQ ni bc_*.
-- ----------------------------------------------------------------------

-- Normaliza bastidores, matrículas y nº de factura: mayúsculas, solo letras y números
create or replace function public.ventas_norm(p text)
 returns text
 language sql
 immutable
 set search_path to 'public'
as $$ select nullif(upper(regexp_replace(coalesce(p, ''), '[^A-Za-z0-9]', '', 'g')), '') $$;

-- Facturas de compra de vehículos de BC (copia provisional; la llenará la sincronización). Vencimiento = cuándo
-- empieza a costar dinero el vehículo nuevo.
create table if not exists public.ventas_bc_factura_compra (
  no text not null,                     -- nº de factura de compra en BC
  proveedor_no text,
  proveedor_nombre text,
  documento_externo text,               -- nº de factura del fabricante (el «invoice» de Cetelem), si se puede
  fecha date,
  vencimiento date,
  importe_sin_iva numeric(12,2),
  importe_con_iva numeric(12,2),
  pendiente numeric(12,2),              -- informativo: no fiable con póliza Cetelem (Jose 11/12/2026)
  vehiculo_bc_no text,                  -- nº de producto de la línea del vehículo
  bastidor text,
  sincronizado_at timestamptz default now() not null,
  constraint ventas_bc_factura_compra_pkey primary key (no)
);
create index if not exists ventas_bc_fcompra_veh_idx on public.ventas_bc_factura_compra (vehiculo_bc_no);

-- Lo que pone el CRM sobre cada vehículo concreto (nº de producto de BC). Guarda una foto de sus datos
-- porque un vehículo vendido puede desaparecer de la copia de BC y lo queremos conservar para analizar su venta.
create table if not exists public.ventas_vehiculo (
  vehiculo_bc_no text not null,
  marca text,
  modelo text,
  tipo text,
  carroceria text,
  distribucion text,
  motor text,
  chasis text,
  bastidor text,
  matricula text,
  codigo_ac text,
  fecha_stock date,                     -- entrada en stock editable (Jose 11/12/2026); vacía = la calculada
  pagado_manual boolean default false not null,
  pagado_at timestamptz,
  pagado_por text,
  nota text,
  created_at timestamptz default now() not null,
  created_by text not null,
  updated_at timestamptz default now() not null,
  updated_by text not null,
  constraint ventas_vehiculo_pkey primary key (vehiculo_bc_no)
);

create table if not exists public.ventas_vehiculo_historial (
  id bigint generated always as identity not null,
  vehiculo_bc_no text not null,
  fecha timestamptz default now() not null,
  autor_email text not null,
  campo text not null,
  valor_anterior text,
  valor_nuevo text,
  constraint ventas_vehiculo_historial_pkey primary key (id)
);
create index if not exists ventas_veh_hist_idx on public.ventas_vehiculo_historial (vehiculo_bc_no, fecha);

-- Foto de los datos de BC y sello de quién marca «pagado»
create or replace function public.ventas_vehiculo_antes()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
declare p record;
begin
  select * into p from public.ventas_producto x where x.no = new.vehiculo_bc_no;
  if found then
    new.marca := p.marca; new.modelo := p.modelo; new.tipo := p.tipo; new.carroceria := p.carroceria;
    new.distribucion := p.distribucion; new.motor := p.motor; new.chasis := p.chasis; new.bastidor := p.bastidor;
    new.matricula := p.matricula; new.codigo_ac := p.codigo_ac;
  elsif tg_op = 'INSERT' then
    raise exception 'El vehículo % no está entre los vehículos (BC o alta manual)', new.vehiculo_bc_no;
  end if;
  if tg_op = 'INSERT' and new.pagado_manual
     or tg_op = 'UPDATE' and new.pagado_manual is distinct from old.pagado_manual then
    new.pagado_at := case when new.pagado_manual then now() end;
    new.pagado_por := case when new.pagado_manual then coalesce(public.ventas_email(), 'sistema') end;
  end if;
  return new;
end $$;

create or replace function public.ventas_vehiculo_traza()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare e text := coalesce(public.ventas_email(), 'sistema'); o jsonb; n jsonb; c text;
begin
  o := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end; n := to_jsonb(new);
  foreach c in array array['fecha_stock','pagado_manual','nota'] loop
    if (o -> c is distinct from n -> c) and not (tg_op = 'INSERT' and coalesce(n ->> c, 'false') = 'false') then
      insert into public.ventas_vehiculo_historial (vehiculo_bc_no, autor_email, campo, valor_anterior, valor_nuevo)
      values (new.vehiculo_bc_no, e, c, o ->> c, n ->> c);
    end if;
  end loop;
  return null;
end $$;

drop trigger if exists ventas_vehiculo_antes on public.ventas_vehiculo;
create trigger ventas_vehiculo_antes before insert or update on public.ventas_vehiculo
  for each row execute function public.ventas_vehiculo_antes();
drop trigger if exists ventas_vehiculo_sello on public.ventas_vehiculo;
create trigger ventas_vehiculo_sello before insert or update on public.ventas_vehiculo
  for each row execute function public.ventas_sello();
drop trigger if exists ventas_vehiculo_traza on public.ventas_vehiculo;
create trigger ventas_vehiculo_traza after insert or update on public.ventas_vehiculo
  for each row execute function public.ventas_vehiculo_traza();

-- Crea (o refresca) la foto del vehículo. La usan los triggers de interés, oferta y oportunidad.
create or replace function public.ventas_vehiculo_asegurar(p_no text)
 returns void
 language plpgsql
 security definer
 set search_path to 'public'
as $$
begin
  if p_no is null or not exists (select 1 from public.ventas_producto where no = p_no) then return; end if;
  insert into public.ventas_vehiculo (vehiculo_bc_no) values (p_no)
  on conflict (vehiculo_bc_no) do update set vehiculo_bc_no = excluded.vehiculo_bc_no;
end $$;

-- Vehículos concretos en el interés de la oportunidad (varios; Jose 11/12/2026)
create table if not exists public.ventas_oportunidad_vehiculo (
  oportunidad_id uuid not null,
  vehiculo_bc_no text not null,
  estado text default 'interes' not null,  -- interes, elegido o descartado; nunca se borra (Jose 11/12/2026)
  estado_at timestamptz,
  created_at timestamptz default now() not null,
  created_by text,
  constraint ventas_oportunidad_vehiculo_pkey primary key (oportunidad_id, vehiculo_bc_no),
  constraint ventas_op_veh_estado_check check (estado in ('interes','elegido','descartado')),
  constraint ventas_op_veh_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id)
);
create index if not exists ventas_op_veh_veh_idx on public.ventas_oportunidad_vehiculo (vehiculo_bc_no);

-- Normaliza para comparar con los catálogos: sin acentos, mayúsculas, solo letras y números
create or replace function public.ventas_clave(p text)
 returns text
 language sql
 immutable
 set search_path to 'public'
as $$ select public.ventas_norm(translate(upper(coalesce(p, '')), 'ÁÉÍÓÚÜËÏÀÈÌÒÙÑÇ', 'AEIOUUEIAEIOUNC')) $$;

-- Clave de una distribución de BC con sus equivalencias en el catálogo del CRM (no se crean valores nuevos):
-- Cama garaje = Cama transversal (Jose 11/12/2026); Camas literas = Literas, Cama techo = Cama basculante,
-- Cama techo elevable = Otra (Jose 13/12/2026).
create or replace function public.ventas_distribucion_clave(p text)
 returns text
 language sql
 immutable
 set search_path to 'public'
as $$
  select case public.ventas_clave(p)
           when 'CAMAGARAJE'        then 'CAMATRANSVERSAL'
           when 'CAMASLITERAS'      then 'LITERAS'
           when 'CAMATECHO'         then 'CAMABASCULANTE'
           when 'CAMATECHOELEVABLE' then 'OTRA'
           else public.ventas_clave(p)
         end $$;

-- Valida el vehículo y el cambio de estado. «elegido» solo lo pone la oportunidad (su vehículo elegido).
create or replace function public.ventas_op_vehiculo_antes()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
declare v_elegido text;
begin
  if tg_op = 'DELETE' then
    raise exception 'Los vehículos de una oportunidad no se borran: se marcan como descartados'; end if;
  select o.vehiculo_bc_no into v_elegido from public.ventas_oportunidad o where o.id = new.oportunidad_id;
  if tg_op = 'INSERT' then
    if not exists (select 1 from public.ventas_producto p where p.no = new.vehiculo_bc_no) then
      raise exception 'El vehículo % no está entre los vehículos (BC o alta manual)', new.vehiculo_bc_no; end if;
    new.created_at := now();
    new.created_by := coalesce(public.ventas_email(), 'sistema');
  else
    new.oportunidad_id := old.oportunidad_id; new.vehiculo_bc_no := old.vehiculo_bc_no;
    new.created_at := old.created_at; new.created_by := old.created_by;
  end if;
  if new.estado = 'elegido' and v_elegido is distinct from new.vehiculo_bc_no then
    raise exception 'Para elegir el vehículo % usa «Elegir» (pasa a ser el vehículo de la oportunidad)', new.vehiculo_bc_no; end if;
  if new.estado <> 'elegido' and v_elegido = new.vehiculo_bc_no then
    raise exception 'El vehículo % es el elegido de la oportunidad: elige otro antes de descartarlo', new.vehiculo_bc_no; end if;
  if tg_op = 'INSERT' or new.estado is distinct from old.estado then new.estado_at := now(); end if;
  return new;
end $$;

-- Historial, foto del vehículo y (al añadirlo) marcar los intereses que corresponden a sus datos de BC.
-- Los intereses marcados se quedan aunque luego se descarte el vehículo (Jose 11/12/2026).
create or replace function public.ventas_op_vehiculo_despues()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare e text := coalesce(public.ventas_email(), 'sistema'); p record;
begin
  if tg_op = 'INSERT' then
    perform public.ventas_vehiculo_asegurar(new.vehiculo_bc_no);
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_nuevo)
    values (new.oportunidad_id, e, 'interes_vehiculo', new.vehiculo_bc_no || ' (' || new.estado || ')');
    select * into p from public.ventas_producto x where x.no = new.vehiculo_bc_no;
    insert into public.ventas_oportunidad_catalogo (oportunidad_id, catalogo_id)
    select new.oportunidad_id, c.id from public.ventas_catalogo c
     where c.activo and (
           (c.lista = 'estado_vehiculo' and public.ventas_clave(c.nombre) = public.ventas_clave(p.tipo))
        or (c.lista = 'marca'           and public.ventas_clave(c.nombre) = public.ventas_clave(p.marca))
        or (c.lista = 'carroceria'      and public.ventas_clave(c.nombre) = public.ventas_clave(p.carroceria))
        or (c.lista = 'distribucion'    and public.ventas_clave(c.nombre) = public.ventas_distribucion_clave(p.distribucion))   -- equivalencias de BC (Jose 11/12 y 13/12)
        or (c.lista = 'base'            and public.ventas_clave(c.nombre) = public.ventas_clave(split_part(trim(p.chasis), ' ', 1))))
    on conflict do nothing;
    insert into public.ventas_oportunidad_modelo (oportunidad_id, modelo_id)
    select new.oportunidad_id, x.id from (select public.ventas_modelo_de(p.marca, p.modelo) as id) x
     where x.id is not null and exists (select 1 from public.ventas_modelo m where m.id = x.id and m.activo)
    on conflict do nothing;
  elsif new.estado is distinct from old.estado then
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
    values (new.oportunidad_id, e, 'vehiculo_estado', new.vehiculo_bc_no || ': ' || old.estado, new.vehiculo_bc_no || ': ' || new.estado);
  end if;
  return null;
end $$;

drop trigger if exists ventas_op_veh_antes on public.ventas_oportunidad_vehiculo;
create trigger ventas_op_veh_antes before insert or update or delete on public.ventas_oportunidad_vehiculo
  for each row execute function public.ventas_op_vehiculo_antes();
drop trigger if exists ventas_op_veh_despues on public.ventas_oportunidad_vehiculo;
create trigger ventas_op_veh_despues after insert or update on public.ventas_oportunidad_vehiculo
  for each row execute function public.ventas_op_vehiculo_despues();

-- Vehículo elegido de la oportunidad (en Compromiso o antes): pasa a «elegido» y los demás de la oportunidad
-- quedan «descartados», sin quitarse (rastro de con qué vehículos compitió; Jose 11/12/2026).
-- El vehículo de cada oferta entra en el interés si no estaba.
create or replace function public.ventas_vehiculo_al_interes()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
begin
  if tg_table_name = 'ventas_oferta' then
    if new.vehiculo_bc_no is not null and (tg_op = 'INSERT' or old.vehiculo_bc_no is distinct from new.vehiculo_bc_no) then
      -- Solo si no está ya: el «on conflict do nothing» no basta, porque la regla de antes de insertar salta antes del
      -- conflicto y, si es el vehículo elegido, daba «elige otro antes de descartarlo» (Jose 21/12/2026).
      insert into public.ventas_oportunidad_vehiculo (oportunidad_id, vehiculo_bc_no)
      select new.oportunidad_id, new.vehiculo_bc_no
       where not exists (select 1 from public.ventas_oportunidad_vehiculo x
                          where x.oportunidad_id = new.oportunidad_id and x.vehiculo_bc_no = new.vehiculo_bc_no)
      on conflict do nothing;
    end if;
    return null;
  end if;
  if new.vehiculo_bc_no is not null and (tg_op = 'INSERT' or old.vehiculo_bc_no is distinct from new.vehiculo_bc_no) then
    update public.ventas_oportunidad_vehiculo set estado = 'descartado'
     where oportunidad_id = new.id and vehiculo_bc_no <> new.vehiculo_bc_no and estado <> 'descartado';
    insert into public.ventas_oportunidad_vehiculo (oportunidad_id, vehiculo_bc_no, estado)
    values (new.id, new.vehiculo_bc_no, 'elegido')
    on conflict (oportunidad_id, vehiculo_bc_no) do update set estado = 'elegido';
  elsif new.vehiculo_bc_no is null and tg_op = 'UPDATE' and old.vehiculo_bc_no is not null then
    update public.ventas_oportunidad_vehiculo set estado = 'interes'
     where oportunidad_id = new.id and vehiculo_bc_no = old.vehiculo_bc_no and estado = 'elegido';
  end if;
  return null;
end $$;

drop trigger if exists ventas_oportunidad_veh_interes on public.ventas_oportunidad;
create trigger ventas_oportunidad_veh_interes after insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_vehiculo_al_interes();
drop trigger if exists ventas_oferta_veh_interes on public.ventas_oferta;
create trigger ventas_oferta_veh_interes after insert or update on public.ventas_oferta
  for each row execute function public.ventas_vehiculo_al_interes();

-- Extractos de Cetelem. Cada movimiento se guarda una sola vez aunque llegue en varios archivos
-- (mismo criterio que el Power Query de Jose). Si un movimiento ya cargado llega con otros importes,
-- la carga entera se rechaza para revisar el Excel (Jose 11/12/2026).
create table if not exists public.ventas_cetelem_archivo (
  id bigint generated always as identity not null,
  nombre text not null,
  filas integer not null,
  nuevos integer not null,
  repetidos integer not null,
  intereses_nuevos numeric(14,2) not null,
  cargado_at timestamptz default now() not null,
  cargado_por text not null,
  constraint ventas_cetelem_archivo_pkey primary key (id)
);

create table if not exists public.ventas_cetelem_movimiento (
  id bigint generated always as identity not null,
  archivo_id bigint not null,           -- archivo en el que llegó por primera vez
  fecha_financiacion date,              -- financial_date
  inicio date not null,                 -- start_date
  fin date not null,                    -- end_date
  factura text not null,                -- invoice (factura del fabricante)
  bastidor text,                        -- vin
  bastidor_norm text generated always as (public.ventas_norm(bastidor)) stored,
  matricula text,                       -- license
  marca text,                           -- brand
  modelo text,                          -- model
  concepto text,                        -- concept
  importe_inicial numeric(14,2),        -- initial_amount
  capital_pendiente numeric(14,2),      -- amount_outstanding
  dias integer,                         -- days
  intereses numeric(14,5),              -- charges
  tipo_interes numeric(8,4),            -- type (en %)
  abono numeric(14,2),                  -- repayment
  cliente text,                         -- client
  contrato text,                        -- contract_number
  motivo text not null,                 -- reason: Interés Normal / Abono Parcial / Abono Total Concesionario
  moneda text,
  condicion text,                       -- sale_condition
  pedido text,                          -- order_number
  ci_code text,
  constraint ventas_cetelem_movimiento_pkey primary key (id),
  constraint ventas_cetelem_mov_archivo_fkey foreign key (archivo_id) references public.ventas_cetelem_archivo(id)
);
create unique index if not exists ventas_cetelem_mov_clave on public.ventas_cetelem_movimiento
  (factura, coalesce(bastidor, ''), inicio, fin, motivo);
create index if not exists ventas_cetelem_mov_bastidor_idx on public.ventas_cetelem_movimiento (bastidor_norm);

-- Carga (o simula, p_guardar = false) los movimientos de uno o varios extractos de una vez.
-- p_movimientos: array JSON; cada elemento con «archivo» y las columnas de ventas_cetelem_movimiento.
-- Devuelve el resumen. Solo admin y gestores. SECURITY INVOKER: graba con los permisos de quien carga.
create or replace function public.ventas_cetelem_cargar(p_movimientos jsonb, p_guardar boolean default false)
 returns jsonb
 language plpgsql
 set search_path to 'public'
as $$
declare
  v_cambiados jsonb; v_res jsonb; v_arch jsonb; a record; v_id bigint;
begin
  if not ((select public.mi_rol()) = 'admin' or public.ventas_es_gestor()) then
    raise exception 'Solo administradores y gestores del CRM cargan los extractos de Cetelem'; end if;
  if jsonb_typeof(p_movimientos) is distinct from 'array' or jsonb_array_length(p_movimientos) = 0 then
    raise exception 'No hay movimientos que cargar'; end if;

  create temp table if not exists ventas_tmp_cetelem (
    n bigint, archivo text, fecha_financiacion date, inicio date, fin date, factura text, bastidor text,
    matricula text, marca text, modelo text, concepto text, importe_inicial numeric, capital_pendiente numeric,
    dias integer, intereses numeric, tipo_interes numeric, abono numeric, cliente text, contrato text,
    motivo text, moneda text, condicion text, pedido text, ci_code text, nuevo boolean, primero boolean
  ) on commit drop;
  truncate ventas_tmp_cetelem;

  insert into ventas_tmp_cetelem (n, archivo, fecha_financiacion, inicio, fin, factura, bastidor, matricula, marca,
    modelo, concepto, importe_inicial, capital_pendiente, dias, intereses, tipo_interes, abono, cliente, contrato,
    motivo, moneda, condicion, pedido, ci_code)
  select e.n, nullif(trim(x.archivo), ''), x.fecha_financiacion, x.inicio, x.fin, nullif(trim(x.factura), ''),
         nullif(trim(x.bastidor), ''), nullif(trim(x.matricula), ''), nullif(trim(x.marca), ''), nullif(trim(x.modelo), ''),
         nullif(trim(x.concepto), ''), round(x.importe_inicial, 2), round(x.capital_pendiente, 2), x.dias,
         round(x.intereses, 5), round(x.tipo_interes, 4), round(x.abono, 2), nullif(trim(x.cliente), ''),
         nullif(trim(x.contrato), ''), nullif(trim(x.motivo), ''), nullif(trim(x.moneda), ''),
         nullif(trim(x.condicion), ''), nullif(trim(x.pedido), ''), nullif(trim(x.ci_code), '')
    from jsonb_array_elements(p_movimientos) with ordinality as e(j, n)
    cross join lateral jsonb_to_record(e.j) as x(archivo text, fecha_financiacion date, inicio date, fin date,
      factura text, bastidor text, matricula text, marca text, modelo text, concepto text, importe_inicial numeric,
      capital_pendiente numeric, dias integer, intereses numeric, tipo_interes numeric, abono numeric, cliente text,
      contrato text, motivo text, moneda text, condicion text, pedido text, ci_code text);

  if exists (select 1 from ventas_tmp_cetelem where archivo is null or factura is null or inicio is null
                                                  or fin is null or motivo is null) then
    raise exception 'Hay filas sin archivo, factura, fechas de periodo o motivo: revisa el Excel'; end if;

  -- Movimientos repetidos con importes distintos (dentro de la carga o frente a lo ya cargado): no se graba nada
  with t as (
    select factura, coalesce(bastidor, '') b, inicio, fin, motivo,
           row(fecha_financiacion, importe_inicial, capital_pendiente, dias, intereses, tipo_interes, abono)::text v,
           archivo
      from ventas_tmp_cetelem
    union all
    select m.factura, coalesce(m.bastidor, ''), m.inicio, m.fin, m.motivo,
           row(m.fecha_financiacion, m.importe_inicial, m.capital_pendiente, m.dias, m.intereses, m.tipo_interes, m.abono)::text,
           '(ya cargado: ' || ca.nombre || ')'
      from public.ventas_cetelem_movimiento m join public.ventas_cetelem_archivo ca on ca.id = m.archivo_id
     where (m.factura, coalesce(m.bastidor, ''), m.inicio, m.fin, m.motivo) in
           (select factura, coalesce(bastidor, ''), inicio, fin, motivo from ventas_tmp_cetelem))
  select jsonb_agg(jsonb_build_object('factura', factura, 'bastidor', b, 'inicio', inicio, 'fin', fin,
                                      'motivo', motivo, 'archivos', archivos))
    into v_cambiados
    from (select factura, b, inicio, fin, motivo, string_agg(distinct archivo, ', ') archivos
            from t group by 1, 2, 3, 4, 5 having count(distinct v) > 1 limit 50) c;
  if v_cambiados is not null then
    return jsonb_build_object('ok', false, 'guardado', false, 'cambiados', v_cambiados,
      'mensaje', 'Hay movimientos ya cargados que llegan con importes distintos. No se ha grabado nada: revisa el Excel.');
  end if;

  -- Nuevos = no están en la base; «primero» = primera aparición dentro de esta carga
  update ventas_tmp_cetelem t set nuevo = not exists (
    select 1 from public.ventas_cetelem_movimiento m
     where m.factura = t.factura and coalesce(m.bastidor, '') = coalesce(t.bastidor, '')
       and m.inicio = t.inicio and m.fin = t.fin and m.motivo = t.motivo)
   where true;   -- pg_safeupdate de Supabase exige WHERE (13/12/2026)
  update ventas_tmp_cetelem t set primero = t.n = (
    select min(n) from ventas_tmp_cetelem u
     where u.factura = t.factura and coalesce(u.bastidor, '') = coalesce(t.bastidor, '')
       and u.inicio = t.inicio and u.fin = t.fin and u.motivo = t.motivo)
   where true;

  select jsonb_agg(jsonb_build_object('nombre', archivo, 'filas', filas, 'nuevos', nuevos,
                                      'repetidos', filas - nuevos, 'intereses_nuevos', intereses_nuevos) order by archivo)
    into v_arch
    from (select archivo, count(*) filas, count(*) filter (where nuevo and primero) nuevos,
                 round(coalesce(sum(intereses) filter (where nuevo and primero), 0), 2) intereses_nuevos
            from ventas_tmp_cetelem group by archivo) s;

  v_res := jsonb_build_object(
    'ok', true, 'guardado', p_guardar, 'archivos', v_arch,
    'filas', (select count(*) from ventas_tmp_cetelem),
    'nuevos', (select count(*) from ventas_tmp_cetelem where nuevo and primero),
    'repetidos', (select count(*) from ventas_tmp_cetelem where not (nuevo and primero)),
    'intereses_nuevos', (select round(coalesce(sum(intereses), 0), 2) from ventas_tmp_cetelem where nuevo and primero),
    'vehiculos_nuevos', (select count(distinct (factura, bastidor)) from ventas_tmp_cetelem t where nuevo and primero
                           and not exists (select 1 from public.ventas_cetelem_movimiento m
                                            where m.factura = t.factura and coalesce(m.bastidor, '') = coalesce(t.bastidor, ''))),
    'sin_cruce', (select coalesce(jsonb_agg(distinct jsonb_build_object('factura', factura, 'bastidor', bastidor,
                                                                        'marca', marca, 'modelo', modelo)), '[]'::jsonb)
                    from ventas_tmp_cetelem t
                   where not exists (select 1 from public.ventas_bc_producto p
                                      where public.ventas_norm(p.bastidor) = public.ventas_norm(t.bastidor))));

  if p_guardar then
    for a in select r.nombre as archivo, r.filas, r.nuevos, r.repetidos, r.intereses_nuevos
               from jsonb_to_recordset(v_arch) as r(nombre text, filas int, nuevos int, repetidos int, intereses_nuevos numeric) loop
      insert into public.ventas_cetelem_archivo (nombre, filas, nuevos, repetidos, intereses_nuevos, cargado_por)
      values (a.archivo, a.filas, a.nuevos, a.repetidos, a.intereses_nuevos, coalesce(public.ventas_email(), 'sistema'))
      returning id into v_id;
      insert into public.ventas_cetelem_movimiento (archivo_id, fecha_financiacion, inicio, fin, factura, bastidor,
        matricula, marca, modelo, concepto, importe_inicial, capital_pendiente, dias, intereses, tipo_interes, abono,
        cliente, contrato, motivo, moneda, condicion, pedido, ci_code)
      select v_id, fecha_financiacion, inicio, fin, factura, bastidor, matricula, marca, modelo, concepto,
             importe_inicial, capital_pendiente, dias, intereses, tipo_interes, abono, cliente, contrato, motivo,
             moneda, condicion, pedido, ci_code
        from ventas_tmp_cetelem where archivo = a.archivo and nuevo and primero;
    end loop;
  end if;
  return v_res;
end $$;

-- Datos de cada vehículo concreto: copia de BC (o la foto si ya no está), entrada en stock, pagado, Cetelem,
-- factura de compra y entrada en HQ.
create or replace view public.ventas_vehiculo_datos with (security_invoker = true) as
with cet as (
  select bastidor_norm,
         round(sum(intereses), 2)                                       as intereses,
         min(inicio) filter (where intereses > 0)                       as primer_interes,
         max(fin) filter (where intereses > 0)                          as ultimo_interes,
         min(inicio) filter (where motivo ilike 'abono total%')         as fecha_abono_total,
         min(fecha_financiacion)                                        as fecha_financiacion
    from public.ventas_cetelem_movimiento
   where bastidor_norm is not null
   group by bastidor_norm)
select b.no,
       coalesce(p.marca, v.marca) as marca, coalesce(p.modelo, v.modelo) as modelo, coalesce(p.tipo, v.tipo) as tipo,
       coalesce(p.carroceria, v.carroceria) as carroceria, coalesce(p.distribucion, v.distribucion) as distribucion,
       coalesce(p.motor, v.motor) as motor, coalesce(p.chasis, v.chasis) as chasis, coalesce(p.bastidor, v.bastidor) as bastidor,
       coalesce(p.matricula, v.matricula) as matricula, coalesce(p.codigo_ac, v.codigo_ac) as codigo_ac,
       p.no is not null as en_bc, p.inventario, p.precio_venta, p.primera_vez,
       v.fecha_stock as fecha_stock_manual,
       -- Alquiler: la entrada es la puesta en alquiler de HQ (Jose 11/12 y 13/12/2026)
       coalesce(v.fecha_stock,
                case when lower(coalesce(p.tipo, v.tipo, '')) = 'alquiler' then hq.fecha_entrada end,
                fc.fecha, cet.fecha_financiacion, p.primera_vez) as fecha_stock,
       -- Ocasión: siempre pagado, porque entra a cambio de una venta nuestra (Jose 13/12/2026)
       lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion')
         or coalesce(v.pagado_manual, false) or cet.fecha_abono_total is not null as pagado,
       case when lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion') then 'ocasion'
            when coalesce(v.pagado_manual, false) then 'manual'
            when cet.fecha_abono_total is not null then 'cetelem' end as pagado_origen,
       coalesce(cet.fecha_abono_total, v.pagado_at::date) as fecha_pagado,
       v.nota,
       fc.no as factura_compra_no, fc.fecha as factura_compra_fecha, fc.vencimiento as factura_compra_vencimiento,
       fc.pendiente as factura_compra_pendiente,
       cet.bastidor_norm is not null as en_cetelem, cet.fecha_financiacion, cet.primer_interes, cet.ultimo_interes,
       cet.fecha_abono_total, coalesce(cet.intereses, 0) as intereses_cetelem,
       hq.codigo as hq_codigo, hq.estatus as hq_estatus, hq.fecha_entrada as hq_fecha_entrada,
       (hq.fecha_entrada + interval '23 months')::date as alquiler_optimo,
       (hq.fecha_entrada + interval '24 months')::date as alquiler_limite
  from (select no from public.ventas_producto union select vehiculo_bc_no from public.ventas_vehiculo) b
  left join public.ventas_producto p on p.no = b.no
  left join public.ventas_vehiculo v on v.vehiculo_bc_no = b.no
  left join lateral (
    select f.* from public.ventas_bc_factura_compra f
     where f.vehiculo_bc_no = b.no
        or (coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(f.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
     order by f.fecha desc nulls last limit 1) fc on true
  left join cet on cet.bastidor_norm = public.ventas_norm(coalesce(p.bastidor, v.bastidor))
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (coalesce(p.codigo_ac, v.codigo_ac) is not null and h.codigo = coalesce(p.codigo_ac, v.codigo_ac))
        or (coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(h.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
        or (coalesce(p.matricula, v.matricula) is not null
            and public.ventas_norm(h.matricula) = public.ventas_norm(coalesce(p.matricula, v.matricula)))
     limit 1) hq on true;

-- Stock a vender por prioridad (D-58 adaptado, Jose 11/12/2026). Solo a la venta y sin compromiso.
-- nivel/grupo: 1.1 ocasión pagado · 1.2 nuevo pagado · 2.1 alquiler con 23 meses o más · 2.2 nuevo generando
-- intereses en Cetelem · 3.1 nuevo aún sin coste · 3.2 alquiler con menos de 23 meses · vacío = sin nivel.
-- Orden: nivel, grupo, fecha_clave (la más antigua o la más próxima primero).
create or replace view public.ventas_stock_prioridad with (security_invoker = true) as
-- «materialized»: cada vista se calcula una sola vez. Sin esto, con el stock real (115 vehículos) Postgres recalculaba
-- ventas_vehiculo_datos entero por cada vehículo a la venta y la pantalla daba «statement timeout» (13/12/2026).
with vv as materialized (
  select no from public.ventas_vehiculo_venta where comprometido_en is null),
dd as materialized (
  select * from public.ventas_vehiculo_datos),
x as (
  select d.*, lower(coalesce(d.tipo, '')) as t
    from vv
    join dd d on d.no = vv.no),
n as (
  select x.*,
    case when t in ('ocasión','ocasion') and pagado then 1
         when t = 'nuevo' and pagado then 1
         when t = 'alquiler' and hq_fecha_entrada is not null and current_date >= alquiler_optimo then 2
         when t = 'nuevo' and primer_interes is not null and fecha_abono_total is null then 2
         when t = 'nuevo' and (factura_compra_vencimiento is not null or en_cetelem or fecha_stock_manual is not null) then 3   -- entrada a mano: Jose 13/12/2026
         when t = 'alquiler' and hq_fecha_entrada is not null then 3
         when t like 'gesti%' then 3 end as nivel,   -- Gestión de venta: 3.3, sin coste (Jose 13/12/2026)
    case when t in ('ocasión','ocasion') and pagado then 1
         when t = 'nuevo' and pagado then 2
         when t = 'alquiler' and hq_fecha_entrada is not null and current_date >= alquiler_optimo then 1
         when t = 'nuevo' and primer_interes is not null and fecha_abono_total is null then 2
         when t = 'nuevo' and (factura_compra_vencimiento is not null or en_cetelem or fecha_stock_manual is not null) then 1
         when t = 'alquiler' and hq_fecha_entrada is not null then 2
         when t like 'gesti%' then 3 end as grupo
    from x)
select n.*,
  case nivel * 10 + grupo
    when 11 then fecha_stock when 12 then fecha_stock
    when 21 then alquiler_optimo when 22 then coalesce(lp.fecha_limite_pago, primer_interes)
    when 31 then coalesce(factura_compra_vencimiento, fecha_stock_manual) when 32 then alquiler_optimo when 33 then fecha_stock end as fecha_clave,
  case nivel * 10 + grupo
    when 11 then 'Ocasión pagado' when 12 then 'Nuevo pagado'
    when 21 then case when current_date >= alquiler_limite then 'Alquiler: pasado de 2 años' else 'Alquiler: en su punto óptimo (23 meses)' end
    when 22 then 'Cetelem: generando intereses'
    when 31 then case when factura_compra_vencimiento is not null then 'Factura de compra sin vencer' when en_cetelem then 'Cetelem: aún sin intereses' else 'Nuevo: entrada en stock puesta a mano' end
    when 32 then 'Alquiler: menos de 23 meses'
    when 33 then 'Gestión de venta (sin coste)'
    else case when t like 'gesti%' then 'Gestión de venta' when t = 'nuevo' then 'Nuevo sin factura de compra ni Cetelem'
              when t in ('ocasión','ocasion') then 'Ocasión sin marcar como pagado'
              when t = 'alquiler' then 'Alquiler sin fecha de entrada en HQ' else 'Sin datos para clasificar' end end as motivo,
  (select count(*) from public.ventas_oportunidad_vehiculo ov
     join public.ventas_oportunidad o on o.id = ov.oportunidad_id
     join public.ventas_fase f on f.id = o.fase_id
    where ov.vehiculo_bc_no = n.no and ov.estado <> 'descartado' and not o.anulada and f.tipo in ('abierta','aplazada')) as oportunidades_abiertas,
  -- Cetelem (Jose 12/12/2026): el plazo de intereses acaba al año de la factura de compra (si no, de la financiación de
  -- Cetelem) y entonces hay que pagar. Cuenta atrás: días que quedan (negativo = pasado).
  lp.fecha_limite_pago,
  lp.fecha_limite_pago - current_date as dias_para_pagar
  from n
  cross join lateral (
    select case when n.t = 'nuevo' and n.en_cetelem and not n.pagado
                then (coalesce(n.factura_compra_fecha, n.fecha_financiacion) + interval '1 year')::date end as fecha_limite_pago) lp;

-- En qué oportunidades está cada vehículo concreto (aviso de cruce y bloqueo en color)
create or replace view public.ventas_vehiculo_uso with (security_invoker = true) as
select ov.vehiculo_bc_no, ov.oportunidad_id, ov.estado, ov.estado_at, ov.created_at as desde, o.numero, o.responsable_email,
       f.nombre as fase_nombre, f.tipo as fase_tipo, o.anulada,
       (o.vehiculo_bc_no = ov.vehiculo_bc_no and not o.anulada and (f.compromiso or f.tipo = 'ganada')) as lo_compromete
  from public.ventas_oportunidad_vehiculo ov
  join public.ventas_oportunidad o on o.id = ov.oportunidad_id
  join public.ventas_fase f on f.id = o.fase_id;

-- Vehículos comprometidos o vendidos, para analizar su proceso de venta
create or replace view public.ventas_vehiculo_vendido with (security_invoker = true) as
select d.no, d.marca, d.modelo, d.tipo, d.carroceria, d.distribucion, d.chasis, d.bastidor, d.matricula, d.codigo_ac,
       d.fecha_stock, d.intereses_cetelem, d.factura_compra_no, d.hq_fecha_entrada,
       o.id as oportunidad_id, o.numero, o.responsable_email, f.nombre as fase_nombre, f.tipo as fase_tipo,
       o.fecha_compromiso, o.importe_senal, o.importe_compromiso, o.factura_bc_no, o.fecha_real_factura, o.importe_final,
       coalesce(o.fecha_compromiso, o.fecha_real_factura) - d.fecha_stock as dias_en_stock,
       (select count(*) from public.ventas_oportunidad_vehiculo ov where ov.vehiculo_bc_no = d.no) as oportunidades_total,
       (select count(*) from public.ventas_oferta ofe where ofe.vehiculo_bc_no = d.no) as ofertas_total
  from public.ventas_oportunidad o
  join public.ventas_fase f on f.id = o.fase_id
  join (select * from public.ventas_vehiculo_datos offset 0) d on d.no = o.vehiculo_bc_no   -- offset 0: se calcula una vez (13/12/2026)
 where not o.anulada and (f.compromiso or f.tipo = 'ganada');

-- Seguridad: leen admin, comercial y gestores (también los intereses, Jose 11/12/2026).
-- Escriben: ventas_vehiculo y Cetelem, admin y gestores; interés de vehículos, quien puede editar la oportunidad.
alter table public.ventas_bc_factura_compra    enable row level security;
alter table public.ventas_vehiculo             enable row level security;
alter table public.ventas_vehiculo_historial   enable row level security;
alter table public.ventas_oportunidad_vehiculo enable row level security;
alter table public.ventas_cetelem_archivo      enable row level security;
alter table public.ventas_cetelem_movimiento   enable row level security;

do $$
declare r record;
begin
  for r in select * from (values
    ('ventas_bc_factura_compra', 'ventas_bc_factura_compra leer', 'select',
       'using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))'),
    ('ventas_vehiculo', 'ventas_vehiculo leer', 'select',
       'using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))'),
    ('ventas_vehiculo', 'ventas_vehiculo crear', 'insert',
       'with check ((select public.mi_rol()) in (''admin'') or (select public.ventas_es_gestor()))'),
    ('ventas_vehiculo', 'ventas_vehiculo editar', 'update',
       'using ((select public.mi_rol()) in (''admin'') or (select public.ventas_es_gestor())) with check ((select public.mi_rol()) in (''admin'') or (select public.ventas_es_gestor()))'),
    ('ventas_vehiculo_historial', 'ventas_vehiculo_historial leer', 'select',
       'using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))'),
    ('ventas_oportunidad_vehiculo', 'ventas_op_veh leer', 'select',
       'using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))'),
    ('ventas_oportunidad_vehiculo', 'ventas_op_veh crear', 'insert',
       'with check (((select public.mi_rol()) in (''admin'',''comercial'') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor()))'),
    ('ventas_oportunidad_vehiculo', 'ventas_op_veh editar', 'update',
       'using (((select public.mi_rol()) in (''admin'',''comercial'') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor())) with check (((select public.mi_rol()) in (''admin'',''comercial'') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor()))'),
    ('ventas_cetelem_archivo', 'ventas_cetelem_archivo leer', 'select',
       'using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))'),
    ('ventas_cetelem_archivo', 'ventas_cetelem_archivo crear', 'insert',
       'with check ((select public.mi_rol()) in (''admin'') or (select public.ventas_es_gestor()))'),
    ('ventas_cetelem_movimiento', 'ventas_cetelem_movimiento leer', 'select',
       'using ((select public.mi_rol()) in (''admin'',''comercial'') or (select public.ventas_es_gestor()))'),
    ('ventas_cetelem_movimiento', 'ventas_cetelem_movimiento crear', 'insert',
       'with check ((select public.mi_rol()) in (''admin'') or (select public.ventas_es_gestor()))')
  ) as t(tabla, nombre, accion, regla) loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = r.tabla and policyname = r.nombre) then
      execute format('create policy %I on public.%I for %s to authenticated %s', r.nombre, r.tabla, r.accion, r.regla);
    end if;
  end loop;
end $$;

revoke all on public.ventas_bc_factura_compra, public.ventas_vehiculo, public.ventas_vehiculo_historial,
              public.ventas_oportunidad_vehiculo, public.ventas_cetelem_archivo, public.ventas_cetelem_movimiento,
              public.ventas_vehiculo_datos, public.ventas_stock_prioridad, public.ventas_vehiculo_uso,
              public.ventas_vehiculo_vendido
  from anon;
revoke execute on function public.ventas_cetelem_cargar(jsonb, boolean), public.ventas_vehiculo_asegurar(text),
              public.ventas_norm(text)
  from anon;

-- Fin de la sección 13

-- ----------------------------------------------------------------------
-- 14. MODELOS DE INTERÉS Y CAMBIOS DE VEHÍCULO (Jose 12/12/2026)
-- * Modelos (ventas_modelo): los NUEVOS de BC entran solos (marca + modelo sin repetir). Alquiler y ocasión no
--   (son unidades concretas). Alta a mano para modelos que aún no están en stock (pedidos o sin pedir).
--   Los obsoletos o con errores se desactivan; los duplicados se fusionan con el bueno. Nunca se borran.
-- * Cambiar el vehículo ya comprometido exige motivo (queda en el historial).
-- * Quitar la elección del vehículo (antes de Compromiso): vuelve a «En estudio» o pasa a «Descartado».
-- Todo nuevo o nuestro (ventas_*). No escribe en BC, HQ ni bc_*.
-- ----------------------------------------------------------------------

-- Modelo del catálogo para una marca y un modelo de BC (sin acentos, mayúsculas ni signos). Si el que coincide está
-- fusionado, devuelve el bueno. Prefiere los activos.
create or replace function public.ventas_modelo_de(p_marca text, p_modelo text)
 returns bigint
 language sql
 stable
 security definer
 set search_path to 'public'
as $$
  select coalesce(m.fusionado_en, m.id)
    from public.ventas_modelo m join public.ventas_catalogo c on c.id = m.marca_id and c.lista = 'marca'
   where public.ventas_clave(c.nombre) = public.ventas_clave(p_marca)
     and public.ventas_clave(m.nombre) = public.ventas_clave(p_modelo)
     and public.ventas_clave(p_modelo) is not null
   order by (m.fusionado_en is null and m.activo) desc, m.activo desc, m.id
   limit 1
$$;

-- Añade al catálogo los modelos de los vehículos NUEVOS de la copia de BC que aún no están (ni activos ni
-- desactivados: un modelo desactivado o fusionado no vuelve a aparecer). La pantalla la llama al cargar.
-- Devuelve cuántos ha añadido y las marcas de BC que no están en la lista de marcas (no se crean solas).
create or replace function public.ventas_modelos_desde_bc()
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer := 0; m integer := 0; sin_marca jsonb;
begin
  if public.ventas_email() is not null
     and (select public.mi_rol()) is distinct from 'admin' and (select public.mi_rol()) is distinct from 'comercial'
     and not public.ventas_es_gestor() then
    raise exception 'Sin permiso';
  end if;
  -- Marcas nuevas de BC: se crean solas en la lista de marcas (Jose 13/12/2026). Una marca desactivada no se reactiva.
  insert into public.ventas_catalogo (lista, nombre, orden)
  select distinct on (public.ventas_clave(p.marca)) 'marca', trim(p.marca), 100
    from public.ventas_bc_producto p
   where lower(trim(coalesce(p.tipo, ''))) = 'nuevo' and public.ventas_clave(p.marca) is not null
     and not exists (select 1 from public.ventas_catalogo c
                      where c.lista = 'marca' and public.ventas_clave(c.nombre) = public.ventas_clave(p.marca))
   order by public.ventas_clave(p.marca), p.marca
  on conflict (lista, nombre) do nothing;
  get diagnostics m = row_count;
  insert into public.ventas_modelo (marca_id, nombre, orden, origen)
  select distinct on (c.id, public.ventas_clave(p.modelo)) c.id, trim(p.modelo), 100, 'bc'
    from public.ventas_bc_producto p
    join public.ventas_catalogo c on c.lista = 'marca' and public.ventas_clave(c.nombre) = public.ventas_clave(p.marca)
   where lower(trim(coalesce(p.tipo, ''))) = 'nuevo'
     and public.ventas_clave(p.modelo) is not null
     and not exists (select 1 from public.ventas_modelo m
                      where m.marca_id = c.id and public.ventas_clave(m.nombre) = public.ventas_clave(p.modelo))
   order by c.id, public.ventas_clave(p.modelo), p.modelo;
  get diagnostics n = row_count;
  select coalesce(jsonb_agg(distinct trim(p.marca)), '[]'::jsonb) into sin_marca
    from public.ventas_bc_producto p
   where lower(trim(coalesce(p.tipo, ''))) = 'nuevo' and public.ventas_clave(p.marca) is not null
     and not exists (select 1 from public.ventas_catalogo c
                      where c.lista = 'marca' and public.ventas_clave(c.nombre) = public.ventas_clave(p.marca));
  return jsonb_build_object('nuevos', n, 'marcas_nuevas', m, 'marcas_sin_catalogo', sin_marca);
end $$;

-- Fusiona un modelo duplicado o mal escrito con el bueno: los intereses de las oportunidades pasan al bueno
-- (queda en el historial de cada una) y el duplicado se desactiva apuntando al bueno. Solo admin y gestores.
create or replace function public.ventas_modelo_fusionar(p_de bigint, p_en bigint)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer := 0;
begin
  if (select public.mi_rol()) is distinct from 'admin' and not public.ventas_es_gestor() then
    raise exception 'Solo un administrador o un gestor del CRM puede fusionar modelos'; end if;
  if p_de is null or p_en is null or p_de = p_en then raise exception 'Elige dos modelos distintos'; end if;
  if not exists (select 1 from public.ventas_modelo where id = p_de) then raise exception 'El modelo % no existe', p_de; end if;
  if not exists (select 1 from public.ventas_modelo where id = p_en and activo and fusionado_en is null) then
    raise exception 'El modelo bueno debe estar activo'; end if;
  insert into public.ventas_oportunidad_modelo (oportunidad_id, modelo_id)
  select om.oportunidad_id, p_en from public.ventas_oportunidad_modelo om where om.modelo_id = p_de
  on conflict do nothing;
  delete from public.ventas_oportunidad_modelo where modelo_id = p_de;   -- solo nuestro interés: el historial lo registra
  get diagnostics n = row_count;
  update public.ventas_modelo set fusionado_en = p_en where fusionado_en = p_de;
  update public.ventas_modelo set activo = false, fusionado_en = p_en where id = p_de;
  return n;
end $$;

-- Cambia el vehículo de la oportunidad con motivo (obligatorio si ya estaba comprometido). Respeta los permisos de
-- edición (RLS) y todas las reglas de la oportunidad.
create or replace function public.ventas_cambiar_vehiculo(p_oportunidad uuid, p_vehiculo text, p_motivo text)
 returns void
 language plpgsql
 set search_path to 'public'
as $$
begin
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Indica el motivo del cambio de vehículo'; end if;
  perform set_config('ventas.motivo_vehiculo', trim(p_motivo), true);
  update public.ventas_oportunidad set vehiculo_bc_no = p_vehiculo where id = p_oportunidad;
  if not found then raise exception 'No tienes permiso para editar esta oportunidad'; end if;
  perform set_config('ventas.motivo_vehiculo', '', true);
end $$;

-- Quita la elección del vehículo (solo antes de Compromiso: en Compromiso, Facturada o Ganada se cambia, no se vacía).
-- p_estado: 'interes' (vuelve a «En estudio») o 'descartado'.
create or replace function public.ventas_quitar_eleccion(p_oportunidad uuid, p_estado text)
 returns void
 language plpgsql
 set search_path to 'public'
as $$
declare v_no text; v_mod bigint; v_derivado bigint;
begin
  if p_estado not in ('interes','descartado') then raise exception 'Estado no válido: interes o descartado'; end if;
  select o.vehiculo_bc_no, o.vehiculo_modelo_id into v_no, v_mod from public.ventas_oportunidad o where o.id = p_oportunidad;
  if v_no is null then raise exception 'La oportunidad no tiene vehículo elegido'; end if;
  if exists (select 1 from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
              where o.id = p_oportunidad and (f.compromiso or f.tipo = 'ganada')) then
    raise exception 'En Compromiso, Facturada o Ganada el vehículo no se puede quitar: elige otro (con motivo)'; end if;
  select public.ventas_modelo_de(p.marca, p.modelo) into v_derivado from public.ventas_producto p where p.no = v_no;
  update public.ventas_oportunidad
     set vehiculo_bc_no = null,
         vehiculo_modelo_id = case when vehiculo_modelo_id is not distinct from v_derivado then null else vehiculo_modelo_id end
   where id = p_oportunidad;
  if not found then raise exception 'No tienes permiso para editar esta oportunidad'; end if;
  if p_estado = 'descartado' then
    update public.ventas_oportunidad_vehiculo set estado = 'descartado'
     where oportunidad_id = p_oportunidad and vehiculo_bc_no = v_no;
  end if;
end $$;

revoke execute on function public.ventas_modelo_de(text, text), public.ventas_modelos_desde_bc(),
              public.ventas_modelo_fusionar(bigint, bigint), public.ventas_cambiar_vehiculo(uuid, text, text),
              public.ventas_quitar_eleccion(uuid, text)
  from anon, public;
grant execute on function public.ventas_modelo_de(text, text), public.ventas_modelos_desde_bc(),
              public.ventas_modelo_fusionar(bigint, bigint), public.ventas_cambiar_vehiculo(uuid, text, text),
              public.ventas_quitar_eleccion(uuid, text)
  to authenticated;

-- Fin de la sección 14

-- ----------------------------------------------------------------------
-- 15. VEHÍCULOS DADOS DE ALTA A MANO (Jose 13/12/2026)
-- Tabla ventas_vehiculo_manual (sección 12) y vista ventas_producto (BC + manuales, mismas columnas que la copia de
-- BC). Todo el CRM lee los vehículos de ventas_producto. Los dan de alta todos los roles del CRM; editan quien lo dio
-- de alta, admin y gestores; nunca se borran (baja con motivo). Si luego llega de BC el mismo vehículo (bastidor,
-- matrícula o código AC), aparece en ventas_vehiculo_manual_coincide y un admin o gestor lo pasa a BC.
-- ----------------------------------------------------------------------

create or replace function public.ventas_vehiculo_manual_antes()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare v_tipo text; v_otro text;
begin
  if tg_op = 'DELETE' then
    raise exception 'Los vehículos dados de alta a mano no se borran: dalo de baja con un motivo'; end if;
  new.marca := nullif(trim(new.marca), ''); new.modelo := nullif(trim(new.modelo), '');
  new.bastidor := nullif(upper(trim(new.bastidor)), ''); new.matricula := nullif(upper(trim(new.matricula)), '');
  new.codigo_ac := nullif(upper(trim(new.codigo_ac)), '');
  if new.marca is null or new.modelo is null then raise exception 'Faltan la marca o el modelo'; end if;
  if new.bastidor is null and new.matricula is null then raise exception 'Indica el bastidor o la matrícula'; end if;
  select c.nombre into v_tipo from public.ventas_catalogo c
   where c.lista = 'estado_vehiculo' and public.ventas_clave(c.nombre) = public.ventas_clave(new.tipo);
  if v_tipo is null then raise exception 'Tipo «%» no válido: Nuevo, Alquiler, Ocasión o Gestión de venta', new.tipo; end if;
  new.tipo := v_tipo;
  if public.ventas_clave(v_tipo) like 'GESTION%' and new.propietario_ficha_id is null then
    raise exception 'Gestión de venta: indica el propietario (ficha del CRM)'; end if;
  if tg_op = 'UPDATE' then
    new.no := old.no;
    -- «Sustituido por BC» solo lo pone ventas_vehiculo_pasar_a_bc
    if (new.sustituido_por is distinct from old.sustituido_por or new.sustituido_at is distinct from old.sustituido_at)
       and coalesce(current_setting('ventas.pasar_bc', true), '') <> '1' then
      raise exception 'Para pasar el vehículo a BC usa «Pasar a BC»'; end if;
  end if;
  -- Baja: motivo obligatorio; quién y cuándo
  if new.baja and (tg_op = 'INSERT' or not old.baja) then
    if coalesce(trim(new.baja_motivo), '') = '' then raise exception 'Para dar de baja el vehículo indica el motivo'; end if;
    new.baja_at := now(); new.baja_por := coalesce(public.ventas_email(), 'sistema');
  elsif not new.baja then
    new.baja_at := null; new.baja_por := null;
  end if;
  -- Duplicados: mismo bastidor o matrícula en BC, en HQ o en otro manual activo
  if not new.baja and new.sustituido_por is null
     and (tg_op = 'INSERT' or new.bastidor is distinct from old.bastidor or new.matricula is distinct from old.matricula
          or (old.baja and not new.baja)) then
    select 'BC ' || p.no || ' (' || coalesce(p.marca, '') || ' ' || coalesce(p.modelo, '') || ')' into v_otro
      from public.ventas_bc_producto p
     where (new.bastidor is not null and public.ventas_norm(p.bastidor) = public.ventas_norm(new.bastidor))
        or (new.matricula is not null and public.ventas_norm(p.matricula) = public.ventas_norm(new.matricula)) limit 1;
    if v_otro is null then
      select 'HQ ' || h.codigo || ' (' || coalesce(h.marca, '') || ' ' || coalesce(h.modelo, '') || ')' into v_otro
        from public.ventas_hq_vehiculo h
       where (new.bastidor is not null and public.ventas_norm(h.bastidor) = public.ventas_norm(new.bastidor))
          or (new.matricula is not null and public.ventas_norm(h.matricula) = public.ventas_norm(new.matricula)) limit 1;
    end if;
    if v_otro is null then
      select m.no || ' (' || m.marca || ' ' || m.modelo || ')' into v_otro
        from public.ventas_vehiculo_manual m
       where m.no <> coalesce(new.no, '') and not m.baja and m.sustituido_por is null
         and ((new.bastidor is not null and public.ventas_norm(m.bastidor) = public.ventas_norm(new.bastidor))
           or (new.matricula is not null and public.ventas_norm(m.matricula) = public.ventas_norm(new.matricula))) limit 1;
    end if;
    if v_otro is not null then
      raise exception 'Ese vehículo ya existe (mismo bastidor o matrícula): %', v_otro; end if;
  end if;
  return new;
end $$;

create or replace function public.ventas_vehiculo_manual_traza()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare e text := coalesce(public.ventas_email(), 'sistema'); o jsonb; n jsonb; c text;
begin
  if tg_op = 'INSERT' then
    insert into public.ventas_vehiculo_historial (vehiculo_bc_no, autor_email, campo, valor_nuevo)
    values (new.no, e, 'alta_manual', new.tipo || ' · ' || new.marca || ' ' || new.modelo);
    return null;
  end if;
  o := to_jsonb(old); n := to_jsonb(new);
  foreach c in array array['tipo','marca','modelo','carroceria','distribucion','chasis','bastidor','matricula','codigo_ac',
    'kilometros','fecha_matriculacion','ubicacion','precio_venta','temporada','fecha_entrada','propietario_ficha_id','nota',
    'baja','baja_motivo','sustituido_por'] loop
    if o -> c is distinct from n -> c then
      insert into public.ventas_vehiculo_historial (vehiculo_bc_no, autor_email, campo, valor_anterior, valor_nuevo)
      values (new.no, e, c, o ->> c, n ->> c);
    end if;
  end loop;
  return null;
end $$;

drop trigger if exists ventas_veh_manual_antes on public.ventas_vehiculo_manual;
create trigger ventas_veh_manual_antes before insert or update or delete on public.ventas_vehiculo_manual
  for each row execute function public.ventas_vehiculo_manual_antes();
drop trigger if exists ventas_veh_manual_sello on public.ventas_vehiculo_manual;
create trigger ventas_veh_manual_sello before insert or update on public.ventas_vehiculo_manual
  for each row execute function public.ventas_sello();
drop trigger if exists ventas_veh_manual_traza on public.ventas_vehiculo_manual;
create trigger ventas_veh_manual_traza after insert or update on public.ventas_vehiculo_manual
  for each row execute function public.ventas_vehiculo_manual_traza();

-- Manuales que ya han llegado de BC (mismo bastidor, matrícula o código AC): para «Pasar a BC»
create or replace view public.ventas_vehiculo_manual_coincide with (security_invoker = true) as
select m.no, m.tipo, m.marca, m.modelo, m.bastidor, m.matricula, m.codigo_ac,
       p.no as bc_no, p.marca as bc_marca, p.modelo as bc_modelo, p.tipo as bc_tipo, p.bastidor as bc_bastidor,
       p.matricula as bc_matricula,
       case when public.ventas_norm(p.bastidor) = public.ventas_norm(m.bastidor) then 'bastidor'
            when public.ventas_norm(p.matricula) = public.ventas_norm(m.matricula) then 'matrícula'
            else 'código AC' end as coincide_por
  from public.ventas_vehiculo_manual m
  join public.ventas_bc_producto p
    on (m.bastidor is not null and public.ventas_norm(p.bastidor) = public.ventas_norm(m.bastidor))
    or (m.matricula is not null and public.ventas_norm(p.matricula) = public.ventas_norm(m.matricula))
    or (m.codigo_ac is not null and public.ventas_norm(p.codigo_ac) = public.ventas_norm(m.codigo_ac))
 where not m.baja and m.sustituido_por is null;

-- Pasa un vehículo manual a su vehículo de BC: oportunidades (elegido, con motivo), intereses y ofertas pasan al de
-- BC; el manual queda «sustituido» (sale del stock) y descartado en las oportunidades, sin borrar nada. Solo admin y
-- gestores (Jose 13/12/2026).
create or replace function public.ventas_vehiculo_pasar_a_bc(p_manual text, p_bc text)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare m record; r record; n integer := 0;
begin
  if (select public.mi_rol()) is distinct from 'admin' and not public.ventas_es_gestor() then
    raise exception 'Solo un administrador o un gestor del CRM puede pasar un vehículo a BC'; end if;
  select * into m from public.ventas_vehiculo_manual where no = p_manual;
  if not found then raise exception 'El vehículo % no existe', p_manual; end if;
  if m.sustituido_por is not null then raise exception 'El vehículo % ya se pasó a BC %', p_manual, m.sustituido_por; end if;
  if not exists (select 1 from public.ventas_bc_producto where no = p_bc) then
    raise exception 'El vehículo % no está en la copia de BC', p_bc; end if;
  perform set_config('ventas.motivo_vehiculo', 'Alta manual ' || p_manual || ' pasada a BC ' || p_bc, true);
  perform set_config('ventas.pasar_bc', '1', true);
  -- 1. Oportunidades con el manual elegido: pasan al de BC (el manual queda descartado)
  for r in select id from public.ventas_oportunidad where vehiculo_bc_no = p_manual loop
    update public.ventas_oportunidad set vehiculo_bc_no = p_bc where id = r.id;
    n := n + 1;
  end loop;
  -- 2. Intereses: el de BC entra con el mismo estado; el manual queda descartado
  for r in select * from public.ventas_oportunidad_vehiculo where vehiculo_bc_no = p_manual and estado <> 'elegido' loop
    if not exists (select 1 from public.ventas_oportunidad_vehiculo x where x.oportunidad_id = r.oportunidad_id and x.vehiculo_bc_no = p_bc) then
      insert into public.ventas_oportunidad_vehiculo (oportunidad_id, vehiculo_bc_no, estado) values (r.oportunidad_id, p_bc, r.estado);
    end if;
    if r.estado <> 'descartado' then
      update public.ventas_oportunidad_vehiculo set estado = 'descartado'
       where oportunidad_id = r.oportunidad_id and vehiculo_bc_no = p_manual;
    end if;
    n := n + 1;
  end loop;
  -- 3. Ofertas
  update public.ventas_oferta set vehiculo_bc_no = p_bc where vehiculo_bc_no = p_manual;
  -- 4. Entrada en stock y nota del CRM, si el de BC no las tiene
  perform public.ventas_vehiculo_asegurar(p_bc);
  update public.ventas_vehiculo b
     set fecha_stock = coalesce(b.fecha_stock, (select v.fecha_stock from public.ventas_vehiculo v where v.vehiculo_bc_no = p_manual), m.fecha_entrada),
         nota = coalesce(b.nota, (select v.nota from public.ventas_vehiculo v where v.vehiculo_bc_no = p_manual), m.nota)
   where b.vehiculo_bc_no = p_bc;
  -- 5. El manual queda sustituido (sale del stock)
  update public.ventas_vehiculo_manual
     set sustituido_por = p_bc, sustituido_at = now(), sustituido_quien = coalesce(public.ventas_email(), 'sistema')
   where no = p_manual;
  perform set_config('ventas.pasar_bc', '', true);
  perform set_config('ventas.motivo_vehiculo', '', true);
  return n;
end $$;

alter table public.ventas_vehiculo_manual enable row level security;
drop policy if exists "ventas_vehiculo_manual leer" on public.ventas_vehiculo_manual;
create policy "ventas_vehiculo_manual leer" on public.ventas_vehiculo_manual for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_vehiculo_manual crear" on public.ventas_vehiculo_manual;
create policy "ventas_vehiculo_manual crear" on public.ventas_vehiculo_manual for insert to authenticated
  with check ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_vehiculo_manual editar" on public.ventas_vehiculo_manual;
create policy "ventas_vehiculo_manual editar" on public.ventas_vehiculo_manual for update to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor())
         or ((select public.mi_rol()) = 'comercial' and created_by = (select public.ventas_email())))
  with check ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor())
         or ((select public.mi_rol()) = 'comercial' and created_by = (select public.ventas_email())));
-- Sin policy de borrado: no se borran

revoke all on public.ventas_vehiculo_manual, public.ventas_producto, public.ventas_vehiculo_manual_coincide from anon;
revoke all on sequence public.ventas_vehiculo_manual_seq from anon;
grant usage on sequence public.ventas_vehiculo_manual_seq to authenticated;
revoke execute on function public.ventas_vehiculo_pasar_a_bc(text, text) from anon, public;
grant execute on function public.ventas_vehiculo_pasar_a_bc(text, text) to authenticated;

-- Fin de la sección 15

-- Fin del bloque 1 y del bloque 2 (stock)

-- ----------------------------------------------------------------------
-- 16. RESPONSABLES POSIBLES (Jose 14/12/2026)
-- Lista de personas que pueden ser responsables de una oportunidad: rol
-- admin o comercial en perfiles, y gestores activos del CRM (jefe de
-- ventas y gerente). Solo LEE perfiles (no lo modifica): los comerciales
-- no pueden leer perfiles directamente, por eso es SECURITY DEFINER y
-- devuelve solo email y nombre.
-- El responsable que se elige debe estar en esa lista (trigger aparte, que
-- solo se comprueba al dar de alta o al cambiar de responsable).
-- ----------------------------------------------------------------------

create or replace function public.ventas_responsables()
 returns table (email text, nombre text)
 language sql
 stable
 security definer
 set search_path to 'public'
as $$
  select x.email, max(x.nombre) as nombre
    from (
      select p.email, p.nombre from public.perfiles p
       where p.rol in ('admin','comercial')
      union all
      select g.email, g.nombre from public.ventas_gestor g where g.activo
    ) x
   where (select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor())
   group by x.email
   order by 1
$$;

create or replace function public.ventas_oportunidad_resp_valida()
 returns trigger
 language plpgsql
 set search_path to 'public'
as $$
begin
  if new.responsable_email is not null
     and (tg_op = 'INSERT' or old.responsable_email is distinct from new.responsable_email)
     and not exists (select 1 from public.ventas_responsables() r where r.email = new.responsable_email) then
    raise exception 'El responsable % no es un usuario del CRM de ventas (comercial, jefe de ventas, gerente o admin)', new.responsable_email;
  end if;
  -- Un comercial solo da de alta oportunidades a su nombre (Jose 14/12/2026). Admin y gestores, a nombre de cualquiera.
  if tg_op = 'INSERT' and new.responsable_email is distinct from public.ventas_email()
     and (select public.mi_rol()) is distinct from 'admin' and not public.ventas_es_gestor() then
    raise exception 'Solo puedes dar de alta oportunidades a tu nombre; para asignarla a otro comercial, pide al jefe de ventas que la reasigne';
  end if;
  return new;
end $$;

-- Se ejecuta después de ventas_oportunidad_reglas (orden alfabético), que ya pasa el email a minúsculas.
drop trigger if exists ventas_oportunidad_resp_valida on public.ventas_oportunidad;
create trigger ventas_oportunidad_resp_valida before insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_resp_valida();

revoke execute on function public.ventas_responsables(), public.ventas_oportunidad_resp_valida() from anon, public;
grant execute on function public.ventas_responsables() to authenticated;

-- ----------------------------------------------------------------------
-- 17. OBJETIVOS: QUIÉN LOS FIJA, HISTORIAL Y GUARDADO (Jose 14/12/2026)
-- El gerente se distingue del jefe de ventas en que fija los objetivos.
-- Pueden crearlos y cambiarlos: admin y los gestores con cargo «gerente» o
-- «responsable_crm» (Jose). El jefe de ventas y los comerciales solo los ven.
-- Cada cambio de unidades queda en ventas_objetivo_historial.
-- Pantalla «Objetivos» del CRM: edición en la tabla y carga desde Excel;
-- las dos guardan con ventas_objetivos_guardar().
-- ----------------------------------------------------------------------

-- ¿El usuario conectado puede fijar objetivos?
create or replace function public.ventas_fija_objetivos()
 returns boolean
 language sql
 stable
 security definer
 set search_path to 'public'
as $$
  select auth.uid() is not null and (
    coalesce((select public.mi_rol()) = 'admin', false)
    or exists (select 1 from public.ventas_gestor g
                where g.activo and g.cargo in ('gerente','responsable_crm')
                  and g.email = lower(auth.jwt() ->> 'email')))
$$;

create policy "ventas_objetivo fija crear" on public.ventas_objetivo for insert to authenticated
  with check ((select public.ventas_fija_objetivos()));
create policy "ventas_objetivo fija editar" on public.ventas_objetivo for update to authenticated
  using ((select public.ventas_fija_objetivos())) with check ((select public.ventas_fija_objetivos()));

-- Historial de cambios de los objetivos (solo lo escribe el trigger)
create table if not exists public.ventas_objetivo_historial (
  id bigint generated by default as identity not null,
  objetivo_id bigint not null,
  mes date not null,
  tipo_vehiculo_id bigint not null,
  centro_id bigint,
  responsable_email text,
  valor_anterior integer,                    -- vacío = alta
  valor_nuevo integer not null,
  autor_email text,
  fecha timestamptz default now() not null,
  constraint ventas_objetivo_historial_pkey primary key (id),
  constraint ventas_objetivo_historial_obj_fkey foreign key (objetivo_id) references public.ventas_objetivo(id)
);
create index if not exists ventas_objetivo_historial_obj_idx on public.ventas_objetivo_historial (objetivo_id, fecha);
alter table public.ventas_objetivo_historial enable row level security;
create policy "ventas_objetivo_historial leer" on public.ventas_objetivo_historial for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
create policy "ventas_objetivo_historial gestor leer" on public.ventas_objetivo_historial for select to authenticated
  using ((select public.ventas_es_gestor()));

create or replace function public.ventas_objetivo_traza()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
begin
  if tg_op = 'INSERT' or old.unidades is distinct from new.unidades then
    insert into public.ventas_objetivo_historial
      (objetivo_id, mes, tipo_vehiculo_id, centro_id, responsable_email, valor_anterior, valor_nuevo, autor_email)
    values (new.id, new.mes, new.tipo_vehiculo_id, new.centro_id, new.responsable_email,
            case when tg_op = 'UPDATE' then old.unidades end, new.unidades, public.ventas_email());
  end if;
  return null;
end $$;
drop trigger if exists ventas_objetivo_traza on public.ventas_objetivo;
create trigger ventas_objetivo_traza after insert or update on public.ventas_objetivo
  for each row execute function public.ventas_objetivo_traza();

-- Guarda varias casillas de una vez (pantalla y Excel). Respeta las policies (no es SECURITY DEFINER).
-- p_filas: [{ "mes": "2026-09-01", "tipo_vehiculo_id": 12, "unidades": 3 }, ...]
-- Por ahora, objetivos de toda la empresa (centro y comercial vacíos; preparado, pendiente de decisión).
-- Devuelve cuántas casillas han cambiado.
create or replace function public.ventas_objetivos_guardar(p_filas jsonb)
 returns integer
 language plpgsql
 set search_path to 'public'
as $$
declare
  x jsonb; v_mes date; v_tipo bigint; v_uni integer; n integer := 0; k integer;
begin
  if not public.ventas_fija_objetivos() then
    raise exception 'Solo el gerente, el responsable del CRM o un administrador pueden fijar objetivos'; end if;
  if jsonb_typeof(p_filas) is distinct from 'array' then raise exception 'Formato no válido'; end if;
  for x in select * from jsonb_array_elements(p_filas) loop
    v_mes := (x ->> 'mes')::date;
    v_tipo := (x ->> 'tipo_vehiculo_id')::bigint;
    if v_mes is null or v_tipo is null or extract(day from v_mes) <> 1 then
      raise exception 'Fila no válida: %', x; end if;
    if (x ->> 'unidades') !~ '^\s*\d+\s*$' then
      raise exception 'Unidades no válidas en % (número entero, 0 o más): %', to_char(v_mes, 'YYYY-MM'), x ->> 'unidades'; end if;
    v_uni := (x ->> 'unidades')::integer;
    if not public.ventas_catalogo_es(v_tipo, 'estado_vehiculo') then
      raise exception 'El tipo % no es de la lista de tipos de vehículo', v_tipo; end if;
    insert into public.ventas_objetivo (mes, tipo_vehiculo_id, centro_id, responsable_email, unidades)
    values (v_mes, v_tipo, null, null, v_uni)
    on conflict on constraint ventas_objetivo_unico
      do update set unidades = excluded.unidades
      where public.ventas_objetivo.unidades is distinct from excluded.unidades;
    get diagnostics k = row_count; n := n + k;
  end loop;
  return n;
end $$;

revoke all on public.ventas_objetivo_historial from anon;
revoke execute on function public.ventas_fija_objetivos(), public.ventas_objetivo_traza(),
  public.ventas_objetivos_guardar(jsonb) from anon, public;
grant execute on function public.ventas_fija_objetivos(), public.ventas_objetivos_guardar(jsonb) to authenticated;


-- ----------------------------------------------------------------------
-- 18. COPIA DE VEHÍCULOS DESDE BC CON LA APP DE SOLO LECTURA DE JOSE (14/12/2026)
-- Edge Function supabase/functions/ventas-bc-sync (empresas Producción y Costa Blanca). Detalle: sql/ventas_sandbox_31_sync_vehiculos_bc.sql
-- ----------------------------------------------------------------------
-- 1. COLUMNAS NUEVAS
alter table public.ventas_bc_producto add column if not exists grupo_contable text;              -- «Grupo contable prod. gen.» tal cual
alter table public.ventas_bc_producto add column if not exists precio_oferta numeric(12,2);      -- «Precio_oferta» de BC
alter table public.ventas_bc_producto add column if not exists coste_unitario numeric(12,2);     -- «Unit_Cost»
alter table public.ventas_bc_producto add column if not exists ultimo_coste_directo numeric(12,2); -- «Last_Direct_Cost»
alter table public.ventas_bc_producto add column if not exists cant_pedido_venta numeric(12,2);  -- > 0 = unidad comprometida
alter table public.ventas_bc_producto add column if not exists cant_pedido_compra numeric(12,2);
alter table public.ventas_bc_producto add column if not exists con_salida boolean default false not null; -- vendida o consumida
alter table public.ventas_bc_producto add column if not exists visto_sync_at timestamptz;        -- última vez que llegó de BC
alter table public.ventas_bc_producto add column if not exists empresa text;                     -- empresa de BC donde está la unidad

-- ventas_producto (BC + altas manuales) se rehace con las columnas nuevas al final (los manuales las llevan vacías)
do $$
declare c record; lista text := ''; expr text;
  mapa jsonb := jsonb_build_object(
    'no', 'm.no', 'descripcion', '''Alta manual''', 'marca', 'm.marca', 'modelo', 'm.modelo', 'tipo', 'm.tipo',
    'carroceria', 'm.carroceria', 'distribucion', 'm.distribucion', 'chasis', 'm.chasis', 'temporada', 'm.temporada',
    'kilometros', 'm.kilometros', 'fecha_matriculacion', 'm.fecha_matriculacion', 'ubicacion', 'm.ubicacion',
    'bastidor', 'm.bastidor', 'matricula', 'm.matricula', 'codigo_ac', 'm.codigo_ac', 'inventario', '1',
    'precio_venta', 'm.precio_venta', 'bloqueado', '(m.baja or m.sustituido_por is not null)',
    'primera_vez', 'm.fecha_entrada', 'sincronizado_at', 'm.updated_at', 'con_salida', 'false');
begin
  for c in select a.attname, format_type(a.atttypid, a.atttypmod) as tipo
             from pg_attribute a where a.attrelid = 'public.ventas_bc_producto'::regclass and a.attnum > 0 and not a.attisdropped
            order by a.attnum loop
    expr := coalesce(mapa ->> c.attname, 'null');
    lista := lista || case when lista = '' then '' else ', ' end || format('(%s)::%s as %I', expr, c.tipo, c.attname);
  end loop;
  execute 'create or replace view public.ventas_producto with (security_invoker = true) as '
       || 'select p.* from public.ventas_bc_producto p union all select ' || lista || ' from public.ventas_vehiculo_manual m';
end $$;

-- 2. VEHÍCULOS A LA VENTA (regla nueva). Se rehace con las mismas columnas que ya tiene, en el mismo orden, y las
-- nuevas al final (así no hay que borrar las vistas que dependen de ella).
do $$
declare c record; lista text := ''; extra text := '';
  especiales jsonb := jsonb_build_object(
    'hq_codigo', 'hq.codigo', 'hq_estatus', 'hq.estatus', 'hq_fecha_entrada', 'hq.fecha_entrada',
    'comprometido_en', '(select o.numero from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id'
      || ' where o.vehiculo_bc_no = p.no and not o.anulada and (f.compromiso or f.tipo = ''ganada'') limit 1)');
begin
  for c in select a.attname from pg_attribute a
            where a.attrelid = 'public.ventas_vehiculo_venta'::regclass and a.attnum > 0 and not a.attisdropped
            order by a.attnum loop
    lista := lista || case when lista = '' then '' else ', ' end
          || coalesce(especiales ->> c.attname, 'p.' || quote_ident(c.attname)) || ' as ' || quote_ident(c.attname);
  end loop;
  for c in select a.attname from pg_attribute a
            where a.attrelid = 'public.ventas_producto'::regclass and a.attnum > 0 and not a.attisdropped
              and a.attname not in (select b.attname from pg_attribute b
                                     where b.attrelid = 'public.ventas_vehiculo_venta'::regclass and b.attnum > 0)
            order by a.attnum loop
    extra := extra || ', p.' || quote_ident(c.attname);
  end loop;
  execute 'create or replace view public.ventas_vehiculo_venta with (security_invoker = true) as select ' || lista || extra || $v$
  from public.ventas_producto p
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (p.codigo_ac is not null and h.codigo = p.codigo_ac)
        or (p.bastidor is not null and h.bastidor = p.bastidor)
        or (p.matricula is not null and h.matricula = p.matricula)
     limit 1) hq on true
 where not p.bloqueado
   and (case when p.no like 'MAN-%' then true   -- alta manual: a la venta mientras no esté de baja (Jose 13/12/2026)
             when lower(coalesce(p.tipo, '')) = 'alquiler'
             then hq.codigo is not null and lower(coalesce(hq.estatus, '')) <> 'vendida' and hq.fuera_flota_desde is null
             -- Nuevo y ocasión (Jose 14/12/2026): sin salida, sin pedido de venta, y en stock o con temporada
             else not p.con_salida and coalesce(p.cant_pedido_venta, 0) <= 0
                  and (coalesce(p.inventario, 0) >= 1 or nullif(trim(p.temporada), '') is not null) end)$v$;
end $$;

-- 3. PARA REVISAR EN BC: nuevos sin inventario, sin salida ni pedido de venta y sin temporada
create or replace view public.ventas_vehiculo_revisar with (security_invoker = true) as
select p.no, p.descripcion, p.marca, p.modelo, p.tipo, p.grupo_contable, p.inventario, p.cant_pedido_compra,
       p.precio_venta, p.modificado_bc, p.primera_vez,
       'Sin temporada en BC: rellénala en BC o bloquea el producto' as motivo, p.empresa
  from public.ventas_bc_producto p
 where not p.bloqueado and lower(coalesce(p.tipo, '')) = 'nuevo'
   and not p.con_salida and coalesce(p.cant_pedido_venta, 0) <= 0
   and coalesce(p.inventario, 0) < 1 and nullif(trim(p.temporada), '') is null;
revoke all on public.ventas_vehiculo_revisar from anon;
grant select on public.ventas_vehiculo_revisar to authenticated;

-- 4. ESTADO DE LAS SINCRONIZACIONES
create table if not exists public.ventas_sync_estado (
  clave text not null,                  -- p. ej. 'bc_productos'
  ultimo_ok timestamptz,
  ultimo_intento timestamptz,
  ultimo_error text,
  detalle jsonb,
  constraint ventas_sync_estado_pkey primary key (clave)
);
alter table public.ventas_sync_estado enable row level security;
revoke all on public.ventas_sync_estado from anon;
drop policy if exists "ventas_sync_estado leer" on public.ventas_sync_estado;
create policy "ventas_sync_estado leer" on public.ventas_sync_estado for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- 5. CARGA DESDE LA EDGE FUNCTION ventas-bc-sync. p_filas: lista de autocaravanas tal como llegan de la página
-- Ficha_producto de BC (nombres de BC) + «Con_salida» calculado por la función. Solo la ejecuta service_role.
create or replace function public.ventas_bc_sync_productos(p_filas jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer; nb integer; r jsonb; ahora timestamptz := now();
begin
  if jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then
    raise exception 'La sincronización no ha traído vehículos: no se cambia nada';
  end if;
  with x as (
    select trim(e ->> 'No') as no,
           nullif(trim(e ->> 'Description'), '') as descripcion,
           nullif(trim(e ->> 'Marca'), '') as marca,
           nullif(trim(e ->> 'Modelo'), '') as modelo,
           case upper(trim(e ->> 'Gen_Prod_Posting_Group')) when 'AC NUEVAS' then 'Nuevo' when 'AC ALQUILER' then 'Alquiler'
                when 'AC OCASION' then 'Ocasión' when 'AC OCASIÓN' then 'Ocasión' end as tipo,
           nullif(trim(e ->> 'Gen_Prod_Posting_Group'), '') as grupo_contable,
           nullif(trim(e ->> 'Tipo'), '') as carroceria,
           nullif(trim(e ->> 'Distribucion'), '') as distribucion,
           nullif(trim(e ->> 'Chasis'), '') as chasis,
           nullif(trim(e ->> 'DestinoPrevisto'), '') as destino_previsto,
           nullif(trim(e ->> 'Financiacion'), '') as financiacion,
           nullif(trim(e ->> 'Temporada'), '') as temporada,
           (e ->> 'Kilometros')::numeric as kilometros,
           nullif(nullif(e ->> 'Primera_matriculacion', ''), '0001-01-01')::date as fecha_matriculacion,   -- BC: 0001-01-01 = vacía
           nullif(trim(e ->> 'Ubicacion_Actual'), '') as ubicacion,
           nullif(trim(e ->> 'Url_HQ'), '') as url_hq,
           nullif(trim(e ->> 'No_Bastidor'), '') as bastidor,
           nullif(trim(e ->> 'Matricula'), '') as matricula,
           (e ->> 'Inventory')::numeric as inventario,
           (e ->> 'Unit_Price')::numeric as precio_venta,
           (e ->> 'Precio_oferta')::numeric as precio_oferta,
           (e ->> 'Unit_Cost')::numeric as coste_unitario,
           (e ->> 'Last_Direct_Cost')::numeric as ultimo_coste_directo,
           (e ->> 'Qty_on_Sales_Order')::numeric as cant_pedido_venta,
           (e ->> 'Qty_on_Purch_Order')::numeric as cant_pedido_compra,
           coalesce((e ->> 'Con_salida')::boolean, false) as con_salida,
           (coalesce(e ->> 'Blocked', 'false') = 'true' or coalesce(e ->> 'Sales_Blocked', 'false') = 'true') as bloqueado,
           nullif(nullif(e ->> 'Last_Date_Modified', ''), '0001-01-01')::date::timestamptz as modificado_bc,
           nullif(trim(e ->> 'Empresa'), '') as empresa
      from jsonb_array_elements(p_filas) e
     where coalesce(trim(e ->> 'No'), '') <> ''
  )
  insert into public.ventas_bc_producto as p (no, descripcion, marca, modelo, tipo, grupo_contable, carroceria, distribucion,
         chasis, destino_previsto, financiacion, temporada, kilometros, fecha_matriculacion, ubicacion, url_hq, bastidor,
         matricula, codigo_ac, inventario, precio_venta, precio_oferta, coste_unitario, ultimo_coste_directo,
         cant_pedido_venta, cant_pedido_compra, con_salida, bloqueado, modificado_bc, empresa, sincronizado_at, visto_sync_at)
  select no, descripcion, marca, modelo, tipo, grupo_contable, carroceria, distribucion, chasis, destino_previsto,
         financiacion, temporada, kilometros, fecha_matriculacion, ubicacion, url_hq, bastidor, matricula,
         case when no ~ '^(AC|CB)-' then no end,          -- CB- = alquiler de Costa Blanca (centro Alicante)
         inventario, precio_venta, precio_oferta, coste_unitario, ultimo_coste_directo, cant_pedido_venta,
         cant_pedido_compra, con_salida, bloqueado, modificado_bc, empresa, ahora, ahora
    from x
  on conflict (no) do update set
         descripcion = excluded.descripcion, marca = excluded.marca, modelo = excluded.modelo, tipo = excluded.tipo,
         grupo_contable = excluded.grupo_contable, carroceria = excluded.carroceria, distribucion = excluded.distribucion,
         chasis = excluded.chasis, destino_previsto = excluded.destino_previsto, financiacion = excluded.financiacion,
         temporada = excluded.temporada, kilometros = excluded.kilometros, fecha_matriculacion = excluded.fecha_matriculacion,
         ubicacion = excluded.ubicacion, url_hq = excluded.url_hq, bastidor = excluded.bastidor,
         matricula = excluded.matricula, codigo_ac = excluded.codigo_ac, inventario = excluded.inventario,
         precio_venta = excluded.precio_venta, precio_oferta = excluded.precio_oferta,
         coste_unitario = excluded.coste_unitario, ultimo_coste_directo = excluded.ultimo_coste_directo,
         cant_pedido_venta = excluded.cant_pedido_venta, cant_pedido_compra = excluded.cant_pedido_compra,
         con_salida = excluded.con_salida, bloqueado = excluded.bloqueado, modificado_bc = excluded.modificado_bc,
         empresa = excluded.empresa,
         sincronizado_at = ahora, visto_sync_at = ahora;   -- primera_vez no se toca
  get diagnostics n = row_count;
  -- Los que ya no llegan de BC (borrados o sin la marca «Caravana»): no se borran, se bloquean
  update public.ventas_bc_producto set bloqueado = true, sincronizado_at = ahora
   where not bloqueado and visto_sync_at is distinct from ahora;
  get diagnostics nb = row_count;
  r := public.ventas_modelos_desde_bc();
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_productos', ahora, ahora, null, jsonb_build_object('vehiculos', n, 'bloqueados_por_no_llegar', nb, 'modelos', r))
  on conflict (clave) do update set ultimo_ok = ahora, ultimo_intento = ahora, ultimo_error = null, detalle = excluded.detalle;
  return jsonb_build_object('vehiculos', n, 'bloqueados_por_no_llegar', nb, 'modelos', r);
end $$;

-- Si la Edge Function falla, deja constancia del error (sin tocar los vehículos)
create or replace function public.ventas_sync_error(p_clave text, p_error text)
 returns void
 language sql
 security definer
 set search_path to 'public'
as $$
  insert into public.ventas_sync_estado as s (clave, ultimo_intento, ultimo_error)
  values (p_clave, now(), left(p_error, 2000))
  on conflict (clave) do update set ultimo_intento = now(), ultimo_error = excluded.ultimo_error $$;

revoke all on function public.ventas_bc_sync_productos(jsonb), public.ventas_sync_error(text, text) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_productos(jsonb), public.ventas_sync_error(text, text) to service_role;


-- ----------------------------------------------------------------------
-- 19. FACTURAS DE COMPRA DESDE BC (14/12/2026). Detalle: sql/ventas_sandbox_32_sync_compras_bc.sql
-- ----------------------------------------------------------------------
-- 1. COLUMNAS NUEVAS
alter table public.ventas_bc_factura_compra add column if not exists empresa text;
alter table public.ventas_bc_factura_compra add column if not exists factura_no text;          -- nº de factura de compra en BC
alter table public.ventas_bc_factura_compra add column if not exists interempresa boolean default false not null;

-- 2. DATOS DE CADA VEHÍCULO
create or replace view public.ventas_vehiculo_datos with (security_invoker = true) as
with cet as (
  select bastidor_norm,
         round(sum(intereses), 2)                                       as intereses,
         min(inicio) filter (where intereses > 0)                       as primer_interes,
         max(fin) filter (where intereses > 0)                          as ultimo_interes,
         min(inicio) filter (where motivo ilike 'abono total%')         as fecha_abono_total,
         min(fecha_financiacion)                                        as fecha_financiacion
    from public.ventas_cetelem_movimiento
   where bastidor_norm is not null
   group by bastidor_norm)
select b.no,
       coalesce(p.marca, v.marca) as marca, coalesce(p.modelo, v.modelo) as modelo, coalesce(p.tipo, v.tipo) as tipo,
       coalesce(p.carroceria, v.carroceria) as carroceria, coalesce(p.distribucion, v.distribucion) as distribucion,
       coalesce(p.motor, v.motor) as motor, coalesce(p.chasis, v.chasis) as chasis, coalesce(p.bastidor, v.bastidor) as bastidor,
       coalesce(p.matricula, v.matricula) as matricula, coalesce(p.codigo_ac, v.codigo_ac) as codigo_ac,
       p.no is not null as en_bc, p.inventario, p.precio_venta, p.primera_vez,
       v.fecha_stock as fecha_stock_manual,
       -- Alquiler: la entrada es la puesta en alquiler de HQ (Jose 11/12 y 13/12/2026)
       coalesce(v.fecha_stock,
                case when lower(coalesce(p.tipo, v.tipo, '')) = 'alquiler' then hq.fecha_entrada end,
                fc.fecha, cet.fecha_financiacion, p.primera_vez) as fecha_stock,
       -- Ocasión: siempre pagado, porque entra a cambio de una venta nuestra (Jose 13/12/2026)
       lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion')
         or coalesce(v.pagado_manual, false) or cet.fecha_abono_total is not null as pagado,
       case when lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion') then 'ocasion'
            when coalesce(v.pagado_manual, false) then 'manual'
            when cet.fecha_abono_total is not null then 'cetelem' end as pagado_origen,
       coalesce(cet.fecha_abono_total, v.pagado_at::date) as fecha_pagado,
       v.nota,
       coalesce(fc.factura_no, fc.no) as factura_compra_no, fc.fecha as factura_compra_fecha, fc.vencimiento as factura_compra_vencimiento,
       fc.pendiente as factura_compra_pendiente,
       cet.bastidor_norm is not null as en_cetelem, cet.fecha_financiacion, cet.primer_interes, cet.ultimo_interes,
       cet.fecha_abono_total, coalesce(cet.intereses, 0) as intereses_cetelem,
       hq.codigo as hq_codigo, hq.estatus as hq_estatus, hq.fecha_entrada as hq_fecha_entrada,
       (hq.fecha_entrada + interval '23 months')::date as alquiler_optimo,
       (hq.fecha_entrada + interval '24 months')::date as alquiler_limite
  from (select no from public.ventas_producto union select vehiculo_bc_no from public.ventas_vehiculo) b
  left join public.ventas_producto p on p.no = b.no
  left join public.ventas_vehiculo v on v.vehiculo_bc_no = b.no
  left join lateral (
    select f.* from public.ventas_bc_factura_compra f
     where f.vehiculo_bc_no = b.no
        or (coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(f.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
     order by f.interempresa, f.fecha desc nulls last limit 1) fc on true   -- primero la del fabricante, no la interna entre empresas
  left join cet on cet.bastidor_norm = public.ventas_norm(coalesce(p.bastidor, v.bastidor))
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (coalesce(p.codigo_ac, v.codigo_ac) is not null and h.codigo = coalesce(p.codigo_ac, v.codigo_ac))
        or (coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(h.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
        or (coalesce(p.matricula, v.matricula) is not null
            and public.ventas_norm(h.matricula) = public.ventas_norm(coalesce(p.matricula, v.matricula)))
     limit 1) hq on true;

-- 3. CARGA DESDE LA EDGE FUNCTION. p_filas: una fila por línea de autocaravana de una factura de compra registrada:
-- Empresa, number, postingDate, dueDate, vendorInvoiceNumber, vendorNumber, vendorName, Interempresa,
-- lineObjectNumber, amountExcludingTax, amountIncludingTax (de la línea del vehículo).
create or replace function public.ventas_bc_sync_compras(p_filas jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer;
begin
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Formato incorrecto'; end if;
  with x as (
    select e ->> 'Empresa' as empresa, e ->> 'number' as factura_no, e ->> 'lineObjectNumber' as vehiculo_bc_no,
           nullif(trim(e ->> 'vendorNumber'), '') as proveedor_no, nullif(trim(e ->> 'vendorName'), '') as proveedor_nombre,
           nullif(trim(e ->> 'vendorInvoiceNumber'), '') as documento_externo,
           nullif(nullif(e ->> 'postingDate', ''), '0001-01-01')::date as fecha,
           nullif(nullif(e ->> 'dueDate', ''), '0001-01-01')::date as vencimiento,
           (e ->> 'amountExcludingTax')::numeric as importe_sin_iva,
           (e ->> 'amountIncludingTax')::numeric as importe_con_iva,
           coalesce((e ->> 'Interempresa')::boolean, false) as interempresa
      from jsonb_array_elements(p_filas) e
     where coalesce(e ->> 'number', '') <> '' and coalesce(e ->> 'lineObjectNumber', '') <> '')
  insert into public.ventas_bc_factura_compra as f (no, empresa, factura_no, proveedor_no, proveedor_nombre, documento_externo,
         fecha, vencimiento, importe_sin_iva, importe_con_iva, pendiente, vehiculo_bc_no, bastidor, interempresa, sincronizado_at)
  select distinct on (x.empresa, x.factura_no, x.vehiculo_bc_no)
         x.empresa || '/' || x.factura_no || '/' || x.vehiculo_bc_no, x.empresa, x.factura_no, x.proveedor_no,
         x.proveedor_nombre, x.documento_externo, x.fecha, x.vencimiento, x.importe_sin_iva, x.importe_con_iva, null,
         x.vehiculo_bc_no, p.bastidor, x.interempresa, now()
    from x left join public.ventas_bc_producto p on p.no = x.vehiculo_bc_no
  on conflict (no) do update set
         proveedor_no = excluded.proveedor_no, proveedor_nombre = excluded.proveedor_nombre,
         documento_externo = excluded.documento_externo, fecha = excluded.fecha, vencimiento = excluded.vencimiento,
         importe_sin_iva = excluded.importe_sin_iva, importe_con_iva = excluded.importe_con_iva,
         bastidor = excluded.bastidor, interempresa = excluded.interempresa, sincronizado_at = now();
  get diagnostics n = row_count;
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_compras', now(), now(), null, jsonb_build_object('lineas_vehiculo', n))
  on conflict (clave) do update set ultimo_ok = now(), ultimo_intento = now(), ultimo_error = null, detalle = excluded.detalle;
  return jsonb_build_object('lineas_vehiculo', n);
end $$;
revoke all on function public.ventas_bc_sync_compras(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_compras(jsonb) to service_role;


-- ----------------------------------------------------------------------
-- 20. RÓTULO DE FACTURA DE COMPRA VENCIDA (14/12/2026). Detalle: sql/ventas_sandbox_33_rotulo_factura_vencida.sql
-- ----------------------------------------------------------------------
create or replace view public.ventas_stock_prioridad with (security_invoker = true) as
-- «materialized»: cada vista se calcula una sola vez. Sin esto, con el stock real (115 vehículos) Postgres recalculaba
-- ventas_vehiculo_datos entero por cada vehículo a la venta y la pantalla daba «statement timeout» (13/12/2026).
with vv as materialized (
  select no from public.ventas_vehiculo_venta where comprometido_en is null),
dd as materialized (
  select * from public.ventas_vehiculo_datos),
x as (
  select d.*, lower(coalesce(d.tipo, '')) as t
    from vv
    join dd d on d.no = vv.no),
n as (
  select x.*,
    case when t in ('ocasión','ocasion') and pagado then 1
         when t = 'nuevo' and pagado then 1
         when t = 'alquiler' and hq_fecha_entrada is not null and current_date >= alquiler_optimo then 2
         when t = 'nuevo' and primer_interes is not null and fecha_abono_total is null then 2
         when t = 'nuevo' and (factura_compra_vencimiento is not null or en_cetelem or fecha_stock_manual is not null) then 3   -- entrada a mano: Jose 13/12/2026
         when t = 'alquiler' and hq_fecha_entrada is not null then 3
         when t like 'gesti%' then 3 end as nivel,   -- Gestión de venta: 3.3, sin coste (Jose 13/12/2026)
    case when t in ('ocasión','ocasion') and pagado then 1
         when t = 'nuevo' and pagado then 2
         when t = 'alquiler' and hq_fecha_entrada is not null and current_date >= alquiler_optimo then 1
         when t = 'nuevo' and primer_interes is not null and fecha_abono_total is null then 2
         when t = 'nuevo' and (factura_compra_vencimiento is not null or en_cetelem or fecha_stock_manual is not null) then 1
         when t = 'alquiler' and hq_fecha_entrada is not null then 2
         when t like 'gesti%' then 3 end as grupo
    from x)
select n.*,
  case nivel * 10 + grupo
    when 11 then fecha_stock when 12 then fecha_stock
    when 21 then alquiler_optimo when 22 then coalesce(lp.fecha_limite_pago, primer_interes)
    when 31 then coalesce(factura_compra_vencimiento, fecha_stock_manual) when 32 then alquiler_optimo when 33 then fecha_stock end as fecha_clave,
  case nivel * 10 + grupo
    when 11 then 'Ocasión pagado' when 12 then 'Nuevo pagado'
    when 21 then case when current_date >= alquiler_limite then 'Alquiler: pasado de 2 años' else 'Alquiler: en su punto óptimo (23 meses)' end
    when 22 then 'Cetelem: generando intereses'
    when 31 then case when factura_compra_vencimiento < current_date then 'Factura de compra vencida (sin pagar)'   -- Jose 14/12/2026
                     when factura_compra_vencimiento is not null then 'Factura de compra sin vencer' when en_cetelem then 'Cetelem: aún sin intereses' else 'Nuevo: entrada en stock puesta a mano' end
    when 32 then 'Alquiler: menos de 23 meses'
    when 33 then 'Gestión de venta (sin coste)'
    else case when t like 'gesti%' then 'Gestión de venta' when t = 'nuevo' then 'Nuevo sin factura de compra ni Cetelem'
              when t in ('ocasión','ocasion') then 'Ocasión sin marcar como pagado'
              when t = 'alquiler' then 'Alquiler sin fecha de entrada en HQ' else 'Sin datos para clasificar' end end as motivo,
  (select count(*) from public.ventas_oportunidad_vehiculo ov
     join public.ventas_oportunidad o on o.id = ov.oportunidad_id
     join public.ventas_fase f on f.id = o.fase_id
    where ov.vehiculo_bc_no = n.no and ov.estado <> 'descartado' and not o.anulada and f.tipo in ('abierta','aplazada')) as oportunidades_abiertas,
  -- Cetelem (Jose 12/12/2026): el plazo de intereses acaba al año de la factura de compra (si no, de la financiación de
  -- Cetelem) y entonces hay que pagar. Cuenta atrás: días que quedan (negativo = pasado).
  lp.fecha_limite_pago,
  lp.fecha_limite_pago - current_date as dias_para_pagar
  from n
  cross join lateral (
    select case when n.t = 'nuevo' and n.en_cetelem and not n.pagado
                then (coalesce(n.factura_compra_fecha, n.fecha_financiacion) + interval '1 year')::date end as fecha_limite_pago) lp;

-- ======================================================================
-- 21. COPIA DE CLIENTES DE BC (14/12/2026). Detalle: sql/ventas_sandbox_35_clientes_bc.sql
-- 14/12/2026 noche. Copia mínima diaria de los clientes de BC (Jose decidió: copia mínima y no solo consulta al
-- momento, para que la Agenda, la búsqueda y el cuadro de mando no dependan de BC). De las DOS empresas
-- (Producción y Costa Blanca tienen clientes propios). Solo los campos que usa el CRM. La carga la hace la Edge
-- Function ventas-bc-sync (solo lectura de BC) llamada con {"partes":["clientes"]}.
--
-- Qué toca (todo nuestro, prefijo ventas_; nada del compañero):
--   * tabla nueva ventas_bc_cliente (+ RLS de solo lectura para admin, comercial y gestores);
--   * ventas_ficha: columna nueva bc_empresa; el índice único pasa de (bc_no) a (empresa, bc_no), porque el mismo
--     nº de cliente puede existir en las dos empresas;
--   * función nueva ventas_cliente_bc_existe() y la regla 8 de ventas_oportunidad_reglas() la usa en vez de leer
--     bc_clientes (en tu proyecto propio no existirá bc_clientes; en el sandbox se sigue mirando por los 3 de prueba);
--   * funciones de carga ventas_bc_sync_clientes() y ventas_bc_sync_clientes_cierre() (solo service_role);
--   * PARTE FINAL: tarea programada ventas-bc-clientes-diario a las 05:15 UTC (usa los secretos del Vault del 34).
-- No borra ningún dato. Se puede repetir.
-- ======================================================================

-- 1. COPIA DE CLIENTES DE BC
create table if not exists public.ventas_bc_cliente (
  empresa text not null,                 -- empresa de BC (AC-LLAR PRODUCCION / AC-LLAR Costa Blanca S.L.)
  no text not null,                      -- nº de cliente en BC
  nombre text,                           -- Name + Name_2
  nif text,                              -- VAT_Registration_No
  telefono text,                         -- Phone_No
  movil text,                            -- MobilePhoneNo
  email text,                            -- E_Mail
  direccion text,
  cp text,
  ciudad text,
  provincia text,                        -- County
  vendedor_bc text,                      -- Salesperson_Code
  centro_resp_bc text,                   -- Responsibility_Center
  bloqueado boolean not null default false,   -- Blocked distinto de vacío
  privacidad boolean not null default false,  -- Privacy_Blocked: solo se guarda el nº, sin datos personales
  modificado_bc date,
  baja boolean not null default false,   -- ya no llega de BC (no se borra)
  sincronizado_at timestamptz,
  visto_sync_at timestamptz,
  tels text generated always as (
    regexp_replace(coalesce(telefono, ''), '\D', '', 'g') || '|' || regexp_replace(coalesce(movil, ''), '\D', '', 'g')) stored,
  constraint ventas_bc_cliente_pkey primary key (empresa, no)
);
create index if not exists ventas_bc_cliente_no_idx on public.ventas_bc_cliente (no);
create index if not exists ventas_bc_cliente_nif_idx on public.ventas_bc_cliente (nif);
create index if not exists ventas_bc_cliente_email_idx on public.ventas_bc_cliente (lower(email));
alter table public.ventas_bc_cliente enable row level security;
revoke all on public.ventas_bc_cliente from anon;
grant select on public.ventas_bc_cliente to authenticated;
drop policy if exists "ventas_bc_cliente leer" on public.ventas_bc_cliente;
create policy "ventas_bc_cliente leer" on public.ventas_bc_cliente for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- 2. FICHA: empresa del cliente de BC vinculado
alter table public.ventas_ficha add column if not exists bc_empresa text;
drop index if exists public.ventas_ficha_bc_no_key;   -- (creado en la sección 2)
create unique index if not exists ventas_ficha_bc_key on public.ventas_ficha (coalesce(bc_empresa, ''), bc_no) where bc_no is not null;

-- 3. ¿EXISTE EL CLIENTE EN BC? En la copia propia; en el sandbox, también en bc_clientes (3 clientes de prueba).
create or replace function public.ventas_cliente_bc_existe(p_no text, p_empresa text)
 returns boolean
 language plpgsql
 stable
 set search_path to 'public'
as $$
declare r boolean;
begin
  if exists (select 1 from public.ventas_bc_cliente b
              where b.no = p_no and not b.baja and (p_empresa is null or b.empresa = p_empresa)) then
    return true;
  end if;
  if to_regclass('public.bc_clientes') is not null then   -- solo lectura; no existirá en el proyecto propio
    execute 'select exists (select 1 from public.bc_clientes where no = $1)' into r using p_no;
    return coalesce(r, false);
  end if;
  return false;
end $$;

-- 5. CARGA (la llama la Edge Function por trozos; solo service_role)
create or replace function public.ventas_bc_sync_clientes(p_empresa text, p_filas jsonb, p_ahora timestamptz)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer;
begin
  with x as (
    select trim(e ->> 'No') as no,
           coalesce((e ->> 'Privacy_Blocked')::boolean, false) as priv,
           nullif(trim(concat_ws(' ', nullif(trim(e ->> 'Name'), ''), nullif(trim(e ->> 'Name_2'), ''))), '') as nombre,
           nullif(upper(regexp_replace(e ->> 'VAT_Registration_No', '[\s.-]', '', 'g')), '') as nif,
           nullif(trim(e ->> 'Phone_No'), '') as telefono,
           nullif(trim(e ->> 'MobilePhoneNo'), '') as movil,
           nullif(lower(trim(e ->> 'E_Mail')), '') as email,
           nullif(trim(concat_ws(' ', nullif(trim(e ->> 'Address'), ''), nullif(trim(e ->> 'Address_2'), ''))), '') as direccion,
           nullif(trim(e ->> 'Post_Code'), '') as cp,
           nullif(trim(e ->> 'City'), '') as ciudad,
           nullif(trim(e ->> 'County'), '') as provincia,
           nullif(trim(e ->> 'Salesperson_Code'), '') as vendedor_bc,
           nullif(trim(e ->> 'Responsibility_Center'), '') as centro_resp_bc,
           coalesce(nullif(trim(e ->> 'Blocked'), ''), '_blank_') <> '_blank_' as bloqueado,
           nullif(nullif(e ->> 'Last_Date_Modified', ''), '0001-01-01')::date as modificado_bc
      from jsonb_array_elements(p_filas) e
     where nullif(trim(e ->> 'No'), '') is not null)
  insert into public.ventas_bc_cliente as c (empresa, no, nombre, nif, telefono, movil, email, direccion, cp, ciudad, provincia,
         vendedor_bc, centro_resp_bc, bloqueado, privacidad, modificado_bc, baja, sincronizado_at, visto_sync_at)
  select p_empresa, no,
         case when priv then null else nombre end, case when priv then null else nif end,
         case when priv then null else telefono end, case when priv then null else movil end,
         case when priv then null else email end, case when priv then null else direccion end,
         case when priv then null else cp end, case when priv then null else ciudad end,
         case when priv then null else provincia end,
         vendedor_bc, centro_resp_bc, bloqueado, priv, modificado_bc, false, p_ahora, p_ahora
    from x
  on conflict (empresa, no) do update set
         nombre = excluded.nombre, nif = excluded.nif, telefono = excluded.telefono, movil = excluded.movil,
         email = excluded.email, direccion = excluded.direccion, cp = excluded.cp, ciudad = excluded.ciudad,
         provincia = excluded.provincia, vendedor_bc = excluded.vendedor_bc, centro_resp_bc = excluded.centro_resp_bc,
         bloqueado = excluded.bloqueado, privacidad = excluded.privacidad, modificado_bc = excluded.modificado_bc,
         baja = false, visto_sync_at = excluded.visto_sync_at,
         sincronizado_at = case when (c.nombre, c.nif, c.telefono, c.movil, c.email, c.direccion, c.cp, c.ciudad, c.provincia,
                                      c.bloqueado, c.privacidad, c.baja)
                                     is distinct from (excluded.nombre, excluded.nif, excluded.telefono, excluded.movil,
                                      excluded.email, excluded.direccion, excluded.cp, excluded.ciudad, excluded.provincia,
                                      excluded.bloqueado, excluded.privacidad, false)
                                then excluded.sincronizado_at else c.sincronizado_at end;
  get diagnostics n = row_count;
  return n;
end $$;

-- Al acabar: los de esas empresas que no han llegado en esta carga quedan de baja (no se borran). Si de una empresa
-- no ha llegado ninguno, no se toca (sería un fallo de lectura, no que BC se haya quedado sin clientes).
create or replace function public.ventas_bc_sync_clientes_cierre(p_empresas text[], p_ahora timestamptz, p_detalle jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare nb integer := 0; n integer; e text; det jsonb := coalesce(p_detalle, '{}'::jsonb);
begin
  foreach e in array p_empresas loop
    if exists (select 1 from public.ventas_bc_cliente where empresa = e and visto_sync_at = p_ahora) then
      update public.ventas_bc_cliente set baja = true, sincronizado_at = p_ahora
       where empresa = e and not baja and visto_sync_at is distinct from p_ahora;
      get diagnostics n = row_count; nb := nb + n;
    end if;
  end loop;
  det := det || jsonb_build_object('de_baja_por_no_llegar', nb);
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_clientes', now(), now(), null, det)
  on conflict (clave) do update set ultimo_ok = now(), ultimo_intento = now(), ultimo_error = null, detalle = excluded.detalle;
  return det;
end $$;

revoke all on function public.ventas_bc_sync_clientes(text, jsonb, timestamptz),
                       public.ventas_bc_sync_clientes_cierre(text[], timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_clientes(text, jsonb, timestamptz),
                          public.ventas_bc_sync_clientes_cierre(text[], timestamptz, jsonb) to service_role;

-- Una fila por nº de cliente (Producción y Costa Blanca son listas vinculadas; Jose 14/12/2026). Script sandbox 36.
create or replace view public.ventas_bc_cliente_unico with (security_invoker = true) as
select distinct on (c.no)
       c.no, c.nombre, c.nif, c.telefono, c.movil, c.email, c.direccion, c.cp, c.ciudad, c.provincia,
       c.vendedor_bc, c.centro_resp_bc, c.bloqueado, c.privacidad, c.modificado_bc, c.baja, c.tels,
       (select array_agg(x.empresa order by x.empresa) from public.ventas_bc_cliente x where x.no = c.no and not x.baja) as empresas
  from public.ventas_bc_cliente c
 order by c.no, c.baja, (c.empresa ilike '%produc%') desc, c.empresa;
revoke all on public.ventas_bc_cliente_unico from anon;
grant select on public.ventas_bc_cliente_unico to authenticated;

-- ======================================================================
-- 22. FACTURAS DE VENTA DESDE BC (15/12/2026). Detalle: sql/ventas_sandbox_37_sync_ventas_bc.sql
-- 15/12/2026. Facturas de venta registradas de BC (Producción y Costa Blanca) con la app de solo lectura de Jose,
-- para que la fase Facturada se cierre con la factura real. Las trae la Edge Function ventas-bc-sync en la carga
-- diaria de las 05:00 UTC (con los vehículos y las compras). Solo las facturas que llevan una línea de autocaravana.
--   1. ventas_bc_factura (ya existía, nuestra): columnas nuevas empresa, factura_no (nº tal cual), pedido_no, vendedor.
--      «no» = empresa/nº de factura, porque los números se pueden repetir entre empresas. No se guarda el nombre del
--      cliente (está en la copia de clientes); solo su nº.
--   2. ventas_bc_sync_ventas(jsonb): la llama SOLO la Edge Function (service_role). Inserta o actualiza; no borra.
-- Qué toca: solo objetos ventas_. Nada del cockpit, de bc_* ni de BC. Repetible.
-- ======================================================================
alter table public.ventas_bc_factura add column if not exists empresa text;
alter table public.ventas_bc_factura add column if not exists factura_no text;   -- nº de factura de venta en BC
alter table public.ventas_bc_factura add column if not exists pedido_no text;    -- pedido de venta de origen
alter table public.ventas_bc_factura add column if not exists vendedor text;     -- código de vendedor de BC
create index if not exists ventas_bc_factura_vehiculo_idx on public.ventas_bc_factura (vehiculo_bc_no);

create or replace function public.ventas_bc_sync_ventas(p_filas jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer;
begin
  with x as (
    select trim(e ->> 'Empresa') as empresa,
           trim(e ->> 'number') as factura_no,
           nullif(trim(e ->> 'customerNumber'), '') as cliente_no,
           nullif(nullif(e ->> 'postingDate', ''), '0001-01-01')::date as fecha,
           nullif(nullif(e ->> 'dueDate', ''), '0001-01-01')::date as vencimiento,
           (e ->> 'totalAmountExcludingTax')::numeric as importe_sin_iva,
           (e ->> 'totalAmountIncludingTax')::numeric as importe_con_iva,
           (e ->> 'remainingAmount')::numeric as pendiente,
           nullif(trim(e ->> 'lineObjectNumber'), '') as vehiculo_bc_no,
           nullif(trim(e ->> 'orderNumber'), '') as pedido_no,
           nullif(trim(e ->> 'salesperson'), '') as vendedor
      from jsonb_array_elements(p_filas) e
     where coalesce(e ->> 'number', '') <> '' and coalesce(e ->> 'Empresa', '') <> '')
  insert into public.ventas_bc_factura as f (no, empresa, factura_no, cliente_no, cliente_nombre, fecha, vencimiento,
         importe_sin_iva, importe_con_iva, pendiente, vehiculo_bc_no, pedido_no, vendedor, sincronizado_at)
  select distinct on (x.empresa, x.factura_no)
         x.empresa || '/' || x.factura_no, x.empresa, x.factura_no, x.cliente_no, null, x.fecha, x.vencimiento,
         x.importe_sin_iva, x.importe_con_iva, x.pendiente, x.vehiculo_bc_no, x.pedido_no, x.vendedor, now()
    from x
   order by x.empresa, x.factura_no, x.vehiculo_bc_no
  on conflict (no) do update set
         cliente_no = excluded.cliente_no, fecha = excluded.fecha, vencimiento = excluded.vencimiento,
         importe_sin_iva = excluded.importe_sin_iva, importe_con_iva = excluded.importe_con_iva,
         pendiente = excluded.pendiente, vehiculo_bc_no = excluded.vehiculo_bc_no, pedido_no = excluded.pedido_no,
         vendedor = excluded.vendedor, sincronizado_at = now();
  get diagnostics n = row_count;
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_ventas', now(), now(), null, jsonb_build_object('facturas', n))
  on conflict (clave) do update set ultimo_ok = now(), ultimo_intento = now(), ultimo_error = null, detalle = excluded.detalle;
  return jsonb_build_object('facturas', n);
end $$;
revoke all on function public.ventas_bc_sync_ventas(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_ventas(jsonb) to service_role;

-- ======================================================================
-- 23. OFERTAS Y PEDIDOS ABIERTOS DE BC (15/12/2026). Detalle: sql/ventas_sandbox_38_ofertas_pedidos_bc.sql
-- 15/12/2026. Ofertas (salesQuotes) y pedidos de venta (salesOrders) ABIERTOS de BC, de Producción y Costa Blanca,
-- con la app de solo lectura de Jose. Solo los que llevan una línea de autocaravana. Los trae la Edge Function
-- ventas-bc-sync en la carga diaria de las 05:00 UTC. Son documentos vivos: cuando en BC se convierten (oferta →
-- pedido → factura) o se borran, dejan de llegar y aquí quedan con activo = false (no se borran: queda el rastro).
-- En el CRM se ven en la pestaña Ofertas de la oportunidad (los del cliente vinculado; primero los de su vehículo).
-- Qué toca: solo objetos nuevos ventas_. Nada del cockpit, de bc_* ni de BC. Repetible.
-- ======================================================================
create table if not exists public.ventas_bc_documento (
  tipo text not null,                    -- 'oferta' | 'pedido'
  empresa text not null,
  numero text not null,                  -- nº en BC
  cliente_no text,
  fecha date,                            -- fecha del documento / del pedido
  valida_hasta date,                     -- ofertas: validez
  estado_bc text,                        -- status de BC (Draft, Open, Released…)
  importe_sin_iva numeric(12,2),
  importe_con_iva numeric(12,2),
  vehiculo_bc_no text,                   -- la autocaravana de la línea
  vendedor text,
  activo boolean not null default true,  -- false = ya no está abierto en BC (convertido o borrado)
  modificado_bc timestamptz,
  visto_sync_at timestamptz,
  sincronizado_at timestamptz default now() not null,
  constraint ventas_bc_documento_pkey primary key (tipo, empresa, numero),
  constraint ventas_bc_documento_tipo_check check (tipo in ('oferta', 'pedido'))
);
create index if not exists ventas_bc_documento_cliente_idx on public.ventas_bc_documento (cliente_no);
create index if not exists ventas_bc_documento_vehiculo_idx on public.ventas_bc_documento (vehiculo_bc_no);
alter table public.ventas_bc_documento enable row level security;
revoke all on public.ventas_bc_documento from anon;
grant select on public.ventas_bc_documento to authenticated;
drop policy if exists "ventas_bc_documento leer" on public.ventas_bc_documento;
create policy "ventas_bc_documento leer" on public.ventas_bc_documento for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- Carga completa (los abiertos son pocos): inserta/actualiza lo que llega y desactiva lo que ya no está.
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
           nullif(e ->> 'lastModifiedDateTime', '')::timestamptz as modificado_bc
      from jsonb_array_elements(p_filas) e
     where coalesce(e ->> 'number', '') <> '' and e ->> 'Tipo' in ('oferta', 'pedido') and coalesce(e ->> 'Empresa', '') <> '')
  insert into public.ventas_bc_documento as d (tipo, empresa, numero, cliente_no, fecha, valida_hasta, estado_bc,
         importe_sin_iva, importe_con_iva, vehiculo_bc_no, vendedor, activo, modificado_bc, visto_sync_at, sincronizado_at)
  select distinct on (tipo, empresa, numero) tipo, empresa, numero, cliente_no, fecha, valida_hasta, estado_bc,
         importe_sin_iva, importe_con_iva, vehiculo_bc_no, vendedor, true, modificado_bc, ahora, ahora
    from x order by tipo, empresa, numero, vehiculo_bc_no
  on conflict (tipo, empresa, numero) do update set
         cliente_no = excluded.cliente_no, fecha = excluded.fecha, valida_hasta = excluded.valida_hasta,
         estado_bc = excluded.estado_bc, importe_sin_iva = excluded.importe_sin_iva, importe_con_iva = excluded.importe_con_iva,
         vehiculo_bc_no = excluded.vehiculo_bc_no, vendedor = excluded.vendedor, activo = true,
         modificado_bc = excluded.modificado_bc, visto_sync_at = ahora, sincronizado_at = ahora;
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

-- ======================================================================
-- 23 bis. Oferta de BC enlazada por el nº de oportunidad en «Nº documento externo» (script sandbox 39)
-- 15/12/2026. Jose decidió: muchas ofertas de BC se hacen a «Clientes varios». Para enlazarlas con su oportunidad,
-- el comercial escribe el nº de oportunidad del CRM en el campo «Nº documento externo» de la oferta (o del pedido)
-- en BC, por ejemplo 123, #123 o CRM 123. La sincronización lo lee y la enlaza sola; las que no lo lleven se siguen
-- viendo por su autocaravana.
-- Qué toca: dos columnas nuevas en nuestra tabla ventas_bc_documento y se rehace nuestra función de carga.
-- Repetible. No cambia datos (se rellenan en la próxima carga).
-- ======================================================================
alter table public.ventas_bc_documento add column if not exists referencia text;            -- «Nº documento externo» de BC
alter table public.ventas_bc_documento add column if not exists oportunidad_numero bigint;  -- nº de oportunidad del CRM leído de la referencia
create index if not exists ventas_bc_documento_oportunidad_idx on public.ventas_bc_documento (oportunidad_numero);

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
    left join public.ventas_oportunidad o
      on o.numero = nullif(substring(x.referencia from '(?i)^\s*(?:CRM|OP|OPORTUNIDAD)?[\s#:.-]*(\d{1,9})\s*$'), '')::bigint
   order by x.tipo, x.empresa, x.numero, x.vehiculo_bc_no
  on conflict (tipo, empresa, numero) do update set
         cliente_no = excluded.cliente_no, fecha = excluded.fecha, valida_hasta = excluded.valida_hasta,
         estado_bc = excluded.estado_bc, importe_sin_iva = excluded.importe_sin_iva, importe_con_iva = excluded.importe_con_iva,
         vehiculo_bc_no = excluded.vehiculo_bc_no, vendedor = excluded.vendedor, activo = true,
         modificado_bc = excluded.modificado_bc, visto_sync_at = ahora, sincronizado_at = ahora,
         referencia = excluded.referencia, oportunidad_numero = excluded.oportunidad_numero;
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


-- ----------------------------------------------------------------------
-- 24. FLOTA DE ALQUILER DESDE LA API DE HQ (15/12/2026). Detalle: sql/ventas_sandbox_40_sync_flota_hq.sql
-- ----------------------------------------------------------------------
alter table public.ventas_hq_vehiculo add column if not exists propietario text;            -- f305 de HQ
alter table public.ventas_hq_vehiculo add column if not exists fecha_salida_prevista date;  -- vehicle_exit_date de HQ
alter table public.ventas_hq_vehiculo add column if not exists fecha_compra date;           -- f228 de HQ («fecha de compra»; según Jose llega de BC por una integración)

create or replace function public.ventas_hq_sync_flota(p_filas jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer; fuera integer; excl integer; ahora timestamptz := now(); r jsonb;
begin
  if jsonb_typeof(p_filas) <> 'array' or jsonb_array_length(p_filas) = 0 then
    raise exception 'HQ no ha devuelto vehículos: no se cambia nada';
  end if;
  create temp table if not exists ventas_hq_tmp (codigo text, matricula text, bastidor text, marca text, modelo text,
    fecha_entrada date, fecha_salida_prevista date, estatus text, propietario text, fecha_compra date) on commit drop;
  delete from ventas_hq_tmp where true;   -- «where true»: el sandbox tiene pg_safeupdate
  insert into ventas_hq_tmp
  select trim(e ->> 'codigo'),
         nullif(trim(e ->> 'matricula'), ''),
         nullif(trim(e ->> 'bastidor'), ''),
         nullif(trim(e ->> 'marca'), ''),
         nullif(trim(e ->> 'modelo'), ''),
         nullif(left(e ->> 'fecha_entrada', 10), '')::date,
         nullif(left(e ->> 'fecha_salida', 10), '')::date,
         nullif(trim(e ->> 'estatus'), ''),
         nullif(trim(e ->> 'propietario'), ''),
         nullif(left(e ->> 'fecha_compra', 10), '')::date
    from jsonb_array_elements(p_filas) e
   where coalesce(trim(e ->> 'codigo'), '') <> '';
  select count(*) into excl from ventas_hq_tmp where upper(coalesce(propietario, '')) like '%TRAVELEANDO%';
  insert into public.ventas_hq_vehiculo as h (codigo, matricula, bastidor, marca, modelo, fecha_entrada, estatus,
         propietario, fecha_salida_prevista, fecha_compra, fuera_flota_desde, sincronizado_at)
  select distinct on (codigo) codigo, matricula, bastidor, marca, modelo, fecha_entrada, estatus,
         propietario, fecha_salida_prevista, fecha_compra, null, ahora
    from ventas_hq_tmp
   where upper(coalesce(propietario, '')) not like '%TRAVELEANDO%'   -- no son nuestros (Jose 13/12/2026)
   order by codigo
  on conflict (codigo) do update set
         matricula = excluded.matricula, bastidor = excluded.bastidor, marca = excluded.marca, modelo = excluded.modelo,
         fecha_entrada = excluded.fecha_entrada, estatus = excluded.estatus, propietario = excluded.propietario,
         fecha_salida_prevista = excluded.fecha_salida_prevista, fecha_compra = excluded.fecha_compra, fuera_flota_desde = null, sincronizado_at = ahora;
  get diagnostics n = row_count;
  -- Los que ya no vienen (o ahora son de TRAVELEANDO): no se borran, se marcan con la fecha de hoy
  update public.ventas_hq_vehiculo h set fuera_flota_desde = current_date
   where h.fuera_flota_desde is null and h.sincronizado_at is distinct from ahora;
  get diagnostics fuera = row_count;
  r := jsonb_build_object('leidos_hq', (select count(*) from ventas_hq_tmp), 'cargados', n, 'traveleando_no_cargados', excl,
    'marcados_fuera_de_flota', fuera,
    'alquiler_bc_cruzados', (select count(*) from public.ventas_vehiculo_venta v
                              where lower(coalesce(v.tipo, '')) = 'alquiler' and v.hq_codigo is not null));
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('hq_flota', ahora, ahora, null, r)
  on conflict (clave) do update set ultimo_ok = ahora, ultimo_intento = ahora, ultimo_error = null, detalle = excluded.detalle;
  return r;
end $$;
revoke all on function public.ventas_hq_sync_flota(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_hq_sync_flota(jsonb) to service_role;


-- ----------------------------------------------------------------------
-- 25. SOLO SE ELIGE UN VEHÍCULO QUE ESTÉ A LA VENTA (15/12/2026). Detalle: sql/ventas_sandbox_41_vehiculo_a_la_venta.sql
-- ----------------------------------------------------------------------
create or replace function public.ventas_oportunidad_vehiculo_libre()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare f record;
begin
  if new.vehiculo_bc_no is null then return new; end if;
  if tg_op = 'UPDATE' and new.vehiculo_bc_no is not distinct from old.vehiculo_bc_no then return new; end if;
  select clave, tipo into f from public.ventas_fase where id = new.fase_id;
  if f.clave = 'facturada' or f.tipo = 'ganada' then return new; end if;
  if not exists (select 1 from public.ventas_vehiculo_venta v where v.no = new.vehiculo_bc_no) then
    raise exception 'El vehículo % ya no está a la venta (vendido, dado de baja o fuera de flota de HQ). Recarga la página y elige otro.',
      new.vehiculo_bc_no using errcode = 'P0001';
  end if;
  return new;
end $$;

drop trigger if exists ventas_oportunidad_vehiculo_libre on public.ventas_oportunidad;
create trigger ventas_oportunidad_vehiculo_libre
  before insert or update of vehiculo_bc_no on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_vehiculo_libre();

-- ----------------------------------------------------------------------
-- 26. Permisos de funciones (script sandbox 42)
-- ----------------------------------------------------------------------
-- Cierra la ejecución de las funciones ventas_ al rol anon (auditoría 17/12/2026).
-- En Postgres las funciones nuevas se pueden ejecutar por PUBLIC, así que el «revoke ... from anon» de la sección 13
-- no bastaba: anon seguía pudiendo llamar, por ejemplo, a ventas_vehiculo_asegurar() (security definer, inserta en
-- ventas_vehiculo). Aquí se quita a PUBLIC y anon y se deja a authenticated (y service_role, que ya la tiene).
-- Qué toca: solo permisos de funciones ventas_. No cambia ninguna función, tabla, policy ni dato. Repetible.
revoke execute on function
  public.ventas_catalogo_es(bigint, text), public.ventas_cetelem_cargar(jsonb, boolean), public.ventas_clave(text),
  public.ventas_cliente_bc_existe(text, text), public.ventas_distribucion_clave(text), public.ventas_email(),
  public.ventas_es_gestor(), public.ventas_norm(text),
  public.ventas_puede_editar(uuid), public.ventas_vehiculo_asegurar(text)
  from public, anon;
grant execute on function
  public.ventas_catalogo_es(bigint, text), public.ventas_cetelem_cargar(jsonb, boolean), public.ventas_clave(text),
  public.ventas_cliente_bc_existe(text, text), public.ventas_distribucion_clave(text), public.ventas_email(),
  public.ventas_es_gestor(), public.ventas_norm(text),
  public.ventas_puede_editar(uuid), public.ventas_vehiculo_asegurar(text)
  to authenticated;

-- ----------------------------------------------------------------------
-- 27. IEDMT QUE PAGA LIBERTY EN ALQUILER (18/12/2026). = script sandbox 43, parte 1
-- ----------------------------------------------------------------------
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

-- ----------------------------------------------------------------------
-- 28. PRECIOS Y COMISIONES DE ALQUILER (Jose 19/12/2026) = script sandbox 43, parte 2
-- ----------------------------------------------------------------------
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


-- ----------------------------------------------------------------------
-- 29. COMISIÓN CON EL VEHÍCULO DE INTERÉS Y COMISIÓN POR MES EN EL CUADRO (Jose 19/12/2026) = script sandbox 43, parte 3
-- ----------------------------------------------------------------------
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

-- ----------------------------------------------------------------------
-- 30. COMISIONES DE NUEVOS, OCASIÓN Y GESTIÓN DE VENTA + COMPARADOR (Jose 19/12/2026) = script sandbox 44
-- ----------------------------------------------------------------------
-- Comisiones de NUEVOS, OCASIÓN y GESTIÓN DE VENTA, paso 1 (Jose 19/12/2026), y comparador histórico.
-- Todo el cálculo en la base de datos (las mismas funciones para la ficha, la congelación al facturar y el comparador).
--
--   Nuevo (bajo pedido o en stock): A = 8 % × máx(0, margen actualizado)
--       margen actualizado = precio sin IVA − coste unitario de BC − intereses de Cetelem acumulados
--       (los intereses NO están en el coste de BC: se cargan en el CRM; Jose 19/12)
--       Pendiente (paso 4, solo simulación): B compensación por prioridad, C ahorro, D tesorería.
--   Ocasión: % del margen según los días desde la compra (12 % hasta 30 días … 6 % desde 181).
--       Objetivo = PVP de BC (sin IVA). Por debajo del objetivo, el % no pasa del 8 %.
--       Liquidación especial por vehículo (solo Dirección, con motivo y vigencia): su % SUSTITUYE al ordinario
--       si el precio llega a su precio objetivo.
--   Gestión de venta: 6 % × máx(0, precio sin IVA − liquidación al propietario − gastos directos).
--       La liquidación y los gastos se apuntan en la oportunidad (sin IVA).
--   Alquiler: sin cambios (script 43).
-- Parámetros editables en la pestaña Dirección; al facturar se congela la comisión con los parámetros de ese momento.
-- Qué toca: tablas y funciones nuevas ventas_, 2 columnas en ventas_oportunidad (nuestra) y nuevas versiones de
-- funciones nuestras del script 43 (ventas_comision_calc, ventas_parametro_traza). Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Parámetros nuevos
insert into public.ventas_parametro (clave, valor, descripcion) values
  ('comision_nuevo',             0.08, 'Nuevos: % del margen actualizado'),
  ('comision_gestion',           0.06, 'Gestión de venta: % del margen de intermediación'),
  ('ocasion_tope_bajo_objetivo', 0.08, 'Ocasión: % máximo si se vende por debajo del PVP'),
  ('comparador_alquiler_fijo',   100,  'Comparador: comisión actual de alquiler, fijo por venta (€)'),
  ('comparador_alquiler_mes',    50,   'Comparador: comisión actual de alquiler, € por mes de adelanto')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------- 2. Tramos de ocasión por días desde la compra
create table if not exists public.ventas_comision_ocasion_tramo (
  id bigint generated always as identity not null,
  dias_desde int not null,
  dias_hasta int,                       -- vacío = en adelante
  porcentaje numeric(6,4) not null,
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_comision_ocasion_tramo_pkey primary key (id)
);
-- Liquidación especial de un vehículo de ocasión (sustituye al % ordinario, no se suma)
create table if not exists public.ventas_comision_especial (
  id bigint generated always as identity not null,
  vehiculo_bc_no text not null,
  porcentaje numeric(6,4) not null,
  precio_objetivo numeric(12,2),        -- sin IVA; vacío = el PVP de BC
  desde date default current_date not null,
  hasta date,
  motivo text not null,
  autorizado_por text default public.ventas_email(),
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_comision_especial_pkey primary key (id),
  constraint ventas_comision_especial_motivo check (length(trim(motivo)) > 0)
);
create index if not exists ventas_comision_especial_veh_idx on public.ventas_comision_especial (vehiculo_bc_no);
do $$ declare t text; begin
  foreach t in array array['ventas_comision_ocasion_tramo','ventas_comision_especial'] loop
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
    execute format('drop trigger if exists %I on public.%I', t || '_traza', t);
    execute format('create trigger %I before insert or update or delete on public.%I for each row execute function public.ventas_parametro_traza()', t || '_traza', t);
  end loop;
end $$;
insert into public.ventas_comision_ocasion_tramo (dias_desde, dias_hasta, porcentaje)
select * from (values (0, 30, 0.12), (31, 60, 0.11), (61, 90, 0.10), (91, 120, 0.09), (121, 150, 0.08), (151, 180, 0.07), (181, null::int, 0.06)) v
 where not exists (select 1 from public.ventas_comision_ocasion_tramo);

-- Historial: también nombra los tramos de ocasión y las liquidaciones especiales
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
                   n ->> 'cumplimiento_desde', o ->> 'cumplimiento_desde', 'días ' || (n ->> 'dias_desde'), 'días ' || (o ->> 'dias_desde'),
                   n ->> 'vehiculo_bc_no', o ->> 'vehiculo_bc_no', '?'),
          coalesce(public.ventas_email(), 'sistema'),
          (o - 'updated_at' - 'updated_by')::text, (n - 'updated_at' - 'updated_by')::text);
  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- ---------------------------------------------------------------- 3. Gestión de venta: datos en la oportunidad
alter table public.ventas_oportunidad add column if not exists gestion_liquidacion numeric(12,2);  -- al propietario, sin IVA
alter table public.ventas_oportunidad add column if not exists gestion_gastos numeric(12,2);       -- gastos directos, sin IVA

create or replace function public.ventas_oportunidad_gestion_traza()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare e text := coalesce(public.ventas_email(), 'sistema'); c text;
        o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end; n jsonb := to_jsonb(new);
begin
  foreach c in array array['gestion_liquidacion','gestion_gastos'] loop
    if (o -> c) is distinct from (n -> c) and not (tg_op = 'INSERT' and n -> c = 'null'::jsonb) then
      insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
      values (new.id, e, c, o ->> c, n ->> c);
    end if;
  end loop;
  return null;
end $$;
drop trigger if exists ventas_oportunidad_gestion_traza on public.ventas_oportunidad;
create trigger ventas_oportunidad_gestion_traza after insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_gestion_traza();

-- ---------------------------------------------------------------- 4. Fórmula (una sola vez)
-- p_modalidad: nuevo_pedido | nuevo_stock | ocasion | gestion. Importes sin IVA.
create or replace function public.ventas_comision_venta_formula(p_par jsonb, p_modalidad text, p_precio numeric, p_coste numeric,
  p_intereses numeric, p_dias int, p_objetivo numeric, p_especial jsonb, p_liquidacion numeric, p_gastos numeric)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare margen numeric; pct numeric; pct_tramo numeric; origen text := 'ordinario'; com numeric; avisos text[] := '{}';
        tope numeric := coalesce((p_par ->> 'ocasion_tope_bajo_objetivo')::numeric, 0.08); esp_obj numeric;
begin
  if p_precio is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin precio de venta'); end if;
  if p_modalidad in ('nuevo_pedido', 'nuevo_stock', 'ocasion') then
    if p_coste is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin coste unitario en BC'); end if;
    margen := p_precio - p_coste - coalesce(p_intereses, 0);
    if p_modalidad = 'ocasion' then
      if p_dias is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin fecha de compra del vehículo de ocasión'); end if;
      select porcentaje into pct_tramo from public.ventas_comision_ocasion_tramo
       where dias_desde <= p_dias and (dias_hasta is null or dias_hasta >= p_dias) order by dias_desde desc limit 1;
      pct_tramo := coalesce(pct_tramo, 0); pct := pct_tramo;
      esp_obj := coalesce((p_especial ->> 'precio_objetivo')::numeric, p_objetivo);
      if p_especial is not null and (esp_obj is null or p_precio >= esp_obj) then
        pct := (p_especial ->> 'porcentaje')::numeric; origen := 'especial';
      else
        if p_especial is not null then avisos := array_append(avisos, 'Liquidación especial sin aplicar: precio por debajo de su objetivo'); end if;
        if p_objetivo is not null and p_precio < p_objetivo and pct > tope then
          pct := tope; origen := 'tope';
          avisos := array_append(avisos, 'Por debajo del PVP: el % se limita al ' || replace(trim(trailing '.' from trim(trailing '0' from (tope * 100)::text)), '.', ',') || ' %');
        end if;
      end if;
    else
      pct := coalesce((p_par ->> 'comision_nuevo')::numeric, 0.08);
    end if;
  elsif p_modalidad = 'gestion' then
    if p_liquidacion is null then return jsonb_build_object('aplica', false, 'motivo', 'Falta la liquidación al propietario'); end if;
    margen := p_precio - p_liquidacion - coalesce(p_gastos, 0);
    pct := coalesce((p_par ->> 'comision_gestion')::numeric, 0.06);
  else
    return jsonb_build_object('aplica', false, 'motivo', 'Tipo de vehículo sin comisión definida');
  end if;
  if margen < 0 then avisos := array_append(avisos, 'Margen negativo: sin comisión'); end if;
  com := greatest(0, margen) * pct;
  return jsonb_build_object('aplica', true, 'modalidad', p_modalidad, 'precio_real', round(p_precio, 2),
    'coste', p_coste, 'intereses', round(coalesce(p_intereses, 0), 2), 'liquidacion', p_liquidacion, 'gastos', p_gastos,
    'margen', round(margen, 2), 'dias', p_dias, 'precio_objetivo', p_objetivo,
    'porcentaje', pct, 'porcentaje_tramo', pct_tramo, 'porcentaje_origen', origen, 'especial', p_especial,
    'comision_total', round(com, 2), 'rendimiento', round(margen - com, 2), 'avisos', to_jsonb(avisos));
end $$;

-- Modalidad de un vehículo (nuevo bajo pedido si aún no tiene factura de compra)
create or replace function public.ventas_comision_modalidad(p_tipo text, p_factura_compra date)
 returns text language sql immutable set search_path to 'public'
as $$
  select case lower(coalesce(p_tipo, ''))
           when 'nuevo' then case when p_factura_compra is null then 'nuevo_pedido' else 'nuevo_stock' end
           when 'ocasión' then 'ocasion' when 'ocasion' then 'ocasion'
           when 'gestión de venta' then 'gestion' when 'gestion de venta' then 'gestion'
           when 'alquiler' then 'alquiler' end
$$;

-- ---------------------------------------------------------------- 5. Comisión de una oportunidad (no alquiler)
create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  precio := coalesce(p_precio, round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2));
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal = 'ocasion' then pvp end, case when modal = 'ocasion' then esp end,
                                            o.gestion_liquidacion, o.gestion_gastos);
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;

-- Punto de entrada único: alquiler (script 43) o el resto
create or replace function public.ventas_comision_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare veh text; t text;
begin
  select coalesce(vehiculo_bc_no, p_vehiculo) into veh from public.ventas_oportunidad where id = p_op;
  select tipo into t from public.ventas_vehiculo_datos where no = veh;
  if lower(coalesce(t, '')) = 'alquiler' then
    return public.ventas_comision_alq_calc(p_op, p_precio, p_vehiculo) || jsonb_build_object('modalidad', 'alquiler');
  end if;
  return public.ventas_comision_venta_calc(p_op, p_precio, p_vehiculo);
end $$;

-- ---------------------------------------------------------------- 6. Comparador histórico (solo admin y gestores)
-- Facturas de venta de BC con autocaravana entre dos fechas: comisión con el sistema ACTUAL y con el PROPUESTO.
-- Actual (Jose 19/12/2026): nuevo y ocasión, 8 % del margen sin intereses; alquiler, 100 € fijos + 50 € por mes de
-- adelanto: el precio de venta corresponde a un mes anterior del cuadro (particular) y cada mes de diferencia con el
-- mes de la factura cuenta (vender en diciembre al precio de octubre = 2 meses = 100 + 100 €); gestión, sin dato.
-- Aproximaciones: el importe es el de la factura entera (puede llevar extras), el coste es el coste unitario de BC de hoy
-- y los intereses son todos los de Cetelem del bastidor; alquiler se calcula como particular.
create or replace function public.ventas_comision_comparar(p_desde date, p_hasta date)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare par jsonb := public.ventas_param(); f record; modal text; r jsonb; act numeric; filas jsonb := '[]'::jsonb;
        v jsonb; real_ jsonb; objp numeric; objc jsonb; abc jsonb; dias int; esp jsonb; n_v int; m_eq int; k int; pk numeric;
begin
  if auth.uid() is not null and not (coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_es_gestor(), false)) then
    raise exception 'Solo el administrador y los gestores pueden usar el comparador';
  end if;
  for f in
    select b.no as factura, b.fecha, b.importe_sin_iva as precio, b.vehiculo_bc_no as veh, vd.tipo, vd.marca, vd.modelo,
           vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem, p.coste_unitario, coalesce(p.precio_venta, vd.precio_venta) as pvp
      from public.ventas_bc_factura b
      left join public.ventas_vehiculo_datos vd on vd.no = b.vehiculo_bc_no
      left join public.ventas_producto p on p.no = b.vehiculo_bc_no
     where b.vehiculo_bc_no is not null and b.fecha between p_desde and p_hasta
     order by b.fecha
  loop
    modal := public.ventas_comision_modalidad(f.tipo, f.factura_compra_fecha);
    act := null; r := null;
    if modal = 'alquiler' then
      v := public.ventas_alq_vehiculo(f.veh);
      real_ := public.ventas_alq_calculo(v, par, f.fecha, 'particular', f.precio, f.fecha);
      if coalesce((real_ ->> 'ok')::boolean, false) then
        objp := (public.ventas_alq_calculo(v, par, f.fecha, 'particular') ->> 'precio_sin_iva')::numeric;
        objc := public.ventas_alq_calculo(v, par, f.fecha, 'particular', objp, f.fecha);
        abc := public.ventas_comision_alq_abc(par, 'particular', (real_ ->> 'n')::int, (real_ ->> 'neto')::numeric, (objc ->> 'neto')::numeric);
        r := jsonb_build_object('aplica', true, 'modalidad', 'alquiler', 'margen', null, 'mes', (real_ ->> 'n')::int,
               'comision_total', round((abc ->> 'a')::numeric + (abc ->> 'b')::numeric + (abc ->> 'c')::numeric, 2),
               'rendimiento', round((real_ ->> 'neto')::numeric - ((abc ->> 'a')::numeric + (abc ->> 'b')::numeric + (abc ->> 'c')::numeric), 2));
        -- Sistema actual: mes del cuadro al que corresponde el precio (el último cuyo precio es >= el de venta)
        n_v := (real_ ->> 'n')::int; m_eq := -1; k := 0;
        while k <= n_v loop
          pk := (public.ventas_alq_calculo(v, par, ((v ->> 'entrada')::date + make_interval(months => k))::date, 'particular') ->> 'precio_sin_iva')::numeric;
          exit when pk is null or pk < f.precio;
          m_eq := k; k := k + 1;
        end loop;
        k := greatest(0, n_v - greatest(m_eq, 0));   -- meses de adelanto (precio por encima del mes 0: todos)
        act := coalesce((par ->> 'comparador_alquiler_fijo')::numeric, 100) + coalesce((par ->> 'comparador_alquiler_mes')::numeric, 50) * k;
        r := r || jsonb_build_object('adelanto', k);
      else
        r := jsonb_build_object('aplica', false, 'modalidad', 'alquiler', 'motivo', real_ ->> 'error');
      end if;
    else
      dias := case when coalesce(f.factura_compra_fecha, f.fecha_stock) is not null then f.fecha - coalesce(f.factura_compra_fecha, f.fecha_stock) end;
      esp := null;
      if modal = 'ocasion' then
        select jsonb_build_object('porcentaje', e.porcentaje, 'precio_objetivo', e.precio_objetivo) into esp
          from public.ventas_comision_especial e
         where e.vehiculo_bc_no = f.veh and e.desde <= f.fecha and (e.hasta is null or e.hasta >= f.fecha)
         order by e.desde desc, e.id desc limit 1;
      end if;
      r := public.ventas_comision_venta_formula(par, modal, f.precio, f.coste_unitario, f.intereses_cetelem, dias,
                                                case when modal = 'ocasion' then f.pvp end, esp, null, null);
      if modal in ('nuevo_pedido', 'nuevo_stock', 'ocasion') and f.coste_unitario is not null then
        act := round(greatest(0, f.precio - f.coste_unitario) * 0.08, 2);   -- sistema actual: 8 % del margen siempre
      end if;
    end if;
    filas := filas || jsonb_build_array(jsonb_build_object('factura', f.factura, 'fecha', f.fecha, 'vehiculo', f.veh,
      'marca', f.marca, 'modelo', f.modelo, 'modalidad', coalesce(modal, 'otro'), 'precio', f.precio, 'coste', f.coste_unitario,
      'intereses', f.intereses_cetelem, 'comision_actual', act,
      'comision_propuesta', case when coalesce((r ->> 'aplica')::boolean, false) then (r ->> 'comision_total')::numeric end,
      'margen', r -> 'margen', 'rendimiento', r -> 'rendimiento', 'porcentaje', r -> 'porcentaje', 'dias', r -> 'dias',
      'mes', r -> 'mes', 'adelanto', r -> 'adelanto', 'motivo', case when not coalesce((r ->> 'aplica')::boolean, false) then r ->> 'motivo' end));
  end loop;
  return jsonb_build_object('desde', p_desde, 'hasta', p_hasta, 'parametros', par, 'filas', filas);
end $$;

-- ---------------------------------------------------------------- 7. Permisos de ejecución (nunca anon)
revoke execute on function public.ventas_comision_venta_formula(jsonb, text, numeric, numeric, numeric, int, numeric, jsonb, numeric, numeric),
  public.ventas_comision_modalidad(text, date), public.ventas_comision_venta_calc(uuid, numeric, text),
  public.ventas_comision_calc(uuid, numeric, text), public.ventas_comision_comparar(date, date),
  public.ventas_oportunidad_gestion_traza(), public.ventas_parametro_traza() from public, anon;
grant execute on function public.ventas_comision_comparar(date, date), public.ventas_comision_modalidad(text, date) to authenticated;

-- ----------------------------------------------------------------------
-- 31. VENCIMIENTOS DE NUEVOS Y SEMÁFORO FINANCIERO (Jose 19/12/2026) = script sandbox 45
-- ----------------------------------------------------------------------
-- Vencimientos de los vehículos NUEVOS y semáforo de prioridad financiera (Jose 19/12/2026).
--   Primer vencimiento   = fecha de vencimiento de la factura de compra de BC (dueDate).
--   Pago definitivo      = fecha de la factura de compra + 12 meses.
--   Con prórroga CONCEDIDA (se apunta a mano): + 4 meses más (16). Solicitada o denegada no cambia nada.
--   Capital pendiente    = el del último movimiento de Cetelem del bastidor; si no hay, el importe de la factura con IVA.
--   Semáforo (días hasta el pago definitivo vigente): crítico ≤30 · urgente 31-60 · preferente 61-90 · preventivo 91-120;
--   después: financiado (ya genera intereses o pasó el primer vencimiento) · sin vencer · pedido (sin factura) ·
--   pagado (abono total en Cetelem o marcado a mano) · vencido (pasó el pago definitivo sin pagar).
-- Qué toca: una tabla nueva (prórrogas), una vista nueva, parámetros nuevos. Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Parámetros
insert into public.ventas_parametro (clave, valor, descripcion) values
  ('pago_definitivo_meses', 12,  'Nuevos: meses desde la factura de compra hasta el pago definitivo'),
  ('prorroga_meses',        4,   'Nuevos: meses que añade una prórroga concedida'),
  ('semaforo_critico',      30,  'Semáforo: días hasta el pago definitivo para «crítico»'),
  ('semaforo_urgente',      60,  'Semáforo: días para «urgente»'),
  ('semaforo_preferente',   90,  'Semáforo: días para «preferente»'),
  ('semaforo_preventivo',   120, 'Semáforo: días para «preventivo»')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------- 2. Prórrogas (a mano; admin y gestores)
create table if not exists public.ventas_vehiculo_prorroga (
  vehiculo_bc_no text not null,
  estado text not null default 'solicitada',     -- solicitada | concedida | denegada
  fecha_solicitud date default current_date,
  fecha_concesion date,
  meses int,                                     -- vacío = el parámetro prorroga_meses
  nota text,
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_vehiculo_prorroga_pkey primary key (vehiculo_bc_no),
  constraint ventas_vehiculo_prorroga_estado check (estado in ('solicitada', 'concedida', 'denegada')),
  constraint ventas_vehiculo_prorroga_concesion check (estado <> 'concedida' or fecha_concesion is not null)
);
alter table public.ventas_vehiculo_prorroga enable row level security;
revoke all on public.ventas_vehiculo_prorroga from anon;
grant select, insert, update, delete on public.ventas_vehiculo_prorroga to authenticated;
drop policy if exists "ventas_vehiculo_prorroga leer" on public.ventas_vehiculo_prorroga;
create policy "ventas_vehiculo_prorroga leer" on public.ventas_vehiculo_prorroga for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_vehiculo_prorroga gestion" on public.ventas_vehiculo_prorroga;
create policy "ventas_vehiculo_prorroga gestion" on public.ventas_vehiculo_prorroga for all to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor()))
  with check ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor()));
drop trigger if exists ventas_vehiculo_prorroga_traza on public.ventas_vehiculo_prorroga;
create trigger ventas_vehiculo_prorroga_traza before insert or update or delete on public.ventas_vehiculo_prorroga
  for each row execute function public.ventas_parametro_traza();

-- ---------------------------------------------------------------- 3. Vista de vencimientos (solo nuevos)
create or replace view public.ventas_vehiculo_vencimiento with (security_invoker = true) as
with par as (select public.ventas_param() p),
cap as (
  select distinct on (bastidor_norm) bastidor_norm, capital_pendiente, fin as capital_fecha
    from public.ventas_cetelem_movimiento
   where bastidor_norm is not null and capital_pendiente is not null
   order by bastidor_norm, fin desc, id desc),
base as (
  select d.no, d.marca, d.modelo, d.bastidor, d.pagado, d.fecha_pagado, d.intereses_cetelem,
         d.factura_compra_no, d.factura_compra_fecha, d.factura_compra_vencimiento as primer_vencimiento,
         fc.importe_con_iva as factura_importe,
         (d.factura_compra_fecha + make_interval(months => coalesce((par.p ->> 'pago_definitivo_meses')::int, 12)))::date as pago_definitivo,
         pr.estado as prorroga_estado, pr.fecha_solicitud as prorroga_solicitud, pr.fecha_concesion as prorroga_concesion, pr.nota as prorroga_nota,
         case when pr.estado = 'concedida'
              then (d.factura_compra_fecha + make_interval(months => coalesce((par.p ->> 'pago_definitivo_meses')::int, 12)
                                                                + coalesce(pr.meses, (par.p ->> 'prorroga_meses')::int, 4)))::date end as pago_prorrogado,
         cap.capital_pendiente as capital_cetelem, cap.capital_fecha,
         par.p
    from public.ventas_vehiculo_datos d
    cross join par
    left join lateral (
      select f.importe_con_iva from public.ventas_bc_factura_compra f
       where f.vehiculo_bc_no = d.no and coalesce(f.factura_no, f.no) = d.factura_compra_no limit 1) fc on true
    left join public.ventas_vehiculo_prorroga pr on pr.vehiculo_bc_no = d.no
    left join cap on cap.bastidor_norm = public.ventas_norm(d.bastidor)
   where lower(coalesce(d.tipo, '')) = 'nuevo')
select b.no, b.marca, b.modelo, b.bastidor, b.factura_compra_no, b.factura_compra_fecha, b.primer_vencimiento,
       b.pago_definitivo, b.prorroga_estado, b.prorroga_solicitud, b.prorroga_concesion, b.prorroga_nota, b.pago_prorrogado,
       coalesce(b.pago_prorrogado, b.pago_definitivo) as pago_vigente,
       coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date as dias_pago,
       b.primer_vencimiento - current_date as dias_primer_vencimiento,
       b.pagado, b.fecha_pagado, b.intereses_cetelem,
       case when b.pagado then 0 else coalesce(b.capital_cetelem, b.factura_importe) end as capital_pendiente,
       case when b.capital_cetelem is not null then 'cetelem' when b.factura_importe is not null then 'factura' end as capital_origen,
       case
         when b.pagado then 'pagado'
         when b.factura_compra_fecha is null then 'pedido'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) < current_date then 'vencido'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_critico')::int then 'critico'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_urgente')::int then 'urgente'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_preferente')::int then 'preferente'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_preventivo')::int then 'preventivo'
         when coalesce(b.intereses_cetelem, 0) > 0 or (b.primer_vencimiento is not null and b.primer_vencimiento < current_date) then 'financiado'
         else 'sin_vencer' end as semaforo
  from base b;
revoke all on public.ventas_vehiculo_vencimiento from anon;
grant select on public.ventas_vehiculo_vencimiento to authenticated;

-- Defaults de los parámetros nuevos si alguien borra la fila
create or replace function public.ventas_param()
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select '{"iedmt_tipo":0.16,"iedmt_reduccion":0.30,"iva":0.21,"depreciacion_mes":0.01,"exencion_meses":24,
           "mes_objetivo":24,"mes_maximo":30,"exento_pct":0.90,"particular_pct_inicial":0.40,"particular_pct_final":1,
           "particular_mes_inicio":24,"particular_mes_fin":30,"comision_base":0.003,"comision_mejora":0.08,
           "comision_nuevo":0.08,"comision_gestion":0.06,"ocasion_tope_bajo_objetivo":0.08,
           "comparador_alquiler_fijo":100,"comparador_alquiler_mes":50,
           "pago_definitivo_meses":12,"prorroga_meses":4,"semaforo_critico":30,"semaforo_urgente":60,
           "semaforo_preferente":90,"semaforo_preventivo":120}'::jsonb
         || coalesce((select jsonb_object_agg(clave, valor) from public.ventas_parametro), '{}'::jsonb)
$$;

-- ----------------------------------------------------------------------
-- 32. NUEVOS EN STOCK: PRIORIDAD, AHORRO Y TESORERÍA EN SIMULACIÓN (Jose 19/12/2026) = script sandbox 46
-- ----------------------------------------------------------------------
-- NUEVOS EN STOCK: compensación por prioridad (B), incentivo por ahorro (C) e incentivo por tesorería (D).
-- SOLO SIMULACIÓN (especificación de Jose 19/12/2026): la comisión que se congela al facturar sigue siendo A (8 % del
-- margen). B, C y D se calculan y se enseñan aparte hasta que Dirección apruebe activarlos.
--
-- Unidades equivalentes: mismo tipo Nuevo, marca, modelo y distribución (Jose 19/12), a la venta y con factura de compra.
-- Para la unidad U que se vende a un precio P en una fecha t0, contra cada alternativa equivalente X:
--   Escenario 1: vender U ahora y X dentro del horizonte (5 meses).  Escenario 2: vender X ahora y U dentro del horizonte.
--   Costes futuros de la unidad que espera, en ese horizonte:
--     intereses bancarios (tipo anual) sobre el capital pendiente entre el primer vencimiento y el pago definitivo;
--       reducen su margen futuro (y su comisión futura);
--     coste del capital propio (tipo anual) desde el pago definitivo (o desde ya si está pagada); NO reduce el margen.
--   Mejora = R1 − R2 (rendimiento conjunto con comisiones ordinarias). Se compara con la alternativa más desfavorable.
--   B = máx(0, mejor comisión ordinaria de las alternativas − A), solo si la mejora es mayor que B; si no, B = C = D = 0.
--   C = 25 % × (mejora − B).
--   D = mín(capital pendiente × % por días al pago definitivo, 50 % × (mejora − B − C)), solo si U no está pagada, no ha
--       vencido, el pago definitivo cae dentro del horizonte y el precio llega al PVP de BC.
--   Meses: completos según el calendario (del 19 de un mes al 19 del siguiente = 1) más días / 30.
-- Qué toca: funciones nuevas ventas_, parámetros nuevos y nueva versión de ventas_comision_venta_calc (script 44).

-- ---------------------------------------------------------------- 1. Parámetros (valores iniciales de simulación)
insert into public.ventas_parametro (clave, valor, descripcion) values
  ('ahorro_participacion',   0.25,   'Nuevos en stock (simulación): parte del ahorro para el comercial (C)'),
  ('interes_bancario_anual', 0.06,   'Nuevos en stock (simulación): tipo anual de la financiación'),
  ('coste_capital_anual',    0.06,   'Nuevos en stock (simulación): coste anual del capital propio'),
  ('horizonte_meses',        5,      'Nuevos en stock (simulación): meses estimados hasta vender la siguiente unidad'),
  ('tesoreria_120',          0.001,  'D: % del capital pendiente con 91-120 días al pago definitivo'),
  ('tesoreria_90',           0.002,  'D: % con 61-90 días'),
  ('tesoreria_60',           0.0035, 'D: % con 31-60 días'),
  ('tesoreria_30',           0.005,  'D: % con 0-30 días'),
  ('tesoreria_limite',       0.50,   'D: máximo, como parte del ahorro que queda tras B y C')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------- 2. Ayudas
create or replace function public.ventas_meses_entre(p_desde date, p_hasta date)
 returns numeric language sql immutable set search_path to 'public'
as $$
  select case when p_desde is null or p_hasta is null or p_hasta <= p_desde then 0
              else extract(year from age(p_hasta, p_desde)) * 12 + extract(month from age(p_hasta, p_desde))
                   + extract(day from age(p_hasta, p_desde)) / 30.0 end
$$;

-- Datos de un nuevo para la simulación (jsonb)
create or replace function public.ventas_nuevo_datos(p_no text)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object('no', d.no, 'marca', d.marca, 'modelo', d.modelo, 'distribucion', d.distribucion,
           'grupo', lower(coalesce(d.marca, '')) || '|' || lower(coalesce(d.modelo, '')) || '|' || lower(coalesce(d.distribucion, '')),
           'pvp', p.precio_venta, 'coste', p.coste_unitario, 'intereses', coalesce(d.intereses_cetelem, 0),
           'factura_compra', d.factura_compra_fecha, 'primer_vencimiento', v.primer_vencimiento, 'pago_vigente', v.pago_vigente,
           'pagado', coalesce(d.pagado, false), 'capital', v.capital_pendiente, 'semaforo', v.semaforo)
    from public.ventas_vehiculo_datos d
    left join public.ventas_producto p on p.no = d.no
    left join public.ventas_vehiculo_vencimiento v on v.no = d.no
   where d.no = p_no and lower(coalesce(d.tipo, '')) = 'nuevo'
$$;

-- Costes futuros de una unidad que espera de t0 a t1
create or replace function public.ventas_nuevo_coste_futuro(p_u jsonb, p_par jsonb, p_t0 date, p_t1 date)
 returns jsonb language plpgsql immutable set search_path to 'public'
as $$
declare pv date := (p_u ->> 'pago_vigente')::date; v1 date := (p_u ->> 'primer_vencimiento')::date;
        cap numeric := coalesce((p_u ->> 'capital')::numeric, 0); banco numeric := 0; propio numeric := 0; mb numeric := 0; mp numeric := 0;
begin
  if coalesce((p_u ->> 'pagado')::boolean, false) then
    mp := public.ventas_meses_entre(p_t0, p_t1);
    propio := coalesce((p_u ->> 'coste')::numeric, 0) * (p_par ->> 'coste_capital_anual')::numeric / 12 * mp;
  else
    mb := public.ventas_meses_entre(greatest(p_t0, coalesce(v1, p_t0)), least(p_t1, coalesce(pv, p_t1)));
    banco := cap * (p_par ->> 'interes_bancario_anual')::numeric / 12 * mb;
    if pv is not null then
      mp := public.ventas_meses_entre(greatest(p_t0, pv), p_t1);
      propio := cap * (p_par ->> 'coste_capital_anual')::numeric / 12 * mp;
    end if;
  end if;
  return jsonb_build_object('banco', round(banco, 2), 'propio', round(propio, 2), 'meses_banco', round(mb, 2), 'meses_propio', round(mp, 2));
end $$;

-- ---------------------------------------------------------------- 3. Simulación de una unidad
create or replace function public.ventas_nuevo_simular(p_no text, p_precio numeric, p_fecha date default current_date)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  par jsonb := public.ventas_param(); u jsonb; x jsonb; pct numeric; t0 date := coalesce(p_fecha, current_date); t1 date;
  m_u numeric; a numeric; fu jsonb; fx jsonb; m_x numeric; p_x numeric; r1 numeric; r2 numeric; mej numeric;
  mejora numeric := null; peor text; b_pot numeric := 0; alts jsonb := '[]'::jsonb; b numeric := 0; c numeric := 0; d numeric := 0;
  disp numeric := 0; dias int; pct_t numeric := 0; d_pot numeric := 0; d_lim numeric := 0; avisos text[] := '{}'; activo boolean := false;
begin
  u := public.ventas_nuevo_datos(p_no);
  if u is null then return jsonb_build_object('aplica', false, 'motivo', 'No es un nuevo'); end if;
  if u ->> 'factura_compra' is null then return jsonb_build_object('aplica', false, 'motivo', 'Bajo pedido: sin complementos'); end if;
  if u ->> 'coste' is null or p_precio is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin coste en BC o sin precio'); end if;
  pct := coalesce((par ->> 'comision_nuevo')::numeric, 0.08);
  t1 := (t0 + make_interval(months => coalesce((par ->> 'horizonte_meses')::int, 5)))::date;
  m_u := p_precio - (u ->> 'coste')::numeric - (u ->> 'intereses')::numeric;
  a := greatest(0, m_u) * pct;
  fu := public.ventas_nuevo_coste_futuro(u, par, t0, t1);
  for x in
    select public.ventas_nuevo_datos(s.no) from public.ventas_stock_prioridad s
     where s.no <> p_no and lower(coalesce(s.tipo, '')) = 'nuevo' and s.factura_compra_fecha is not null
  loop
    continue when x is null or x ->> 'grupo' <> u ->> 'grupo' or x ->> 'coste' is null;
    -- misma rebaja sobre el PVP que la unidad vendida
    p_x := case when coalesce((u ->> 'pvp')::numeric, 0) > 0 and coalesce((x ->> 'pvp')::numeric, 0) > 0
                then p_precio * (x ->> 'pvp')::numeric / (u ->> 'pvp')::numeric else p_precio end;
    m_x := p_x - (x ->> 'coste')::numeric - (x ->> 'intereses')::numeric;
    fx := public.ventas_nuevo_coste_futuro(x, par, t0, t1);
    r1 := (m_u - greatest(0, m_u) * pct)
        + (m_x - (fx ->> 'banco')::numeric - greatest(0, m_x - (fx ->> 'banco')::numeric) * pct) - (fx ->> 'propio')::numeric;
    r2 := (m_x - greatest(0, m_x) * pct)
        + (m_u - (fu ->> 'banco')::numeric - greatest(0, m_u - (fu ->> 'banco')::numeric) * pct) - (fu ->> 'propio')::numeric;
    mej := r1 - r2;
    b_pot := greatest(b_pot, greatest(0, m_x) * pct - a);
    if mejora is null or mej < mejora then mejora := mej; peor := x ->> 'no'; end if;
    alts := alts || jsonb_build_array(jsonb_build_object('no', x ->> 'no', 'semaforo', x ->> 'semaforo', 'precio', round(p_x, 2),
              'margen', round(m_x, 2), 'comision_ordinaria', round(greatest(0, m_x) * pct, 2),
              'coste_futuro', fx, 'mejora', round(mej, 2)));
  end loop;
  if mejora is null then
    avisos := array_append(avisos, 'Sin unidades equivalentes a la venta: solo comisión ordinaria');
  elsif mejora <= b_pot then
    avisos := array_append(avisos, 'Vender esta unidad no mejora lo suficiente a la alternativa: sin complementos');
  else
    activo := true;
    b := b_pot; disp := mejora - b;
    c := disp * coalesce((par ->> 'ahorro_participacion')::numeric, 0.25);
    dias := (u ->> 'pago_vigente')::date - t0;
    if coalesce((u ->> 'pagado')::boolean, false) or coalesce((u ->> 'capital')::numeric, 0) <= 0 then
      avisos := array_append(avisos, 'D: sin capital pendiente');
    elsif dias is null or dias < 0 then
      avisos := array_append(avisos, 'D: el pago definitivo ya ha vencido (solo con campaña autorizada)');
    elsif (u ->> 'pago_vigente')::date > t1 then
      avisos := array_append(avisos, 'D: el pago definitivo cae fuera del horizonte');
    elsif (u ->> 'pvp') is not null and p_precio < (u ->> 'pvp')::numeric then
      avisos := array_append(avisos, 'D: el precio no llega al PVP de BC');
    else
      pct_t := case when dias <= 30 then (par ->> 'tesoreria_30')::numeric when dias <= 60 then (par ->> 'tesoreria_60')::numeric
                    when dias <= 90 then (par ->> 'tesoreria_90')::numeric when dias <= 120 then (par ->> 'tesoreria_120')::numeric else 0 end;
      d_pot := (u ->> 'capital')::numeric * pct_t;
      d_lim := greatest(0, disp - c) * coalesce((par ->> 'tesoreria_limite')::numeric, 0.5);
      d := least(d_pot, d_lim);
    end if;
    if (u ->> 'pvp') is not null and p_precio < (u ->> 'pvp')::numeric then
      avisos := array_append(avisos, 'Precio por debajo del PVP de BC: los complementos no se activarían');
      b := 0; c := 0; d := 0; activo := false;
    end if;
  end if;
  return jsonb_build_object('aplica', true, 'simulacion', true, 'no', p_no, 'fecha', t0, 'horizonte_hasta', t1, 'precio', round(p_precio, 2),
    'margen', round(m_u, 2), 'a', round(a, 2), 'b', round(b, 2), 'c', round(c, 2), 'd', round(d, 2), 'total', round(a + b + c + d, 2),
    'activo', activo, 'mejora', round(mejora, 2), 'mejora_final', round(coalesce(mejora, 0) - b - c - d, 2), 'alternativa', peor,
    'compensacion_potencial', round(b_pot, 2), 'ahorro_disponible', round(disp, 2), 'dias_pago', dias, 'pct_tesoreria', pct_t,
    'tesoreria_potencial', round(d_pot, 2), 'tesoreria_limite', round(d_lim, 2), 'capital_pendiente', (u ->> 'capital')::numeric,
    'coste_futuro', fu, 'semaforo', u ->> 'semaforo', 'alternativas', alts, 'avisos', to_jsonb(avisos));
end $$;

-- Prioridad de venta de todos los nuevos en stock con equivalentes (simulación al PVP de BC, hoy)
create or replace function public.ventas_nuevo_prioridad()
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select coalesce(jsonb_agg(r order by r ->> 'grupo', (r ->> 'mejora')::numeric desc nulls last), '[]'::jsonb)
    from (select public.ventas_nuevo_simular(s.no, p.precio_venta) || jsonb_build_object('grupo', d.grupo_txt, 'marca', d.marca, 'modelo', d.modelo,
                                                                                    'distribucion', d.distribucion) as r
            from public.ventas_stock_prioridad s
            join public.ventas_producto p on p.no = s.no
            cross join lateral (select s.marca, s.modelo, s.distribucion,
                                       concat_ws(' · ', s.marca, s.modelo, s.distribucion) as grupo_txt) d
           where lower(coalesce(s.tipo, '')) = 'nuevo' and s.factura_compra_fecha is not null and p.precio_venta is not null) z
   where coalesce((r ->> 'aplica')::boolean, false) and jsonb_array_length(r -> 'alternativas') > 0
$$;

-- ---------------------------------------------------------------- 4. La comisión de la oportunidad lleva la simulación
create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  precio := coalesce(p_precio, round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2));
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal = 'ocasion' then pvp end, case when modal = 'ocasion' then esp end,
                                            o.gestion_liquidacion, o.gestion_gastos);
  if modal = 'nuevo_stock' and precio is not null then
    -- Simulación B + C + D (no se paga: la comisión total sigue siendo A)
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;

-- ---------------------------------------------------------------- 5. Permisos de ejecución (nunca anon)
revoke execute on function public.ventas_meses_entre(date, date), public.ventas_nuevo_datos(text),
  public.ventas_nuevo_coste_futuro(jsonb, jsonb, date, date), public.ventas_nuevo_simular(text, numeric, date),
  public.ventas_nuevo_prioridad(), public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;
grant execute on function public.ventas_nuevo_simular(text, numeric, date), public.ventas_nuevo_prioridad() to authenticated;


-- ======================================================================
-- 33. VENCIMIENTOS SIN VENDIDOS Y FECHAS DE LIQUIDACIONES ESPECIALES (19/12/2026)
--     Script sandbox: sql/ventas_sandbox_47_vencimientos_vendidos.sql
-- ======================================================================
-- Correcciones de la prueba de Jose (19/12/2026):
--   1. Vencimientos de nuevos: solo los que siguen siendo nuestros. Fuera los que en BC tienen salida
--      (vendidos o consumidos en el ensamblado a alquiler) y los bloqueados. Columna nueva con_pedido_venta
--      (vendido con señal y pedido de venta, aún sin factura: se sigue debiendo al fabricante).
--   2. Liquidaciones especiales: «hasta» no puede ser anterior a «desde».
-- Qué toca: solo objetos ventas_ (vista y tabla de este CRM). Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Vista de vencimientos
create or replace view public.ventas_vehiculo_vencimiento with (security_invoker = true) as
with par as (select public.ventas_param() p),
cap as (
  select distinct on (bastidor_norm) bastidor_norm, capital_pendiente, fin as capital_fecha
    from public.ventas_cetelem_movimiento
   where bastidor_norm is not null and capital_pendiente is not null
   order by bastidor_norm, fin desc, id desc),
base as (
  select d.no, d.marca, d.modelo, d.bastidor, d.pagado, d.fecha_pagado, d.intereses_cetelem,
         d.factura_compra_no, d.factura_compra_fecha, d.factura_compra_vencimiento as primer_vencimiento,
         fc.importe_con_iva as factura_importe,
         (d.factura_compra_fecha + make_interval(months => coalesce((par.p ->> 'pago_definitivo_meses')::int, 12)))::date as pago_definitivo,
         pr.estado as prorroga_estado, pr.fecha_solicitud as prorroga_solicitud, pr.fecha_concesion as prorroga_concesion, pr.nota as prorroga_nota,
         case when pr.estado = 'concedida'
              then (d.factura_compra_fecha + make_interval(months => coalesce((par.p ->> 'pago_definitivo_meses')::int, 12)
                                                                + coalesce(pr.meses, (par.p ->> 'prorroga_meses')::int, 4)))::date end as pago_prorrogado,
         cap.capital_pendiente as capital_cetelem, cap.capital_fecha,
         coalesce(vp.cant_pedido_venta, 0) > 0 as con_pedido_venta,
         par.p
    from public.ventas_vehiculo_datos d
    cross join par
    left join lateral (
      select f.importe_con_iva from public.ventas_bc_factura_compra f
       where f.vehiculo_bc_no = d.no and coalesce(f.factura_no, f.no) = d.factura_compra_no limit 1) fc on true
    left join public.ventas_vehiculo_prorroga pr on pr.vehiculo_bc_no = d.no
    left join cap on cap.bastidor_norm = public.ventas_norm(d.bastidor)
    left join public.ventas_producto vp on vp.no = d.no
   where lower(coalesce(d.tipo, '')) = 'nuevo'
     -- Solo los que siguen siendo nuestros: fuera los vendidos o consumidos en BC (salida) y los bloqueados
     and not coalesce(vp.con_salida, false) and not coalesce(vp.bloqueado, false))
select b.no, b.marca, b.modelo, b.bastidor, b.factura_compra_no, b.factura_compra_fecha, b.primer_vencimiento,
       b.pago_definitivo, b.prorroga_estado, b.prorroga_solicitud, b.prorroga_concesion, b.prorroga_nota, b.pago_prorrogado,
       coalesce(b.pago_prorrogado, b.pago_definitivo) as pago_vigente,
       coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date as dias_pago,
       b.primer_vencimiento - current_date as dias_primer_vencimiento,
       b.pagado, b.fecha_pagado, b.intereses_cetelem,
       case when b.pagado then 0 else coalesce(b.capital_cetelem, b.factura_importe) end as capital_pendiente,
       case when b.capital_cetelem is not null then 'cetelem' when b.factura_importe is not null then 'factura' end as capital_origen,
       case
         when b.pagado then 'pagado'
         when b.factura_compra_fecha is null then 'pedido'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) < current_date then 'vencido'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_critico')::int then 'critico'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_urgente')::int then 'urgente'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_preferente')::int then 'preferente'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_preventivo')::int then 'preventivo'
         when coalesce(b.intereses_cetelem, 0) > 0 or (b.primer_vencimiento is not null and b.primer_vencimiento < current_date) then 'financiado'
         else 'sin_vencer' end as semaforo
  , b.con_pedido_venta
  from base b;
revoke all on public.ventas_vehiculo_vencimiento from anon;
grant select on public.ventas_vehiculo_vencimiento to authenticated;

-- ---------------------------------------------------------------- 2. Fechas de las liquidaciones especiales
-- NOT VALID: no revisa las filas que ya hay (si hay alguna mal, quítala desde Dirección); sí las nuevas y los cambios.
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_comision_especial_fechas') then
    alter table public.ventas_comision_especial
      add constraint ventas_comision_especial_fechas check (hasta is null or hasta >= desde) not valid;
  end if;
end $$;


-- ======================================================================
-- 34. LIQUIDACIONES ESPECIALES PARA TODOS LOS TIPOS (19/12/2026)
--     Script sandbox: sql/ventas_sandbox_48_especiales_todos.sql
-- ======================================================================
-- Liquidaciones especiales por vehículo para TODOS los tipos (Jose 19/12/2026):
--   Ocasión y nuevos: un % del margen que SUSTITUYE al ordinario (ocasión: el de los días; nuevos: el 8 %)
--                     si el precio llega a su precio objetivo (vacío = PVP de BC).
--   Alquiler:         un importe fijo en € que se SUMA a la comisión A + B + C del cuadro.
--   Vigencia por el mes de la factura (fecha de transmisión), igual que el resto.
-- Qué toca: solo objetos ventas_ (tabla de este CRM y funciones). Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Importe en € (alquiler) y % opcional
alter table public.ventas_comision_especial add column if not exists importe numeric(10,2);   -- alquiler: € que se suman
alter table public.ventas_comision_especial alter column porcentaje drop not null;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_comision_especial_valor') then
    alter table public.ventas_comision_especial
      add constraint ventas_comision_especial_valor check (porcentaje is not null or importe is not null) not valid;
  end if;
end $$;

-- ---------------------------------------------------------------- 2. Fórmula: el % especial también en nuevos
create or replace function public.ventas_comision_venta_formula(p_par jsonb, p_modalidad text, p_precio numeric, p_coste numeric,
  p_intereses numeric, p_dias int, p_objetivo numeric, p_especial jsonb, p_liquidacion numeric, p_gastos numeric)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare margen numeric; pct numeric; pct_tramo numeric; origen text := 'ordinario'; com numeric; avisos text[] := '{}';
        tope numeric := coalesce((p_par ->> 'ocasion_tope_bajo_objetivo')::numeric, 0.08); esp_obj numeric;
begin
  if p_precio is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin precio de venta'); end if;
  if p_modalidad in ('nuevo_pedido', 'nuevo_stock', 'ocasion') then
    if p_coste is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin coste unitario en BC'); end if;
    margen := p_precio - p_coste - coalesce(p_intereses, 0);
    if p_modalidad = 'ocasion' then
      if p_dias is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin fecha de compra del vehículo de ocasión'); end if;
      select porcentaje into pct_tramo from public.ventas_comision_ocasion_tramo
       where dias_desde <= p_dias and (dias_hasta is null or dias_hasta >= p_dias) order by dias_desde desc limit 1;
      pct_tramo := coalesce(pct_tramo, 0); pct := pct_tramo;
      esp_obj := coalesce((p_especial ->> 'precio_objetivo')::numeric, p_objetivo);
      if p_especial is not null and (p_especial ->> 'porcentaje') is not null and (esp_obj is null or p_precio >= esp_obj) then
        pct := (p_especial ->> 'porcentaje')::numeric; origen := 'especial';
      else
        if p_especial is not null then avisos := array_append(avisos, 'Liquidación especial sin aplicar: precio por debajo de su objetivo'); end if;
        if p_objetivo is not null and p_precio < p_objetivo and pct > tope then
          pct := tope; origen := 'tope';
          avisos := array_append(avisos, 'Por debajo del PVP: el % se limita al ' || replace(trim(trailing '.' from trim(trailing '0' from (tope * 100)::text)), '.', ',') || ' %');
        end if;
      end if;
    else
      pct := coalesce((p_par ->> 'comision_nuevo')::numeric, 0.08);
      -- Liquidación especial de un nuevo (Jose 19/12/2026): su % sustituye al ordinario si el precio llega a su objetivo
      esp_obj := coalesce((p_especial ->> 'precio_objetivo')::numeric, p_objetivo);
      if p_especial is not null and (p_especial ->> 'porcentaje') is not null then
        if esp_obj is null or p_precio >= esp_obj then
          pct := (p_especial ->> 'porcentaje')::numeric; origen := 'especial';
        else
          avisos := array_append(avisos, 'Liquidación especial sin aplicar: precio por debajo de su objetivo');
        end if;
      end if;
    end if;
  elsif p_modalidad = 'gestion' then
    if p_liquidacion is null then return jsonb_build_object('aplica', false, 'motivo', 'Falta la liquidación al propietario'); end if;
    margen := p_precio - p_liquidacion - coalesce(p_gastos, 0);
    pct := coalesce((p_par ->> 'comision_gestion')::numeric, 0.06);
  else
    return jsonb_build_object('aplica', false, 'motivo', 'Tipo de vehículo sin comisión definida');
  end if;
  if margen < 0 then avisos := array_append(avisos, 'Margen negativo: sin comisión'); end if;
  com := greatest(0, margen) * pct;
  return jsonb_build_object('aplica', true, 'modalidad', p_modalidad, 'precio_real', round(p_precio, 2),
    'coste', p_coste, 'intereses', round(coalesce(p_intereses, 0), 2), 'liquidacion', p_liquidacion, 'gastos', p_gastos,
    'margen', round(margen, 2), 'dias', p_dias, 'precio_objetivo', p_objetivo,
    'porcentaje', pct, 'porcentaje_tramo', pct_tramo, 'porcentaje_origen', origen, 'especial', p_especial,
    'comision_total', round(com, 2), 'rendimiento', round(margen - com, 2), 'avisos', to_jsonb(avisos));
end $$;

-- ---------------------------------------------------------------- 3. Comisión de una oportunidad: especial para nuevos
create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  precio := coalesce(p_precio, round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2));
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'importe', e.importe, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            o.gestion_liquidacion, o.gestion_gastos);
  if modal = 'nuevo_stock' and precio is not null then
    -- Simulación B + C + D (no se paga: la comisión total sigue siendo A)
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;


-- ---------------------------------------------------------------- 4. Punto de entrada: alquiler + importe especial
create or replace function public.ventas_comision_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare veh text; t text; r jsonb; trans date; esp jsonb;
begin
  select coalesce(vehiculo_bc_no, p_vehiculo) into veh from public.ventas_oportunidad where id = p_op;
  select tipo into t from public.ventas_vehiculo_datos where no = veh;
  if lower(coalesce(t, '')) = 'alquiler' then
    r := public.ventas_comision_alq_calc(p_op, p_precio, p_vehiculo) || jsonb_build_object('modalidad', 'alquiler');
    if coalesce((r ->> 'aplica')::boolean, true) and r ? 'comision_total' then
      trans := coalesce((r ->> 'transmision')::date, current_date);
      select jsonb_build_object('id', e.id, 'importe', e.importe, 'desde', e.desde, 'hasta', e.hasta, 'motivo', e.motivo,
                                'autorizado_por', e.autorizado_por) into esp
        from public.ventas_comision_especial e
       where e.vehiculo_bc_no = veh and e.importe is not null and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
       order by e.desde desc, e.id desc limit 1;
      if esp is not null then
        r := r || jsonb_build_object('especial', esp, 'especial_importe', (esp ->> 'importe')::numeric,
                                     'comision_total', round((r ->> 'comision_total')::numeric + (esp ->> 'importe')::numeric, 2),
                                     'neto_despues_comision', round((r ->> 'neto_despues_comision')::numeric - (esp ->> 'importe')::numeric, 2));
      end if;
    end if;
    return r;
  end if;
  return public.ventas_comision_venta_calc(p_op, p_precio, p_vehiculo);
end $$;

-- ---------------------------------------------------------------- 5. Permisos de ejecución (nunca anon)
revoke execute on function public.ventas_comision_venta_formula(jsonb, text, numeric, numeric, numeric, int, numeric, jsonb, numeric, numeric),
  public.ventas_comision_venta_calc(uuid, numeric, text), public.ventas_comision_calc(uuid, numeric, text) from public, anon;


-- ======================================================================
-- 35. «PAGADO» AUTOMÁTICO DE LOS NUEVOS DESDE BC (20/12/2026)
--     Script sandbox: sql/ventas_sandbox_49_pagado_bc.sql
-- ======================================================================
-- «Pagado» automático de los NUEVOS desde BC (Jose 19-20/12/2026). Sustituye al «pagado manual» en los nuevos.
--   La carga diaria lee de BC (solo GET) los movimientos de proveedor de cada factura de compra de autocaravana:
--   si está abierta, cuánto queda; si está liquidada, con qué pagos y desde qué banco / cuenta contable.
--   · Liquidada por BANCO (p. ej. B060, cuenta 572…)          → pagado, con la fecha del pago.
--   · Liquidada por PÓLIZA (cuenta 520… «Deuda Pólizas», B140) → financiado: la deuda pasa a Cetelem y solo queda
--     pagado con el abono total del extracto de Cetelem (aunque el extracto aún no esté cargado).
--   · Mezcla de los dos → «mixta»: cuenta como póliza (no pagado) hasta el abono total.
--   El «pagado manual» deja de contar para los nuevos (sigue para gestión de venta y altas manuales).
-- Qué toca: columnas nuevas en ventas_bc_factura_compra (tabla de este CRM), función nueva de carga (solo service_role),
-- nueva versión de la vista ventas_vehiculo_datos (mismas columnas + 3 al final). Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Columnas de la liquidación
alter table public.ventas_bc_factura_compra add column if not exists liquidacion_tipo text;      -- abierta | banco | poliza | confirming | mixta | abonada | sin_pago
alter table public.ventas_bc_factura_compra add column if not exists fecha_liquidacion date;
alter table public.ventas_bc_factura_compra add column if not exists liquidacion_banco text;     -- banco(s) del pago, p. ej. B060
alter table public.ventas_bc_factura_compra add column if not exists liquidacion_detalle jsonb;  -- pagos: documento, fecha, importe, banco, cuenta
alter table public.ventas_bc_factura_compra add column if not exists liquidacion_leida_at timestamptz;

-- ---------------------------------------------------------------- 2. Carga desde la Edge Function (solo service_role)
-- p_filas: [{empresa, factura_no, abierta, pendiente, pagos: [{documento, fecha, importe, banco, cuenta}]}]
create or replace function public.ventas_bc_sync_liquidaciones(p_filas jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare e jsonb; tipo text; n_banco int := 0; n_poliza int := 0; n_abierta int := 0; n_mixta int := 0; n_sin int := 0; n_abonada int := 0; n int;
        pol int; ban int; conf int; n_conf int := 0;
begin
  for e in select * from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) loop
    if coalesce((e ->> 'abierta')::boolean, true) then
      tipo := 'abierta';
    else
      -- Póliza = banco de las pólizas Cetelem (B140 Benimar, B150 Trigano; Jose 20/12/2026) o cuenta contable 520…
      -- («Deuda Pólizas Crédito Dispuesto»), por si se abre otra póliza
      -- Confirming = cuenta 5200006 (Jose 20/12/2026): pagado al vencimiento del confirming.
      -- Póliza = bancos de las pólizas Cetelem o cualquier otra cuenta 520…. Banco = pago con banco identificado que no es
      -- póliza. Un pago sin banco identificado no cuenta como banco.
      select count(*) filter (where coalesce(x ->> 'cuenta', '') <> '5200006'
                                and (coalesce(x ->> 'cuenta', '') like '520%' or coalesce(x ->> 'banco', '') in ('B140', 'B150'))),
             count(*) filter (where nullif(x ->> 'banco', '') is not null and coalesce(x ->> 'cuenta', '') not like '520%'
                                and coalesce(x ->> 'banco', '') not in ('B140', 'B150')),
             count(*) filter (where coalesce(x ->> 'cuenta', '') = '5200006')
        into pol, ban, conf from jsonb_array_elements(coalesce(e -> 'pagos', '[]'::jsonb)) x;
      -- Cerrada solo con abonos = factura anulada (abonada); cerrada sin pago identificado = sin_pago. Ninguna es pagada.
      tipo := case when pol > 0 and (ban > 0 or conf > 0) then 'mixta' when pol > 0 then 'poliza'
                   when conf > 0 then 'confirming' when ban > 0 then 'banco'
                   when jsonb_array_length(coalesce(e -> 'abonos', '[]'::jsonb)) > 0 and jsonb_array_length(coalesce(e -> 'pagos', '[]'::jsonb)) = 0 then 'abonada'
                   else 'sin_pago' end;
    end if;
    update public.ventas_bc_factura_compra f
       set liquidacion_tipo = tipo,
           pendiente = case when tipo = 'abierta' then nullif(e ->> 'pendiente', '')::numeric else 0 end,
           -- Confirming: la fecha que cuenta es la de su vencimiento (si no viene, la del pago)
           fecha_liquidacion = case when tipo = 'abierta' then null
                                    else (select max(coalesce(case when tipo = 'confirming' then nullif(x ->> 'vto', '')::date end, (x ->> 'fecha')::date))
                                            from jsonb_array_elements(coalesce(e -> 'pagos', '[]'::jsonb)) x) end,
           liquidacion_banco = case when tipo = 'abierta' then null
                                    else (select string_agg(distinct x ->> 'banco', ', ') from jsonb_array_elements(coalesce(e -> 'pagos', '[]'::jsonb)) x) end,
           liquidacion_detalle = case when tipo = 'abierta' then null else jsonb_build_object('pagos', e -> 'pagos', 'abonos', e -> 'abonos') end,
           liquidacion_leida_at = now()
     where f.empresa = e ->> 'empresa' and f.factura_no = e ->> 'factura_no';
    get diagnostics n = row_count;
    if n > 0 then
      if tipo = 'abierta' then n_abierta := n_abierta + 1; elsif tipo = 'banco' then n_banco := n_banco + 1;
      elsif tipo = 'poliza' then n_poliza := n_poliza + 1; elsif tipo = 'mixta' then n_mixta := n_mixta + 1;
      elsif tipo = 'abonada' then n_abonada := n_abonada + 1; elsif tipo = 'confirming' then n_conf := n_conf + 1;
      else n_sin := n_sin + 1; end if;
    end if;
  end loop;
  return jsonb_build_object('abiertas', n_abierta, 'banco', n_banco, 'poliza', n_poliza, 'mixta', n_mixta, 'sin_pago', n_sin, 'abonada', n_abonada, 'confirming', n_conf);
end $$;
revoke all on function public.ventas_bc_sync_liquidaciones(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_liquidaciones(jsonb) to service_role;

-- ---------------------------------------------------------------- 3. Vista de datos del vehículo: «pagado» de los nuevos
create or replace view public.ventas_vehiculo_datos with (security_invoker = true) as
with cet as (
  select bastidor_norm,
         round(sum(intereses), 2)                                       as intereses,
         min(inicio) filter (where intereses > 0)                       as primer_interes,
         max(fin) filter (where intereses > 0)                          as ultimo_interes,
         min(inicio) filter (where motivo ilike 'abono total%')         as fecha_abono_total,
         min(fecha_financiacion)                                        as fecha_financiacion
    from public.ventas_cetelem_movimiento
   where bastidor_norm is not null
   group by bastidor_norm)
select b.no,
       coalesce(p.marca, v.marca) as marca, coalesce(p.modelo, v.modelo) as modelo, coalesce(p.tipo, v.tipo) as tipo,
       coalesce(p.carroceria, v.carroceria) as carroceria, coalesce(p.distribucion, v.distribucion) as distribucion,
       coalesce(p.motor, v.motor) as motor, coalesce(p.chasis, v.chasis) as chasis, coalesce(p.bastidor, v.bastidor) as bastidor,
       coalesce(p.matricula, v.matricula) as matricula, coalesce(p.codigo_ac, v.codigo_ac) as codigo_ac,
       p.no is not null as en_bc, p.inventario, p.precio_venta, p.primera_vez,
       v.fecha_stock as fecha_stock_manual,
       -- Alquiler: la entrada es la puesta en alquiler de HQ (Jose 11/12 y 13/12/2026)
       coalesce(v.fecha_stock,
                case when lower(coalesce(p.tipo, v.tipo, '')) = 'alquiler' then hq.fecha_entrada end,
                fc.fecha, cet.fecha_financiacion, p.primera_vez) as fecha_stock,
       -- Ocasión: siempre pagado, porque entra a cambio de una venta nuestra (Jose 13/12/2026)
       -- Nuevos (Jose 19/12/2026): pagado = abono total en Cetelem, o factura de compra liquidada en BC por BANCO
       -- (si la liquida una póliza, la deuda pasa a Cetelem: financiado). Sin «pagado manual» para los nuevos.
       lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion')
         or (coalesce(v.pagado_manual, false) and lower(coalesce(p.tipo, v.tipo, '')) <> 'nuevo')
         or cet.fecha_abono_total is not null
         or (fc.liquidacion_tipo = 'banco' and cet.bastidor_norm is null)
         or (fc.liquidacion_tipo = 'confirming' and fc.fecha_liquidacion <= current_date and cet.bastidor_norm is null) as pagado,
       case when lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion') then 'ocasion'
            when cet.fecha_abono_total is not null then 'cetelem'
            when fc.liquidacion_tipo = 'banco' and cet.bastidor_norm is null then 'bc_banco'
            when fc.liquidacion_tipo = 'confirming' and fc.fecha_liquidacion <= current_date and cet.bastidor_norm is null then 'bc_confirming'
            when coalesce(v.pagado_manual, false) and lower(coalesce(p.tipo, v.tipo, '')) <> 'nuevo' then 'manual' end as pagado_origen,
       coalesce(cet.fecha_abono_total,
                case when fc.liquidacion_tipo in ('banco', 'confirming') and fc.fecha_liquidacion <= current_date and cet.bastidor_norm is null then fc.fecha_liquidacion end,
                case when lower(coalesce(p.tipo, v.tipo, '')) <> 'nuevo' then v.pagado_at::date end) as fecha_pagado,
       v.nota,
       coalesce(fc.factura_no, fc.no) as factura_compra_no, fc.fecha as factura_compra_fecha, fc.vencimiento as factura_compra_vencimiento,
       fc.pendiente as factura_compra_pendiente,
       cet.bastidor_norm is not null as en_cetelem, cet.fecha_financiacion, cet.primer_interes, cet.ultimo_interes,
       cet.fecha_abono_total, coalesce(cet.intereses, 0) as intereses_cetelem,
       hq.codigo as hq_codigo, hq.estatus as hq_estatus, hq.fecha_entrada as hq_fecha_entrada,
       (hq.fecha_entrada + interval '23 months')::date as alquiler_optimo,
       (hq.fecha_entrada + interval '24 months')::date as alquiler_limite,
       -- Liquidación de la factura de compra en BC (script 49)
       fc.liquidacion_tipo as factura_compra_liquidacion, fc.fecha_liquidacion as factura_compra_fecha_liquidacion,
       fc.liquidacion_banco as factura_compra_banco_liquidacion
  from (select no from public.ventas_producto union select vehiculo_bc_no from public.ventas_vehiculo) b
  left join public.ventas_producto p on p.no = b.no
  left join public.ventas_vehiculo v on v.vehiculo_bc_no = b.no
  left join lateral (
    select f.* from public.ventas_bc_factura_compra f
     where f.vehiculo_bc_no = b.no
        -- Por bastidor solo si NO es nuevo (alquiler: la factura es de la ACT original). Un nuevo solo tiene la suya:
        -- en BC hay bastidores repetidos entre unidades (Jose 20/12/2026: ACT27RTKR267TL02 cogía la factura de otra).
        or (lower(coalesce(p.tipo, v.tipo, '')) <> 'nuevo' and coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(f.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
     order by (f.vehiculo_bc_no = b.no) desc, (f.liquidacion_tipo is not distinct from 'abonada'), f.interempresa, f.fecha desc nulls last limit 1) fc on true   -- la suya, no anulada; luego la del fabricante
  left join cet on cet.bastidor_norm = public.ventas_norm(coalesce(p.bastidor, v.bastidor))
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (coalesce(p.codigo_ac, v.codigo_ac) is not null and h.codigo = coalesce(p.codigo_ac, v.codigo_ac))
        or (coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(h.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
        or (coalesce(p.matricula, v.matricula) is not null
            and public.ventas_norm(h.matricula) = public.ventas_norm(coalesce(p.matricula, v.matricula)))
     limit 1) hq on true;

-- «Revisar en BC»: también bastidores repetidos (20/12/2026)
create or replace view public.ventas_vehiculo_revisar with (security_invoker = true) as
select p.no, p.descripcion, p.marca, p.modelo, p.tipo, p.grupo_contable, p.inventario, p.cant_pedido_compra,
       p.precio_venta, p.modificado_bc, p.primera_vez,
       'Sin temporada en BC: rellénala en BC o bloquea el producto' as motivo, p.empresa
  from public.ventas_bc_producto p
 where not p.bloqueado and lower(coalesce(p.tipo, '')) = 'nuevo'
   and not p.con_salida and coalesce(p.cant_pedido_venta, 0) <= 0
   and coalesce(p.inventario, 0) < 1 and nullif(trim(p.temporada), '') is null
union all
-- Bastidor repetido entre unidades vivas (sin salida ni bloqueo): error al dar de alta copiando otro vehículo
-- (Jose 20/12/2026). Hasta corregirlo en BC, Cetelem y la factura pueden cruzarse con la unidad equivocada.
select p.no, p.descripcion, p.marca, p.modelo, p.tipo, p.grupo_contable, p.inventario, p.cant_pedido_compra,
       p.precio_venta, p.modificado_bc, p.primera_vez,
       'Bastidor repetido con ' || r.otros || ': corrígelo en BC' as motivo, p.empresa
  from public.ventas_bc_producto p
  join lateral (
    select string_agg(o.no, ', ' order by o.no) as otros from public.ventas_bc_producto o
     where o.no <> p.no and not o.bloqueado and not o.con_salida
       and public.ventas_norm(o.bastidor) = public.ventas_norm(p.bastidor)) r on r.otros is not null
 where not p.bloqueado and not p.con_salida and nullif(trim(p.bastidor), '') is not null;
revoke all on public.ventas_vehiculo_revisar from anon;
grant select on public.ventas_vehiculo_revisar to authenticated;


-- ======================================================================
-- 36. REVISIÓN DE JOSE 20/12/2026, TANDA 1: FACTURA ÚNICA Y ALQUILER PAGADO SALVO RENTING
--     Script sandbox: sql/ventas_sandbox_50_revision_tanda1.sql
-- ======================================================================
-- Revisión de Jose del 20/12/2026, tanda 1:
--   1. Una factura de venta de BC solo puede estar en UNA oportunidad (no anulada).
--   2. Alquiler: siempre pagado salvo renting (alguna factura de su bastidor «sin pago» en BC, p. ej. CB-006: FC26-0027 con Camper Ibérica).
--      El «pagado manual» deja de contar también en alquiler.
-- Qué toca: función y trigger NUEVOS sobre ventas_oportunidad (tabla de este CRM) y nueva versión de la vista
-- ventas_vehiculo_datos (mismas columnas). Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Factura de venta única
create or replace function public.ventas_oportunidad_factura_unica()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare otra bigint;
begin
  if new.factura_bc_no is not null and not new.anulada
     and (tg_op = 'INSERT' or old.factura_bc_no is distinct from new.factura_bc_no or old.anulada) then
    select o.numero into otra from public.ventas_oportunidad o
     where o.factura_bc_no = new.factura_bc_no and o.id <> new.id and not o.anulada limit 1;
    if found then
      raise exception 'La factura % ya está en la oportunidad %', regexp_replace(new.factura_bc_no, '^.*/', ''), otra;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ventas_oportunidad_factura_unica on public.ventas_oportunidad;
create trigger ventas_oportunidad_factura_unica before insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_factura_unica();
revoke execute on function public.ventas_oportunidad_factura_unica() from public, anon;

-- ---------------------------------------------------------------- 2. Vista de datos del vehículo: alquiler pagado salvo renting
create or replace view public.ventas_vehiculo_datos with (security_invoker = true) as
with cet as (
  select bastidor_norm,
         round(sum(intereses), 2)                                       as intereses,
         min(inicio) filter (where intereses > 0)                       as primer_interes,
         max(fin) filter (where intereses > 0)                          as ultimo_interes,
         min(inicio) filter (where motivo ilike 'abono total%')         as fecha_abono_total,
         min(fecha_financiacion)                                        as fecha_financiacion
    from public.ventas_cetelem_movimiento
   where bastidor_norm is not null
   group by bastidor_norm)
select b.no,
       coalesce(p.marca, v.marca) as marca, coalesce(p.modelo, v.modelo) as modelo, coalesce(p.tipo, v.tipo) as tipo,
       coalesce(p.carroceria, v.carroceria) as carroceria, coalesce(p.distribucion, v.distribucion) as distribucion,
       coalesce(p.motor, v.motor) as motor, coalesce(p.chasis, v.chasis) as chasis, coalesce(p.bastidor, v.bastidor) as bastidor,
       coalesce(p.matricula, v.matricula) as matricula, coalesce(p.codigo_ac, v.codigo_ac) as codigo_ac,
       p.no is not null as en_bc, p.inventario, p.precio_venta, p.primera_vez,
       v.fecha_stock as fecha_stock_manual,
       -- Alquiler: la entrada es la puesta en alquiler de HQ (Jose 11/12 y 13/12/2026)
       coalesce(v.fecha_stock,
                case when lower(coalesce(p.tipo, v.tipo, '')) = 'alquiler' then hq.fecha_entrada end,
                fc.fecha, cet.fecha_financiacion, p.primera_vez) as fecha_stock,
       -- Ocasión: siempre pagado, porque entra a cambio de una venta nuestra (Jose 13/12/2026)
       -- Nuevos (Jose 19/12/2026): pagado = abono total en Cetelem, o factura de compra liquidada en BC por BANCO
       -- (si la liquida una póliza, la deuda pasa a Cetelem: financiado). Sin «pagado manual» para los nuevos.
       -- Alquiler (Jose 20/12/2026): siempre pagado salvo RENTING (su factura original queda «sin pago» en BC hasta liquidarlo)
       lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion')
         or (lower(coalesce(p.tipo, v.tipo, '')) = 'alquiler' and rent.factura_no is null)
         or (coalesce(v.pagado_manual, false) and lower(coalesce(p.tipo, v.tipo, '')) not in ('nuevo', 'alquiler'))
         or cet.fecha_abono_total is not null
         or (fc.liquidacion_tipo = 'banco' and cet.bastidor_norm is null)
         or (fc.liquidacion_tipo = 'confirming' and fc.fecha_liquidacion <= current_date and cet.bastidor_norm is null) as pagado,
       case when lower(coalesce(p.tipo, v.tipo, '')) in ('ocasión','ocasion') then 'ocasion'
            when lower(coalesce(p.tipo, v.tipo, '')) = 'alquiler' and rent.factura_no is not null then 'renting'
            when lower(coalesce(p.tipo, v.tipo, '')) = 'alquiler' then 'alquiler'
            when cet.fecha_abono_total is not null then 'cetelem'
            when fc.liquidacion_tipo = 'banco' and cet.bastidor_norm is null then 'bc_banco'
            when fc.liquidacion_tipo = 'confirming' and fc.fecha_liquidacion <= current_date and cet.bastidor_norm is null then 'bc_confirming'
            when coalesce(v.pagado_manual, false) and lower(coalesce(p.tipo, v.tipo, '')) not in ('nuevo', 'alquiler') then 'manual' end as pagado_origen,
       coalesce(cet.fecha_abono_total,
                case when fc.liquidacion_tipo in ('banco', 'confirming') and fc.fecha_liquidacion <= current_date and cet.bastidor_norm is null then fc.fecha_liquidacion end,
                case when lower(coalesce(p.tipo, v.tipo, '')) not in ('nuevo', 'alquiler') then v.pagado_at::date end) as fecha_pagado,
       v.nota,
       coalesce(fc.factura_no, fc.no) as factura_compra_no, fc.fecha as factura_compra_fecha, fc.vencimiento as factura_compra_vencimiento,
       fc.pendiente as factura_compra_pendiente,
       cet.bastidor_norm is not null as en_cetelem, cet.fecha_financiacion, cet.primer_interes, cet.ultimo_interes,
       cet.fecha_abono_total, coalesce(cet.intereses, 0) as intereses_cetelem,
       hq.codigo as hq_codigo, hq.estatus as hq_estatus, hq.fecha_entrada as hq_fecha_entrada,
       (hq.fecha_entrada + interval '23 months')::date as alquiler_optimo,
       (hq.fecha_entrada + interval '24 months')::date as alquiler_limite,
       -- Liquidación de la factura de compra en BC (script 49)
       fc.liquidacion_tipo as factura_compra_liquidacion, fc.fecha_liquidacion as factura_compra_fecha_liquidacion,
       fc.liquidacion_banco as factura_compra_banco_liquidacion
  from (select no from public.ventas_producto union select vehiculo_bc_no from public.ventas_vehiculo) b
  left join public.ventas_producto p on p.no = b.no
  left join public.ventas_vehiculo v on v.vehiculo_bc_no = b.no
  left join lateral (
    select f.* from public.ventas_bc_factura_compra f
     where f.vehiculo_bc_no = b.no
        -- Por bastidor solo si NO es nuevo (alquiler: la factura es de la ACT original). Un nuevo solo tiene la suya:
        -- en BC hay bastidores repetidos entre unidades (Jose 20/12/2026: ACT27RTKR267TL02 cogía la factura de otra).
        or (lower(coalesce(p.tipo, v.tipo, '')) <> 'nuevo' and coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(f.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
     order by (f.vehiculo_bc_no = b.no) desc, (f.liquidacion_tipo is not distinct from 'abonada'), f.interempresa, f.fecha desc nulls last limit 1) fc on true   -- la suya, no anulada; luego la del fabricante
  left join cet on cet.bastidor_norm = public.ventas_norm(coalesce(p.bastidor, v.bastidor))
  -- Renting (Jose 20/12/2026): alguna factura de compra de su bastidor sigue «sin pago» en BC (p. ej. CB-006: FC26-0026
  -- pagada por banco y FC26-0027, el renting con Camper Ibérica, sin pagar hasta liquidarlo)
  left join lateral (
    select coalesce(f.factura_no, f.no) as factura_no from public.ventas_bc_factura_compra f
     where lower(coalesce(p.tipo, v.tipo, '')) = 'alquiler' and f.liquidacion_tipo = 'sin_pago'
       and coalesce(p.bastidor, v.bastidor) is not null
       and public.ventas_norm(f.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor))
     limit 1) rent on true
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (coalesce(p.codigo_ac, v.codigo_ac) is not null and h.codigo = coalesce(p.codigo_ac, v.codigo_ac))
        or (coalesce(p.bastidor, v.bastidor) is not null
            and public.ventas_norm(h.bastidor) = public.ventas_norm(coalesce(p.bastidor, v.bastidor)))
        or (coalesce(p.matricula, v.matricula) is not null
            and public.ventas_norm(h.matricula) = public.ventas_norm(coalesce(p.matricula, v.matricula)))
     limit 1) hq on true;

-- Comprobación: facturas que ya están en más de una oportunidad (corregir a mano antes de tocarlas)
-- select factura_bc_no, array_agg(numero) from public.ventas_oportunidad
--  where factura_bc_no is not null and not anulada group by 1 having count(*) > 1;
-- Alquileres en renting:
-- select no, pagado, pagado_origen, factura_compra_no from public.ventas_vehiculo_datos where pagado_origen = 'renting';


-- ======================================================================
-- 37. REVISIÓN DE JOSE 20/12/2026, TANDA 2: OPORTUNIDAD FACTURADA BLOQUEADA, PRECIO FIJO, PRECIO = LÍNEA DEL VEHÍCULO
--     Script sandbox: sql/ventas_sandbox_51_facturada_bloqueo.sql
-- ======================================================================
-- Revisión de Jose del 20/12/2026, tanda 2:
--   7. Tras FACTURAR la oportunidad queda bloqueada: solo se puede registrar la entrega y pasar a Ganada (y anotar
--      actividades). Lo demás solo lo cambian admin, gerente y responsable del CRM (ventas_fija_objetivos()).
--      Ganada: bloqueada igual. También quedan bloqueados sus intereses, vehículos y ofertas.
--   4. Precio fijo: el precio previsto se guarda junto con el vehículo para el que se fijó (precio_vehiculo_bc_no),
--      para exigir en Compromiso que sea el mismo vehículo (la pantalla lo controla).
--  15. Precio de la factura = solo la línea del VEHÍCULO (sin IVA) × (1 + IVA): los accesorios no descuadran el
--      cálculo hasta que las ofertas lleven accesorios. Si la línea aún no se ha leído, el total sin IVA × (1 + IVA).
-- Qué toca: columnas nuevas en ventas_oportunidad y ventas_bc_factura (tablas de este CRM), funciones y triggers
-- NUEVOS, y nueva versión de ventas_bc_sync_ventas (nuestra). Nada del cockpit, bc_* ni BC. Repetible.

-- ---------------------------------------------------------------- 1. Columnas
alter table public.ventas_oportunidad add column if not exists precio_vehiculo_bc_no text;   -- vehículo del precio previsto
alter table public.ventas_bc_factura add column if not exists importe_vehiculo_sin_iva numeric(12,2); -- línea del vehículo

-- ---------------------------------------------------------------- 2. Carga de facturas de venta con la línea del vehículo
create or replace function public.ventas_bc_sync_ventas(p_filas jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare n integer;
begin
  with x as (
    select trim(e ->> 'Empresa') as empresa,
           trim(e ->> 'number') as factura_no,
           nullif(trim(e ->> 'customerNumber'), '') as cliente_no,
           nullif(nullif(e ->> 'postingDate', ''), '0001-01-01')::date as fecha,
           nullif(nullif(e ->> 'dueDate', ''), '0001-01-01')::date as vencimiento,
           (e ->> 'totalAmountExcludingTax')::numeric as importe_sin_iva,
           (e ->> 'totalAmountIncludingTax')::numeric as importe_con_iva,
           (e ->> 'remainingAmount')::numeric as pendiente,
           nullif(trim(e ->> 'lineObjectNumber'), '') as vehiculo_bc_no,
           nullif(e ->> 'vehiculoImporte', '')::numeric as importe_vehiculo,
           nullif(trim(e ->> 'orderNumber'), '') as pedido_no,
           nullif(trim(e ->> 'salesperson'), '') as vendedor
      from jsonb_array_elements(p_filas) e
     where coalesce(e ->> 'number', '') <> '' and coalesce(e ->> 'Empresa', '') <> '')
  insert into public.ventas_bc_factura as f (no, empresa, factura_no, cliente_no, cliente_nombre, fecha, vencimiento,
         importe_sin_iva, importe_con_iva, pendiente, vehiculo_bc_no, importe_vehiculo_sin_iva, pedido_no, vendedor, sincronizado_at)
  select distinct on (x.empresa, x.factura_no)
         x.empresa || '/' || x.factura_no, x.empresa, x.factura_no, x.cliente_no, null, x.fecha, x.vencimiento,
         x.importe_sin_iva, x.importe_con_iva, x.pendiente, x.vehiculo_bc_no, x.importe_vehiculo, x.pedido_no, x.vendedor, now()
    from x
   order by x.empresa, x.factura_no, x.vehiculo_bc_no
  on conflict (no) do update set
         cliente_no = excluded.cliente_no, fecha = excluded.fecha, vencimiento = excluded.vencimiento,
         importe_sin_iva = excluded.importe_sin_iva, importe_con_iva = excluded.importe_con_iva,
         pendiente = excluded.pendiente, vehiculo_bc_no = excluded.vehiculo_bc_no,
         importe_vehiculo_sin_iva = coalesce(excluded.importe_vehiculo_sin_iva, f.importe_vehiculo_sin_iva),
         pedido_no = excluded.pedido_no, vendedor = excluded.vendedor, sincronizado_at = now();
  get diagnostics n = row_count;
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_ventas', now(), now(), null, jsonb_build_object('facturas', n))
  on conflict (clave) do update set ultimo_ok = now(), ultimo_intento = now(), ultimo_error = null, detalle = excluded.detalle;
  return jsonb_build_object('facturas', n);
end $$;
revoke all on function public.ventas_bc_sync_ventas(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_ventas(jsonb) to service_role;

-- ---------------------------------------------------------------- 3. Importe de la factura = línea del vehículo × (1 + IVA)
-- Se ejecuta DESPUÉS de ventas_oportunidad_reglas (orden alfabético), que pone el total con IVA, y lo sustituye.
create or replace function public.ventas_factura_importe_vehiculo(p_factura text)
 returns numeric language sql stable security definer set search_path to 'public'
as $$
  select round(coalesce(f.importe_vehiculo_sin_iva, f.importe_sin_iva)
               * (1 + coalesce((public.ventas_param() ->> 'iva')::numeric, 0.21)), 2)
    from public.ventas_bc_factura f where f.no = p_factura
$$;
revoke execute on function public.ventas_factura_importe_vehiculo(text) from public, anon;
grant execute on function public.ventas_factura_importe_vehiculo(text) to authenticated;

create or replace function public.ventas_oportunidad_zf_importe_factura()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare imp numeric;
begin
  if new.factura_bc_no is not null
     and (tg_op = 'INSERT' or old.factura_bc_no is distinct from new.factura_bc_no) then
    imp := public.ventas_factura_importe_vehiculo(new.factura_bc_no);
    if imp is not null then
      new.importe_final := imp;
      -- Ganada o Facturada sin compromiso previo: el precio pactado es el de la factura
      if new.importe_compromiso is null or (tg_op = 'UPDATE' and old.importe_compromiso is null) then
        new.importe_compromiso := imp;
      end if;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists ventas_oportunidad_zf_importe_factura on public.ventas_oportunidad;
create trigger ventas_oportunidad_zf_importe_factura before insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_zf_importe_factura();
revoke execute on function public.ventas_oportunidad_zf_importe_factura() from public, anon;

-- ---------------------------------------------------------------- 4. Bloqueo tras facturar
-- ¿Fase cerrada por venta? Facturada (clave) o Ganada (tipo)
create or replace function public.ventas_fase_vendida(p_fase smallint)
 returns boolean language sql stable security definer set search_path to 'public'
as $$
  select coalesce((select f.clave = 'facturada' or f.tipo = 'ganada' from public.ventas_fase f where f.id = p_fase), false)
$$;
-- Quién puede cambiar una vendida: admin, gerente y responsable del CRM; y los procesos del sistema (sin usuario)
create or replace function public.ventas_puede_cambiar_vendida()
 returns boolean language sql stable security definer set search_path to 'public'
as $$
  select public.ventas_email() is null or coalesce(public.ventas_fija_objetivos(), false)
$$;
revoke execute on function public.ventas_fase_vendida(smallint), public.ventas_puede_cambiar_vendida() from public, anon;
grant execute on function public.ventas_fase_vendida(smallint), public.ventas_puede_cambiar_vendida() to authenticated;

-- Oportunidad: se ejecuta la PRIMERA (nombre «aa»), así compara solo lo que pide el usuario.
-- Permitido en Facturada: pasar a Ganada con su fecha de entrega y la próxima acción. En Ganada: nada más.
create or replace function public.ventas_oportunidad_aa_vendida()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare libres text[] := array['fase_id','fecha_entrega','fecha_proxima_accion','proxima_accion_nota','accion_siguiente_id',
                               'updated_at','updated_by'];
        fn public.ventas_fase;
begin
  if not public.ventas_fase_vendida(old.fase_id) or public.ventas_puede_cambiar_vendida() then return new; end if;
  if (to_jsonb(new) - libres) is distinct from (to_jsonb(old) - libres) then
    raise exception 'La oportunidad % ya está facturada: solo se puede registrar la entrega (Ganada). Para cambiar algo, el gerente, el responsable del CRM o un administrador.', old.numero;
  end if;
  if new.fase_id is distinct from old.fase_id then
    select * into fn from public.ventas_fase where id = new.fase_id;
    if not (fn.tipo = 'ganada' and (select f.clave from public.ventas_fase f where f.id = old.fase_id) = 'facturada') then
      raise exception 'La oportunidad % ya está facturada: solo puede pasar a Ganada.', old.numero;
    end if;
  end if;
  if new.fecha_entrega is distinct from old.fecha_entrega and new.fase_id = old.fase_id then
    raise exception 'La fecha de entrega se pone al pasar a Ganada (actividad).';
  end if;
  return new;
end $$;
drop trigger if exists ventas_oportunidad_aa_vendida on public.ventas_oportunidad;
create trigger ventas_oportunidad_aa_vendida before update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_aa_vendida();
revoke execute on function public.ventas_oportunidad_aa_vendida() from public, anon;

-- Intereses, vehículos y ofertas de una oportunidad vendida: bloqueados (salvo los cambios que hacen nuestros
-- propios triggers, pg_trigger_depth() > 1, y los que tienen permiso)
create or replace function public.ventas_hijo_vendida()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare v_op uuid; v_num bigint; v_fase smallint;
begin
  if pg_trigger_depth() > 1 or public.ventas_puede_cambiar_vendida() then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  v_op := case when tg_op = 'DELETE' then old.oportunidad_id else new.oportunidad_id end;
  select o.numero, o.fase_id into v_num, v_fase from public.ventas_oportunidad o where o.id = v_op;
  if public.ventas_fase_vendida(v_fase) then
    raise exception 'La oportunidad % ya está facturada: no se pueden cambiar sus intereses, vehículos ni ofertas.', v_num;
  end if;
  if tg_op = 'UPDATE' and old.oportunidad_id is distinct from new.oportunidad_id then
    select o.fase_id into v_fase from public.ventas_oportunidad o where o.id = old.oportunidad_id;
    if public.ventas_fase_vendida(v_fase) then raise exception 'Esa oportunidad ya está facturada.'; end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke execute on function public.ventas_hijo_vendida() from public, anon;
drop trigger if exists ventas_op_cat_vendida on public.ventas_oportunidad_catalogo;
create trigger ventas_op_cat_vendida before insert or update or delete on public.ventas_oportunidad_catalogo
  for each row execute function public.ventas_hijo_vendida();
drop trigger if exists ventas_op_mod_vendida on public.ventas_oportunidad_modelo;
create trigger ventas_op_mod_vendida before insert or update or delete on public.ventas_oportunidad_modelo
  for each row execute function public.ventas_hijo_vendida();
drop trigger if exists ventas_op_veh_vendida on public.ventas_oportunidad_vehiculo;
create trigger ventas_op_veh_vendida before insert or update or delete on public.ventas_oportunidad_vehiculo
  for each row execute function public.ventas_hijo_vendida();
drop trigger if exists ventas_oferta_vendida on public.ventas_oferta;
create trigger ventas_oferta_vendida before insert or update or delete on public.ventas_oferta
  for each row execute function public.ventas_hijo_vendida();

-- Después de ejecutarlo: volver a cargar las facturas de venta desde 2024 para leer la línea del vehículo
-- (PowerShell, con la Edge Function ya desplegada): carga normal con el cuerpo {"ventas_desde":"2024-01-01"}
-- Las oportunidades ya facturadas mantienen su importe hasta que el gerente/responsable lo recalcule.


-- ======================================================================
-- 38. REVISIÓN DE JOSE 20/12/2026, TANDA 3: COMISIONES OCULTAS (INTERRUPTOR) Y RECALCULAR
--     Script sandbox: sql/ventas_sandbox_52_comisiones_ocultas.sql
-- ======================================================================
-- Revisión de Jose del 20/12/2026, tanda 3:
--  11. Interruptor TEMPORAL: mientras Jose repasa las comisiones, los comerciales y el jefe de ventas no ven la
--      comisión estimada ni su desglose. Dirección (admin, gerente, responsable del CRM) la sigue viendo y la activa
--      con el parámetro «comisiones_visibles» (0 = ocultas, 1 = visibles). Empieza OCULTA.
--  16. «Recalcular» una comisión congelada (solo Dirección): antes vuelve a poner el importe final con la línea del
--      vehículo de la factura (script 51), por si la factura cambió o se cargó antes.
-- Qué toca: una fila de parámetro, una función nueva, una policy RESTRICTIVA nueva en ventas_comision (tabla de este
-- CRM) y nueva versión de ventas_comision_recalcular (nuestra). Nada del cockpit. Repetible.

-- ---------------------------------------------------------------- 1. Interruptor
insert into public.ventas_parametro (clave, valor, descripcion)
values ('comisiones_visibles', 0, 'Comisiones visibles para comerciales y jefe de ventas (1 = sí, 0 = solo Dirección)')
on conflict (clave) do nothing;

create or replace function public.ventas_comisiones_visibles()
 returns boolean language sql stable security definer set search_path to 'public'
as $$
  select coalesce(public.ventas_fija_objetivos(), false)
      or coalesce((select p.valor = 1 from public.ventas_parametro p where p.clave = 'comisiones_visibles'), true)
$$;
revoke execute on function public.ventas_comisiones_visibles() from public, anon;
grant execute on function public.ventas_comisiones_visibles() to authenticated;

-- Las comisiones congeladas: con el interruptor apagado, solo Dirección (se suma a las policies que ya hay)
drop policy if exists "ventas_comision visibles" on public.ventas_comision;
create policy "ventas_comision visibles" on public.ventas_comision as restrictive for select to authenticated
  using ((select public.ventas_comisiones_visibles()));

-- ---------------------------------------------------------------- 2. Recalcular (solo Dirección)
create or replace function public.ventas_comision_recalcular(p_op uuid)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare d jsonb; o public.ventas_oportunidad; imp numeric;
begin
  if not coalesce(public.ventas_fija_objetivos(), false) then raise exception 'Solo Dirección puede recalcular una comisión'; end if;
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then raise exception 'No existe la oportunidad'; end if;
  -- Importe final = línea del vehículo de la factura × (1 + IVA) (Jose 20/12/2026)
  if o.factura_bc_no is not null then
    imp := public.ventas_factura_importe_vehiculo(o.factura_bc_no);
    if imp is not null and imp is distinct from o.importe_final then
      update public.ventas_oportunidad set importe_final = imp where id = p_op;
      insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
      values (p_op, coalesce(public.ventas_email(), 'sistema'), 'importe_final_recalculado', o.importe_final::text, imp::text);
    end if;
  end if;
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
revoke execute on function public.ventas_comision_recalcular(uuid) from public, anon;
grant execute on function public.ventas_comision_recalcular(uuid) to authenticated;

-- ---------------------------------------------------------------- 3. Simulación y cuadro: tampoco con el interruptor apagado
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
  if not public.ventas_comisiones_visibles() then
    return jsonb_build_object('aplica', false, 'oculta', true, 'motivo', 'Comisiones en revisión: de momento solo las ve Dirección');
  end if;
  return public.ventas_comision_calc(p_op, p_precio_sin_iva, p_vehiculo);
end $$;

-- Comisión estimada de cada mes del cuadro de alquiler: vacía si están ocultas
create or replace function public.ventas_comision_mes(p_par jsonb, p_calc jsonb)
 returns numeric language sql stable security definer set search_path to 'public'
as $$
  select case when public.ventas_comisiones_visibles() then
         round(coalesce((p_calc ->> 'neto')::numeric, 0) * (p_par ->> 'comision_base')::numeric
         + coalesce((select t.importe from public.ventas_comision_tramo t
                      where t.tipo_comprador = case when p_calc ->> 'tipo' = 'particular' then 'particular' else 'exento' end
                        and t.mes_desde <= (p_calc ->> 'n')::int and (t.mes_hasta is null or t.mes_hasta >= (p_calc ->> 'n')::int)
                      order by t.mes_desde desc limit 1), 0), 2) end
$$;


-- ----------------------------------------------------------------------
-- 39. PRIORIDAD DE VENTA EN 5 GRADOS (Jose 20/12/2026, tanda 7). Detalle: sql/ventas_sandbox_53_prioridad_venta.sql
-- ----------------------------------------------------------------------

-- ---------------------------------------------------------------- 1. Parámetros (se cambian en Dirección)
insert into public.ventas_parametro (clave, valor, descripcion) values
  ('prioridad_alquiler_prioritario', 22, 'Prioridad de venta: mes de alquiler desde el que es «Prioritario»'),
  ('prioridad_alquiler_urgente',     28, 'Prioridad de venta: mes de alquiler desde el que es «Urgente»'),
  ('prioridad_alquiler_critico',     30, 'Prioridad de venta: mes de alquiler desde el que es «Crítico»')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------- 2. Vista con el grado
create or replace view public.ventas_stock_grado with (security_invoker = true) as
with par as (select public.ventas_param() p),
sp as materialized (select * from public.ventas_stock_prioridad),
vc as materialized (select no, semaforo, dias_pago, pago_vigente from public.ventas_vehiculo_vencimiento),
x as (
  select sp.*, vc.semaforo, vc.dias_pago, vc.pago_vigente,
         lower(coalesce(sp.tipo, '')) as t2,
         case when sp.hq_fecha_entrada is not null
              then (extract(year from current_date)::int * 12 + extract(month from current_date)::int)
                 - (extract(year from sp.hq_fecha_entrada)::int * 12 + extract(month from sp.hq_fecha_entrada)::int) end as mes_alquiler,
         coalesce((par.p ->> 'prioridad_alquiler_prioritario')::int, 22) as m_pri,
         coalesce((par.p ->> 'prioridad_alquiler_urgente')::int, 28) as m_urg,
         coalesce((par.p ->> 'prioridad_alquiler_critico')::int, 30) as m_cri,
         coalesce((par.p ->> 'semaforo_urgente')::int, 60) as d_urg,
         coalesce((par.p ->> 'semaforo_preferente')::int, 90) as d_pri
    from sp
    left join vc on vc.no = sp.no
    cross join par),
g as (
  select x.*,
    case
      when t2 in ('ocasión','ocasion') then 1
      when t2 = 'nuevo' and pagado then 1
      when t2 = 'alquiler' and mes_alquiler >= m_cri then 1
      when t2 = 'nuevo' and dias_pago is not null and dias_pago <= d_urg then 2
      when t2 = 'nuevo' and factura_compra_vencimiento < current_date and not coalesce(en_cetelem, false) then 2
      when t2 = 'alquiler' and mes_alquiler >= m_urg then 2
      when t2 = 'nuevo' and (coalesce(en_cetelem, false) or (dias_pago is not null and dias_pago <= d_pri)) then 3
      when t2 = 'alquiler' and mes_alquiler >= m_pri then 3
      when t2 = 'nuevo' and factura_compra_fecha is not null then 4
      when t2 = 'nuevo' then 5
      when t2 = 'alquiler' and mes_alquiler is not null then 5
      when t2 like 'gesti%' then 5 end as grado
  from x)
select g.*,
  case grado when 1 then 'Crítico' when 2 then 'Urgente' when 3 then 'Prioritario' when 4 then 'Normal' when 5 then 'Sin prisa' end as grado_txt,
  case
    when grado is null then case when t2 = 'alquiler' then 'Alquiler sin fecha de entrada en HQ' else 'Sin datos para clasificar' end
    when t2 in ('ocasión','ocasion') then 'Ocasión: en stock desde ' || to_char(fecha_stock, 'DD/MM/YY')
    when t2 = 'nuevo' and grado = 1 then 'Nuevo pagado: dinero inmovilizado desde ' || to_char(coalesce(fecha_pagado, fecha_stock), 'DD/MM/YY')
    when t2 = 'alquiler' then 'Alquiler en el mes ' || mes_alquiler
    when t2 = 'nuevo' and dias_pago is not null and dias_pago < 0 then 'Pago definitivo al fabricante vencido hace ' || (-dias_pago) || ' días'
    when t2 = 'nuevo' and grado = 2 and dias_pago is not null and dias_pago <= d_urg then 'Pago definitivo al fabricante en ' || dias_pago || ' días'
    when t2 = 'nuevo' and grado = 2 then 'Factura de compra vencida sin pagar'
    when t2 = 'nuevo' and grado = 3 and coalesce(intereses_cetelem, 0) > 0 then 'Cetelem: ' || replace(to_char(intereses_cetelem, 'FM999G990D00'), ',', '.') || ' € de intereses'
    when t2 = 'nuevo' and grado = 3 and coalesce(en_cetelem, false) then 'En Cetelem (aún sin intereses)'
    when t2 = 'nuevo' and grado = 3 then 'Pago definitivo al fabricante en ' || dias_pago || ' días'
    when t2 = 'nuevo' and grado = 4 then 'Factura de compra sin vencer' || case when dias_pago is not null then ' · pago definitivo en ' || dias_pago || ' días' else '' end
    when t2 = 'nuevo' and grado = 5 then 'Pedido sin llegar (sin factura de compra)'
    when t2 like 'gesti%' then 'Gestión de venta (sin coste)' end as grado_motivo,
  -- Fecha para ordenar dentro del grado (la más antigua o la más cercana, primero)
  case
    when t2 = 'alquiler' then hq_fecha_entrada
    when t2 = 'nuevo' and grado = 1 then coalesce(fecha_pagado, fecha_stock)
    when t2 = 'nuevo' and grado in (2, 3, 4) then coalesce(pago_vigente, factura_compra_vencimiento, fecha_stock)
    else fecha_stock end as grado_fecha
  from g;
revoke all on public.ventas_stock_grado from anon;
grant select on public.ventas_stock_grado to authenticated;

-- ----------------------------------------------------------------------
-- 40. USUARIOS DEL CRM: EL ADMINISTRADOR TAMBIÉN ASIGNA CARGOS (Jose 21/12/2026)
-- Detalle: sql/ventas_sandbox_54_usuarios_admin.sql
-- ----------------------------------------------------------------------
create policy "ventas_gestor admin crear" on public.ventas_gestor for insert to authenticated
  with check ((select public.mi_rol()) in ('admin'));
create policy "ventas_gestor admin editar" on public.ventas_gestor for update to authenticated
  using ((select public.mi_rol()) in ('admin')) with check ((select public.mi_rol()) in ('admin'));

-- ----------------------------------------------------------------------
-- 41. REBU EN OCASIÓN: IVA SOLO SOBRE EL MARGEN (Jose 21/12/2026)
-- Detalle: sql/ventas_sandbox_55_rebu.sql
-- ----------------------------------------------------------------------
-- ---------------------------------------------------------------- 1. Régimen de IVA que trae BC
alter table public.ventas_bc_factura_compra add column if not exists regimen_iva text;  -- código de IVA de la línea (BC)
alter table public.ventas_bc_factura add column if not exists regimen_iva text;         -- código de IVA de la línea del vehículo

-- Lo escribe la Edge Function ventas-bc-sync. p_filas: [{"tabla":"compra"|"venta","no":"…","regimen":"…"}]
create or replace function public.ventas_bc_sync_regimen(p_filas jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare n int := 0; m int;
begin
  update public.ventas_bc_factura_compra c set regimen_iva = x ->> 'regimen'
    from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) x
   where x ->> 'tabla' = 'compra' and c.no = x ->> 'no' and c.regimen_iva is distinct from x ->> 'regimen';
  get diagnostics m = row_count; n := n + m;
  update public.ventas_bc_factura f set regimen_iva = x ->> 'regimen'
    from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) x
   where x ->> 'tabla' = 'venta' and f.no = x ->> 'no' and f.regimen_iva is distinct from x ->> 'regimen';
  get diagnostics m = row_count; n := n + m;
  return jsonb_build_object('regimen_actualizados', n);
end $$;
revoke all on function public.ventas_bc_sync_regimen(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_regimen(jsonb) to service_role;

-- ---------------------------------------------------------------- 2. Corrección a mano (gestores y admin)
create table if not exists public.ventas_vehiculo_iva (
  vehiculo_bc_no text not null,
  regimen text not null,                      -- rebu | general
  motivo text,
  updated_by text,
  updated_at timestamptz default now() not null,
  constraint ventas_vehiculo_iva_pkey primary key (vehiculo_bc_no),
  constraint ventas_vehiculo_iva_regimen_check check (regimen in ('rebu', 'general'))
);
alter table public.ventas_vehiculo_iva enable row level security;
drop policy if exists "ventas_vehiculo_iva leer" on public.ventas_vehiculo_iva;
create policy "ventas_vehiculo_iva leer" on public.ventas_vehiculo_iva for select to authenticated
  using ((select public.mi_rol()) in ('admin', 'comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_vehiculo_iva crear" on public.ventas_vehiculo_iva;
create policy "ventas_vehiculo_iva crear" on public.ventas_vehiculo_iva for insert to authenticated
  with check ((select public.mi_rol()) in ('admin') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_vehiculo_iva editar" on public.ventas_vehiculo_iva;
create policy "ventas_vehiculo_iva editar" on public.ventas_vehiculo_iva for update to authenticated
  using ((select public.mi_rol()) in ('admin') or (select public.ventas_es_gestor()))
  with check ((select public.mi_rol()) in ('admin') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_vehiculo_iva borrar" on public.ventas_vehiculo_iva;
create policy "ventas_vehiculo_iva borrar" on public.ventas_vehiculo_iva for delete to authenticated
  using ((select public.mi_rol()) in ('admin') or (select public.ventas_es_gestor()));
revoke all on public.ventas_vehiculo_iva from anon;
grant select, insert, update, delete on public.ventas_vehiculo_iva to authenticated;

-- ---------------------------------------------------------------- 3. ¿Es REBU? y desglose
-- Una fila por vehículo de ocasión: si es REBU, por qué, y el precio de compra que cuenta para el margen.
create or replace view public.ventas_vehiculo_rebu with (security_invoker = true) as
with compra as (
  select distinct on (c.vehiculo_bc_no) c.vehiculo_bc_no, c.no, c.importe_sin_iva, c.importe_con_iva, c.regimen_iva
    from public.ventas_bc_factura_compra c
   where c.vehiculo_bc_no is not null and not coalesce(c.interempresa, false)
   order by c.vehiculo_bc_no, c.fecha desc nulls last, c.no desc
)
select p.no,
       coalesce(m.regimen = 'rebu',
                case when c.regimen_iva is not null and c.regimen_iva <> '' then upper(c.regimen_iva) like '%REBU%' end,
                case when c.importe_sin_iva > 0 then c.importe_con_iva = c.importe_sin_iva end,
                false) as rebu,
       case when m.regimen is not null then 'manual'
            when c.regimen_iva is not null and c.regimen_iva <> '' then 'bc'
            when c.importe_sin_iva > 0 then 'compra_sin_iva'
            else 'sin_compra' end as origen,
       c.no as factura_compra, c.importe_sin_iva as compra, c.regimen_iva, m.motivo
  from public.ventas_bc_producto p
  left join compra c on c.vehiculo_bc_no = p.no
  left join public.ventas_vehiculo_iva m on m.vehiculo_bc_no = p.no
 where lower(coalesce(p.tipo, '')) like 'ocasi%';
grant select on public.ventas_vehiculo_rebu to authenticated;

create or replace function public.ventas_es_rebu(p_no text)
 returns boolean language sql stable security definer set search_path to 'public'
as $$ select coalesce((select r.rebu from public.ventas_vehiculo_rebu r where r.no = p_no), false) $$;

-- Desglose de un precio CON IVA (el que paga el cliente) para un vehículo
create or replace function public.ventas_iva_desglose(p_no text, p_precio_con_iva numeric)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare iva_t numeric := coalesce((public.ventas_param() ->> 'iva')::numeric, 0.21); r record; mg numeric; sin numeric;
begin
  if p_precio_con_iva is null then return null; end if;
  select * into r from public.ventas_vehiculo_rebu v where v.no = p_no;
  if found and r.rebu and r.compra is not null then
    mg := greatest(p_precio_con_iva - r.compra, 0);
    sin := round(least(p_precio_con_iva, r.compra) + mg / (1 + iva_t), 2);
    return jsonb_build_object('rebu', true, 'origen', r.origen, 'compra', r.compra, 'precio_con_iva', p_precio_con_iva,
      'margen_con_iva', mg, 'margen_sin_iva', round(mg / (1 + iva_t), 2), 'iva', round(p_precio_con_iva - sin, 2), 'precio_sin_iva', sin);
  end if;
  sin := round(p_precio_con_iva / (1 + iva_t), 2);
  return jsonb_build_object('rebu', false, 'precio_con_iva', p_precio_con_iva, 'iva', round(p_precio_con_iva - sin, 2), 'precio_sin_iva', sin);
end $$;
create or replace function public.ventas_precio_sin_iva(p_no text, p_precio_con_iva numeric)
 returns numeric language sql stable security definer set search_path to 'public'
as $$ select (public.ventas_iva_desglose(p_no, p_precio_con_iva) ->> 'precio_sin_iva')::numeric $$;
revoke execute on function public.ventas_es_rebu(text), public.ventas_iva_desglose(text, numeric), public.ventas_precio_sin_iva(text, numeric) from public, anon;
grant execute on function public.ventas_es_rebu(text), public.ventas_iva_desglose(text, numeric), public.ventas_precio_sin_iva(text, numeric) to authenticated;

-- ---------------------------------------------------------------- 4. Importe de la factura de venta
-- General: línea del vehículo sin IVA × (1 + IVA) (Jose 20/12/2026). REBU: el total de la factura con IVA, porque BC
-- pone el vehículo a precio de compra y el margen (con su IVA) en otra línea.
create or replace function public.ventas_factura_importe_vehiculo(p_factura text)
 returns numeric language sql stable security definer set search_path to 'public'
as $$
  select case when f.vehiculo_bc_no is not null and public.ventas_es_rebu(f.vehiculo_bc_no)
              then f.importe_con_iva
              else round(coalesce(f.importe_vehiculo_sin_iva, f.importe_sin_iva)
                         * (1 + coalesce((public.ventas_param() ->> 'iva')::numeric, 0.21)), 2) end
    from public.ventas_bc_factura f where f.no = p_factura
$$;
revoke execute on function public.ventas_factura_importe_vehiculo(text) from public, anon;
grant execute on function public.ventas_factura_importe_vehiculo(text) to authenticated;

-- ---------------------------------------------------------------- 5. Comisión de venta: precio sin IVA con REBU
-- Igual que la sección 31 salvo dos líneas: el precio sin IVA y el PVP sin IVA de un REBU salen del desglose.
create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
  rebu boolean;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  rebu := public.ventas_es_rebu(veh);
  if rebu and pvp is not null then pvp := public.ventas_precio_sin_iva(veh, pvp); end if;  -- PVP de un REBU = precio final
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  precio := coalesce(p_precio,
                     case when rebu then public.ventas_precio_sin_iva(veh, coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto))
                          else round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2) end);
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'importe', e.importe, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            o.gestion_liquidacion, o.gestion_gastos);
  if modal = 'nuevo_stock' and precio is not null then
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par, 'rebu', rebu,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;
revoke execute on function public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;

-- ----------------------------------------------------------------------
-- 42. PRIORIDAD DE LOS NUEVOS MÁS RÁPIDA: DATOS DE UNA VEZ, MISMAS FÓRMULAS (Jose 21/12/2026)
-- Detalle: sql/ventas_sandbox_56_prioridad_rapida.sql
-- ----------------------------------------------------------------------
-- ---------------------------------------------------------------- 1. Datos de varios nuevos de una vez
-- Lo mismo que ventas_nuevo_datos(no), pero para una lista (las vistas se calculan una sola vez).
create or replace function public.ventas_nuevo_datos_lote(p_nos text[])
 returns setof jsonb language sql stable security definer set search_path to 'public'
as $$
  with d as materialized (
    select * from public.ventas_vehiculo_datos where no = any(p_nos) and lower(coalesce(tipo, '')) = 'nuevo'),
  v as materialized (
    select no, primer_vencimiento, pago_vigente, capital_pendiente, semaforo from public.ventas_vehiculo_vencimiento where no = any(p_nos))
  select jsonb_build_object('no', d.no, 'marca', d.marca, 'modelo', d.modelo, 'distribucion', d.distribucion,
           'grupo', lower(coalesce(d.marca, '')) || '|' || lower(coalesce(d.modelo, '')) || '|' || lower(coalesce(d.distribucion, '')),
           'pvp', p.precio_venta, 'coste', p.coste_unitario, 'intereses', coalesce(d.intereses_cetelem, 0),
           'factura_compra', d.factura_compra_fecha, 'primer_vencimiento', v.primer_vencimiento, 'pago_vigente', v.pago_vigente,
           'pagado', coalesce(d.pagado, false), 'capital', v.capital_pendiente, 'semaforo', v.semaforo)
    from d
    left join public.ventas_producto p on p.no = d.no
    left join v on v.no = d.no
$$;

-- ---------------------------------------------------------------- 2. Simulación en memoria (fórmulas del script 46, sin cambios)
-- u = datos de la unidad vendida; p_cands = datos de las otras unidades nuevas a la venta con factura de compra.
create or replace function public.ventas_nuevo_simular_nucleo(u jsonb, p_precio numeric, p_fecha date, par jsonb, p_cands jsonb[])
 returns jsonb language plpgsql immutable set search_path to 'public'
as $$
declare
  p_no text := u ->> 'no'; x jsonb; pct numeric; t0 date := coalesce(p_fecha, current_date); t1 date;
  m_u numeric; a numeric; fu jsonb; fx jsonb; m_x numeric; p_x numeric; r1 numeric; r2 numeric; mej numeric;
  mejora numeric := null; peor text; b_pot numeric := 0; alts jsonb := '[]'::jsonb; b numeric := 0; c numeric := 0; d numeric := 0;
  disp numeric := 0; dias int; pct_t numeric := 0; d_pot numeric := 0; d_lim numeric := 0; avisos text[] := '{}'; activo boolean := false;
begin
  if u is null then return jsonb_build_object('aplica', false, 'motivo', 'No es un nuevo'); end if;
  if u ->> 'factura_compra' is null then return jsonb_build_object('aplica', false, 'motivo', 'Bajo pedido: sin complementos'); end if;
  if u ->> 'coste' is null or p_precio is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin coste en BC o sin precio'); end if;
  pct := coalesce((par ->> 'comision_nuevo')::numeric, 0.08);
  t1 := (t0 + make_interval(months => coalesce((par ->> 'horizonte_meses')::int, 5)))::date;
  m_u := p_precio - (u ->> 'coste')::numeric - (u ->> 'intereses')::numeric;
  a := greatest(0, m_u) * pct;
  fu := public.ventas_nuevo_coste_futuro(u, par, t0, t1);
  foreach x in array coalesce(p_cands, '{}'::jsonb[])
  loop
    continue when x is null or x ->> 'grupo' <> u ->> 'grupo' or x ->> 'coste' is null;
    -- misma rebaja sobre el PVP que la unidad vendida
    p_x := case when coalesce((u ->> 'pvp')::numeric, 0) > 0 and coalesce((x ->> 'pvp')::numeric, 0) > 0
                then p_precio * (x ->> 'pvp')::numeric / (u ->> 'pvp')::numeric else p_precio end;
    m_x := p_x - (x ->> 'coste')::numeric - (x ->> 'intereses')::numeric;
    fx := public.ventas_nuevo_coste_futuro(x, par, t0, t1);
    r1 := (m_u - greatest(0, m_u) * pct)
        + (m_x - (fx ->> 'banco')::numeric - greatest(0, m_x - (fx ->> 'banco')::numeric) * pct) - (fx ->> 'propio')::numeric;
    r2 := (m_x - greatest(0, m_x) * pct)
        + (m_u - (fu ->> 'banco')::numeric - greatest(0, m_u - (fu ->> 'banco')::numeric) * pct) - (fu ->> 'propio')::numeric;
    mej := r1 - r2;
    b_pot := greatest(b_pot, greatest(0, m_x) * pct - a);
    if mejora is null or mej < mejora then mejora := mej; peor := x ->> 'no'; end if;
    alts := alts || jsonb_build_array(jsonb_build_object('no', x ->> 'no', 'semaforo', x ->> 'semaforo', 'precio', round(p_x, 2),
              'margen', round(m_x, 2), 'comision_ordinaria', round(greatest(0, m_x) * pct, 2),
              'coste_futuro', fx, 'mejora', round(mej, 2)));
  end loop;
  if mejora is null then
    avisos := array_append(avisos, 'Sin unidades equivalentes a la venta: solo comisión ordinaria');
  elsif mejora <= b_pot then
    avisos := array_append(avisos, 'Vender esta unidad no mejora lo suficiente a la alternativa: sin complementos');
  else
    activo := true;
    b := b_pot; disp := mejora - b;
    c := disp * coalesce((par ->> 'ahorro_participacion')::numeric, 0.25);
    dias := (u ->> 'pago_vigente')::date - t0;
    if coalesce((u ->> 'pagado')::boolean, false) or coalesce((u ->> 'capital')::numeric, 0) <= 0 then
      avisos := array_append(avisos, 'D: sin capital pendiente');
    elsif dias is null or dias < 0 then
      avisos := array_append(avisos, 'D: el pago definitivo ya ha vencido (solo con campaña autorizada)');
    elsif (u ->> 'pago_vigente')::date > t1 then
      avisos := array_append(avisos, 'D: el pago definitivo cae fuera del horizonte');
    elsif (u ->> 'pvp') is not null and p_precio < (u ->> 'pvp')::numeric then
      avisos := array_append(avisos, 'D: el precio no llega al PVP de BC');
    else
      pct_t := case when dias <= 30 then (par ->> 'tesoreria_30')::numeric when dias <= 60 then (par ->> 'tesoreria_60')::numeric
                    when dias <= 90 then (par ->> 'tesoreria_90')::numeric when dias <= 120 then (par ->> 'tesoreria_120')::numeric else 0 end;
      d_pot := (u ->> 'capital')::numeric * pct_t;
      d_lim := greatest(0, disp - c) * coalesce((par ->> 'tesoreria_limite')::numeric, 0.5);
      d := least(d_pot, d_lim);
    end if;
    if (u ->> 'pvp') is not null and p_precio < (u ->> 'pvp')::numeric then
      avisos := array_append(avisos, 'Precio por debajo del PVP de BC: los complementos no se activarían');
      b := 0; c := 0; d := 0; activo := false;
    end if;
  end if;
  return jsonb_build_object('aplica', true, 'simulacion', true, 'no', p_no, 'fecha', t0, 'horizonte_hasta', t1, 'precio', round(p_precio, 2),
    'margen', round(m_u, 2), 'a', round(a, 2), 'b', round(b, 2), 'c', round(c, 2), 'd', round(d, 2), 'total', round(a + b + c + d, 2),
    'activo', activo, 'mejora', round(mejora, 2), 'mejora_final', round(coalesce(mejora, 0) - b - c - d, 2), 'alternativa', peor,
    'compensacion_potencial', round(b_pot, 2), 'ahorro_disponible', round(disp, 2), 'dias_pago', dias, 'pct_tesoreria', pct_t,
    'tesoreria_potencial', round(d_pot, 2), 'tesoreria_limite', round(d_lim, 2), 'capital_pendiente', (u ->> 'capital')::numeric,
    'coste_futuro', fu, 'semaforo', u ->> 'semaforo', 'alternativas', alts, 'avisos', to_jsonb(avisos));
end $$;


-- ---------------------------------------------------------------- 3. Simulación de una unidad (misma firma que antes)
create or replace function public.ventas_nuevo_simular(p_no text, p_precio numeric, p_fecha date default current_date)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare nos text[]; todos jsonb[]; u jsonb; cands jsonb[];
begin
  select array_agg(s.no) into nos from public.ventas_stock_prioridad s
   where s.no <> p_no and lower(coalesce(s.tipo, '')) = 'nuevo' and s.factura_compra_fecha is not null;
  select array_agg(x) into todos from public.ventas_nuevo_datos_lote(coalesce(nos, '{}') || p_no) x;
  select x into u from unnest(todos) x where x ->> 'no' = p_no limit 1;
  select array_agg(x) into cands from unnest(todos) x where x ->> 'no' <> p_no;
  return public.ventas_nuevo_simular_nucleo(u, p_precio, p_fecha, public.ventas_param(), cands);
end $$;

-- ---------------------------------------------------------------- 4. Prioridad de todos los nuevos en stock (misma salida)
create or replace function public.ventas_nuevo_prioridad()
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare par jsonb := public.ventas_param(); filas jsonb[]; todos jsonb[]; f jsonb; u jsonb; cands jsonb[]; r jsonb; res jsonb[] := '{}';
begin
  -- nuevos a la venta con factura de compra (los candidatos) y, de ellos, los que tienen PVP (los que se simulan)
  select array_agg(jsonb_build_object('no', s.no, 'marca', s.marca, 'modelo', s.modelo, 'distribucion', s.distribucion, 'pvp', p.precio_venta))
    into filas
    from public.ventas_stock_prioridad s
    left join public.ventas_producto p on p.no = s.no
   where lower(coalesce(s.tipo, '')) = 'nuevo' and s.factura_compra_fecha is not null;
  if filas is null then return '[]'::jsonb; end if;
  select array_agg(x) into todos from public.ventas_nuevo_datos_lote((select array_agg(e ->> 'no') from unnest(filas) e)) x;
  foreach f in array filas loop
    continue when f ->> 'pvp' is null;
    select x into u from unnest(todos) x where x ->> 'no' = f ->> 'no' limit 1;
    select array_agg(x) into cands from unnest(todos) x where x ->> 'no' <> f ->> 'no';
    r := public.ventas_nuevo_simular_nucleo(u, (f ->> 'pvp')::numeric, current_date, par, cands)
         || jsonb_build_object('grupo', concat_ws(' · ', f ->> 'marca', f ->> 'modelo', f ->> 'distribucion'),
                               'marca', f ->> 'marca', 'modelo', f ->> 'modelo', 'distribucion', f ->> 'distribucion');
    if coalesce((r ->> 'aplica')::boolean, false) and jsonb_array_length(r -> 'alternativas') > 0 then res := res || r; end if;
  end loop;
  return coalesce((select jsonb_agg(x order by x ->> 'grupo', (x ->> 'mejora')::numeric desc nulls last) from unnest(res) x), '[]'::jsonb);
end $$;

revoke execute on function public.ventas_nuevo_datos_lote(text[]), public.ventas_nuevo_simular_nucleo(jsonb, numeric, date, jsonb, jsonb[]),
  public.ventas_nuevo_simular(text, numeric, date), public.ventas_nuevo_prioridad() from public, anon;
grant execute on function public.ventas_nuevo_simular(text, numeric, date), public.ventas_nuevo_prioridad() to authenticated;

-- ----------------------------------------------------------------------
-- 43. ESCRITURA EN BC: REGISTRO DE ENVÍOS (script sandbox 57, 21/12/2026)
-- ----------------------------------------------------------------------
create table if not exists public.ventas_bc_envio (
  id bigint generated by default as identity not null,
  oportunidad_id uuid,                   -- oportunidad desde la que se envió
  oferta_id uuid,                        -- fila de ventas_oferta relacionada (si la hay)
  accion text not null,                  -- 'oferta' | 'pedido' | 'cliente' | 'probar'
  entorno text not null,                 -- entorno de BC (CRM-PRUEBAS…; PRODUCTION solo con OK de Jose)
  empresa text,                          -- empresa de BC
  documento_tipo text,                   -- 'oferta' | 'pedido' | 'cliente'
  documento_no text,                     -- nº que dio BC
  documento_id text,                     -- id interno de BC (systemId), para pasar la oferta a pedido
  ok boolean not null default false,
  error text,
  peticion jsonb,                        -- lo que se mandó a BC
  respuesta jsonb,                       -- lo que contestó BC (resumido)
  created_by text not null,
  created_at timestamptz not null default now(),
  constraint ventas_bc_envio_pkey primary key (id),
  constraint ventas_bc_envio_accion_check check (accion in ('oferta', 'pedido', 'cliente', 'probar'))
);
create index if not exists ventas_bc_envio_op_idx on public.ventas_bc_envio (oportunidad_id, created_at desc);
create index if not exists ventas_bc_envio_oferta_idx on public.ventas_bc_envio (oferta_id);

alter table public.ventas_bc_envio enable row level security;
revoke all on public.ventas_bc_envio from anon, public;
revoke insert, update, delete, truncate on public.ventas_bc_envio from authenticated;
grant select on public.ventas_bc_envio to authenticated;
grant select, insert on public.ventas_bc_envio to service_role;
drop policy if exists "ventas_bc_envio leer" on public.ventas_bc_envio;
create policy "ventas_bc_envio leer" on public.ventas_bc_envio for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
-- Sin policies de escritura: solo escribe la Edge Function ventas-bc-escribe (service_role).

-- ----------------------------------------------------------------------
-- 44. ARREGLO: OFERTA DEL VEHÍCULO ELEGIDO (script sandbox 58, 21/12/2026)
-- ----------------------------------------------------------------------
-- (cambio aplicado directamente en la sección 13: ventas_vehiculo_al_interes)

-- ----------------------------------------------------------------------
-- 45. PARÁMETROS DE LA OFERTA: MANO DE OBRA, IEDMT POR COMUNIDAD, PROMOCIONES (script sandbox 59, 22/12/2026)
-- ----------------------------------------------------------------------
-- ---------------------------------------------------------------- 1. Mano de obra
insert into public.ventas_parametro (clave, valor, descripcion) values
  ('mo_tarifa_hora', 45, 'Mano de obra: precio por hora que se cobra al cliente'),
  ('mo_coste_hora',  20, 'Mano de obra: coste por hora del taller')
on conflict (clave) do nothing;

-- ---------------------------------------------------------------- 2. IEDMT por comunidad autónoma
create table if not exists public.ventas_iedmt_ccaa (
  ccaa text not null,                      -- nombre de la comunidad autónoma o ciudad autónoma
  tramo1 numeric(6,4) not null default 0,  -- hasta 120 g/km de CO2
  tramo2 numeric(6,4) not null,            -- más de 120 y menos de 160
  tramo3 numeric(6,4) not null,            -- de 160 a menos de 200
  tramo4 numeric(6,4) not null,            -- 200 g/km o más (autocaravanas, casi siempre)
  orden smallint not null default 100,
  nota text,
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_iedmt_ccaa_pkey primary key (ccaa)
);
insert into public.ventas_iedmt_ccaa (ccaa, tramo1, tramo2, tramo3, tramo4, orden, nota) values
  ('Comunitat Valenciana',      0, 0.0475, 0.0975, 0.1600,  1, 'Por defecto. Alquiler: siempre esta (lo paga AC-LLAR)'),
  ('Andalucía',                 0, 0.0475, 0.0975, 0.1690, 10, null),
  ('Aragón',                    0, 0.0475, 0.0975, 0.1475, 10, null),
  ('Asturias',                  0, 0.0475, 0.0975, 0.1600, 10, null),
  ('Illes Balears',             0, 0.0475, 0.0975, 0.1600, 10, null),
  ('Canarias',                  0, 0.0375, 0.0875, 0.1375, 10, null),
  ('Cantabria',                 0, 0.0475, 0.0975, 0.1500, 10, null),
  ('Castilla-La Mancha',        0, 0.0475, 0.0975, 0.1475, 10, null),
  ('Castilla y León',           0, 0.0475, 0.0975, 0.1475, 10, null),
  ('Cataluña',                  0, 0.0475, 0.0975, 0.1600, 10, null),
  ('Extremadura',               0, 0.0475, 0.0975, 0.1475, 10, null),
  ('Galicia',                   0, 0.0475, 0.0975, 0.1475, 10, null),
  ('La Rioja',                  0, 0.0475, 0.0975, 0.1475, 10, null),
  ('Comunidad de Madrid',       0, 0.0475, 0.0975, 0.1475, 10, null),
  ('Región de Murcia',          0, 0.0475, 0.0975, 0.1590, 10, null),
  ('Navarra',                   0, 0.0475, 0.0975, 0.1475, 10, 'Régimen foral: tipos estatales, sin confirmar'),
  ('País Vasco',                0, 0.0475, 0.0975, 0.1475, 10, 'Régimen foral: tipos estatales, sin confirmar'),
  ('Ceuta',                     0, 0,      0,      0,      20, null),
  ('Melilla',                   0, 0,      0,      0,      20, null)
on conflict (ccaa) do nothing;

-- ---------------------------------------------------------------- 3. Promociones del fabricante
create table if not exists public.ventas_promocion (
  id bigint generated always as identity not null,
  nombre text not null,                    -- Alquiladores, Benidays, Feria Caravaning, Feria de Barcelona…
  tipo text not null default 'pct',        -- 'pct' = % sobre la factura de compra · 'importe' = euros fijos
  valor numeric(12,4),                     -- 0,03 = 3 % · o el importe; vacío = cifra por determinar
  repercusion numeric(6,4),                -- parte que se repercute al cliente (0,90 = 90 %); vacío = por determinar
  marcas text,                             -- marcas a las que aplica, separadas por «;» (vacío = todas)
  desde date,
  hasta date,
  activa boolean not null default true,
  nota text,
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_promocion_pkey primary key (id),
  constraint ventas_promocion_nombre_key unique (nombre),
  constraint ventas_promocion_tipo_check check (tipo in ('pct', 'importe'))
);
insert into public.ventas_promocion (nombre, tipo, valor, repercusion, nota) values
  ('Alquiladores',       'pct', 0.03, null, '3 % sobre la factura de compra'),
  ('Benidays',           'pct', null, null, 'Cifra por determinar'),
  ('Feria Caravaning',   'pct', null, null, 'Cifra por determinar'),
  ('Feria de Barcelona', 'pct', null, null, 'Cifra por determinar')
on conflict (nombre) do nothing;

-- ---------------------------------------------------------------- 4. Permisos e historial
do $$ declare t text; begin
  foreach t in array array['ventas_iedmt_ccaa','ventas_promocion'] loop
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

create or replace function public.ventas_parametro_traza2()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare o jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end; n jsonb;
begin
  if tg_op <> 'DELETE' then new.updated_at := now(); new.updated_by := public.ventas_email(); n := to_jsonb(new); end if;
  insert into public.ventas_parametro_historial (tabla, clave, autor_email, valor_anterior, valor_nuevo)
  values (tg_table_name, coalesce(n ->> 'ccaa', o ->> 'ccaa', n ->> 'nombre', o ->> 'nombre', '?'),
          coalesce(public.ventas_email(), 'sistema'),
          (o - 'updated_at' - 'updated_by')::text, (n - 'updated_at' - 'updated_by')::text);
  return case when tg_op = 'DELETE' then old else new end;
end $$;
revoke execute on function public.ventas_parametro_traza2() from public, anon;
do $$ declare t text; begin
  foreach t in array array['ventas_iedmt_ccaa','ventas_promocion'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_traza', t);
    execute format('create trigger %I before insert or update or delete on public.%I for each row execute function public.ventas_parametro_traza2()', t || '_traza', t);
  end loop;
end $$;

-- ----------------------------------------------------------------------
-- 46. AJUSTES DE LA VENTA: HORAS DEL VEHÍCULO Y PROMOCIONES APLICADAS (script sandbox 60, 22/12/2026)
-- ----------------------------------------------------------------------
-- ---------------------------------------------------------------- 1. Horas del vehículo en la oportunidad
alter table public.ventas_oportunidad add column if not exists mo_horas_vehiculo numeric(6,2);   -- horas de preparación
alter table public.ventas_oportunidad add column if not exists mo_coste_hora numeric(8,2);       -- vacío = el de Parámetros

-- ---------------------------------------------------------------- 2. Promociones aplicadas a la oportunidad
create table if not exists public.ventas_oportunidad_promocion (
  oportunidad_id uuid not null,
  promocion_id bigint not null,
  nombre text not null,                    -- copia del nombre al aplicarla
  tipo text not null,                      -- 'pct' | 'importe'
  valor numeric(12,4) not null,            -- % (0,03) o importe, del momento
  repercusion numeric(6,4) not null default 0,
  base_compra numeric(12,2),               -- factura de compra sin IVA (o coste) sobre la que se calculó
  importe_fabricante numeric(12,2) not null,   -- lo que devuelve el fabricante (baja el coste)
  importe_cliente numeric(12,2) not null,      -- parte repercutida al cliente (sin IVA)
  vehiculo_bc_no text,
  created_at timestamptz not null default now(),
  created_by text,
  constraint ventas_oportunidad_promocion_pkey primary key (oportunidad_id, promocion_id),
  constraint ventas_op_promo_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id),
  constraint ventas_op_promo_promo_fkey foreign key (promocion_id) references public.ventas_promocion(id)
);
alter table public.ventas_oportunidad_promocion enable row level security;
revoke all on public.ventas_oportunidad_promocion from anon;
grant select, insert, delete on public.ventas_oportunidad_promocion to authenticated;
drop policy if exists "ventas_op_promo leer" on public.ventas_oportunidad_promocion;
create policy "ventas_op_promo leer" on public.ventas_oportunidad_promocion for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_op_promo crear" on public.ventas_oportunidad_promocion;
create policy "ventas_op_promo crear" on public.ventas_oportunidad_promocion for insert to authenticated
  with check (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor()));
drop policy if exists "ventas_op_promo quitar" on public.ventas_oportunidad_promocion;
create policy "ventas_op_promo quitar" on public.ventas_oportunidad_promocion for delete to authenticated
  using (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(oportunidad_id)) or (select public.ventas_es_gestor()));

-- Al aplicar una promoción, los importes los calcula la base de datos con los datos de la promoción y del vehículo
create or replace function public.ventas_op_promo_antes()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare p public.ventas_promocion; veh text; base numeric;
begin
  select * into p from public.ventas_promocion where id = new.promocion_id;
  if not found then raise exception 'Promoción no encontrada'; end if;
  if not p.activa then raise exception 'La promoción % no está activa', p.nombre; end if;
  if p.valor is null then raise exception 'La promoción % aún no tiene cifra (Parámetros)', p.nombre; end if;
  if p.desde is not null and current_date < p.desde or p.hasta is not null and current_date > p.hasta then
    raise exception 'La promoción % no está vigente hoy', p.nombre; end if;
  select coalesce(o.vehiculo_bc_no, o.precio_vehiculo_bc_no) into veh from public.ventas_oportunidad o where o.id = new.oportunidad_id;
  if veh is null then raise exception 'Elige antes el vehículo de la oportunidad'; end if;
  if p.marcas is not null and trim(p.marcas) <> '' and not exists (
       select 1 from public.ventas_producto x, unnest(string_to_array(p.marcas, ';')) m
        where x.no = veh and lower(trim(x.marca)) = lower(trim(m))) then
    raise exception 'La promoción % no es de la marca de este vehículo', p.nombre; end if;
  select c.importe_sin_iva into base from public.ventas_bc_factura_compra c
   where c.vehiculo_bc_no = veh and not coalesce(c.interempresa, false) order by c.fecha, c.no limit 1;
  if base is null then select x.coste_unitario into base from public.ventas_producto x where x.no = veh; end if;
  new.nombre := p.nombre; new.tipo := p.tipo; new.valor := p.valor; new.repercusion := coalesce(p.repercusion, 0);
  new.vehiculo_bc_no := veh; new.base_compra := base;
  new.importe_fabricante := round(case when p.tipo = 'pct' then coalesce(base, 0) * p.valor else p.valor end, 2);
  new.importe_cliente := round(new.importe_fabricante * new.repercusion, 2);
  new.created_at := now(); new.created_by := coalesce(public.ventas_email(), 'sistema');
  return new;
end $$;
revoke execute on function public.ventas_op_promo_antes() from public, anon;
drop trigger if exists ventas_op_promo_antes on public.ventas_oportunidad_promocion;
create trigger ventas_op_promo_antes before insert on public.ventas_oportunidad_promocion
  for each row execute function public.ventas_op_promo_antes();

-- ---------------------------------------------------------------- 3. Ajustes de una oportunidad
create or replace function public.ventas_op_ajustes(p_op uuid, p_vehiculo text default null)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object(
    'horas', coalesce(o.mo_horas_vehiculo, 0),
    'coste_hora', coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20),
    'mo_coste', round(coalesce(o.mo_horas_vehiculo, 0) * coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20), 2),
    'promo_fabricante', coalesce((select sum(x.importe_fabricante) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promo_cliente', coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promociones', coalesce((select jsonb_agg(jsonb_build_object('id', x.promocion_id, 'nombre', x.nombre, 'fabricante', x.importe_fabricante, 'cliente', x.importe_cliente) order by x.nombre)
                               from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), '[]'::jsonb))
  from public.ventas_oportunidad o where o.id = p_op
$$;
revoke execute on function public.ventas_op_ajustes(uuid, text) from public, anon;
grant execute on function public.ventas_op_ajustes(uuid, text) to authenticated;

-- ---------------------------------------------------------------- 4. Margen de nuevos y ocasión con el coste ajustado
create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
  rebu boolean; aj jsonb;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  rebu := public.ventas_es_rebu(veh);
  if rebu and pvp is not null then pvp := public.ventas_precio_sin_iva(veh, pvp); end if;  -- PVP de un REBU = precio final
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  precio := coalesce(p_precio,
                     case when rebu then public.ventas_precio_sin_iva(veh, coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto))
                          else round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2) end);
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'importe', e.importe, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  -- Ajustes de la venta (script 60, Jose 22/12/2026): promociones del fabricante (bajan el coste) y horas de
  -- preparación del vehículo (suben el coste al coste por hora del taller). Mismo dato en oferta, precio y ficha.
  aj := public.ventas_op_ajustes(p_op, veh);
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coste is not null then
    coste := coste - coalesce((aj ->> 'promo_fabricante')::numeric, 0) + coalesce((aj ->> 'mo_coste')::numeric, 0);
  end if;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            o.gestion_liquidacion, o.gestion_gastos);
  if modal = 'nuevo_stock' and precio is not null then
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par, 'rebu', rebu, 'ajustes', aj,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;revoke execute on function public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;

-- ----------------------------------------------------------------------
-- 47. RAPPEL POR CUMPLIMIENTO DE OBJETIVOS (script sandbox 61, 22/12/2026)
-- ----------------------------------------------------------------------
alter table public.ventas_promocion add column if not exists clase text not null default 'campana';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_promocion_clase_check') then
    alter table public.ventas_promocion add constraint ventas_promocion_clase_check check (clase in ('campana', 'rappel'));
  end if;
end $$;

-- ----------------------------------------------------------------------
-- 48. CONFECCIONAR OFERTA, PARTE 1: LÍNEA DEL VEHÍCULO Y BORRADORES (script sandbox 62, 22/12/2026)
-- ----------------------------------------------------------------------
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

-- ----------------------------------------------------------------------
-- 49. PROMOCIONES SOLO PARA UN TIPO DE CLIENTE (script sandbox 63, 22/12/2026)
-- ----------------------------------------------------------------------
alter table public.ventas_promocion add column if not exists tipo_cliente text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_promocion_tipo_cliente_check') then
    alter table public.ventas_promocion add constraint ventas_promocion_tipo_cliente_check check (tipo_cliente in ('particular', 'empresa', 'alquilador'));
  end if;
end $$;
update public.ventas_promocion set tipo_cliente = 'alquilador' where lower(nombre) like 'alquilador%' and tipo_cliente is null;

create or replace function public.ventas_op_promo_antes()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare p public.ventas_promocion; veh text; base numeric;
begin
  select * into p from public.ventas_promocion where id = new.promocion_id;
  if not found then raise exception 'Promoción no encontrada'; end if;
  if not p.activa then raise exception 'La promoción % no está activa', p.nombre; end if;
  if p.valor is null then raise exception 'La promoción % aún no tiene cifra (Parámetros)', p.nombre; end if;
  if p.desde is not null and current_date < p.desde or p.hasta is not null and current_date > p.hasta then
    raise exception 'La promoción % no está vigente hoy', p.nombre; end if;
  select coalesce(o.vehiculo_bc_no, o.precio_vehiculo_bc_no) into veh from public.ventas_oportunidad o where o.id = new.oportunidad_id;
  -- Solo para un tipo de cliente (script 63): p. ej. «Alquiladores» exige que la ficha sea de un alquilador
  if p.tipo_cliente is not null and not exists (
       select 1 from public.ventas_oportunidad o join public.ventas_ficha fi on fi.id = o.ficha_id
        where o.id = new.oportunidad_id and fi.tipo_cliente = p.tipo_cliente) then
    raise exception 'La promoción % es solo para clientes de tipo «%»: cambia antes el tipo de cliente en la ficha', p.nombre, initcap(p.tipo_cliente); end if;
  if veh is null then raise exception 'Elige antes el vehículo de la oportunidad'; end if;
  if p.marcas is not null and trim(p.marcas) <> '' and not exists (
       select 1 from public.ventas_producto x, unnest(string_to_array(p.marcas, ';')) m
        where x.no = veh and lower(trim(x.marca)) = lower(trim(m))) then
    raise exception 'La promoción % no es de la marca de este vehículo', p.nombre; end if;
  select c.importe_sin_iva into base from public.ventas_bc_factura_compra c
   where c.vehiculo_bc_no = veh and not coalesce(c.interempresa, false) order by c.fecha, c.no limit 1;
  if base is null then select x.coste_unitario into base from public.ventas_producto x where x.no = veh; end if;
  new.nombre := p.nombre; new.tipo := p.tipo; new.valor := p.valor; new.repercusion := coalesce(p.repercusion, 0);
  new.vehiculo_bc_no := veh; new.base_compra := base;
  new.importe_fabricante := round(case when p.tipo = 'pct' then coalesce(base, 0) * p.valor else p.valor end, 2);
  new.importe_cliente := round(new.importe_fabricante * new.repercusion, 2);
  new.created_at := now(); new.created_by := coalesce(public.ventas_email(), 'sistema');
  return new;
end $$;

revoke execute on function public.ventas_op_promo_antes() from public, anon;

-- ----------------------------------------------------------------------
-- 50. EL JEFE DE VENTAS (Y LOS COMERCIALES) SIN LOS DATOS DE DIRECCIÓN Y PARÁMETROS (script sandbox 64, 23/12/2026)
-- ----------------------------------------------------------------------
-- 1. Cargos del CRM
drop policy if exists "ventas_gestor gestor crear" on public.ventas_gestor;
drop policy if exists "ventas_gestor gestor editar" on public.ventas_gestor;
drop policy if exists "ventas_gestor direccion crear" on public.ventas_gestor;
create policy "ventas_gestor direccion crear" on public.ventas_gestor for insert to authenticated
  with check ((select public.ventas_fija_objetivos()));
drop policy if exists "ventas_gestor direccion editar" on public.ventas_gestor;
create policy "ventas_gestor direccion editar" on public.ventas_gestor for update to authenticated
  using ((select public.ventas_fija_objetivos())) with check ((select public.ventas_fija_objetivos()));

-- 2. Comisiones congeladas: todas, solo Dirección
drop policy if exists "ventas_comision todas" on public.ventas_comision;
create policy "ventas_comision todas" on public.ventas_comision for select to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_fija_objetivos()));

-- 5. Historial de parámetros
drop policy if exists "ventas_parametro_historial leer" on public.ventas_parametro_historial;
create policy "ventas_parametro_historial leer" on public.ventas_parametro_historial for select to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_fija_objetivos()));

drop policy if exists "ventas_objetivo_historial leer" on public.ventas_objetivo_historial;
drop policy if exists "ventas_objetivo_historial gestor leer" on public.ventas_objetivo_historial;
drop policy if exists "ventas_objetivo_historial direccion leer" on public.ventas_objetivo_historial;
create policy "ventas_objetivo_historial direccion leer" on public.ventas_objetivo_historial for select to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_fija_objetivos()));

-- 6. Tablas de comisiones: leer, solo Dirección (escribir ya lo era)
do $$
declare t text;
begin
  foreach t in array array['ventas_comision_tramo','ventas_comision_coef','ventas_comision_ocasion_tramo','ventas_comision_especial'] loop
    execute format('drop policy if exists "%s leer" on public.%I', t, t);
    execute format('create policy "%s leer" on public.%I for select to authenticated using ((select public.mi_rol()) = ''admin'' or (select public.ventas_fija_objetivos()))', t, t);
  end loop;
end $$;

-- 7. Lista de cargos: leer, solo Dirección (ventas_es_gestor() y ventas_fija_objetivos() la leen por su cuenta)
drop policy if exists "ventas_gestor gestor leer" on public.ventas_gestor;
drop policy if exists "ventas_gestor direccion leer" on public.ventas_gestor;
create policy "ventas_gestor direccion leer" on public.ventas_gestor for select to authenticated
  using ((select public.ventas_fija_objetivos()));

-- 3. Comisión estimada de una oportunidad
create or replace function public.ventas_comision_simular(p_op uuid, p_precio_sin_iva numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare resp text;
begin
  select responsable_email into resp from public.ventas_oportunidad where id = p_op;
  if auth.uid() is null or not (coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_fija_objetivos(), false)
                                or (lower(resp) = public.ventas_email() and (select public.mi_rol()) = 'comercial')) then
    return jsonb_build_object('aplica', false, 'motivo', 'Solo el comercial responsable, y Dirección ven la comisión');
  end if;
  if not public.ventas_comisiones_visibles() then
    return jsonb_build_object('aplica', false, 'oculta', true, 'motivo', 'Comisiones en revisión: de momento solo las ve Dirección');
  end if;
  return public.ventas_comision_calc(p_op, p_precio_sin_iva, p_vehiculo);
end $$;

-- 4. Comparador de comisiones
create or replace function public.ventas_comision_comparar(p_desde date, p_hasta date)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare par jsonb := public.ventas_param(); f record; modal text; r jsonb; act numeric; filas jsonb := '[]'::jsonb;
        v jsonb; real_ jsonb; objp numeric; objc jsonb; abc jsonb; dias int; esp jsonb; n_v int; m_eq int; k int; pk numeric;
begin
  if auth.uid() is not null and not (coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_fija_objetivos(), false)) then
    raise exception 'Solo Dirección (administrador, gerente y responsable del CRM) puede usar el comparador';
  end if;
  for f in
    select b.no as factura, b.fecha, b.importe_sin_iva as precio, b.vehiculo_bc_no as veh, vd.tipo, vd.marca, vd.modelo,
           vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem, p.coste_unitario, coalesce(p.precio_venta, vd.precio_venta) as pvp
      from public.ventas_bc_factura b
      left join public.ventas_vehiculo_datos vd on vd.no = b.vehiculo_bc_no
      left join public.ventas_producto p on p.no = b.vehiculo_bc_no
     where b.vehiculo_bc_no is not null and b.fecha between p_desde and p_hasta
     order by b.fecha
  loop
    modal := public.ventas_comision_modalidad(f.tipo, f.factura_compra_fecha);
    act := null; r := null;
    if modal = 'alquiler' then
      v := public.ventas_alq_vehiculo(f.veh);
      real_ := public.ventas_alq_calculo(v, par, f.fecha, 'particular', f.precio, f.fecha);
      if coalesce((real_ ->> 'ok')::boolean, false) then
        objp := (public.ventas_alq_calculo(v, par, f.fecha, 'particular') ->> 'precio_sin_iva')::numeric;
        objc := public.ventas_alq_calculo(v, par, f.fecha, 'particular', objp, f.fecha);
        abc := public.ventas_comision_alq_abc(par, 'particular', (real_ ->> 'n')::int, (real_ ->> 'neto')::numeric, (objc ->> 'neto')::numeric);
        r := jsonb_build_object('aplica', true, 'modalidad', 'alquiler', 'margen', null, 'mes', (real_ ->> 'n')::int,
               'comision_total', round((abc ->> 'a')::numeric + (abc ->> 'b')::numeric + (abc ->> 'c')::numeric, 2),
               'rendimiento', round((real_ ->> 'neto')::numeric - ((abc ->> 'a')::numeric + (abc ->> 'b')::numeric + (abc ->> 'c')::numeric), 2));
        -- Sistema actual: mes del cuadro al que corresponde el precio (el último cuyo precio es >= el de venta)
        n_v := (real_ ->> 'n')::int; m_eq := -1; k := 0;
        while k <= n_v loop
          pk := (public.ventas_alq_calculo(v, par, ((v ->> 'entrada')::date + make_interval(months => k))::date, 'particular') ->> 'precio_sin_iva')::numeric;
          exit when pk is null or pk < f.precio;
          m_eq := k; k := k + 1;
        end loop;
        k := greatest(0, n_v - greatest(m_eq, 0));   -- meses de adelanto (precio por encima del mes 0: todos)
        act := coalesce((par ->> 'comparador_alquiler_fijo')::numeric, 100) + coalesce((par ->> 'comparador_alquiler_mes')::numeric, 50) * k;
        r := r || jsonb_build_object('adelanto', k);
      else
        r := jsonb_build_object('aplica', false, 'modalidad', 'alquiler', 'motivo', real_ ->> 'error');
      end if;
    else
      dias := case when coalesce(f.factura_compra_fecha, f.fecha_stock) is not null then f.fecha - coalesce(f.factura_compra_fecha, f.fecha_stock) end;
      esp := null;
      if modal = 'ocasion' then
        select jsonb_build_object('porcentaje', e.porcentaje, 'precio_objetivo', e.precio_objetivo) into esp
          from public.ventas_comision_especial e
         where e.vehiculo_bc_no = f.veh and e.desde <= f.fecha and (e.hasta is null or e.hasta >= f.fecha)
         order by e.desde desc, e.id desc limit 1;
      end if;
      r := public.ventas_comision_venta_formula(par, modal, f.precio, f.coste_unitario, f.intereses_cetelem, dias,
                                                case when modal = 'ocasion' then f.pvp end, esp, null, null);
      if modal in ('nuevo_pedido', 'nuevo_stock', 'ocasion') and f.coste_unitario is not null then
        act := round(greatest(0, f.precio - f.coste_unitario) * 0.08, 2);   -- sistema actual: 8 % del margen siempre
      end if;
    end if;
    filas := filas || jsonb_build_array(jsonb_build_object('factura', f.factura, 'fecha', f.fecha, 'vehiculo', f.veh,
      'marca', f.marca, 'modelo', f.modelo, 'modalidad', coalesce(modal, 'otro'), 'precio', f.precio, 'coste', f.coste_unitario,
      'intereses', f.intereses_cetelem, 'comision_actual', act,
      'comision_propuesta', case when coalesce((r ->> 'aplica')::boolean, false) then (r ->> 'comision_total')::numeric end,
      'margen', r -> 'margen', 'rendimiento', r -> 'rendimiento', 'porcentaje', r -> 'porcentaje', 'dias', r -> 'dias',
      'mes', r -> 'mes', 'adelanto', r -> 'adelanto', 'motivo', case when not coalesce((r ->> 'aplica')::boolean, false) then r ->> 'motivo' end));
  end loop;
  return jsonb_build_object('desde', p_desde, 'hasta', p_hasta, 'parametros', par, 'filas', filas);
end $$;

-- ----------------------------------------------------------------------
-- 51. ALQUILER EN GRADO «NORMAL» (Jose 23/12/2026). Detalle: sql/ventas_sandbox_65_alquiler_normal.sql
-- ----------------------------------------------------------------------
insert into public.ventas_parametro (clave, valor, descripcion)
select 'prioridad_alquiler_normal', coalesce((select valor from public.ventas_parametro where clave = 'prioridad_alquiler_prioritario'), 22),
       'Prioridad de venta: mes de alquiler desde el que es «Normal»'
on conflict (clave) do nothing;
-- Filtro por presupuesto en Interés y alta rápida (Jose 23/12/2026): «Alrededor» = ± este % (5 %)
insert into public.ventas_parametro (clave, valor, descripcion) values
  ('presupuesto_alrededor_pct', 0.05, 'Filtro por presupuesto: margen de «Alrededor» (±)')
on conflict (clave) do nothing;

create or replace view public.ventas_stock_grado with (security_invoker = true) as
with par as (select public.ventas_param() p),
sp as materialized (select * from public.ventas_stock_prioridad),
vc as materialized (select no, semaforo, dias_pago, pago_vigente from public.ventas_vehiculo_vencimiento),
x as (
  select sp.*, vc.semaforo, vc.dias_pago, vc.pago_vigente,
         lower(coalesce(sp.tipo, '')) as t2,
         case when sp.hq_fecha_entrada is not null
              then (extract(year from current_date)::int * 12 + extract(month from current_date)::int)
                 - (extract(year from sp.hq_fecha_entrada)::int * 12 + extract(month from sp.hq_fecha_entrada)::int) end as mes_alquiler,
         coalesce((par.p ->> 'prioridad_alquiler_prioritario')::int, 22) as m_pri,
         coalesce((par.p ->> 'prioridad_alquiler_urgente')::int, 28) as m_urg,
         coalesce((par.p ->> 'prioridad_alquiler_critico')::int, 30) as m_cri,
         coalesce((par.p ->> 'semaforo_urgente')::int, 60) as d_urg,
         coalesce((par.p ->> 'semaforo_preferente')::int, 90) as d_pri
    from sp
    left join vc on vc.no = sp.no
    cross join par),
g as (
  select x.*,
    case
      when t2 in ('ocasión','ocasion') then 1
      when t2 = 'nuevo' and pagado then 1
      when t2 = 'alquiler' and mes_alquiler >= m_cri then 1
      when t2 = 'nuevo' and dias_pago is not null and dias_pago <= d_urg then 2
      when t2 = 'nuevo' and factura_compra_vencimiento < current_date and not coalesce(en_cetelem, false) then 2
      when t2 = 'alquiler' and mes_alquiler >= m_urg then 2
      when t2 = 'nuevo' and (coalesce(en_cetelem, false) or (dias_pago is not null and dias_pago <= d_pri)) then 3
      when t2 = 'alquiler' and mes_alquiler >= m_pri then 3
      when t2 = 'nuevo' and factura_compra_fecha is not null then 4
      when t2 = 'nuevo' then 5
      when t2 = 'alquiler' and mes_alquiler >= coalesce((select (p ->> 'prioridad_alquiler_normal')::int from par), m_pri) then 4
      when t2 = 'alquiler' and mes_alquiler is not null then 5
      when t2 like 'gesti%' then 5 end as grado
  from x)
select g.*,
  case grado when 1 then 'Crítico' when 2 then 'Urgente' when 3 then 'Prioritario' when 4 then 'Normal' when 5 then 'Sin prisa' end as grado_txt,
  case
    when grado is null then case when t2 = 'alquiler' then 'Alquiler sin fecha de entrada en HQ' else 'Sin datos para clasificar' end
    when t2 in ('ocasión','ocasion') then 'Ocasión: en stock desde ' || to_char(fecha_stock, 'DD/MM/YY')
    when t2 = 'nuevo' and grado = 1 then 'Nuevo pagado: dinero inmovilizado desde ' || to_char(coalesce(fecha_pagado, fecha_stock), 'DD/MM/YY')
    when t2 = 'alquiler' then 'Alquiler en el mes ' || mes_alquiler
    when t2 = 'nuevo' and dias_pago is not null and dias_pago < 0 then 'Pago definitivo al fabricante vencido hace ' || (-dias_pago) || ' días'
    when t2 = 'nuevo' and grado = 2 and dias_pago is not null and dias_pago <= d_urg then 'Pago definitivo al fabricante en ' || dias_pago || ' días'
    when t2 = 'nuevo' and grado = 2 then 'Factura de compra vencida sin pagar'
    when t2 = 'nuevo' and grado = 3 and coalesce(intereses_cetelem, 0) > 0 then 'Cetelem: ' || replace(to_char(intereses_cetelem, 'FM999G990D00'), ',', '.') || ' € de intereses'
    when t2 = 'nuevo' and grado = 3 and coalesce(en_cetelem, false) then 'En Cetelem (aún sin intereses)'
    when t2 = 'nuevo' and grado = 3 then 'Pago definitivo al fabricante en ' || dias_pago || ' días'
    when t2 = 'nuevo' and grado = 4 then 'Factura de compra sin vencer' || case when dias_pago is not null then ' · pago definitivo en ' || dias_pago || ' días' else '' end
    when t2 = 'nuevo' and grado = 5 then 'Pedido sin llegar (sin factura de compra)'
    when t2 like 'gesti%' then 'Gestión de venta (sin coste)' end as grado_motivo,
  -- Fecha para ordenar dentro del grado (la más antigua o la más cercana, primero)
  case
    when t2 = 'alquiler' then hq_fecha_entrada
    when t2 = 'nuevo' and grado = 1 then coalesce(fecha_pagado, fecha_stock)
    when t2 = 'nuevo' and grado in (2, 3, 4) then coalesce(pago_vigente, factura_compra_vencimiento, fecha_stock)
    else fecha_stock end as grado_fecha
  from g;
revoke all on public.ventas_stock_grado from anon;
grant select on public.ventas_stock_grado to authenticated;

-- ----------------------------------------------------------------------
-- 52. VARIOS RESPONSABLES POR OPORTUNIDAD (Jose 23/12/2026). Detalle: sql/ventas_sandbox_66_corresponsables.sql
-- ----------------------------------------------------------------------
create table if not exists public.ventas_oportunidad_responsable (
  oportunidad_id uuid not null references public.ventas_oportunidad(id) on delete cascade,
  email text not null,
  porcentaje numeric(5,2) check (porcentaje is null or (porcentaje >= 0 and porcentaje <= 100)),
  created_at timestamptz default now() not null,
  created_by text,
  constraint ventas_oportunidad_responsable_pkey primary key (oportunidad_id, email)
);
alter table public.ventas_oportunidad_responsable enable row level security;
revoke all on public.ventas_oportunidad_responsable from anon;
grant select, insert, update, delete on public.ventas_oportunidad_responsable to authenticated;

drop policy if exists "ventas_oportunidad_responsable leer" on public.ventas_oportunidad_responsable;
create policy "ventas_oportunidad_responsable leer" on public.ventas_oportunidad_responsable for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial'));
drop policy if exists "ventas_oportunidad_responsable crear" on public.ventas_oportunidad_responsable;
create policy "ventas_oportunidad_responsable crear" on public.ventas_oportunidad_responsable for insert to authenticated
  with check ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor()));
drop policy if exists "ventas_oportunidad_responsable editar" on public.ventas_oportunidad_responsable;
create policy "ventas_oportunidad_responsable editar" on public.ventas_oportunidad_responsable for update to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor()))
  with check ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor()));
drop policy if exists "ventas_oportunidad_responsable borrar" on public.ventas_oportunidad_responsable;
create policy "ventas_oportunidad_responsable borrar" on public.ventas_oportunidad_responsable for delete to authenticated
  using ((select public.mi_rol()) = 'admin' or (select public.ventas_es_gestor()));

-- Reglas: email del CRM, distinto del principal; % solo Dirección; vendida (Facturada/Ganada) solo Dirección; historial
create or replace function public.ventas_oportunidad_responsable_reglas()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare r record; o public.ventas_oportunidad; f public.ventas_fase; dir boolean; e text := coalesce(public.ventas_email(), 'sistema');
begin
  r := case when tg_op = 'DELETE' then old else new end;
  select * into o from public.ventas_oportunidad where id = r.oportunidad_id;
  select * into f from public.ventas_fase where id = o.fase_id;
  dir := auth.uid() is null or coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_fija_objetivos(), false);
  if not dir and (f.clave = 'facturada' or f.tipo = 'ganada') then
    raise exception 'La oportunidad ya está facturada: el reparto entre responsables solo lo cambia Dirección';
  end if;
  if tg_op <> 'DELETE' then
    new.email := lower(trim(new.email));
    if new.email = lower(coalesce(o.responsable_email, '')) then
      raise exception 'Ya es el responsable principal de la oportunidad';
    end if;
    if not exists (select 1 from public.ventas_responsables() x where x.email = new.email) then
      raise exception '% no es un usuario del CRM de ventas', new.email;
    end if;
    if not dir and new.porcentaje is distinct from (case when tg_op = 'UPDATE' then old.porcentaje end) then
      raise exception 'El %% de reparto solo lo cambia Dirección (gerente, responsable del CRM o administrador)';
    end if;
    if tg_op = 'INSERT' then new.created_by := e; end if;
  end if;
  insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_anterior, valor_nuevo)
  values (r.oportunidad_id, e, 'corresponsable',
          case when tg_op <> 'INSERT' then old.email || coalesce(' (' || old.porcentaje || ' %)', '') end,
          case when tg_op <> 'DELETE' then new.email || coalesce(' (' || new.porcentaje || ' %)', '') end);
  return case when tg_op = 'DELETE' then old else new end;
end $$;
drop trigger if exists ventas_oportunidad_responsable_reglas on public.ventas_oportunidad_responsable;
create trigger ventas_oportunidad_responsable_reglas before insert or update or delete on public.ventas_oportunidad_responsable
  for each row execute function public.ventas_oportunidad_responsable_reglas();
revoke execute on function public.ventas_oportunidad_responsable_reglas() from public, anon;

-- ¿Es el usuario conectado corresponsable de la oportunidad?
create or replace function public.ventas_es_corresponsable(p_oportunidad uuid)
 returns boolean language sql stable security definer set search_path to 'public'
as $$
  select exists (select 1 from public.ventas_oportunidad_responsable r
                  where r.oportunidad_id = p_oportunidad and r.email = public.ventas_email())
$$;
revoke execute on function public.ventas_es_corresponsable(uuid) from public, anon;
grant execute on function public.ventas_es_corresponsable(uuid) to authenticated;

-- Editar: admin, el comercial responsable o un corresponsable (misma firma; la usan las policies de las tablas hijas)
create or replace function public.ventas_puede_editar(p_oportunidad uuid)
 returns boolean
 language sql
 stable
 set search_path to 'public'
as $$
  select exists (
    select 1 from public.ventas_oportunidad o
     where o.id = p_oportunidad
       and ((select public.mi_rol()) = 'admin'
            or ((select public.mi_rol()) = 'comercial'
                and (o.responsable_email = (select public.ventas_email()) or public.ventas_es_corresponsable(o.id)))))
$$;

drop policy if exists "ventas_oportunidad corresponsable editar" on public.ventas_oportunidad;
create policy "ventas_oportunidad corresponsable editar" on public.ventas_oportunidad for update to authenticated
  using ((select public.mi_rol()) = 'comercial' and public.ventas_es_corresponsable(id))
  with check ((select public.mi_rol()) = 'comercial');

-- Comisión congelada: el corresponsable también la ve (la restrictiva «visibles» sigue mandando)
drop policy if exists "ventas_comision corresponsable" on public.ventas_comision;
create policy "ventas_comision corresponsable" on public.ventas_comision for select to authenticated
  using ((select public.mi_rol()) = 'comercial' and public.ventas_es_corresponsable(oportunidad_id));

-- Comisión estimada: también el corresponsable (ve la total; la pantalla le muestra su parte)
create or replace function public.ventas_comision_simular(p_op uuid, p_precio_sin_iva numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare resp text;
begin
  select responsable_email into resp from public.ventas_oportunidad where id = p_op;
  if auth.uid() is null or not (coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_fija_objetivos(), false)
                                or ((lower(resp) = public.ventas_email() or public.ventas_es_corresponsable(p_op)) and (select public.mi_rol()) = 'comercial')) then
    return jsonb_build_object('aplica', false, 'motivo', 'Solo los responsables de la oportunidad, y Dirección ven la comisión');
  end if;
  if not public.ventas_comisiones_visibles() then
    return jsonb_build_object('aplica', false, 'oculta', true, 'motivo', 'Comisiones en revisión: de momento solo las ve Dirección');
  end if;
  return public.ventas_comision_calc(p_op, p_precio_sin_iva, p_vehiculo);
end $$;

-- Reparto de cada oportunidad: principal + corresponsables. Sin % puestos: a partes iguales. Con % en los
-- corresponsables: el principal se queda con el resto hasta 100.
create or replace view public.ventas_oportunidad_reparto with (security_invoker = true) as
with c as (
  select r.oportunidad_id, count(*) as n, sum(r.porcentaje) as suma, bool_or(r.porcentaje is not null) as con_pct
    from public.ventas_oportunidad_responsable r group by r.oportunidad_id)
select o.id as oportunidad_id, lower(o.responsable_email) as email, true as principal,
       case when c.con_pct then greatest(0, 100 - coalesce(c.suma, 0)) else round(100.0 / (c.n + 1), 4) end as porcentaje
  from public.ventas_oportunidad o join c on c.oportunidad_id = o.id
union all
select r.oportunidad_id, r.email, false,
       case when c.con_pct then coalesce(r.porcentaje, 0) else round(100.0 / (c.n + 1), 4) end
  from public.ventas_oportunidad_responsable r join c on c.oportunidad_id = r.oportunidad_id;
revoke all on public.ventas_oportunidad_reparto from anon;
grant select on public.ventas_oportunidad_reparto to authenticated;

-- Comisión congelada repartida (solo las oportunidades con corresponsables; las demás, 100 % del principal)
create or replace view public.ventas_comision_reparto with (security_invoker = true) as
select k.oportunidad_id, k.fecha, k.vehiculo_bc_no, p.email, p.principal, p.porcentaje,
       round(k.comision_total * p.porcentaje / 100, 2) as importe
  from public.ventas_comision k
  join public.ventas_oportunidad_reparto p on p.oportunidad_id = k.oportunidad_id;
revoke all on public.ventas_comision_reparto from anon;
grant select on public.ventas_comision_reparto to authenticated;

-- ----------------------------------------------------------------------
-- 53. PACK DE ACCESORIOS EN EL BORRADOR DE OFERTA (Jose 24/12/2026). Detalle: sql/ventas_sandbox_67_pack_accesorios.sql
-- ----------------------------------------------------------------------
-- ---------------------------------------------------------------- Pack de accesorios en el borrador de oferta
-- (Jose 24/12/2026, parte 2 de la oferta). Sustituye las líneas «accesorio» de un borrador y recalcula sus totales.
-- Margen SOBRE VENTA (decisión de Jose 24/12/2026): precio sin IVA = coste ÷ (1 − %) + horas × tarifa (las horas sin margen);
-- coste = coste + horas × coste hora. IVA 21 %. Con permisos del usuario (security invoker): RLS de los borradores.
-- Solo crea una función nueva; no toca tablas ni datos de otros.
create or replace function public.ventas_oferta_borrador_accesorios(p_conf uuid, p_lineas jsonb)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; x jsonb; i int := 0;
        v_mat numeric; v_hs numeric; v_pct numeric; v_tar numeric; v_ch numeric; v_cant numeric; v_pr numeric; v_co numeric;
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Borrador no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Ese borrador ya no se puede cambiar.'; end if;
  if not (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(c.oportunidad_id)) or (select public.ventas_es_gestor())) then
    raise exception 'No puedes cambiar este borrador.'; end if;
  if p_lineas is not null and jsonb_typeof(p_lineas) <> 'array' then raise exception 'Líneas del pack no válidas'; end if;
  delete from public.ventas_oferta_conf_linea where conf_id = p_conf and tipo = 'accesorio';
  for x in select value from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) loop
    i := i + 1;
    v_mat := nullif(x ->> 'coste', '')::numeric; v_hs := coalesce(nullif(x ->> 'horas', '')::numeric, 0);
    v_pct := nullif(x ->> 'pct', '')::numeric; v_tar := nullif(x ->> 'tarifa_hora', '')::numeric;
    v_ch := nullif(x ->> 'coste_hora', '')::numeric; v_cant := coalesce(nullif(x ->> 'cantidad', '')::numeric, 1);
    if v_mat is null or v_mat < 0 or v_pct is null or v_pct < 0 or v_pct >= 1 or v_hs < 0
       or v_tar is null or v_tar < 0 or v_ch is null or v_ch < 0 or v_cant <= 0 then
      raise exception 'Línea % del pack sin datos válidos (coste, horas o %% de margen)', coalesce(nullif(x ->> 'bc_no', ''), i::text);
    end if;
    v_co := round(v_mat + v_hs * v_ch, 2);
    v_pr := round(v_mat / (1 - v_pct) + v_hs * v_tar, 2);
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, horas, coste_hora,
                                                 coste_soportado, precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 100 + i, 'accesorio', left(nullif(x ->> 'bc_no', ''), 30), left(x ->> 'descripcion', 250), v_cant, v_mat, v_hs, v_ch,
            v_co, round(v_pr * 1.21, 2), v_pr, v_pr - v_co,
            jsonb_build_object('pct', v_pct, 'tarifa_hora', v_tar, 'coste_hora', v_ch, 'iva', 0.21, 'margen_sobre', 'venta'));
  end loop;
  update public.ventas_oferta_conf o set
    total_con_iva = (select sum(l.precio_con_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id),
    total_sin_iva = (select sum(l.precio_sin_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id),
    margen = (select sum(l.margen * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id)
   where o.id = p_conf;
  return jsonb_build_object('id', p_conf, 'lineas', i);
end $$;
revoke execute on function public.ventas_oferta_borrador_accesorios(uuid, jsonb) from public, anon;
grant execute on function public.ventas_oferta_borrador_accesorios(uuid, jsonb) to authenticated;

-- ----------------------------------------------------------------------
-- 54. TEXTOS ADICIONALES DE BC EN EL BORRADOR DE OFERTA (Jose 24/12/2026). Detalle: sql/ventas_sandbox_68_textos_adicionales.sql
-- ----------------------------------------------------------------------
-- ---------------------------------------------------------------- Textos adicionales en el borrador de oferta
-- (Jose 24/12/2026). Los textos adicionales de BC (página CRM_TEXTOS, 387) van como comentario debajo de cada producto
-- que los tenga. Sustituye las líneas «texto» de un borrador. Cada texto se coloca con el mismo «orden» que su producto
-- (vehículo 0, accesorios 101, 102…) y detalle {padre, n}: al mostrarlo o enviarlo a BC se ordena por orden, producto
-- antes que texto y n. Sin precio: no cambia los totales. Con permisos del usuario (security invoker): RLS de los borradores.
-- Solo crea una función nueva; no toca tablas ni datos de otros.
create or replace function public.ventas_oferta_borrador_textos(p_conf uuid, p_lineas jsonb)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; x jsonb; i int := 0; v_padre text; v_txt text; v_orden int;
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Borrador no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Ese borrador ya no se puede cambiar.'; end if;
  if not (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(c.oportunidad_id)) or (select public.ventas_es_gestor())) then
    raise exception 'No puedes cambiar este borrador.'; end if;
  if p_lineas is not null and jsonb_typeof(p_lineas) <> 'array' then raise exception 'Textos no válidos'; end if;
  delete from public.ventas_oferta_conf_linea where conf_id = p_conf and tipo = 'texto';
  for x in select value from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) loop
    v_padre := nullif(trim(x ->> 'bc_no'), ''); v_txt := nullif(trim(x ->> 'texto'), '');
    if v_padre is null or v_txt is null then continue; end if;
    select l.orden into v_orden from public.ventas_oferta_conf_linea l
     where l.conf_id = p_conf and l.tipo in ('vehiculo', 'accesorio') and l.bc_no = v_padre order by l.orden limit 1;
    if v_orden is null then continue; end if;   -- su producto ya no está en el borrador
    i := i + 1;
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, detalle)
    values (p_conf, v_orden, 'texto', left(v_padre, 30), left(v_txt, 250), 1, jsonb_build_object('padre', v_padre, 'n', i));
  end loop;
  return jsonb_build_object('id', p_conf, 'textos', i);
end $$;
revoke execute on function public.ventas_oferta_borrador_textos(uuid, jsonb) from public, anon;
grant execute on function public.ventas_oferta_borrador_textos(uuid, jsonb) to authenticated;

-- ----------------------------------------------------------------------
-- 55. FECHA PROMETIDA DEL PROVEEDOR: PEDIDOS DE COMPRA ABIERTOS DE BC (Jose 24/12/2026). Detalle: sql/ventas_sandbox_69_pedidos_compra.sql
-- ----------------------------------------------------------------------
-- ---------------------------------------------------------------- Pedidos de compra abiertos de las autocaravanas
-- (Jose 23-24/12/2026). En la prioridad «Sin prisa» (nuevos pedidos sin llegar), la fecha clave es la fecha prometida
-- por el proveedor, que está en el pedido de compra de BC, y los días son los que faltan (negativos si ya pasó). Si
-- no la hay, la fecha de creación del vehículo, como antes. La Edge Function ventas-bc-sync lee en la carga diaria
-- (solo GET, API v2.0 purchaseOrders) las líneas de autocaravana de los pedidos de compra abiertos y las pasa aquí.
-- BC da en la línea la «Fecha recepción esperada» (expectedReceiptDate), que BC calcula a partir de la prometida.
-- Documentos vivos: lo que deja de llegar (recibido, facturado o borrado en BC) queda con activo = false (no se borra).
-- Qué toca: solo objetos nuevos ventas_. Nada del cockpit, de bc_* ni de BC. Repetible.
create table if not exists public.ventas_bc_pedido_compra (
  empresa text not null,
  numero text not null,                  -- nº del pedido de compra en BC
  vehiculo_bc_no text not null,          -- la autocaravana de la línea
  proveedor text,
  fecha_pedido date,
  fecha_prometida date,                  -- fecha de recepción esperada de la línea (o la solicitada de la cabecera)
  pendiente numeric(12,2),               -- cantidad aún sin recibir
  activo boolean not null default true,  -- false = ya no está abierto en BC
  visto_sync_at timestamptz,
  sincronizado_at timestamptz default now() not null,
  constraint ventas_bc_pedido_compra_pkey primary key (empresa, numero, vehiculo_bc_no)
);
create index if not exists ventas_bc_pedido_compra_vehiculo_idx on public.ventas_bc_pedido_compra (vehiculo_bc_no);
alter table public.ventas_bc_pedido_compra enable row level security;
revoke all on public.ventas_bc_pedido_compra from anon;
grant select on public.ventas_bc_pedido_compra to authenticated;
drop policy if exists "ventas_bc_pedido_compra leer" on public.ventas_bc_pedido_compra;
create policy "ventas_bc_pedido_compra leer" on public.ventas_bc_pedido_compra for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- Carga completa (los abiertos son pocos): inserta/actualiza lo que llega y desactiva lo que ya no está.
create or replace function public.ventas_bc_sync_pedidos_compra(p_filas jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare n integer; nb integer; ahora timestamptz := now(); r jsonb;
begin
  if jsonb_typeof(p_filas) <> 'array' then raise exception 'Formato no válido'; end if;
  with x as (
    select trim(e ->> 'Empresa') as empresa, trim(e ->> 'number') as numero, trim(e ->> 'lineObjectNumber') as vehiculo_bc_no,
           nullif(trim(e ->> 'vendorName'), '') as proveedor,
           nullif(nullif(e ->> 'orderDate', ''), '0001-01-01')::date as fecha_pedido,
           nullif(nullif(e ->> 'fechaPrometida', ''), '0001-01-01')::date as fecha_prometida,
           nullif(e ->> 'pendiente', '')::numeric as pendiente
      from jsonb_array_elements(p_filas) e
     where coalesce(e ->> 'number', '') <> '' and coalesce(e ->> 'Empresa', '') <> '' and coalesce(e ->> 'lineObjectNumber', '') <> '')
  insert into public.ventas_bc_pedido_compra as d (empresa, numero, vehiculo_bc_no, proveedor, fecha_pedido, fecha_prometida, pendiente,
         activo, visto_sync_at, sincronizado_at)
  select distinct on (empresa, numero, vehiculo_bc_no) empresa, numero, vehiculo_bc_no, proveedor, fecha_pedido, fecha_prometida, pendiente,
         true, ahora, ahora
    from x order by empresa, numero, vehiculo_bc_no, fecha_prometida nulls last
  on conflict (empresa, numero, vehiculo_bc_no) do update set
         proveedor = excluded.proveedor, fecha_pedido = excluded.fecha_pedido, fecha_prometida = excluded.fecha_prometida,
         pendiente = excluded.pendiente, activo = true, visto_sync_at = ahora, sincronizado_at = ahora;
  get diagnostics n = row_count;
  update public.ventas_bc_pedido_compra set activo = false, sincronizado_at = ahora
   where activo and visto_sync_at is distinct from ahora;
  get diagnostics nb = row_count;
  r := jsonb_build_object('lineas', n, 'cerradas_en_bc', nb);
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('bc_pedidos_compra', ahora, ahora, null, r)
  on conflict (clave) do update set ultimo_ok = ahora, ultimo_intento = ahora, ultimo_error = null, detalle = excluded.detalle;
  return r;
end $$;
revoke all on function public.ventas_bc_sync_pedidos_compra(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_bc_sync_pedidos_compra(jsonb) to service_role;

-- ======================================================================
-- 56. FLUJO NUEVO DE OFERTA, PARTE 1: CÁLCULO VIVO Y MANO DE OBRA TALLER (Jose 24/12/2026). Detalle: sql/ventas_sandbox_70_calculo_vivo.sql
-- ======================================================================
-- ---------------------------------------------------------------- 1. Tipo de línea «mano_obra»
alter table public.ventas_oferta_conf_linea drop constraint if exists ventas_oferta_conf_linea_tipo_check;
alter table public.ventas_oferta_conf_linea add constraint ventas_oferta_conf_linea_tipo_check
  check (tipo in ('vehiculo', 'mano_obra', 'accesorio', 'texto', 'iedmt'));

-- ---------------------------------------------------------------- 2. Guardar el cálculo (vehículo + mano de obra taller)
-- Llama a ventas_oferta_borrador_guardar (script 62) para el vehículo y el precio, y después:
--   · saca de la línea del vehículo el coste de las horas;
--   · pone la línea «Mano de obra taller» (MOTALLER) si hay horas;
--   · recalcula los totales del borrador.
-- Sin p_conf, usa el borrador más reciente de la oportunidad (un solo cálculo por oportunidad).
-- Con permisos del usuario (security invoker): RLS de la oportunidad y de los borradores.
create or replace function public.ventas_oferta_calculo_guardar(p_op uuid, p_conf uuid, p_vehiculo text, p_precio_con_iva numeric,
                                                                p_horas numeric, p_coste_hora numeric, p_tarifa_hora numeric,
                                                                p_cobra_mo boolean, p_notas text)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare v_conf uuid := p_conf; g jsonb; l jsonb; v_hs numeric; v_ch numeric; v_tar numeric; v_cobra boolean; v_mo numeric; v_pr numeric;
begin
  if v_conf is null then
    select c.id into v_conf from public.ventas_oferta_conf c
     where c.oportunidad_id = p_op and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1;
  end if;
  g := public.ventas_oferta_borrador_guardar(p_op, v_conf, p_vehiculo, p_precio_con_iva, p_horas, p_coste_hora, p_notas);
  v_conf := (g ->> 'id')::uuid;
  l := g -> 'linea';
  v_hs := coalesce((l ->> 'horas')::numeric, 0);
  v_ch := coalesce((l ->> 'coste_hora')::numeric, 0);
  v_mo := coalesce((l ->> 'mo_coste')::numeric, 0);
  v_cobra := coalesce(p_cobra_mo, true);
  v_tar := coalesce(p_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45);
  if v_hs < 0 or v_ch < 0 or v_tar < 0 then raise exception 'Horas, coste hora o tarifa hora no válidos'; end if;
  v_pr := case when v_cobra then v_tar else 0 end;
  -- La línea del vehículo, sin el coste de las horas (va en su propia línea)
  update public.ventas_oferta_conf_linea set
    coste_soportado = coste_soportado - v_mo, margen = margen + v_mo, horas = null, coste_hora = null,
    detalle = coalesce(detalle, '{}'::jsonb) || jsonb_build_object('mo_en_linea_propia', true)
   where conf_id = v_conf and tipo = 'vehiculo';
  delete from public.ventas_oferta_conf_linea where conf_id = v_conf and tipo = 'mano_obra';
  if v_hs > 0 then
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, horas, coste_hora,
                                                 coste_soportado, precio_con_iva, precio_sin_iva, margen, detalle)
    values (v_conf, 1, 'mano_obra', 'MOTALLER', 'Mano de obra taller', v_hs, v_ch, v_hs, v_ch,
            v_ch, round(v_pr * 1.21, 2), v_pr, v_pr - v_ch,
            jsonb_build_object('se_cobra', v_cobra, 'tarifa_hora', v_tar, 'coste_hora', v_ch, 'iva', 0.21));
  end if;
  update public.ventas_oferta_conf c set
    total_con_iva = (select sum(x.precio_con_iva * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id),
    total_sin_iva = (select sum(x.precio_sin_iva * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id),
    margen = (select sum(x.margen * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id)
   where c.id = v_conf;
  return jsonb_build_object('id', v_conf, 'linea', l, 'mano_obra', jsonb_build_object('horas', v_hs, 'tarifa_hora', v_tar, 'coste_hora', v_ch, 'se_cobra', v_cobra));
end $$;
revoke execute on function public.ventas_oferta_calculo_guardar(uuid, uuid, text, numeric, numeric, numeric, numeric, boolean, text) from public, anon;
grant execute on function public.ventas_oferta_calculo_guardar(uuid, uuid, text, numeric, numeric, numeric, numeric, boolean, text) to authenticated;

-- ======================================================================
-- 57. COMISIÓN SOBRE EL MARGEN TOTAL DE LA OFERTA (vehículo, mano de obra taller y accesorios; Jose 24/12/2026). Detalle: sql/ventas_sandbox_71_mo_comision.sql
-- ======================================================================
-- ---------------------------------------------------------------- 1. Datos en la oportunidad
alter table public.ventas_oportunidad add column if not exists mo_cobra boolean;              -- vacío = se cobra
alter table public.ventas_oportunidad add column if not exists mo_tarifa_hora numeric(8,2);   -- vacío = la de Parámetros

-- ---------------------------------------------------------------- 2. Ajustes de una oportunidad (+ lo cobrado)
create or replace function public.ventas_op_ajustes(p_op uuid, p_vehiculo text default null)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object(
    'horas', coalesce(o.mo_horas_vehiculo, 0),
    'coste_hora', coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20),
    'mo_coste', round(coalesce(o.mo_horas_vehiculo, 0) * coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20), 2),
    'mo_cobra', coalesce(o.mo_cobra, true),
    'tarifa_hora', coalesce(o.mo_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45),
    'mo_cobrado', case when coalesce(o.mo_cobra, true)
                       then round(coalesce(o.mo_horas_vehiculo, 0) * coalesce(o.mo_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45), 2)
                       else 0 end,
    'acc_margen', coalesce((select sum(x.margen * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'accesorio' and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    'promo_fabricante', coalesce((select sum(x.importe_fabricante) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promo_cliente', coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promociones', coalesce((select jsonb_agg(jsonb_build_object('id', x.promocion_id, 'nombre', x.nombre, 'fabricante', x.importe_fabricante, 'cliente', x.importe_cliente) order by x.nombre)
                               from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), '[]'::jsonb))
  from public.ventas_oportunidad o where o.id = p_op
$$;
revoke execute on function public.ventas_op_ajustes(uuid, text) from public, anon;
grant execute on function public.ventas_op_ajustes(uuid, text) to authenticated;

-- ---------------------------------------------------------------- 3. Comisión de nuevos y ocasión con lo cobrado
create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
  rebu boolean; aj jsonb;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  rebu := public.ventas_es_rebu(veh);
  if rebu and pvp is not null then pvp := public.ventas_precio_sin_iva(veh, pvp); end if;  -- PVP de un REBU = precio final
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  precio := coalesce(p_precio,
                     case when rebu then public.ventas_precio_sin_iva(veh, coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto))
                          else round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2) end);
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'importe', e.importe, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  -- Ajustes de la venta (script 60, Jose 22/12/2026): promociones del fabricante (bajan el coste) y horas de
  -- preparación del vehículo (suben el coste al coste por hora del taller). Mismo dato en oferta, precio y ficha.
  -- Script 71 (Jose 24/12/2026): margen TOTAL de la oferta. Si la mano de obra taller se cobra, lo cobrado (sin IVA) sube
  -- el margen; el margen del pack y los accesorios del cálculo también suma.
  aj := public.ventas_op_ajustes(p_op, veh);
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coste is not null then
    coste := coste - coalesce((aj ->> 'promo_fabricante')::numeric, 0) + coalesce((aj ->> 'mo_coste')::numeric, 0)
             - coalesce((aj ->> 'mo_cobrado')::numeric, 0)    -- script 71: lo cobrado al cliente suma al margen
             - coalesce((aj ->> 'acc_margen')::numeric, 0);   -- script 71: y el margen de los accesorios de la oferta
  end if;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            o.gestion_liquidacion, o.gestion_gastos);
  if modal = 'nuevo_stock' and precio is not null then
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par, 'rebu', rebu, 'ajustes', aj,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;
revoke execute on function public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;

-- ---------------------------------------------------------------- 4. Guardar el cálculo (script 70) + «Se cobra» en la oportunidad
create or replace function public.ventas_oferta_calculo_guardar(p_op uuid, p_conf uuid, p_vehiculo text, p_precio_con_iva numeric,
                                                                p_horas numeric, p_coste_hora numeric, p_tarifa_hora numeric,
                                                                p_cobra_mo boolean, p_notas text)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare v_conf uuid := p_conf; g jsonb; l jsonb; v_hs numeric; v_ch numeric; v_tar numeric; v_cobra boolean; v_mo numeric; v_pr numeric;
begin
  if v_conf is null then
    select c.id into v_conf from public.ventas_oferta_conf c
     where c.oportunidad_id = p_op and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1;
  end if;
  g := public.ventas_oferta_borrador_guardar(p_op, v_conf, p_vehiculo, p_precio_con_iva, p_horas, p_coste_hora, p_notas);
  v_conf := (g ->> 'id')::uuid;
  l := g -> 'linea';
  v_hs := coalesce((l ->> 'horas')::numeric, 0);
  v_ch := coalesce((l ->> 'coste_hora')::numeric, 0);
  v_mo := coalesce((l ->> 'mo_coste')::numeric, 0);
  v_cobra := coalesce(p_cobra_mo, true);
  v_tar := coalesce(p_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45);
  if v_hs < 0 or v_ch < 0 or v_tar < 0 then raise exception 'Horas, coste hora o tarifa hora no válidos'; end if;
  v_pr := case when v_cobra then v_tar else 0 end;
  -- Script 71: «Se cobra» y la tarifa quedan también en la oportunidad (los usa la comisión)
  if exists (select 1 from public.ventas_oportunidad o where o.id = p_op
              and (o.mo_cobra is distinct from v_cobra or o.mo_tarifa_hora is distinct from p_tarifa_hora)) then
    update public.ventas_oportunidad set mo_cobra = v_cobra, mo_tarifa_hora = p_tarifa_hora where id = p_op;
    if not found then raise exception 'No puedes cambiar la mano de obra de esta oportunidad.'; end if;
  end if;
  -- La línea del vehículo, sin el coste de las horas (va en su propia línea)
  update public.ventas_oferta_conf_linea set
    coste_soportado = coste_soportado - v_mo, margen = margen + v_mo, horas = null, coste_hora = null,
    detalle = coalesce(detalle, '{}'::jsonb) || jsonb_build_object('mo_en_linea_propia', true)
   where conf_id = v_conf and tipo = 'vehiculo';
  delete from public.ventas_oferta_conf_linea where conf_id = v_conf and tipo = 'mano_obra';
  if v_hs > 0 then
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, horas, coste_hora,
                                                 coste_soportado, precio_con_iva, precio_sin_iva, margen, detalle)
    values (v_conf, 1, 'mano_obra', 'MOTALLER', 'Mano de obra taller', v_hs, v_ch, v_hs, v_ch,
            v_ch, round(v_pr * 1.21, 2), v_pr, v_pr - v_ch,
            jsonb_build_object('se_cobra', v_cobra, 'tarifa_hora', v_tar, 'coste_hora', v_ch, 'iva', 0.21));
  end if;
  update public.ventas_oferta_conf c set
    total_con_iva = (select sum(x.precio_con_iva * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id),
    total_sin_iva = (select sum(x.precio_sin_iva * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id),
    margen = (select sum(x.margen * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id)
   where c.id = v_conf;
  return jsonb_build_object('id', v_conf, 'linea', l, 'mano_obra', jsonb_build_object('horas', v_hs, 'tarifa_hora', v_tar, 'coste_hora', v_ch, 'se_cobra', v_cobra));
end $$;
revoke execute on function public.ventas_oferta_calculo_guardar(uuid, uuid, text, numeric, numeric, numeric, numeric, boolean, text) from public, anon;
grant execute on function public.ventas_oferta_calculo_guardar(uuid, uuid, text, numeric, numeric, numeric, numeric, boolean, text) to authenticated;


-- ----------------------------------------------------------------------
-- 58. DETERMINACIÓN DEL PRECIO, TANDA 1: DESCUENTO COMO LÍNEA PROPIA, PRECIO = TOTAL DE LA OPERACIÓN, REGALO (Jose 24/12/2026). Detalle: sql/ventas_sandbox_72_precio_total.sql
-- ----------------------------------------------------------------------

-- ---------------------------------------------------------------- 1. Datos nuevos
alter table public.ventas_oportunidad add column if not exists dto_cliente_eur numeric(12,2);   -- descuento al cliente en €, IVA incl.
alter table public.ventas_oportunidad add column if not exists dto_cliente_pct numeric(7,4);    -- descuento al cliente en % (0,05 = 5 %)
alter table public.ventas_oferta_conf_linea drop constraint if exists ventas_oferta_conf_linea_tipo_check;
alter table public.ventas_oferta_conf_linea add constraint ventas_oferta_conf_linea_tipo_check
  check (tipo in ('vehiculo', 'mano_obra', 'accesorio', 'texto', 'iedmt', 'descuento'));

-- ---------------------------------------------------------------- 2. Línea del vehículo siempre al PVP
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
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Elige antes el vehículo de la oportunidad (pestaña «Elección de vehículo»).'); end if;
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
  -- Script 72 (Jose 24/12/2026): la línea del vehículo va SIEMPRE al PVP de BC. El descuento al cliente es una línea propia
  -- y el precio de la oportunidad es el total de la operación (ya no es el precio del vehículo).
  if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
  elsif pvp_iva is not null then precio := pvp_iva; origen := 'pvp';
  else precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad'; end if;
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
    'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
end $$;

-- ---------------------------------------------------------------- 3. Accesorios con «Regalo»
create or replace function public.ventas_oferta_borrador_accesorios(p_conf uuid, p_lineas jsonb)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; x jsonb; i int := 0;
        v_mat numeric; v_hs numeric; v_pct numeric; v_tar numeric; v_ch numeric; v_cant numeric; v_pr numeric; v_co numeric; v_reg boolean;
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Borrador no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Ese borrador ya no se puede cambiar.'; end if;
  if not (((select public.mi_rol()) in ('admin','comercial') and public.ventas_puede_editar(c.oportunidad_id)) or (select public.ventas_es_gestor())) then
    raise exception 'No puedes cambiar este borrador.'; end if;
  if p_lineas is not null and jsonb_typeof(p_lineas) <> 'array' then raise exception 'Líneas del pack no válidas'; end if;
  delete from public.ventas_oferta_conf_linea where conf_id = p_conf and tipo = 'accesorio';
  for x in select value from jsonb_array_elements(coalesce(p_lineas, '[]'::jsonb)) loop
    i := i + 1;
    v_mat := nullif(x ->> 'coste', '')::numeric; v_hs := coalesce(nullif(x ->> 'horas', '')::numeric, 0);
    v_pct := nullif(x ->> 'pct', '')::numeric; v_tar := nullif(x ->> 'tarifa_hora', '')::numeric;
    v_ch := nullif(x ->> 'coste_hora', '')::numeric; v_cant := coalesce(nullif(x ->> 'cantidad', '')::numeric, 1);
    v_reg := coalesce((x ->> 'regalo')::boolean, false);   -- script 72: regalo = precio 0, su coste resta margen
    if v_reg then v_pct := coalesce(v_pct, 0); v_tar := coalesce(v_tar, 0); end if;
    if v_mat is null or v_mat < 0 or v_pct is null or v_pct < 0 or v_pct >= 1 or v_hs < 0
       or v_tar is null or v_tar < 0 or v_ch is null or v_ch < 0 or v_cant <= 0 then
      raise exception 'Línea % del pack sin datos válidos (coste, horas o %% de margen)', coalesce(nullif(x ->> 'bc_no', ''), i::text);
    end if;
    v_co := round(v_mat + v_hs * v_ch, 2);
    v_pr := case when v_reg then 0 else round(v_mat / (1 - v_pct) + v_hs * v_tar, 2) end;
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, horas, coste_hora,
                                                 coste_soportado, precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 100 + i, 'accesorio', left(nullif(x ->> 'bc_no', ''), 30), left(x ->> 'descripcion', 250), v_cant, v_mat, v_hs, v_ch,
            v_co, round(v_pr * 1.21, 2), v_pr, v_pr - v_co,
            jsonb_build_object('pct', v_pct, 'tarifa_hora', v_tar, 'coste_hora', v_ch, 'iva', 0.21, 'margen_sobre', 'venta', 'regalo', v_reg));
  end loop;
  update public.ventas_oferta_conf o set
    total_con_iva = (select sum(l.precio_con_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id),
    total_sin_iva = (select sum(l.precio_sin_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id),
    margen = (select sum(l.margen * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id)
   where o.id = p_conf;
  return jsonb_build_object('id', p_conf, 'lineas', i);
end $$;

-- ---------------------------------------------------------------- 4. Guardar y cerrar el cálculo
create or replace function public.ventas_precio_calculo_guardar(p_op uuid, p_conf uuid, p_vehiculo text, p_horas numeric,
                                                                p_coste_hora numeric, p_tarifa_hora numeric, p_cobra_mo boolean, p_notas text)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare o public.ventas_oportunidad; v_conf uuid := p_conf; l jsonb; n int; v_hs numeric; v_ch numeric; v_tar numeric; v_cobra boolean;
        v_mo numeric; v_pr numeric;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then raise exception 'Oportunidad no encontrada'; end if;
  if p_vehiculo is null then raise exception 'Falta el vehículo'; end if;
  -- Jose 24/12/2026: hasta la factura se puede volver al cálculo (también en Compromiso)
  if o.importe_final is not null then
    raise exception 'La oportunidad ya está facturada: el cálculo ya no se cambia.'; end if;
  v_cobra := coalesce(p_cobra_mo, true);
  v_tar := coalesce(p_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45);
  if coalesce(p_horas, 0) < 0 or coalesce(p_coste_hora, 0) < 0 or v_tar < 0 then raise exception 'Horas, coste hora o tarifa hora no válidos'; end if;
  if p_horas is distinct from o.mo_horas_vehiculo or p_coste_hora is distinct from o.mo_coste_hora
     or o.mo_cobra is distinct from v_cobra or o.mo_tarifa_hora is distinct from p_tarifa_hora then
    update public.ventas_oportunidad set mo_horas_vehiculo = p_horas, mo_coste_hora = p_coste_hora, mo_cobra = v_cobra, mo_tarifa_hora = p_tarifa_hora
     where id = p_op;
    get diagnostics n = row_count;
    if n = 0 then raise exception 'No puedes cambiar el cálculo de esta oportunidad.'; end if;
  end if;
  l := public.ventas_oferta_vehiculo(p_op, p_vehiculo, null, p_horas, p_coste_hora);   -- vehículo al PVP de BC
  if not coalesce((l ->> 'aplica')::boolean, false) then raise exception '%', l ->> 'motivo'; end if;
  if v_conf is null then
    select c.id into v_conf from public.ventas_oferta_conf c
     where c.oportunidad_id = p_op and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1;
  end if;
  if v_conf is null then
    insert into public.ventas_oferta_conf (oportunidad_id, vehiculo_bc_no, notas) values (p_op, p_vehiculo, nullif(trim(p_notas), '')) returning id into v_conf;
  else
    update public.ventas_oferta_conf set vehiculo_bc_no = p_vehiculo, notas = nullif(trim(p_notas), '')
     where id = v_conf and oportunidad_id = p_op and estado = 'borrador';
    get diagnostics n = row_count;
    if n = 0 then raise exception 'Ese cálculo ya no se puede cambiar.'; end if;
  end if;
  v_hs := coalesce((l ->> 'horas')::numeric, 0); v_ch := coalesce((l ->> 'coste_hora')::numeric, 0); v_mo := coalesce((l ->> 'mo_coste')::numeric, 0);
  v_pr := case when v_cobra then v_tar else 0 end;
  -- Línea del vehículo (sin el coste de las horas, que va en «Mano de obra taller»)
  delete from public.ventas_oferta_conf_linea where conf_id = v_conf and tipo in ('vehiculo', 'mano_obra');
  insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, promo_fabricante, intereses, horas,
                                               coste_hora, coste_soportado, pvp_con_iva, precio_con_iva, precio_sin_iva, margen, detalle)
  values (v_conf, 0, 'vehiculo', p_vehiculo, l ->> 'descripcion', 1, (l ->> 'coste_unitario')::numeric, (l ->> 'promo_fabricante')::numeric,
          (l ->> 'intereses')::numeric, null, null, (l ->> 'coste_soportado')::numeric - v_mo,
          (l ->> 'pvp_con_iva')::numeric, (l ->> 'precio_con_iva')::numeric, (l ->> 'precio_sin_iva')::numeric, (l ->> 'margen')::numeric + v_mo,
          l || jsonb_build_object('mo_en_linea_propia', true));
  if v_hs > 0 then
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, horas, coste_hora,
                                                 coste_soportado, precio_con_iva, precio_sin_iva, margen, detalle)
    values (v_conf, 1, 'mano_obra', 'MOTALLER', 'Mano de obra taller', v_hs, v_ch, v_hs, v_ch,
            v_ch, round(v_pr * 1.21, 2), v_pr, v_pr - v_ch,
            jsonb_build_object('se_cobra', v_cobra, 'tarifa_hora', v_tar, 'coste_hora', v_ch, 'iva', 0.21));
  end if;
  update public.ventas_oferta_conf c set
    total_con_iva = (select sum(x.precio_con_iva * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id),
    total_sin_iva = (select sum(x.precio_sin_iva * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id),
    margen = (select sum(x.margen * x.cantidad) from public.ventas_oferta_conf_linea x where x.conf_id = c.id)
   where c.id = v_conf;
  return jsonb_build_object('id', v_conf, 'linea', l);
end $$;
revoke execute on function public.ventas_precio_calculo_guardar(uuid, uuid, text, numeric, numeric, numeric, boolean, text) from public, anon;
grant execute on function public.ventas_precio_calculo_guardar(uuid, uuid, text, numeric, numeric, numeric, boolean, text) to authenticated;

-- Descuento al cliente y cierre del cálculo: se llama la última (después del pack y los textos). El % va sobre el total antes
-- de descuentos (vehículo + mano de obra + accesorios) y después se restan los €. El total pasa a ser el precio de la oportunidad.
create or replace function public.ventas_precio_calculo_cerrar(p_conf uuid, p_dto_eur numeric, p_dto_pct numeric)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; base numeric; d_pct numeric; dto numeric; n int; tot numeric;
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Cálculo no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Ese cálculo ya no se puede cambiar.'; end if;
  if coalesce(p_dto_eur, 0) < 0 or coalesce(p_dto_pct, 0) < 0 or coalesce(p_dto_pct, 0) >= 1 then raise exception 'Descuento no válido'; end if;
  select coalesce(sum(x.precio_con_iva * x.cantidad), 0) into base from public.ventas_oferta_conf_linea x
   where x.conf_id = p_conf and x.tipo in ('vehiculo', 'mano_obra', 'accesorio');
  d_pct := round(base * coalesce(p_dto_pct, 0), 2);
  dto := d_pct + coalesce(p_dto_eur, 0);
  if dto > base then raise exception 'El descuento (%) es mayor que el total (%)', dto, base; end if;
  delete from public.ventas_oferta_conf_linea where conf_id = p_conf and tipo = 'descuento';
  if dto > 0 then
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, coste_soportado,
                                                 precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 900, 'descuento', null, 'Descuento al cliente', 1, 0, 0, -dto, -round(dto / 1.21, 2), -round(dto / 1.21, 2),
            jsonb_build_object('eur', p_dto_eur, 'pct', p_dto_pct, 'base_con_iva', base, 'dto_pct_eur', d_pct, 'iva', 0.21));
  end if;
  update public.ventas_oferta_conf o set
    total_con_iva = (select sum(l.precio_con_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo <> 'texto'),
    total_sin_iva = (select sum(l.precio_sin_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo <> 'texto'),
    margen = (select sum(l.margen * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo <> 'texto')
   where o.id = p_conf returning total_con_iva into tot;
  -- Precio de la oportunidad = total de la operación, IVA incluido (Jose 24/12/2026)
  -- En Compromiso el total recalculado pasa también a ser el precio pactado (hasta la factura se puede volver al cálculo)
  update public.ventas_oportunidad set importe_previsto = tot, precio_vehiculo_bc_no = c.vehiculo_bc_no,
         importe_compromiso = case when importe_compromiso is not null then tot end,
         dto_cliente_eur = nullif(p_dto_eur, 0), dto_cliente_pct = nullif(p_dto_pct, 0)
   where id = c.oportunidad_id and importe_final is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No puedes cambiar el precio de esta oportunidad (o ya está facturada).'; end if;
  return jsonb_build_object('id', p_conf, 'base_con_iva', base, 'descuento', dto, 'total_con_iva', tot);
end $$;
revoke execute on function public.ventas_precio_calculo_cerrar(uuid, numeric, numeric) from public, anon;
grant execute on function public.ventas_precio_calculo_cerrar(uuid, numeric, numeric) to authenticated;

-- ---------------------------------------------------------------- 5. Ajustes (+ descuento y precio del vehículo del cálculo)
create or replace function public.ventas_op_ajustes(p_op uuid, p_vehiculo text default null)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object(
    'horas', coalesce(o.mo_horas_vehiculo, 0),
    'coste_hora', coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20),
    'mo_coste', round(coalesce(o.mo_horas_vehiculo, 0) * coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20), 2),
    'mo_cobra', coalesce(o.mo_cobra, true),
    'tarifa_hora', coalesce(o.mo_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45),
    'mo_cobrado', case when coalesce(o.mo_cobra, true)
                       then round(coalesce(o.mo_horas_vehiculo, 0) * coalesce(o.mo_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45), 2)
                       else 0 end,
    'acc_margen', coalesce((select sum(x.margen * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'accesorio' and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    -- Script 72: descuento al cliente (línea propia del cálculo), en positivo
    'dto_sin_iva', coalesce((select -sum(x.precio_sin_iva * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'descuento' and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    'dto_con_iva', coalesce((select -sum(x.precio_con_iva * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'descuento' and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    'precio_vehiculo_calculo', (select x.precio_sin_iva from public.ventas_oferta_conf_linea x
                             where x.tipo = 'vehiculo' and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1) limit 1),
    'promo_fabricante', coalesce((select sum(x.importe_fabricante) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promo_cliente', coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promociones', coalesce((select jsonb_agg(jsonb_build_object('id', x.promocion_id, 'nombre', x.nombre, 'fabricante', x.importe_fabricante, 'cliente', x.importe_cliente) order by x.nombre)
                               from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), '[]'::jsonb))
  from public.ventas_oportunidad o where o.id = p_op
$$;
revoke execute on function public.ventas_op_ajustes(uuid, text) from public, anon;
grant execute on function public.ventas_op_ajustes(uuid, text) to authenticated;

-- ---------------------------------------------------------------- 6. Comisión de nuevos y ocasión con el descuento
create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
  rebu boolean; aj jsonb;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  rebu := public.ventas_es_rebu(veh);
  if rebu and pvp is not null then pvp := public.ventas_precio_sin_iva(veh, pvp); end if;  -- PVP de un REBU = precio final
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  aj := public.ventas_op_ajustes(p_op, veh);
  -- Script 72: el precio de la oportunidad es el total de la operación; la comisión toma el precio del VEHÍCULO de la línea
  -- del cálculo (sin factura todavía). Sin cálculo, como antes.
  precio := coalesce(p_precio,
                     case when o.importe_final is null then (aj ->> 'precio_vehiculo_calculo')::numeric end,
                     case when rebu then public.ventas_precio_sin_iva(veh, coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto))
                          else round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2) end);
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'importe', e.importe, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  -- Ajustes de la venta (script 60, Jose 22/12/2026): promociones del fabricante (bajan el coste) y horas de
  -- preparación del vehículo (suben el coste al coste por hora del taller). Mismo dato en oferta, precio y ficha.
  -- Script 71 (Jose 24/12/2026): margen TOTAL de la oferta. Si la mano de obra taller se cobra, lo cobrado (sin IVA) sube
  -- el margen; el margen del pack y los accesorios del cálculo también suma.
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coste is not null then
    coste := coste - coalesce((aj ->> 'promo_fabricante')::numeric, 0) + coalesce((aj ->> 'mo_coste')::numeric, 0)
             - coalesce((aj ->> 'mo_cobrado')::numeric, 0)    -- script 71: lo cobrado al cliente suma al margen
             - coalesce((aj ->> 'acc_margen')::numeric, 0)    -- script 71: y el margen de los accesorios de la oferta
             + coalesce((aj ->> 'dto_sin_iva')::numeric, 0);  -- script 72: el descuento al cliente baja el margen
  end if;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            o.gestion_liquidacion, o.gestion_gastos);
  if modal = 'nuevo_stock' and precio is not null then
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par, 'rebu', rebu, 'ajustes', aj,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;
revoke execute on function public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;


-- ----------------------------------------------------------------------
-- 59. DETERMINACIÓN DEL PRECIO, TANDA 2: ALQUILER EN EL CUADRO, C CON SIGNO (Jose 24/12/2026). Detalle: sql/ventas_sandbox_73_alquiler_cuadro.sql
-- ----------------------------------------------------------------------

-- ---------------------------------------------------------------- 1. Línea del vehículo: también alquiler
create or replace function public.ventas_oferta_vehiculo(p_op uuid, p_vehiculo text default null, p_precio_con_iva numeric default null,
                                                         p_horas numeric default null, p_coste_hora numeric default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); iva_t numeric; veh text; d record; p record;
  modal text; rebu boolean; pvp_iva numeric; precio numeric; origen text; sin_iva numeric; aj jsonb;
  horas numeric; ch numeric; mo numeric; intereses numeric; pf numeric; pc numeric; soportado numeric; margen numeric;
  v jsonb; tipo text; trans date; obj numeric; obj_origen text; hay_calc boolean; det jsonb;
begin
  if not ((select public.mi_rol()) in ('admin','comercial') or public.ventas_es_gestor()) then
    raise exception 'Sin permiso'; end if;
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(p_vehiculo, o.vehiculo_bc_no, o.precio_vehiculo_bc_no);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Elige antes el vehículo de la oportunidad (pestaña «Elección de vehículo»).'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.intereses_cetelem into d from public.ventas_vehiculo_datos vd where vd.no = veh;
  select x.descripcion, x.marca, x.modelo, x.coste_unitario, x.precio_venta, x.empresa into p from public.ventas_producto x where x.no = veh;
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  if modal is null or modal not in ('ocasion', 'nuevo_stock', 'nuevo_pedido', 'alquiler') then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo,
      'motivo', 'De momento el cálculo es para nuevos, ocasión y alquiler. Gestión de venta llega en una parte posterior.');
  end if;
  iva_t := coalesce((par ->> 'iva')::numeric, 0.21);
  horas := coalesce(p_horas, o.mo_horas_vehiculo, 0);
  ch := coalesce(p_coste_hora, o.mo_coste_hora, (par ->> 'mo_coste_hora')::numeric, 20);
  mo := round(horas * ch, 2);

  -- Script 73: ALQUILER. Precio = el del mes elegido con «Usar» / «Traer precio» (precio_detalle). Sin margen del vehículo.
  if modal = 'alquiler' then
    det := case when o.precio_detalle is not null and (o.precio_detalle ->> 'total') is not null
                 and coalesce(o.precio_vehiculo_bc_no, veh) = veh then o.precio_detalle end;
    hay_calc := exists (select 1 from public.ventas_oferta_conf c where c.oportunidad_id = p_op and c.estado = 'borrador');
    if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
    elsif det is not null then precio := (det ->> 'total')::numeric; origen := 'mes';
    elsif not hay_calc and coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) is not null
          and coalesce(o.precio_vehiculo_bc_no, veh) = veh then
      precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad';
    end if;
    if precio is null then
      return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal,
        'motivo', 'Fija antes el precio del mes: «Traer precio» o «Ver cuadro / otro mes» y «Usar».');
    end if;
    sin_iva := case when origen = 'mes' and (det ->> 'precio_sin_iva') is not null then (det ->> 'precio_sin_iva')::numeric
                    else round(precio / (1 + iva_t), 2) end;
    -- Precio objetivo, como en la comisión: el fijado en Compromiso o el del mes de la factura prevista
    v := public.ventas_alq_vehiculo(veh);
    tipo := public.ventas_op_tipo_calculo(o.tipo_comprador, o.exencion_confirmada);
    trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
    if o.precio_objetivo is not null then obj := o.precio_objetivo; obj_origen := 'fijado';
    else obj := (public.ventas_alq_calculo(v, par, trans, tipo) ->> 'precio_sin_iva')::numeric; obj_origen := 'calculado'; end if;
    return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
      'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
      'rebu', false, 'iva', iva_t, 'coste_unitario', null, 'promo_fabricante', 0, 'promo_cliente', 0, 'promociones', '[]'::jsonb,
      'intereses', 0, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', null,
      'pvp_con_iva', null, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
      'iva_importe', round(precio - sin_iva, 2), 'descuento_con_iva', null, 'margen', null, 'margen_pct', null,
      'mes', det ->> 'mes', 'mes_n', (det ->> 'n')::int, 'tipo_comprador', coalesce(det ->> 'tipo', tipo),
      'iedmt', coalesce((det ->> 'iedmt_efectivo')::numeric, o.iedmt_liberty),
      'precio_objetivo_sin_iva', round(obj, 2), 'precio_objetivo_con_iva', round(obj * (1 + iva_t), 2), 'precio_objetivo_origen', obj_origen,
      'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
  end if;

  -- Nuevos y ocasión: como el script 72
  rebu := public.ventas_es_rebu(veh);
  pvp_iva := coalesce(p.precio_venta, d.precio_venta);
  if pvp_iva is not null and not rebu then pvp_iva := round(pvp_iva * (1 + iva_t), 2); end if;   -- REBU: el PVP ya es el precio final
  if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
  elsif pvp_iva is not null then precio := pvp_iva; origen := 'pvp';
  else precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad'; end if;
  sin_iva := case when precio is null then null when rebu then public.ventas_precio_sin_iva(veh, precio) else round(precio / (1 + iva_t), 2) end;
  aj := public.ventas_op_ajustes(p_op, veh);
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
    'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
end $$;

-- ---------------------------------------------------------------- 2. «Usar» un mes del cuadro de alquiler
-- Guarda el mes elegido en la oportunidad y, si ya hay cálculo, lo rehace con ese precio (mano de obra, accesorios y
-- descuento se mantienen) para que el precio de la oportunidad siga siendo el total de la operación.
create or replace function public.ventas_precio_alquiler_usar(p_op uuid, p_vehiculo text, p_detalle jsonb, p_tipo_comprador text)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare o public.ventas_oportunidad; c public.ventas_oferta_conf; n int; tot numeric; precio numeric;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then raise exception 'Oportunidad no encontrada'; end if;
  if o.importe_final is not null then raise exception 'La oportunidad ya está facturada: el precio ya no se cambia.'; end if;
  if p_vehiculo is null or p_detalle is null or (p_detalle ->> 'total') is null then raise exception 'Falta el precio del mes'; end if;
  precio := round((p_detalle ->> 'total')::numeric, 2);
  select * into c from public.ventas_oferta_conf where oportunidad_id = p_op and estado = 'borrador'
   order by updated_at desc, created_at desc limit 1;
  update public.ventas_oportunidad set
         precio_detalle = p_detalle, precio_vehiculo_bc_no = p_vehiculo,
         tipo_comprador = case when p_tipo_comprador = 'exento' then 'exento' when p_tipo_comprador = 'particular' then null else tipo_comprador end,
         iedmt_liberty = coalesce(round((p_detalle ->> 'iedmt_efectivo')::numeric, 2), iedmt_liberty),
         iedmt_mes = coalesce((p_detalle ->> 'mes')::date, iedmt_mes),
         importe_previsto = case when c.id is null then precio else importe_previsto end,
         importe_compromiso = case when c.id is null and importe_compromiso is not null then precio else importe_compromiso end
   where id = p_op;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No puedes cambiar el precio de esta oportunidad.'; end if;
  if c.id is null then return jsonb_build_object('total_con_iva', precio, 'calculo', false); end if;
  perform public.ventas_precio_calculo_guardar(p_op, c.id, p_vehiculo, o.mo_horas_vehiculo, o.mo_coste_hora, o.mo_tarifa_hora, o.mo_cobra, c.notas);
  tot := (public.ventas_precio_calculo_cerrar(c.id, o.dto_cliente_eur, o.dto_cliente_pct) ->> 'total_con_iva')::numeric;
  return jsonb_build_object('total_con_iva', tot, 'calculo', true);
end $$;
revoke execute on function public.ventas_precio_alquiler_usar(uuid, text, jsonb, text) from public, anon;
grant execute on function public.ventas_precio_alquiler_usar(uuid, text, jsonb, text) to authenticated;

-- ---------------------------------------------------------------- 3. Comisión de alquiler con la C nueva
create or replace function public.ventas_comision_alq_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; v jsonb; par jsonb := public.ventas_param(); veh text;
  tipo text; tipo_tabla text; trans date; comp date; iva_t numeric; precio_real numeric; obj numeric; obj_origen text;
  real_ jsonb; objc jsonb; neto_r numeric; neto_o numeric; mes_b int; tramo numeric; cumpl numeric; coef numeric;
  a numeric; b numeric; c numeric; extra numeric; total numeric; abc jsonb; aj jsonb; lineas numeric; exceso numeric; origen text;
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
  aj := public.ventas_op_ajustes(p_op, veh);
  -- Script 73: el precio de la oportunidad es el total de la operación; A y B van sobre el precio del VEHÍCULO
  -- (la línea del cálculo, sin factura todavía). Sin cálculo, como antes.
  precio_real := coalesce(p_precio,
                          case when o.importe_final is null then (aj ->> 'precio_vehiculo_calculo')::numeric end,
                          round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2));
  origen := case when p_precio is not null then 'simulado'
                 when o.importe_final is null and (aj ->> 'precio_vehiculo_calculo') is not null then 'calculo'
                 when coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) is not null then 'oportunidad' else 'objetivo' end;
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
  a := (abc ->> 'a')::numeric; b := (abc ->> 'b')::numeric;
  -- Script 73 (Jose 24/12/2026): resultado de las líneas y C con signo
  lineas := round(coalesce((aj ->> 'acc_margen')::numeric, 0) + coalesce((aj ->> 'mo_cobrado')::numeric, 0)
                  - coalesce((aj ->> 'mo_coste')::numeric, 0) - coalesce((aj ->> 'dto_sin_iva')::numeric, 0), 2);
  exceso := case when neto_o > 0 then neto_r - neto_o else 0 end + lineas;
  c := exceso * (par ->> 'comision_mejora')::numeric;
  extra := coalesce(o.incentivo_extra, 0);
  total := greatest(0, a + b + c) + extra;     -- C negativa resta de A + B, sin bajar de 0
  return jsonb_build_object(
    'aplica', true, 'oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null,
    'tipo_comprador', tipo, 'mes_venta', (real_ ->> 'n')::int, 'mes_incentivo', mes_b, 'transmision', trans, 'compromiso', o.fecha_compromiso,
    'precio_objetivo', round(obj, 2), 'precio_objetivo_origen', obj_origen, 'precio_real', round(precio_real, 2),
    'precio_real_origen', origen,
    'iedmt_efectivo', (real_ ->> 'iedmt_efectivo')::numeric, 'iedmt_efectivo_objetivo', (objc ->> 'iedmt_efectivo')::numeric,
    'neto_objetivo', round(neto_o, 2), 'neto_real', round(neto_r, 2), 'cumplimiento', round(cumpl, 4),
    'comision_base', round(a, 2), 'incentivo_temporal', round(tramo, 2), 'coeficiente', coef,
    'incentivo_temporal_efectivo', round(b, 2),
    'resultado_lineas', lineas, 'exceso', round(exceso, 2), 'comision_mejora', round(c, 2),
    'acc_margen', coalesce((aj ->> 'acc_margen')::numeric, 0), 'mo_margen', round(coalesce((aj ->> 'mo_cobrado')::numeric, 0) - coalesce((aj ->> 'mo_coste')::numeric, 0), 2),
    'dto_sin_iva', coalesce((aj ->> 'dto_sin_iva')::numeric, 0),
    'incentivo_extra', round(extra, 2), 'incentivo_extra_motivo', o.incentivo_extra_motivo,
    'comision_total', round(total, 2), 'neto_despues_comision', round(neto_r + lineas - total, 2),
    'avisos', real_ -> 'avisos',
    'parametros', par,
    'tramos', (select jsonb_agg(to_jsonb(t) - 'id' - 'updated_at' - 'updated_by' order by t.tipo_comprador, t.mes_desde) from public.ventas_comision_tramo t),
    'coeficientes', (select jsonb_agg(jsonb_build_object('desde', k.cumplimiento_desde, 'coef', k.coeficiente) order by k.cumplimiento_desde) from public.ventas_comision_coef k));
end $$;
revoke execute on function public.ventas_comision_alq_calc(uuid, numeric, text) from public, anon;

-- ---------------------------------------------------------------- 4. Carrusel con la misma comisión que la ficha (tanda 3)
-- Abierto desde una oportunidad, cada mes del cuadro muestra la comisión que daría la ficha si se factura ese mes al precio
-- del cuadro: tipo de comprador y exención de la oportunidad, precio objetivo fijado (si lo hay), B × coeficiente, C,
-- incentivo extraordinario y liquidación especial. Sin accesorios ni descuentos (esos se ven en el cálculo).
-- Mismos permisos que la comisión de la ficha. El cuadro sin oportunidad (Stock) no cambia.
create or replace function public.ventas_cuadro_alquiler_op(p_no text, p_op uuid)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  cu jsonb := public.ventas_cuadro_alquiler(p_no); o public.ventas_oportunidad; par jsonb := public.ventas_param();
  v jsonb; ve boolean; m jsonb; r jsonb; t text; tc text; trans date; obj numeric; real_ jsonb; objc jsonb; abc jsonb;
  nr numeric; no_ numeric; c numeric; esp numeric; tot numeric; meses jsonb := '[]'::jsonb; mm jsonb;
begin
  if not coalesce((cu ->> 'ok')::boolean, false) then return cu; end if;
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return cu; end if;
  ve := auth.uid() is not null and public.ventas_comisiones_visibles()
        and (coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_fija_objetivos(), false)
             or ((lower(o.responsable_email) = public.ventas_email() or public.ventas_es_corresponsable(p_op)) and (select public.mi_rol()) = 'comercial'));
  v := cu -> 'vehiculo';
  for m in select value from jsonb_array_elements(cu -> 'meses') loop
    mm := m;
    foreach t in array array['particular', 'exento'] loop
      r := m -> t;
      if not ve or (r ->> 'precio_sin_iva') is null then
        mm := jsonb_set(mm, array[t, 'comision'], 'null'::jsonb);
        continue;
      end if;
      tc := case when t = 'particular' then 'particular' else public.ventas_op_tipo_calculo('exento', o.exencion_confirmada) end;
      -- Fecha de la factura dentro de ese mes: la prevista si cae en él; el mes actual, hoy; si no, el último día del mes
      trans := case when o.fecha_prevista_factura is not null and date_trunc('month', o.fecha_prevista_factura) = date_trunc('month', (r ->> 'mes')::date)
                      then o.fecha_prevista_factura
                    when date_trunc('month', current_date) = date_trunc('month', (r ->> 'mes')::date) then current_date
                    else coalesce((r ->> 'transmision')::date, ((date_trunc('month', (r ->> 'mes')::date) + interval '1 month')::date - 1)) end;
      obj := coalesce(o.precio_objetivo, (public.ventas_alq_calculo(v, par, trans, tc) ->> 'precio_sin_iva')::numeric);
      real_ := public.ventas_alq_calculo(v, par, trans, tc, (r ->> 'precio_sin_iva')::numeric, trans);
      objc := public.ventas_alq_calculo(v, par, trans, tc, obj, trans);
      nr := (real_ ->> 'neto')::numeric; no_ := (objc ->> 'neto')::numeric;
      abc := public.ventas_comision_alq_abc(par, case when tc = 'particular' then 'particular' else 'exento' end, (real_ ->> 'n')::int, nr, no_);
      c := case when no_ > 0 then (nr - no_) * (par ->> 'comision_mejora')::numeric else 0 end;
      select e.importe into esp from public.ventas_comision_especial e
       where e.vehiculo_bc_no = p_no and e.importe is not null and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
       order by e.desde desc, e.id desc limit 1;
      tot := round(greatest(0, (abc ->> 'a')::numeric + (abc ->> 'b')::numeric + c) + coalesce(o.incentivo_extra, 0) + coalesce(esp, 0), 2);
      mm := jsonb_set(mm, array[t, 'comision'], to_jsonb(tot));
    end loop;
    meses := meses || jsonb_build_array(mm);
  end loop;
  return cu || jsonb_build_object('meses', meses, 'comision_ficha', true, 'tipo_op', public.ventas_op_tipo_calculo(o.tipo_comprador, o.exencion_confirmada));
end $$;
revoke execute on function public.ventas_cuadro_alquiler_op(text, uuid) from public, anon;
grant execute on function public.ventas_cuadro_alquiler_op(text, uuid) to authenticated;


-- ----------------------------------------------------------------------
-- 60. DETERMINACIÓN DEL PRECIO: PARTE DEL CLIENTE DE LAS PROMOCIONES Y «PASAR A OFERTA» (Jose 24/12/2026). Detalle: sql/ventas_sandbox_74_promo_cliente_foto.sql
-- ----------------------------------------------------------------------

-- ---------------------------------------------------------------- 1. Cierre del cálculo con la parte del cliente de las promociones
create or replace function public.ventas_precio_calculo_cerrar(p_conf uuid, p_dto_eur numeric, p_dto_pct numeric)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; base numeric; d_pct numeric; dto numeric; n int; tot numeric; promo numeric := 0; x record; i int := 0;
        iva_t numeric := coalesce((public.ventas_param() ->> 'iva')::numeric, 0.21);
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Cálculo no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Ese cálculo ya no se puede cambiar.'; end if;
  if coalesce(p_dto_eur, 0) < 0 or coalesce(p_dto_pct, 0) < 0 or coalesce(p_dto_pct, 0) >= 1 then raise exception 'Descuento no válido'; end if;
  select coalesce(sum(l.precio_con_iva * l.cantidad), 0) into base from public.ventas_oferta_conf_linea l
   where l.conf_id = p_conf and l.tipo in ('vehiculo', 'mano_obra', 'accesorio');
  delete from public.ventas_oferta_conf_linea where conf_id = p_conf and tipo = 'descuento';
  -- 1º descuentos del proveedor: parte del cliente de cada promoción del fabricante (script 74)
  for x in select p.promocion_id, p.nombre, p.importe_cliente, p.repercusion from public.ventas_oportunidad_promocion p
            where p.oportunidad_id = c.oportunidad_id and coalesce(p.importe_cliente, 0) > 0 order by p.nombre loop
    i := i + 1;
    promo := promo + round(x.importe_cliente * (1 + iva_t), 2);
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, coste_soportado,
                                                 precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 880 + i, 'descuento', null, 'Promoción ' || x.nombre || ' (parte del cliente)', 1, 0, 0,
            -round(x.importe_cliente * (1 + iva_t), 2), -round(x.importe_cliente, 2), -round(x.importe_cliente, 2),
            jsonb_build_object('promocion', x.promocion_id, 'repercusion', x.repercusion, 'iva', iva_t));
  end loop;
  -- 2º descuentos al cliente (Jose 24/12/2026): el % sobre el total ya restada la promoción y después los €
  d_pct := round((base - promo) * coalesce(p_dto_pct, 0), 2);
  dto := d_pct + coalesce(p_dto_eur, 0);
  if dto + promo > base then raise exception 'Los descuentos (%) son mayores que el total (%)', dto + promo, base; end if;
  if dto > 0 then
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, coste_soportado,
                                                 precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 900, 'descuento', null, 'Descuento al cliente', 1, 0, 0, -dto, -round(dto / (1 + iva_t), 2), -round(dto / (1 + iva_t), 2),
            jsonb_build_object('eur', p_dto_eur, 'pct', p_dto_pct, 'base_con_iva', base, 'base_pct', base - promo, 'dto_pct_eur', d_pct, 'iva', iva_t));
  end if;
  update public.ventas_oferta_conf o set
    total_con_iva = (select sum(l.precio_con_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo <> 'texto'),
    total_sin_iva = (select sum(l.precio_sin_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo <> 'texto'),
    margen = (select sum(l.margen * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo <> 'texto')
   where o.id = p_conf returning total_con_iva into tot;
  update public.ventas_oportunidad set importe_previsto = tot, precio_vehiculo_bc_no = c.vehiculo_bc_no,
         importe_compromiso = case when importe_compromiso is not null then tot end,
         dto_cliente_eur = nullif(p_dto_eur, 0), dto_cliente_pct = nullif(p_dto_pct, 0)
   where id = c.oportunidad_id and importe_final is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No puedes cambiar el precio de esta oportunidad (o ya está facturada).'; end if;
  return jsonb_build_object('id', p_conf, 'base_con_iva', base, 'promociones_cliente', promo, 'descuento', dto, 'total_con_iva', tot);
end $$;
revoke execute on function public.ventas_precio_calculo_cerrar(uuid, numeric, numeric) from public, anon;
grant execute on function public.ventas_precio_calculo_cerrar(uuid, numeric, numeric) to authenticated;

-- ---------------------------------------------------------------- 2. «Pasar a oferta»: foto fija del cálculo
create or replace function public.ventas_precio_a_oferta(p_conf uuid)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; p record; v_of uuid; v_foto uuid; nl int;
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Cálculo no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Solo se pasa a oferta el cálculo abierto.'; end if;
  if c.total_con_iva is null then raise exception 'Guarda antes el cálculo.'; end if;
  select x.marca, x.modelo into p from public.ventas_producto x where x.no = c.vehiculo_bc_no;
  insert into public.ventas_oferta (oportunidad_id, fecha, marca, modelo, vehiculo_bc_no, importe, condiciones, estado)
  values (c.oportunidad_id, current_date, coalesce(nullif(trim(p.marca), ''), '-'), coalesce(nullif(trim(p.modelo), ''), '-'),
          c.vehiculo_bc_no, c.total_con_iva, c.notas, 'presentada')
  returning id into v_of;
  insert into public.ventas_oferta_conf (oportunidad_id, vehiculo_bc_no, estado, notas, total_con_iva, total_sin_iva, margen, oferta_id)
  values (c.oportunidad_id, c.vehiculo_bc_no, 'borrador', c.notas, c.total_con_iva, c.total_sin_iva, c.margen, v_of)
  returning id into v_foto;   -- se crea abierta para copiar las líneas y se cierra («enviada») al final
  insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, promo_fabricante, intereses, horas,
                                               coste_hora, coste_soportado, pvp_con_iva, precio_con_iva, precio_sin_iva, margen, detalle)
  select v_foto, l.orden, l.tipo, l.bc_no, l.descripcion, l.cantidad, l.coste, l.promo_fabricante, l.intereses, l.horas,
         l.coste_hora, l.coste_soportado, l.pvp_con_iva, l.precio_con_iva, l.precio_sin_iva, l.margen, l.detalle
    from public.ventas_oferta_conf_linea l where l.conf_id = p_conf;
  get diagnostics nl = row_count;
  update public.ventas_oferta_conf set estado = 'enviada' where id = v_foto;
  update public.ventas_oferta_conf set updated_at = now() where id = p_conf;   -- el cálculo abierto sigue siendo el más reciente
  return jsonb_build_object('oferta', v_of, 'foto', v_foto, 'lineas', nl, 'total_con_iva', c.total_con_iva);
end $$;
revoke execute on function public.ventas_precio_a_oferta(uuid) from public, anon;
grant execute on function public.ventas_precio_a_oferta(uuid) to authenticated;


-- ----------------------------------------------------------------------
-- 61. COMISIÓN: PARTE DEL CLIENTE DE LAS PROMOCIONES SEGÚN LAS MARCADAS AHORA (Jose 24/12/2026). Detalle: sql/ventas_sandbox_75_comision_promos.sql
-- ----------------------------------------------------------------------

create or replace function public.ventas_op_ajustes(p_op uuid, p_vehiculo text default null)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object(
    'horas', coalesce(o.mo_horas_vehiculo, 0),
    'coste_hora', coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20),
    'mo_coste', round(coalesce(o.mo_horas_vehiculo, 0) * coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20), 2),
    'mo_cobra', coalesce(o.mo_cobra, true),
    'tarifa_hora', coalesce(o.mo_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45),
    'mo_cobrado', case when coalesce(o.mo_cobra, true)
                       then round(coalesce(o.mo_horas_vehiculo, 0) * coalesce(o.mo_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45), 2)
                       else 0 end,
    'acc_margen', coalesce((select sum(x.margen * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'accesorio' and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    -- Script 72: descuento al cliente (línea propia del cálculo), en positivo
    -- Script 75 (Jose 24/12/2026): la parte del cliente de las promociones se toma de las promociones marcadas AHORA
    -- (si se quita una, la comisión lo nota sin esperar a guardar); de las líneas guardadas, solo el descuento al cliente
    'dto_sin_iva', coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0)
                 + coalesce((select -sum(x.precio_sin_iva * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'descuento' and x.detalle ->> 'promocion' is null and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    'dto_con_iva', round(coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0)
                       * (1 + coalesce((public.ventas_param() ->> 'iva')::numeric, 0.21)), 2)
                 + coalesce((select -sum(x.precio_con_iva * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'descuento' and x.detalle ->> 'promocion' is null and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    'precio_vehiculo_calculo', (select x.precio_sin_iva from public.ventas_oferta_conf_linea x
                             where x.tipo = 'vehiculo' and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1) limit 1),
    'promo_fabricante', coalesce((select sum(x.importe_fabricante) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promo_cliente', coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promociones', coalesce((select jsonb_agg(jsonb_build_object('id', x.promocion_id, 'nombre', x.nombre, 'fabricante', x.importe_fabricante, 'cliente', x.importe_cliente) order by x.nombre)
                               from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), '[]'::jsonb))
  from public.ventas_oportunidad o where o.id = p_op
$$;
revoke execute on function public.ventas_op_ajustes(uuid, text) from public, anon;
grant execute on function public.ventas_op_ajustes(uuid, text) to authenticated;



-- ----------------------------------------------------------------------
-- 62. COMISIÓN AL CAMBIAR DE VEHÍCULO: PRECIO DEL VEHÍCULO NUEVO (Jose 24/12/2026). Detalle: sql/ventas_sandbox_76_comision_cambio_vehiculo.sql
-- ----------------------------------------------------------------------

create or replace function public.ventas_op_ajustes(p_op uuid, p_vehiculo text default null)
 returns jsonb language sql stable security definer set search_path to 'public'
as $$
  select jsonb_build_object(
    'horas', coalesce(o.mo_horas_vehiculo, 0),
    'coste_hora', coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20),
    'mo_coste', round(coalesce(o.mo_horas_vehiculo, 0) * coalesce(o.mo_coste_hora, (public.ventas_param() ->> 'mo_coste_hora')::numeric, 20), 2),
    'mo_cobra', coalesce(o.mo_cobra, true),
    'tarifa_hora', coalesce(o.mo_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45),
    'mo_cobrado', case when coalesce(o.mo_cobra, true)
                       then round(coalesce(o.mo_horas_vehiculo, 0) * coalesce(o.mo_tarifa_hora, (public.ventas_param() ->> 'mo_tarifa_hora')::numeric, 45), 2)
                       else 0 end,
    'acc_margen', coalesce((select sum(x.margen * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'accesorio' and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    -- Script 72: descuento al cliente (línea propia del cálculo), en positivo
    -- Script 75 (Jose 24/12/2026): la parte del cliente de las promociones se toma de las promociones marcadas AHORA
    -- (si se quita una, la comisión lo nota sin esperar a guardar); de las líneas guardadas, solo el descuento al cliente
    'dto_sin_iva', coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0)
                 + coalesce((select -sum(x.precio_sin_iva * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'descuento' and x.detalle ->> 'promocion' is null and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    'dto_con_iva', round(coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0)
                       * (1 + coalesce((public.ventas_param() ->> 'iva')::numeric, 0.21)), 2)
                 + coalesce((select -sum(x.precio_con_iva * x.cantidad) from public.ventas_oferta_conf_linea x
                             where x.tipo = 'descuento' and x.detalle ->> 'promocion' is null and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1)), 0),
    -- Script 76 (Jose 24/12/2026): el precio del vehículo del cálculo solo vale si es del MISMO vehículo; si se cambió de
    -- vehículo y aún no se guardó el cálculo, la comisión usa el PVP del nuevo (es el precio con el que entra en el cálculo)
    'hay_calculo', exists (select 1 from public.ventas_oferta_conf c where c.oportunidad_id = o.id and c.estado = 'borrador'),
    'precio_vehiculo_calculo', (select x.precio_sin_iva from public.ventas_oferta_conf_linea x
                             where x.tipo = 'vehiculo' and x.bc_no = coalesce(p_vehiculo, o.vehiculo_bc_no, x.bc_no) and x.conf_id = (select c.id from public.ventas_oferta_conf c
                               where c.oportunidad_id = o.id and c.estado = 'borrador' order by c.updated_at desc, c.created_at desc limit 1) limit 1),
    'promo_fabricante', coalesce((select sum(x.importe_fabricante) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promo_cliente', coalesce((select sum(x.importe_cliente) from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), 0),
    'promociones', coalesce((select jsonb_agg(jsonb_build_object('id', x.promocion_id, 'nombre', x.nombre, 'fabricante', x.importe_fabricante, 'cliente', x.importe_cliente) order by x.nombre)
                               from public.ventas_oportunidad_promocion x where x.oportunidad_id = o.id), '[]'::jsonb))
  from public.ventas_oportunidad o where o.id = p_op
$$;
revoke execute on function public.ventas_op_ajustes(uuid, text) from public, anon;
grant execute on function public.ventas_op_ajustes(uuid, text) to authenticated;

create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
  rebu boolean; aj jsonb;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  rebu := public.ventas_es_rebu(veh);
  if rebu and pvp is not null then pvp := public.ventas_precio_sin_iva(veh, pvp); end if;  -- PVP de un REBU = precio final
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  aj := public.ventas_op_ajustes(p_op, veh);
  -- Script 72: el precio de la oportunidad es el total de la operación; la comisión toma el precio del VEHÍCULO de la línea
  -- del cálculo (sin factura todavía). Sin cálculo, como antes.
  precio := coalesce(p_precio,
                     case when o.importe_final is null then (aj ->> 'precio_vehiculo_calculo')::numeric end,
                     case when o.importe_final is null and coalesce((aj ->> 'hay_calculo')::boolean, false) then pvp end,   -- script 76
                     case when rebu then public.ventas_precio_sin_iva(veh, coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto))
                          else round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2) end);
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'importe', e.importe, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  -- Ajustes de la venta (script 60, Jose 22/12/2026): promociones del fabricante (bajan el coste) y horas de
  -- preparación del vehículo (suben el coste al coste por hora del taller). Mismo dato en oferta, precio y ficha.
  -- Script 71 (Jose 24/12/2026): margen TOTAL de la oferta. Si la mano de obra taller se cobra, lo cobrado (sin IVA) sube
  -- el margen; el margen del pack y los accesorios del cálculo también suma.
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coste is not null then
    coste := coste - coalesce((aj ->> 'promo_fabricante')::numeric, 0) + coalesce((aj ->> 'mo_coste')::numeric, 0)
             - coalesce((aj ->> 'mo_cobrado')::numeric, 0)    -- script 71: lo cobrado al cliente suma al margen
             - coalesce((aj ->> 'acc_margen')::numeric, 0)    -- script 71: y el margen de los accesorios de la oferta
             + coalesce((aj ->> 'dto_sin_iva')::numeric, 0);  -- script 72: el descuento al cliente baja el margen
  end if;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            o.gestion_liquidacion, o.gestion_gastos);
  if modal = 'nuevo_stock' and precio is not null then
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'parametros', par, 'rebu', rebu, 'ajustes', aj,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;
revoke execute on function public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;


-- ----------------------------------------------------------------------
-- 63. DOCUMENTO DE LA OFERTA: DATOS DE LA EMPRESA Y VALIDEZ (Jose 24/12/2026). Detalle: sql/ventas_sandbox_77_empresa_oferta.sql
-- ----------------------------------------------------------------------

create table if not exists public.ventas_empresa_doc (
  empresa text not null,              -- 'produccion' (LIBERTY ROAD, empresa AC-LLAR PRODUCCION de BC) o 'costa_blanca'
  razon_social text,
  nombre_comercial text,
  cif text,
  domicilio text,
  cp text,
  localidad text,
  provincia text,
  telefono text,
  email text,
  web text,
  registro text,                      -- datos del Registro Mercantil (pie del documento)
  updated_at timestamptz default now() not null,
  updated_by text,
  constraint ventas_empresa_doc_pkey primary key (empresa)
);
alter table public.ventas_empresa_doc enable row level security;
revoke all on public.ventas_empresa_doc from anon;
grant select, insert, update on public.ventas_empresa_doc to authenticated;
drop policy if exists "ventas_empresa_doc leer" on public.ventas_empresa_doc;
create policy "ventas_empresa_doc leer" on public.ventas_empresa_doc for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));
drop policy if exists "ventas_empresa_doc crear" on public.ventas_empresa_doc;
create policy "ventas_empresa_doc crear" on public.ventas_empresa_doc for insert to authenticated
  with check ((select public.ventas_fija_objetivos()));
drop policy if exists "ventas_empresa_doc editar" on public.ventas_empresa_doc;
create policy "ventas_empresa_doc editar" on public.ventas_empresa_doc for update to authenticated
  using ((select public.ventas_fija_objetivos())) with check ((select public.ventas_fija_objetivos()));

insert into public.ventas_empresa_doc (empresa) values ('produccion'), ('costa_blanca')
on conflict (empresa) do nothing;

insert into public.ventas_parametro (clave, valor, descripcion)
values ('oferta_validez_dias', 30, 'Días de validez de la oferta (con campaña, hasta el fin de la campaña)')
on conflict (clave) do nothing;


-- ----------------------------------------------------------------------
-- 64. IEDMT EN LA DETERMINACIÓN DEL PRECIO DE LAS NUEVAS (Jose 24/12/2026). Detalle: sql/ventas_sandbox_78_iedmt_nuevos.sql
-- ----------------------------------------------------------------------

alter table public.ventas_oportunidad add column if not exists iedmt_ccaa text;        -- vacío = Comunitat Valenciana
alter table public.ventas_oportunidad add column if not exists iedmt_situacion text;   -- normal / familia_numerosa / exento
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_oportunidad_iedmt_sit_check') then
    alter table public.ventas_oportunidad add constraint ventas_oportunidad_iedmt_sit_check
      check (iedmt_situacion is null or iedmt_situacion in ('normal', 'familia_numerosa', 'exento'));
  end if;
end $$;

create or replace function public.ventas_precio_calculo_cerrar(p_conf uuid, p_dto_eur numeric, p_dto_pct numeric)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare c public.ventas_oferta_conf; op public.ventas_oportunidad; vd jsonb; t numeric; red numeric; bi numeric; imp numeric; sin_t numeric; base numeric; d_pct numeric; dto numeric; n int; tot numeric; promo numeric := 0; x record; i int := 0;
        iva_t numeric := coalesce((public.ventas_param() ->> 'iva')::numeric, 0.21);
begin
  select * into c from public.ventas_oferta_conf where id = p_conf;
  if not found then raise exception 'Cálculo no encontrado'; end if;
  if c.estado <> 'borrador' then raise exception 'Ese cálculo ya no se puede cambiar.'; end if;
  if coalesce(p_dto_eur, 0) < 0 or coalesce(p_dto_pct, 0) < 0 or coalesce(p_dto_pct, 0) >= 1 then raise exception 'Descuento no válido'; end if;
  select coalesce(sum(l.precio_con_iva * l.cantidad), 0) into base from public.ventas_oferta_conf_linea l
   where l.conf_id = p_conf and l.tipo in ('vehiculo', 'mano_obra', 'accesorio');
  delete from public.ventas_oferta_conf_linea where conf_id = p_conf and tipo in ('descuento', 'iedmt');
  -- 1º descuentos del proveedor: parte del cliente de cada promoción del fabricante (script 74)
  for x in select p.promocion_id, p.nombre, p.importe_cliente, p.repercusion from public.ventas_oportunidad_promocion p
            where p.oportunidad_id = c.oportunidad_id and coalesce(p.importe_cliente, 0) > 0 order by p.nombre loop
    i := i + 1;
    promo := promo + round(x.importe_cliente * (1 + iva_t), 2);
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, coste_soportado,
                                                 precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 880 + i, 'descuento', null, 'Promoción ' || x.nombre || ' (parte del cliente)', 1, 0, 0,
            -round(x.importe_cliente * (1 + iva_t), 2), -round(x.importe_cliente, 2), -round(x.importe_cliente, 2),
            jsonb_build_object('promocion', x.promocion_id, 'repercusion', x.repercusion, 'iva', iva_t));
  end loop;
  -- 2º descuentos al cliente (Jose 24/12/2026): el % sobre el total ya restada la promoción y después los €
  d_pct := round((base - promo) * coalesce(p_dto_pct, 0), 2);
  dto := d_pct + coalesce(p_dto_eur, 0);
  if dto + promo > base then raise exception 'Los descuentos (%) son mayores que el total (%)', dto + promo, base; end if;
  if dto > 0 then
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, coste_soportado,
                                                 precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 900, 'descuento', null, 'Descuento al cliente', 1, 0, 0, -dto, -round(dto / (1 + iva_t), 2), -round(dto / (1 + iva_t), 2),
            jsonb_build_object('eur', p_dto_eur, 'pct', p_dto_pct, 'base_con_iva', base, 'base_pct', base - promo, 'dto_pct_eur', d_pct, 'iva', iva_t));
  end if;
  -- 3º IEDMT de las autocaravanas NUEVAS (script 78, Jose 24/12/2026): sobre el total sin IVA ya con accesorios y
  -- descuentos; tipo de la comunidad autónoma del cliente al máximo de emisiones (tramo 4); reducción de autocaravana
  -- (30 %) y, si es familia numerosa, otro 50 % (juntas: se computa el 20 % de la base); exento = 0. Va SIN IVA al final:
  -- no es margen ni comisión, es un suplido que AC-LLAR liquida a Hacienda en nombre del cliente.
  select * into op from public.ventas_oportunidad where id = c.oportunidad_id;
  select l.detalle into vd from public.ventas_oferta_conf_linea l where l.conf_id = p_conf and l.tipo = 'vehiculo' limit 1;
  if coalesce(vd ->> 'modalidad', '') in ('nuevo_stock', 'nuevo_pedido') then
    select coalesce(sum(l.precio_sin_iva * l.cantidad), 0) into sin_t from public.ventas_oferta_conf_linea l
     where l.conf_id = p_conf and l.tipo not in ('texto', 'iedmt');
    select ic.tramo4 into t from public.ventas_iedmt_ccaa ic where ic.ccaa = coalesce(op.iedmt_ccaa, 'Comunitat Valenciana');
    t := coalesce(t, (public.ventas_param() ->> 'iedmt_tipo')::numeric, 0.16);
    red := coalesce((public.ventas_param() ->> 'iedmt_reduccion')::numeric, 0.30)
           + case when op.iedmt_situacion = 'familia_numerosa' then 0.50 else 0 end;
    bi := round(sin_t * greatest(0, 1 - red), 2);
    imp := case when op.iedmt_situacion = 'exento' then 0 else round(bi * t, 2) end;
    insert into public.ventas_oferta_conf_linea (conf_id, orden, tipo, bc_no, descripcion, cantidad, coste, coste_soportado,
                                                 precio_con_iva, precio_sin_iva, margen, detalle)
    values (p_conf, 950, 'iedmt', null, 'Impuesto de matriculación (IEDMT)', 1, 0, 0, imp, imp, 0,
            jsonb_build_object('base', sin_t, 'reduccion', red, 'base_imponible', bi, 'tipo', t,
                               'ccaa', coalesce(op.iedmt_ccaa, 'Comunitat Valenciana'), 'situacion', coalesce(op.iedmt_situacion, 'normal'), 'sin_iva', true));
  end if;
  -- Totales y precio de la oportunidad SIN el IEDMT (no es venta ni margen)
  update public.ventas_oferta_conf o set
    total_con_iva = (select sum(l.precio_con_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo not in ('texto', 'iedmt')),
    total_sin_iva = (select sum(l.precio_sin_iva * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo not in ('texto', 'iedmt')),
    margen = (select sum(l.margen * l.cantidad) from public.ventas_oferta_conf_linea l where l.conf_id = o.id and l.tipo not in ('texto', 'iedmt'))
   where o.id = p_conf returning total_con_iva into tot;
  update public.ventas_oportunidad set importe_previsto = tot, precio_vehiculo_bc_no = c.vehiculo_bc_no,
         importe_compromiso = case when importe_compromiso is not null then tot end,
         dto_cliente_eur = nullif(p_dto_eur, 0), dto_cliente_pct = nullif(p_dto_pct, 0)
   where id = c.oportunidad_id and importe_final is null;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'No puedes cambiar el precio de esta oportunidad (o ya está facturada).'; end if;
  return jsonb_build_object('id', p_conf, 'base_con_iva', base, 'promociones_cliente', promo, 'descuento', dto, 'total_con_iva', tot, 'iedmt', imp);
end $$;
revoke execute on function public.ventas_precio_calculo_cerrar(uuid, numeric, numeric) from public, anon;
grant execute on function public.ventas_precio_calculo_cerrar(uuid, numeric, numeric) to authenticated;

-- ============================================================================
-- 65. COMISIÓN DE ALQUILER CON EL MES ELEGIDO EN EL CARRUSEL (Jose 24/12/2026). Detalle: sql/ventas_sandbox_79_alquiler_mes_elegido.sql
-- ============================================================================
-- Script 79 (sandbox) · Comisión de alquiler con el MES ELEGIDO en el carrusel (Jose 24/12/2026: «he cogido el mes objetivo y sigue saliendo mal»)
-- Fallo: la ficha calculaba la comisión (y el precio objetivo) con la fecha de hoy o la factura prevista, aunque el precio
-- se hubiera elegido con «Usar» en otro mes del carrusel; el carrusel sí usaba ese mes. Ahora los dos usan la misma fecha:
-- factura real; si no, la del mes elegido con «Usar» (la prevista si cae en ese mes, hoy si es el mes actual, si no la de
-- transmisión de ese mes); si no hay mes elegido, la prevista o hoy (como antes).
-- Crea una función nueva (ventas_alq_trans_op) y rehace dos funciones nuestras (ventas_oferta_vehiculo y
-- ventas_comision_alq_calc, copia literal del script 73 con solo esa línea cambiada). No toca tablas ni datos.

create or replace function public.ventas_alq_trans_op(p_op uuid, p_vehiculo text)
 returns date language sql stable security definer set search_path to 'public'
as $$
  select coalesce(o.fecha_real_factura,
           case when o.precio_vehiculo_bc_no = p_vehiculo and (o.precio_detalle ->> 'mes') is not null then
             case when o.fecha_prevista_factura is not null
                       and date_trunc('month', o.fecha_prevista_factura) = date_trunc('month', (o.precio_detalle ->> 'mes')::date) then o.fecha_prevista_factura
                  when date_trunc('month', current_date) = date_trunc('month', (o.precio_detalle ->> 'mes')::date) then current_date
                  else coalesce((o.precio_detalle ->> 'transmision')::date,
                                ((date_trunc('month', (o.precio_detalle ->> 'mes')::date) + interval '1 month')::date - 1)) end end,
           o.fecha_prevista_factura, current_date)
    from public.ventas_oportunidad o where o.id = p_op
$$;
revoke execute on function public.ventas_alq_trans_op(uuid, text) from public, anon, authenticated;   -- solo la usan las funciones de abajo

create or replace function public.ventas_oferta_vehiculo(p_op uuid, p_vehiculo text default null, p_precio_con_iva numeric default null,
                                                         p_horas numeric default null, p_coste_hora numeric default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); iva_t numeric; veh text; d record; p record;
  modal text; rebu boolean; pvp_iva numeric; precio numeric; origen text; sin_iva numeric; aj jsonb;
  horas numeric; ch numeric; mo numeric; intereses numeric; pf numeric; pc numeric; soportado numeric; margen numeric;
  v jsonb; tipo text; trans date; obj numeric; obj_origen text; hay_calc boolean; det jsonb;
begin
  if not ((select public.mi_rol()) in ('admin','comercial') or public.ventas_es_gestor()) then
    raise exception 'Sin permiso'; end if;
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(p_vehiculo, o.vehiculo_bc_no, o.precio_vehiculo_bc_no);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Elige antes el vehículo de la oportunidad (pestaña «Elección de vehículo»).'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.intereses_cetelem into d from public.ventas_vehiculo_datos vd where vd.no = veh;
  select x.descripcion, x.marca, x.modelo, x.coste_unitario, x.precio_venta, x.empresa into p from public.ventas_producto x where x.no = veh;
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  if modal is null or modal not in ('ocasion', 'nuevo_stock', 'nuevo_pedido', 'alquiler') then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo,
      'motivo', 'De momento el cálculo es para nuevos, ocasión y alquiler. Gestión de venta llega en una parte posterior.');
  end if;
  iva_t := coalesce((par ->> 'iva')::numeric, 0.21);
  horas := coalesce(p_horas, o.mo_horas_vehiculo, 0);
  ch := coalesce(p_coste_hora, o.mo_coste_hora, (par ->> 'mo_coste_hora')::numeric, 20);
  mo := round(horas * ch, 2);

  -- Script 73: ALQUILER. Precio = el del mes elegido con «Usar» / «Traer precio» (precio_detalle). Sin margen del vehículo.
  if modal = 'alquiler' then
    det := case when o.precio_detalle is not null and (o.precio_detalle ->> 'total') is not null
                 and coalesce(o.precio_vehiculo_bc_no, veh) = veh then o.precio_detalle end;
    hay_calc := exists (select 1 from public.ventas_oferta_conf c where c.oportunidad_id = p_op and c.estado = 'borrador');
    if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
    elsif det is not null then precio := (det ->> 'total')::numeric; origen := 'mes';
    elsif not hay_calc and coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) is not null
          and coalesce(o.precio_vehiculo_bc_no, veh) = veh then
      precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad';
    end if;
    if precio is null then
      return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal,
        'motivo', 'Fija antes el precio del mes: «Traer precio» o «Ver cuadro / otro mes» y «Usar».');
    end if;
    sin_iva := case when origen = 'mes' and (det ->> 'precio_sin_iva') is not null then (det ->> 'precio_sin_iva')::numeric
                    else round(precio / (1 + iva_t), 2) end;
    -- Precio objetivo, como en la comisión: el fijado en Compromiso o el del mes de la factura prevista
    v := public.ventas_alq_vehiculo(veh);
    tipo := public.ventas_op_tipo_calculo(o.tipo_comprador, o.exencion_confirmada);
    trans := public.ventas_alq_trans_op(p_op, veh);   -- script 79: el mes elegido con «Usar»
    if o.precio_objetivo is not null then obj := o.precio_objetivo; obj_origen := 'fijado';
    else obj := (public.ventas_alq_calculo(v, par, trans, tipo) ->> 'precio_sin_iva')::numeric; obj_origen := 'calculado'; end if;
    return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
      'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
      'rebu', false, 'iva', iva_t, 'coste_unitario', null, 'promo_fabricante', 0, 'promo_cliente', 0, 'promociones', '[]'::jsonb,
      'intereses', 0, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', null,
      'pvp_con_iva', null, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
      'iva_importe', round(precio - sin_iva, 2), 'descuento_con_iva', null, 'margen', null, 'margen_pct', null,
      'mes', det ->> 'mes', 'mes_n', (det ->> 'n')::int, 'tipo_comprador', coalesce(det ->> 'tipo', tipo),
      'iedmt', coalesce((det ->> 'iedmt_efectivo')::numeric, o.iedmt_liberty),
      'precio_objetivo_sin_iva', round(obj, 2), 'precio_objetivo_con_iva', round(obj * (1 + iva_t), 2), 'precio_objetivo_origen', obj_origen,
      'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
  end if;

  -- Nuevos y ocasión: como el script 72
  rebu := public.ventas_es_rebu(veh);
  pvp_iva := coalesce(p.precio_venta, d.precio_venta);
  if pvp_iva is not null and not rebu then pvp_iva := round(pvp_iva * (1 + iva_t), 2); end if;   -- REBU: el PVP ya es el precio final
  if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
  elsif pvp_iva is not null then precio := pvp_iva; origen := 'pvp';
  else precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad'; end if;
  sin_iva := case when precio is null then null when rebu then public.ventas_precio_sin_iva(veh, precio) else round(precio / (1 + iva_t), 2) end;
  aj := public.ventas_op_ajustes(p_op, veh);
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
    'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
end $$;


create or replace function public.ventas_comision_alq_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; v jsonb; par jsonb := public.ventas_param(); veh text;
  tipo text; tipo_tabla text; trans date; comp date; iva_t numeric; precio_real numeric; obj numeric; obj_origen text;
  real_ jsonb; objc jsonb; neto_r numeric; neto_o numeric; mes_b int; tramo numeric; cumpl numeric; coef numeric;
  a numeric; b numeric; c numeric; extra numeric; total numeric; abc jsonb; aj jsonb; lineas numeric; exceso numeric; origen text;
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
  trans := public.ventas_alq_trans_op(p_op, veh);   -- script 79: el mes elegido con «Usar»
  comp := coalesce(o.fecha_compromiso, current_date);
  aj := public.ventas_op_ajustes(p_op, veh);
  -- Script 73: el precio de la oportunidad es el total de la operación; A y B van sobre el precio del VEHÍCULO
  -- (la línea del cálculo, sin factura todavía). Sin cálculo, como antes.
  precio_real := coalesce(p_precio,
                          case when o.importe_final is null then (aj ->> 'precio_vehiculo_calculo')::numeric end,
                          round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2));
  origen := case when p_precio is not null then 'simulado'
                 when o.importe_final is null and (aj ->> 'precio_vehiculo_calculo') is not null then 'calculo'
                 when coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) is not null then 'oportunidad' else 'objetivo' end;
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
  a := (abc ->> 'a')::numeric; b := (abc ->> 'b')::numeric;
  -- Script 73 (Jose 24/12/2026): resultado de las líneas y C con signo
  lineas := round(coalesce((aj ->> 'acc_margen')::numeric, 0) + coalesce((aj ->> 'mo_cobrado')::numeric, 0)
                  - coalesce((aj ->> 'mo_coste')::numeric, 0) - coalesce((aj ->> 'dto_sin_iva')::numeric, 0), 2);
  exceso := case when neto_o > 0 then neto_r - neto_o else 0 end + lineas;
  c := exceso * (par ->> 'comision_mejora')::numeric;
  extra := coalesce(o.incentivo_extra, 0);
  total := greatest(0, a + b + c) + extra;     -- C negativa resta de A + B, sin bajar de 0
  return jsonb_build_object(
    'aplica', true, 'oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null,
    'tipo_comprador', tipo, 'mes_venta', (real_ ->> 'n')::int, 'mes_incentivo', mes_b, 'transmision', trans, 'compromiso', o.fecha_compromiso,
    'precio_objetivo', round(obj, 2), 'precio_objetivo_origen', obj_origen, 'precio_real', round(precio_real, 2),
    'precio_real_origen', origen,
    'iedmt_efectivo', (real_ ->> 'iedmt_efectivo')::numeric, 'iedmt_efectivo_objetivo', (objc ->> 'iedmt_efectivo')::numeric,
    'neto_objetivo', round(neto_o, 2), 'neto_real', round(neto_r, 2), 'cumplimiento', round(cumpl, 4),
    'comision_base', round(a, 2), 'incentivo_temporal', round(tramo, 2), 'coeficiente', coef,
    'incentivo_temporal_efectivo', round(b, 2),
    'resultado_lineas', lineas, 'exceso', round(exceso, 2), 'comision_mejora', round(c, 2),
    'acc_margen', coalesce((aj ->> 'acc_margen')::numeric, 0), 'mo_margen', round(coalesce((aj ->> 'mo_cobrado')::numeric, 0) - coalesce((aj ->> 'mo_coste')::numeric, 0), 2),
    'dto_sin_iva', coalesce((aj ->> 'dto_sin_iva')::numeric, 0),
    'incentivo_extra', round(extra, 2), 'incentivo_extra_motivo', o.incentivo_extra_motivo,
    'comision_total', round(total, 2), 'neto_despues_comision', round(neto_r + lineas - total, 2),
    'avisos', real_ -> 'avisos',
    'parametros', par,
    'tramos', (select jsonb_agg(to_jsonb(t) - 'id' - 'updated_at' - 'updated_by' order by t.tipo_comprador, t.mes_desde) from public.ventas_comision_tramo t),
    'coeficientes', (select jsonb_agg(jsonb_build_object('desde', k.cumplimiento_desde, 'coef', k.coeficiente) order by k.cumplimiento_desde) from public.ventas_comision_coef k));
end $$;
revoke execute on function public.ventas_comision_alq_calc(uuid, numeric, text) from public, anon;

-- ============================================================================
-- 66. COMISIÓN AL MOMENTO, SIN GUARDAR EL CÁLCULO (Jose 24/12/2026). Detalle: sql/ventas_sandbox_80_comision_previa.sql
-- ============================================================================
-- Script 80 (sandbox) · Comisión al momento, sin guardar el cálculo (Jose 24/12/2026: «si quito descuentos no actualiza las comisiones»)
-- Solo crea una función nueva. No cambia tablas ni datos: hace el mismo guardado que «Guardar el cálculo» dentro de un
-- bloque que se deshace siempre al final, calcula la comisión con ventas_comision_simular y devuelve el resultado.
-- Vale para nuevos, ocasión y alquiler (usa las mismas funciones que el guardado). Permisos: los del usuario (security invoker).
create or replace function public.ventas_comision_previa(p_op uuid, p_estado jsonb)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare res jsonb; g jsonb; v_conf uuid;
begin
  if p_op is null or p_estado is null then raise exception 'Faltan datos'; end if;
  begin
    g := public.ventas_precio_calculo_guardar(p_op, nullif(p_estado ->> 'conf', '')::uuid, p_estado ->> 'vehiculo', 0,
           nullif(p_estado ->> 'coste_hora', '')::numeric, nullif(p_estado ->> 'tarifa_hora', '')::numeric,
           coalesce((p_estado ->> 'cobra_mo')::boolean, true), null);
    v_conf := (g ->> 'id')::uuid;
    perform public.ventas_oferta_borrador_accesorios(v_conf, coalesce(p_estado -> 'accesorios', '[]'::jsonb));
    if p_estado ? 'iedmt_ccaa' then
      update public.ventas_oportunidad set iedmt_ccaa = p_estado ->> 'iedmt_ccaa', iedmt_situacion = p_estado ->> 'iedmt_situacion'
       where id = p_op and (iedmt_ccaa is distinct from p_estado ->> 'iedmt_ccaa' or iedmt_situacion is distinct from p_estado ->> 'iedmt_situacion');
    end if;
    perform public.ventas_precio_calculo_cerrar(v_conf, nullif(p_estado ->> 'dto_eur', '')::numeric, nullif(p_estado ->> 'dto_pct', '')::numeric);
    res := public.ventas_comision_simular(p_op, null, null);
    -- Se deshace todo lo de este bloque (cálculo, precio de la oportunidad, historial): solo queda el resultado
    raise exception using errcode = 'VP080', message = 'previa';
  exception when sqlstate 'VP080' then
    null;
  end;
  return coalesce(res, '{}'::jsonb) || jsonb_build_object('previa', true);
end $$;
revoke execute on function public.ventas_comision_previa(uuid, jsonb) from public, anon;
grant execute on function public.ventas_comision_previa(uuid, jsonb) to authenticated;

-- ============================================================================
-- 67. GESTIÓN DE VENTA EN «DETERMINACIÓN DEL PRECIO» (Jose 25/12/2026). Detalle: sql/ventas_sandbox_81_gestion_calculo.sql
-- ============================================================================

create or replace function public.ventas_oferta_vehiculo(p_op uuid, p_vehiculo text default null, p_precio_con_iva numeric default null,
                                                         p_horas numeric default null, p_coste_hora numeric default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); iva_t numeric; veh text; d record; p record;
  modal text; rebu boolean; pvp_iva numeric; precio numeric; origen text; sin_iva numeric; aj jsonb;
  horas numeric; ch numeric; mo numeric; intereses numeric; pf numeric; pc numeric; soportado numeric; margen numeric;
  v jsonb; tipo text; trans date; obj numeric; obj_origen text; hay_calc boolean; det jsonb;
begin
  if not ((select public.mi_rol()) in ('admin','comercial') or public.ventas_es_gestor()) then
    raise exception 'Sin permiso'; end if;
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(p_vehiculo, o.vehiculo_bc_no, o.precio_vehiculo_bc_no);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Elige antes el vehículo de la oportunidad (pestaña «Elección de vehículo»).'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.intereses_cetelem into d from public.ventas_vehiculo_datos vd where vd.no = veh;
  select x.descripcion, x.marca, x.modelo, x.coste_unitario, x.precio_venta, x.empresa into p from public.ventas_producto x where x.no = veh;
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  if modal is null or modal not in ('ocasion', 'nuevo_stock', 'nuevo_pedido', 'alquiler', 'gestion') then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo,
      'motivo', 'Este tipo de vehículo no tiene cálculo del precio.');
  end if;
  iva_t := coalesce((par ->> 'iva')::numeric, 0.21);
  horas := coalesce(p_horas, o.mo_horas_vehiculo, 0);
  ch := coalesce(p_coste_hora, o.mo_coste_hora, (par ->> 'mo_coste_hora')::numeric, 20);
  mo := round(horas * ch, 2);

  -- Script 73: ALQUILER. Precio = el del mes elegido con «Usar» / «Traer precio» (precio_detalle). Sin margen del vehículo.
  if modal = 'alquiler' then
    det := case when o.precio_detalle is not null and (o.precio_detalle ->> 'total') is not null
                 and coalesce(o.precio_vehiculo_bc_no, veh) = veh then o.precio_detalle end;
    hay_calc := exists (select 1 from public.ventas_oferta_conf c where c.oportunidad_id = p_op and c.estado = 'borrador');
    if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
    elsif det is not null then precio := (det ->> 'total')::numeric; origen := 'mes';
    elsif not hay_calc and coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) is not null
          and coalesce(o.precio_vehiculo_bc_no, veh) = veh then
      precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad';
    end if;
    if precio is null then
      return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal,
        'motivo', 'Fija antes el precio del mes: «Traer precio» o «Ver cuadro / otro mes» y «Usar».');
    end if;
    sin_iva := case when origen = 'mes' and (det ->> 'precio_sin_iva') is not null then (det ->> 'precio_sin_iva')::numeric
                    else round(precio / (1 + iva_t), 2) end;
    -- Precio objetivo, como en la comisión: el fijado en Compromiso o el del mes de la factura prevista
    v := public.ventas_alq_vehiculo(veh);
    tipo := public.ventas_op_tipo_calculo(o.tipo_comprador, o.exencion_confirmada);
    trans := public.ventas_alq_trans_op(p_op, veh);   -- script 79: el mes elegido con «Usar»
    if o.precio_objetivo is not null then obj := o.precio_objetivo; obj_origen := 'fijado';
    else obj := (public.ventas_alq_calculo(v, par, trans, tipo) ->> 'precio_sin_iva')::numeric; obj_origen := 'calculado'; end if;
    return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
      'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
      'rebu', false, 'iva', iva_t, 'coste_unitario', null, 'promo_fabricante', 0, 'promo_cliente', 0, 'promociones', '[]'::jsonb,
      'intereses', 0, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', null,
      'pvp_con_iva', null, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
      'iva_importe', round(precio - sin_iva, 2), 'descuento_con_iva', null, 'margen', null, 'margen_pct', null,
      'mes', det ->> 'mes', 'mes_n', (det ->> 'n')::int, 'tipo_comprador', coalesce(det ->> 'tipo', tipo),
      'iedmt', coalesce((det ->> 'iedmt_efectivo')::numeric, o.iedmt_liberty),
      'precio_objetivo_sin_iva', round(obj, 2), 'precio_objetivo_con_iva', round(obj * (1 + iva_t), 2), 'precio_objetivo_origen', obj_origen,
      'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
  end if;

  -- Nuevos, ocasión y (script 81) gestión de venta: como el script 72. En gestión el coste es la liquidación al
  -- propietario + los gastos directos (sin IVA, de la oportunidad); sin promociones ni intereses.
  rebu := public.ventas_es_rebu(veh);
  pvp_iva := coalesce(p.precio_venta, d.precio_venta);
  if pvp_iva is not null and not rebu then pvp_iva := round(pvp_iva * (1 + iva_t), 2); end if;   -- REBU: el PVP ya es el precio final
  -- Gestión (script 81): sin PVP no hay cálculo (el precio de la oportunidad es ya el total y no puede ser la partida)
  if modal = 'gestion' and pvp_iva is null and p_precio_con_iva is null then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal,
      'motivo', 'Pon antes el precio de venta del vehículo (sin IVA) en su ficha: Stock › el vehículo › Precio de venta.');
  end if;
  if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
  elsif pvp_iva is not null then precio := pvp_iva; origen := 'pvp';
  else precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad'; end if;
  sin_iva := case when precio is null then null when rebu then public.ventas_precio_sin_iva(veh, precio) else round(precio / (1 + iva_t), 2) end;
  aj := public.ventas_op_ajustes(p_op, veh);
  intereses := case when modal like 'nuevo%' then coalesce(d.intereses_cetelem, 0) else 0 end;
  pf := case when modal = 'gestion' then 0 else coalesce((aj ->> 'promo_fabricante')::numeric, 0) end;
  pc := case when modal = 'gestion' then 0 else coalesce((aj ->> 'promo_cliente')::numeric, 0) end;
  if modal = 'gestion' then
    soportado := case when o.gestion_liquidacion is null then null else round(o.gestion_liquidacion + coalesce(o.gestion_gastos, 0) + mo, 2) end;
  else
    soportado := case when p.coste_unitario is null then null else round(p.coste_unitario - pf + intereses + mo, 2) end;
  end if;
  margen := case when sin_iva is null or soportado is null then null else round(sin_iva - soportado, 2) end;
  return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
    'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
    'rebu', rebu, 'iva', iva_t,
    'coste_unitario', case when modal = 'gestion' then null else p.coste_unitario end, 'promo_fabricante', pf,
    'liquidacion', case when modal = 'gestion' then o.gestion_liquidacion end, 'gastos', case when modal = 'gestion' then o.gestion_gastos end, 'promo_cliente', pc, 'promociones', aj -> 'promociones',
    'intereses', intereses, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', soportado,
    'pvp_con_iva', pvp_iva, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
    'iva_importe', case when precio is not null and sin_iva is not null then round(precio - sin_iva, 2) end,
    'descuento_con_iva', case when pvp_iva is not null and precio is not null then round(pvp_iva - precio, 2) end,
    'margen', margen, 'margen_pct', case when margen is not null and sin_iva > 0 then round(margen / sin_iva, 4) end,
    'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
end $$;

create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
  rebu boolean; aj jsonb;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  rebu := public.ventas_es_rebu(veh);
  if rebu and pvp is not null then pvp := public.ventas_precio_sin_iva(veh, pvp); end if;  -- PVP de un REBU = precio final
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  aj := public.ventas_op_ajustes(p_op, veh);
  -- Script 72: el precio de la oportunidad es el total de la operación; la comisión toma el precio del VEHÍCULO de la línea
  -- del cálculo (sin factura todavía). Sin cálculo, como antes.
  precio := coalesce(p_precio,
                     case when o.importe_final is null then (aj ->> 'precio_vehiculo_calculo')::numeric end,
                     case when o.importe_final is null and coalesce((aj ->> 'hay_calculo')::boolean, false) then pvp end,   -- script 76
                     case when rebu then public.ventas_precio_sin_iva(veh, coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto))
                          else round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2) end);
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'importe', e.importe, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  -- Ajustes de la venta (script 60, Jose 22/12/2026): promociones del fabricante (bajan el coste) y horas de
  -- preparación del vehículo (suben el coste al coste por hora del taller). Mismo dato en oferta, precio y ficha.
  -- Script 71 (Jose 24/12/2026): margen TOTAL de la oferta. Si la mano de obra taller se cobra, lo cobrado (sin IVA) sube
  -- el margen; el margen del pack y los accesorios del cálculo también suma.
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coste is not null then
    coste := coste - coalesce((aj ->> 'promo_fabricante')::numeric, 0) + coalesce((aj ->> 'mo_coste')::numeric, 0)
             - coalesce((aj ->> 'mo_cobrado')::numeric, 0)    -- script 71: lo cobrado al cliente suma al margen
             - coalesce((aj ->> 'acc_margen')::numeric, 0)    -- script 71: y el margen de los accesorios de la oferta
             + coalesce((aj ->> 'dto_sin_iva')::numeric, 0);  -- script 72: el descuento al cliente baja el margen
  end if;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            o.gestion_liquidacion,
                                            -- Script 81: en gestión, los accesorios, la mano de obra y los descuentos del cálculo
                                            -- mueven el margen de intermediación igual que en nuevos y ocasión
                                            case when modal = 'gestion' then coalesce(o.gestion_gastos, 0) + coalesce((aj ->> 'mo_coste')::numeric, 0)
                                                   - coalesce((aj ->> 'mo_cobrado')::numeric, 0) - coalesce((aj ->> 'acc_margen')::numeric, 0)
                                                   + coalesce((aj ->> 'dto_sin_iva')::numeric, 0)
                                                 else o.gestion_gastos end);
  if modal = 'nuevo_stock' and precio is not null then
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'gastos_directos', o.gestion_gastos, 'parametros', par, 'rebu', rebu, 'ajustes', aj,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;
revoke execute on function public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;

create or replace function public.ventas_comision_previa(p_op uuid, p_estado jsonb)
 returns jsonb language plpgsql security invoker set search_path to 'public'
as $$
declare res jsonb; g jsonb; v_conf uuid;
begin
  if p_op is null or p_estado is null then raise exception 'Faltan datos'; end if;
  begin
    g := public.ventas_precio_calculo_guardar(p_op, nullif(p_estado ->> 'conf', '')::uuid, p_estado ->> 'vehiculo', 0,
           nullif(p_estado ->> 'coste_hora', '')::numeric, nullif(p_estado ->> 'tarifa_hora', '')::numeric,
           coalesce((p_estado ->> 'cobra_mo')::boolean, true), null);
    v_conf := (g ->> 'id')::uuid;
    perform public.ventas_oferta_borrador_accesorios(v_conf, coalesce(p_estado -> 'accesorios', '[]'::jsonb));
    if p_estado ? 'gestion_liquidacion' then   -- script 81
      update public.ventas_oportunidad set gestion_liquidacion = nullif(p_estado ->> 'gestion_liquidacion', '')::numeric,
             gestion_gastos = nullif(p_estado ->> 'gestion_gastos', '')::numeric
       where id = p_op and (gestion_liquidacion is distinct from nullif(p_estado ->> 'gestion_liquidacion', '')::numeric
                            or gestion_gastos is distinct from nullif(p_estado ->> 'gestion_gastos', '')::numeric);
    end if;
    if p_estado ? 'iedmt_ccaa' then
      update public.ventas_oportunidad set iedmt_ccaa = p_estado ->> 'iedmt_ccaa', iedmt_situacion = p_estado ->> 'iedmt_situacion'
       where id = p_op and (iedmt_ccaa is distinct from p_estado ->> 'iedmt_ccaa' or iedmt_situacion is distinct from p_estado ->> 'iedmt_situacion');
    end if;
    perform public.ventas_precio_calculo_cerrar(v_conf, nullif(p_estado ->> 'dto_eur', '')::numeric, nullif(p_estado ->> 'dto_pct', '')::numeric);
    res := public.ventas_comision_simular(p_op, null, null);
    -- Se deshace todo lo de este bloque (cálculo, precio de la oportunidad, historial): solo queda el resultado
    raise exception using errcode = 'VP081', message = 'previa';
  exception when sqlstate 'VP081' then
    null;
  end;
  return coalesce(res, '{}'::jsonb) || jsonb_build_object('previa', true);
end $$;
revoke execute on function public.ventas_comision_previa(uuid, jsonb) from public, anon;
grant execute on function public.ventas_comision_previa(uuid, jsonb) to authenticated;

-- ============================================================================
-- 68. RECIBOS DE LA SEÑAL Y ENTREGAS A CUENTA (Jose 24-25/12/2026). Detalle: sql/ventas_sandbox_82_recibos_senal.sql
-- ============================================================================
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

-- ============================================================================
-- 69. GESTIÓN DE VENTA: LIQUIDACIÓN EN LA FICHA DEL VEHÍCULO Y PRECIO SIN IVA (Jose 25/12/2026). Detalle: sql/ventas_sandbox_83_gestion_sin_iva.sql
-- ============================================================================

alter table public.ventas_vehiculo_manual add column if not exists liquidacion numeric(12,2);   -- gestión: lo que se paga al propietario
comment on column public.ventas_vehiculo_manual.liquidacion is 'Gestión de venta: liquidación al propietario (sin IVA). Jose 25/12/2026.';

create or replace function public.ventas_oferta_vehiculo(p_op uuid, p_vehiculo text default null, p_precio_con_iva numeric default null,
                                                         p_horas numeric default null, p_coste_hora numeric default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); iva_t numeric; veh text; d record; p record;
  modal text; rebu boolean; pvp_iva numeric; precio numeric; origen text; sin_iva numeric; aj jsonb;
  horas numeric; ch numeric; mo numeric; intereses numeric; pf numeric; pc numeric; soportado numeric; margen numeric;
  v jsonb; tipo text; trans date; obj numeric; obj_origen text; hay_calc boolean; det jsonb; liq numeric;
begin
  if not ((select public.mi_rol()) in ('admin','comercial') or public.ventas_es_gestor()) then
    raise exception 'Sin permiso'; end if;
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(p_vehiculo, o.vehiculo_bc_no, o.precio_vehiculo_bc_no);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Elige antes el vehículo de la oportunidad (pestaña «Elección de vehículo»).'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.intereses_cetelem into d from public.ventas_vehiculo_datos vd where vd.no = veh;
  select x.descripcion, x.marca, x.modelo, x.coste_unitario, x.precio_venta, x.empresa into p from public.ventas_producto x where x.no = veh;
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  if modal is null or modal not in ('ocasion', 'nuevo_stock', 'nuevo_pedido', 'alquiler', 'gestion') then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo,
      'motivo', 'Este tipo de vehículo no tiene cálculo del precio.');
  end if;
  iva_t := coalesce((par ->> 'iva')::numeric, 0.21);
  horas := coalesce(p_horas, o.mo_horas_vehiculo, 0);
  ch := coalesce(p_coste_hora, o.mo_coste_hora, (par ->> 'mo_coste_hora')::numeric, 20);
  mo := round(horas * ch, 2);

  -- Script 73: ALQUILER. Precio = el del mes elegido con «Usar» / «Traer precio» (precio_detalle). Sin margen del vehículo.
  if modal = 'alquiler' then
    det := case when o.precio_detalle is not null and (o.precio_detalle ->> 'total') is not null
                 and coalesce(o.precio_vehiculo_bc_no, veh) = veh then o.precio_detalle end;
    hay_calc := exists (select 1 from public.ventas_oferta_conf c where c.oportunidad_id = p_op and c.estado = 'borrador');
    if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
    elsif det is not null then precio := (det ->> 'total')::numeric; origen := 'mes';
    elsif not hay_calc and coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) is not null
          and coalesce(o.precio_vehiculo_bc_no, veh) = veh then
      precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad';
    end if;
    if precio is null then
      return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal,
        'motivo', 'Fija antes el precio del mes: «Traer precio» o «Ver cuadro / otro mes» y «Usar».');
    end if;
    sin_iva := case when origen = 'mes' and (det ->> 'precio_sin_iva') is not null then (det ->> 'precio_sin_iva')::numeric
                    else round(precio / (1 + iva_t), 2) end;
    -- Precio objetivo, como en la comisión: el fijado en Compromiso o el del mes de la factura prevista
    v := public.ventas_alq_vehiculo(veh);
    tipo := public.ventas_op_tipo_calculo(o.tipo_comprador, o.exencion_confirmada);
    trans := public.ventas_alq_trans_op(p_op, veh);   -- script 79: el mes elegido con «Usar»
    if o.precio_objetivo is not null then obj := o.precio_objetivo; obj_origen := 'fijado';
    else obj := (public.ventas_alq_calculo(v, par, trans, tipo) ->> 'precio_sin_iva')::numeric; obj_origen := 'calculado'; end if;
    return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
      'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
      'rebu', false, 'iva', iva_t, 'coste_unitario', null, 'promo_fabricante', 0, 'promo_cliente', 0, 'promociones', '[]'::jsonb,
      'intereses', 0, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', null,
      'pvp_con_iva', null, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
      'iva_importe', round(precio - sin_iva, 2), 'descuento_con_iva', null, 'margen', null, 'margen_pct', null,
      'mes', det ->> 'mes', 'mes_n', (det ->> 'n')::int, 'tipo_comprador', coalesce(det ->> 'tipo', tipo),
      'iedmt', coalesce((det ->> 'iedmt_efectivo')::numeric, o.iedmt_liberty),
      'precio_objetivo_sin_iva', round(obj, 2), 'precio_objetivo_con_iva', round(obj * (1 + iva_t), 2), 'precio_objetivo_origen', obj_origen,
      'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
  end if;

  -- Nuevos, ocasión y (script 81) gestión de venta: como el script 72. En gestión el coste es la liquidación al
  -- propietario + los gastos directos (sin IVA, de la oportunidad); sin promociones ni intereses.
  rebu := public.ventas_es_rebu(veh);
  pvp_iva := coalesce(p.precio_venta, d.precio_venta);
  -- Script 83 (Jose 25/12/2026): en gestión de venta el vehículo NO lleva IVA; su precio de venta es el precio final
  if pvp_iva is not null and not rebu and modal <> 'gestion' then pvp_iva := round(pvp_iva * (1 + iva_t), 2); end if;   -- REBU: el PVP ya es el precio final
  -- Gestión (script 81): sin PVP no hay cálculo (el precio de la oportunidad es ya el total y no puede ser la partida)
  if modal = 'gestion' and pvp_iva is null and p_precio_con_iva is null then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal,
      'motivo', 'Pon antes el precio de venta del vehículo en su ficha: Stock › el vehículo › Precio de venta (sin IVA, es el precio final).');
  end if;
  if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
  elsif pvp_iva is not null then precio := pvp_iva; origen := 'pvp';
  else precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad'; end if;
  sin_iva := case when precio is null then null when modal = 'gestion' then precio
                  when rebu then public.ventas_precio_sin_iva(veh, precio) else round(precio / (1 + iva_t), 2) end;
  -- Script 83: liquidación al propietario = la de la oportunidad o, si no, la de la ficha del vehículo (alta manual)
  liq := case when modal = 'gestion' then coalesce(o.gestion_liquidacion, (select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh)) end;
  aj := public.ventas_op_ajustes(p_op, veh);
  intereses := case when modal like 'nuevo%' then coalesce(d.intereses_cetelem, 0) else 0 end;
  pf := case when modal = 'gestion' then 0 else coalesce((aj ->> 'promo_fabricante')::numeric, 0) end;
  pc := case when modal = 'gestion' then 0 else coalesce((aj ->> 'promo_cliente')::numeric, 0) end;
  if modal = 'gestion' then
    soportado := case when liq is null then null else round(liq + coalesce(o.gestion_gastos, 0) + mo, 2) end;
  else
    soportado := case when p.coste_unitario is null then null else round(p.coste_unitario - pf + intereses + mo, 2) end;
  end if;
  margen := case when sin_iva is null or soportado is null then null else round(sin_iva - soportado, 2) end;
  return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
    'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
    'rebu', rebu, 'iva', case when modal = 'gestion' then 0 else iva_t end, 'sin_iva_vehiculo', modal = 'gestion',
    'coste_unitario', case when modal = 'gestion' then null else p.coste_unitario end, 'promo_fabricante', pf,
    'liquidacion', liq, 'liquidacion_origen', case when modal = 'gestion' then case when o.gestion_liquidacion is not null then 'oportunidad' when liq is not null then 'vehiculo' end end, 'gastos', case when modal = 'gestion' then o.gestion_gastos end, 'promo_cliente', pc, 'promociones', aj -> 'promociones',
    'intereses', intereses, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', soportado,
    'pvp_con_iva', pvp_iva, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
    'iva_importe', case when precio is not null and sin_iva is not null then round(precio - sin_iva, 2) end,
    'descuento_con_iva', case when pvp_iva is not null and precio is not null then round(pvp_iva - precio, 2) end,
    'margen', margen, 'margen_pct', case when margen is not null and sin_iva > 0 then round(margen / sin_iva, 4) end,
    'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
end $$;

create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
  rebu boolean; aj jsonb;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  rebu := public.ventas_es_rebu(veh);
  if rebu and pvp is not null then pvp := public.ventas_precio_sin_iva(veh, pvp); end if;  -- PVP de un REBU = precio final
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  aj := public.ventas_op_ajustes(p_op, veh);
  -- Script 72: el precio de la oportunidad es el total de la operación; la comisión toma el precio del VEHÍCULO de la línea
  -- del cálculo (sin factura todavía). Sin cálculo, como antes.
  precio := coalesce(p_precio,
                     case when o.importe_final is null then (aj ->> 'precio_vehiculo_calculo')::numeric end,
                     case when o.importe_final is null and coalesce((aj ->> 'hay_calculo')::boolean, false) then pvp end,   -- script 76
                     case when modal = 'gestion' then coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto)   -- script 83: sin IVA
                          when rebu then public.ventas_precio_sin_iva(veh, coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto))
                          else round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2) end);
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'importe', e.importe, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  -- Ajustes de la venta (script 60, Jose 22/12/2026): promociones del fabricante (bajan el coste) y horas de
  -- preparación del vehículo (suben el coste al coste por hora del taller). Mismo dato en oferta, precio y ficha.
  -- Script 71 (Jose 24/12/2026): margen TOTAL de la oferta. Si la mano de obra taller se cobra, lo cobrado (sin IVA) sube
  -- el margen; el margen del pack y los accesorios del cálculo también suma.
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coste is not null then
    coste := coste - coalesce((aj ->> 'promo_fabricante')::numeric, 0) + coalesce((aj ->> 'mo_coste')::numeric, 0)
             - coalesce((aj ->> 'mo_cobrado')::numeric, 0)    -- script 71: lo cobrado al cliente suma al margen
             - coalesce((aj ->> 'acc_margen')::numeric, 0)    -- script 71: y el margen de los accesorios de la oferta
             + coalesce((aj ->> 'dto_sin_iva')::numeric, 0);  -- script 72: el descuento al cliente baja el margen
  end if;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            coalesce(o.gestion_liquidacion, (select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh)),   -- script 83
                                            -- Script 81: en gestión, los accesorios, la mano de obra y los descuentos del cálculo
                                            -- mueven el margen de intermediación igual que en nuevos y ocasión
                                            case when modal = 'gestion' then coalesce(o.gestion_gastos, 0) + coalesce((aj ->> 'mo_coste')::numeric, 0)
                                                   - coalesce((aj ->> 'mo_cobrado')::numeric, 0) - coalesce((aj ->> 'acc_margen')::numeric, 0)
                                                   + coalesce((aj ->> 'dto_sin_iva')::numeric, 0)
                                                 else o.gestion_gastos end);
  if modal = 'nuevo_stock' and precio is not null then
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'gastos_directos', o.gestion_gastos,
    'liquidacion_vehiculo', (select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh), 'parametros', par, 'rebu', rebu, 'ajustes', aj,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;
revoke execute on function public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;

-- ======================================================================
-- 70. ENTRADAS DE LA WEB (Jose 25/12/2026). Detalle: sql/ventas_sandbox_84_entradas_web.sql
-- ======================================================================
-- ENTRADAS: SOLICITUDES DE LA WEB EN UNA BANDEJA COMÚN (Jose 25/12/2026, tarjeta: «Bandeja común»):
--  · El formulario de la web llega por correo al buzón de ventas. La Edge Function ventas-entrada-correo lo lee (solo
--    lectura) y guarda cada solicitud aquí. Pantalla «Entradas» del CRM.
--  · La coge el primer comercial libre y la oportunidad queda a su nombre; jefe, gerente y admin pueden crearla a
--    nombre de otro. Las altas las hace siempre una persona: NO se toca ninguna regla ni trigger existente.
--  · «No es venta» la descarta con motivo, sin borrar; se puede recuperar.
--  · Si el cliente ya tiene una oportunidad abierta, el mensaje se añade como actividad de esa oportunidad.
-- La tabla solo se lee desde la pantalla; se escribe con funciones. No se guarda la IP del visitante.
-- PENDIENTE DE DECISIÓN de Jose: cuánto tiempo se guardan los datos de las que no son venta (hoy no se borra nada).
-- Solo objetos nuevos del CRM de ventas. Nada del compañero. Se puede repetir.
-- ======================================================================

create table if not exists public.ventas_entrada (
  id uuid default gen_random_uuid() not null,
  origen text default 'web' not null,
  ref text not null,                       -- identificador del correo: evita guardar dos veces el mismo
  recibido_at timestamptz not null,
  pagina text,                             -- página de la web desde la que se envió
  de_vehiculo boolean default false not null,  -- viene de la página de un vehículo en venta
  vehiculo_txt text,                       -- modelo que miraba, sacado de la dirección de la página
  nombre text,
  telefono text,
  email text,
  provincia text,
  localidad text,
  cp text,
  mensaje text,
  leido boolean default true not null,     -- falso: el formato no se reconoció y «mensaje» lleva el texto completo
  estado text default 'pendiente' not null,
  cogida_por text,                         -- quién la tiene abierta ahora (caduca a los 15 minutos)
  cogida_at timestamptz,
  oportunidad_id uuid,
  motivo text,                             -- por qué no es venta
  resuelta_por text,
  resuelta_at timestamptz,
  created_at timestamptz default now() not null,
  constraint ventas_entrada_pkey primary key (id),
  constraint ventas_entrada_ref_key unique (ref),
  constraint ventas_entrada_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id),
  constraint ventas_entrada_estado_check check (estado in ('pendiente', 'oportunidad', 'descartada')),
  constraint ventas_entrada_motivo_check check (motivo in ('alquiler', 'taller', 'publicidad', 'otro')),
  constraint ventas_entrada_cierre_check check ((estado = 'oportunidad') = (oportunidad_id is not null)
                                                and (estado = 'descartada') = (motivo is not null))
);
create index if not exists ventas_entrada_estado_idx on public.ventas_entrada (estado, recibido_at);
alter table public.ventas_entrada enable row level security;
revoke all on public.ventas_entrada from anon, authenticated;
grant select on public.ventas_entrada to authenticated;
drop policy if exists "ventas_entrada leer" on public.ventas_entrada;
create policy "ventas_entrada leer" on public.ventas_entrada for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- 1. CARGA DESDE LA EDGE FUNCTION (solo service_role). Inserta las nuevas; las que ya están no se tocan.
create or replace function public.ventas_entradas_cargar(p_filas jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare n int;
begin
  insert into public.ventas_entrada (ref, recibido_at, pagina, de_vehiculo, vehiculo_txt, nombre, telefono, email, provincia,
                                     localidad, cp, mensaje, leido)
  select e ->> 'ref', (e ->> 'recibido_at')::timestamptz, left(e ->> 'pagina', 500), coalesce((e ->> 'de_vehiculo')::boolean, false),
         left(e ->> 'vehiculo_txt', 200), left(e ->> 'nombre', 200), left(e ->> 'telefono', 60), left(e ->> 'email', 200),
         left(e ->> 'provincia', 100), left(e ->> 'localidad', 100), left(e ->> 'cp', 20), left(e ->> 'mensaje', 8000),
         coalesce((e ->> 'leido')::boolean, false)
    from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) e
   where nullif(trim(e ->> 'ref'), '') is not null and (e ->> 'recibido_at') is not null
  on conflict (ref) do nothing;
  get diagnostics n = row_count;
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values ('correo_web', now(), now(), null, jsonb_build_object('leidos', jsonb_array_length(coalesce(p_filas, '[]'::jsonb)), 'nuevos', n))
  on conflict (clave) do update set ultimo_ok = now(), ultimo_intento = now(), ultimo_error = null, detalle = excluded.detalle;
  return jsonb_build_object('leidos', jsonb_array_length(coalesce(p_filas, '[]'::jsonb)), 'nuevos', n);
end $$;
revoke execute on function public.ventas_entradas_cargar(jsonb) from public, anon, authenticated;
grant execute on function public.ventas_entradas_cargar(jsonb) to service_role;

-- 2. COGER: mientras alguien la atiende, nadie más puede (evita dos oportunidades de la misma solicitud).
create or replace function public.ventas_entrada_coger(p_ids uuid[])
 returns void language plpgsql security definer set search_path to 'public'
as $$
declare yo text := public.ventas_email(); r record; n int := 0;
begin
  if auth.uid() is null or yo is null
     or not (coalesce((select public.mi_rol()) in ('admin', 'comercial'), false) or public.ventas_es_gestor()) then
    raise exception 'No tienes permiso para atender entradas'; end if;
  for r in select * from public.ventas_entrada where id = any(p_ids) order by id for update loop
    n := n + 1;
    if r.estado <> 'pendiente' then
      raise exception 'Esta solicitud ya la ha atendido %', coalesce(r.resuelta_por, 'otra persona'); end if;
    if r.cogida_por is distinct from yo and r.cogida_por is not null and r.cogida_at > now() - interval '15 minutes' then
      raise exception 'Esta solicitud la está atendiendo %', r.cogida_por; end if;
  end loop;
  if n = 0 or n <> (select count(distinct x) from unnest(p_ids) x) then raise exception 'Solicitud no encontrada'; end if;
  update public.ventas_entrada set cogida_por = yo, cogida_at = now() where id = any(p_ids);
end $$;

-- 3. SOLTAR: se cierra el alta sin guardar.
create or replace function public.ventas_entrada_soltar(p_ids uuid[])
 returns void language sql security definer set search_path to 'public'
as $$
  update public.ventas_entrada set cogida_por = null, cogida_at = null
   where id = any(p_ids) and estado = 'pendiente' and cogida_por = public.ventas_email() $$;

-- 4. ENLAZAR con la oportunidad recién creada.
create or replace function public.ventas_entrada_enlazar(p_ids uuid[], p_op uuid)
 returns void language plpgsql security definer set search_path to 'public'
as $$
begin
  perform public.ventas_entrada_coger(p_ids);
  if not exists (select 1 from public.ventas_oportunidad where id = p_op and not anulada) then
    raise exception 'Oportunidad no encontrada'; end if;
  update public.ventas_entrada set estado = 'oportunidad', oportunidad_id = p_op, resuelta_por = public.ventas_email(),
         resuelta_at = now(), cogida_por = null, cogida_at = null
   where id = any(p_ids);
end $$;

-- 5. AÑADIR a una oportunidad que ya está abierta: una actividad con el mensaje y «Contestar» como próxima acción.
--    El responsable y la fase no cambian.
create or replace function public.ventas_entrada_anadir(p_ids uuid[], p_op uuid)
 returns void language plpgsql security definer set search_path to 'public'
as $$
declare txt text;
begin
  perform public.ventas_entrada_coger(p_ids);
  if not exists (select 1 from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
                  where o.id = p_op and not o.anulada and f.tipo in ('abierta', 'aplazada')) then
    raise exception 'Esa oportunidad ya no está abierta'; end if;
  select string_agg('Solicitud por la web (' || to_char(e.recibido_at at time zone 'Europe/Madrid', 'DD/MM/YYYY HH24:MI') || ')'
                    || coalesce(' · ' || e.vehiculo_txt, '') || ': ' || coalesce(nullif(trim(e.mensaje), ''), '(sin mensaje)'),
                    E'\n\n' order by e.recibido_at) into txt
    from public.ventas_entrada e where e.id = any(p_ids);
  insert into public.ventas_actividad (oportunidad_id, autor_email, comentario, fecha_proxima_accion, proxima_nota)
  values (p_op, public.ventas_email(), txt, now(), 'Contestar la solicitud de la web');
  perform public.ventas_entrada_enlazar(p_ids, p_op);
end $$;

-- 6. NO ES VENTA, y recuperar si fue un error.
create or replace function public.ventas_entrada_descartar(p_ids uuid[], p_motivo text)
 returns void language plpgsql security definer set search_path to 'public'
as $$
begin
  perform public.ventas_entrada_coger(p_ids);
  if p_motivo is null or p_motivo not in ('alquiler', 'taller', 'publicidad', 'otro') then raise exception 'Elige el motivo'; end if;
  update public.ventas_entrada set estado = 'descartada', motivo = p_motivo, resuelta_por = public.ventas_email(),
         resuelta_at = now(), cogida_por = null, cogida_at = null
   where id = any(p_ids);
end $$;

create or replace function public.ventas_entrada_recuperar(p_id uuid)
 returns void language plpgsql security definer set search_path to 'public'
as $$
begin
  if auth.uid() is null
     or not (coalesce((select public.mi_rol()) in ('admin', 'comercial'), false) or public.ventas_es_gestor()) then
    raise exception 'No tienes permiso para atender entradas'; end if;
  update public.ventas_entrada set estado = 'pendiente', motivo = null, resuelta_por = null, resuelta_at = null
   where id = p_id and estado = 'descartada';
  if not found then raise exception 'Solo se recupera una solicitud descartada'; end if;
end $$;

revoke execute on function public.ventas_entrada_coger(uuid[]), public.ventas_entrada_soltar(uuid[]),
  public.ventas_entrada_enlazar(uuid[], uuid), public.ventas_entrada_anadir(uuid[], uuid),
  public.ventas_entrada_descartar(uuid[], text), public.ventas_entrada_recuperar(uuid) from public, anon;
grant execute on function public.ventas_entrada_coger(uuid[]), public.ventas_entrada_soltar(uuid[]),
  public.ventas_entrada_enlazar(uuid[], uuid), public.ventas_entrada_anadir(uuid[], uuid),
  public.ventas_entrada_descartar(uuid[], text), public.ventas_entrada_recuperar(uuid) to authenticated;

-- ============================================================================
-- 71. GESTIÓN DE VENTA: PRECIO PROPIETARIO, MARGEN CON IVA Y COMISIÓN; ACCESORIOS AL 8 % EN TODAS LAS VENTAS (Jose 25/12/2026).
--     Detalle: sql/ventas_sandbox_86_gestion_precio_propietario.sql. Sustituye a la sección 69 (script 83, no ejecutado).
-- ============================================================================
alter table public.ventas_vehiculo_manual add column if not exists liquidacion numeric(12,2);   -- gestión: lo que se paga al propietario
comment on column public.ventas_vehiculo_manual.liquidacion is 'Gestión de venta: precio propietario (sin IVA, entre particulares). Jose 25/12/2026.';

insert into public.ventas_parametro (clave, valor, descripcion)
values ('comision_accesorios', 0.08, '% de comisión sobre el margen de accesorios y mano de obra (todas las ventas salvo alquiler)')
on conflict (clave) do nothing;

create or replace function public.ventas_oferta_vehiculo(p_op uuid, p_vehiculo text default null, p_precio_con_iva numeric default null,
                                                         p_horas numeric default null, p_coste_hora numeric default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); iva_t numeric; veh text; d record; p record;
  modal text; rebu boolean; pvp_iva numeric; precio numeric; origen text; sin_iva numeric; aj jsonb;
  horas numeric; ch numeric; mo numeric; intereses numeric; pf numeric; pc numeric; soportado numeric; margen numeric;
  v jsonb; tipo text; trans date; obj numeric; obj_origen text; hay_calc boolean; det jsonb; liq numeric; iva_mg numeric;
begin
  if not ((select public.mi_rol()) in ('admin','comercial') or public.ventas_es_gestor()) then
    raise exception 'Sin permiso'; end if;
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(p_vehiculo, o.vehiculo_bc_no, o.precio_vehiculo_bc_no);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Elige antes el vehículo de la oportunidad (pestaña «Elección de vehículo»).'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.intereses_cetelem into d from public.ventas_vehiculo_datos vd where vd.no = veh;
  select x.descripcion, x.marca, x.modelo, x.coste_unitario, x.precio_venta, x.empresa into p from public.ventas_producto x where x.no = veh;
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  if modal is null or modal not in ('ocasion', 'nuevo_stock', 'nuevo_pedido', 'alquiler', 'gestion') then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo,
      'motivo', 'Este tipo de vehículo no tiene cálculo del precio.');
  end if;
  iva_t := coalesce((par ->> 'iva')::numeric, 0.21);
  horas := coalesce(p_horas, o.mo_horas_vehiculo, 0);
  ch := coalesce(p_coste_hora, o.mo_coste_hora, (par ->> 'mo_coste_hora')::numeric, 20);
  mo := round(horas * ch, 2);

  -- Script 73: ALQUILER. Precio = el del mes elegido con «Usar» / «Traer precio» (precio_detalle). Sin margen del vehículo.
  if modal = 'alquiler' then
    det := case when o.precio_detalle is not null and (o.precio_detalle ->> 'total') is not null
                 and coalesce(o.precio_vehiculo_bc_no, veh) = veh then o.precio_detalle end;
    hay_calc := exists (select 1 from public.ventas_oferta_conf c where c.oportunidad_id = p_op and c.estado = 'borrador');
    if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
    elsif det is not null then precio := (det ->> 'total')::numeric; origen := 'mes';
    elsif not hay_calc and coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) is not null
          and coalesce(o.precio_vehiculo_bc_no, veh) = veh then
      precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad';
    end if;
    if precio is null then
      return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal,
        'motivo', 'Fija antes el precio del mes: «Traer precio» o «Ver cuadro / otro mes» y «Usar».');
    end if;
    sin_iva := case when origen = 'mes' and (det ->> 'precio_sin_iva') is not null then (det ->> 'precio_sin_iva')::numeric
                    else round(precio / (1 + iva_t), 2) end;
    -- Precio objetivo, como en la comisión: el fijado en Compromiso o el del mes de la factura prevista
    v := public.ventas_alq_vehiculo(veh);
    tipo := public.ventas_op_tipo_calculo(o.tipo_comprador, o.exencion_confirmada);
    trans := public.ventas_alq_trans_op(p_op, veh);   -- script 79: el mes elegido con «Usar»
    if o.precio_objetivo is not null then obj := o.precio_objetivo; obj_origen := 'fijado';
    else obj := (public.ventas_alq_calculo(v, par, trans, tipo) ->> 'precio_sin_iva')::numeric; obj_origen := 'calculado'; end if;
    return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
      'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
      'rebu', false, 'iva', iva_t, 'coste_unitario', null, 'promo_fabricante', 0, 'promo_cliente', 0, 'promociones', '[]'::jsonb,
      'intereses', 0, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', null,
      'pvp_con_iva', null, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
      'iva_importe', round(precio - sin_iva, 2), 'descuento_con_iva', null, 'margen', null, 'margen_pct', null,
      'mes', det ->> 'mes', 'mes_n', (det ->> 'n')::int, 'tipo_comprador', coalesce(det ->> 'tipo', tipo),
      'iedmt', coalesce((det ->> 'iedmt_efectivo')::numeric, o.iedmt_liberty),
      'precio_objetivo_sin_iva', round(obj, 2), 'precio_objetivo_con_iva', round(obj * (1 + iva_t), 2), 'precio_objetivo_origen', obj_origen,
      'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
  end if;

  -- Nuevos, ocasión y (script 81) gestión de venta: como el script 72. En gestión el coste es la liquidación al
  -- propietario + los gastos directos (sin IVA, de la oportunidad); sin promociones ni intereses.
  rebu := public.ventas_es_rebu(veh);
  pvp_iva := coalesce(p.precio_venta, d.precio_venta);
  -- Script 83 (Jose 25/12/2026): en gestión de venta el vehículo NO lleva IVA; su precio de venta es el precio final
  if pvp_iva is not null and not rebu and modal <> 'gestion' then pvp_iva := round(pvp_iva * (1 + iva_t), 2); end if;   -- REBU: el PVP ya es el precio final
  -- Gestión (script 81): sin PVP no hay cálculo (el precio de la oportunidad es ya el total y no puede ser la partida)
  if modal = 'gestion' and pvp_iva is null and p_precio_con_iva is null then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal,
      'motivo', 'Pon antes el precio de venta del vehículo en su ficha: Stock › el vehículo › Precio de venta (sin IVA, es el precio final).');
  end if;
  if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
  elsif pvp_iva is not null then precio := pvp_iva; origen := 'pvp';
  else precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad'; end if;
  sin_iva := case when precio is null then null when modal = 'gestion' then precio
                  when rebu then public.ventas_precio_sin_iva(veh, precio) else round(precio / (1 + iva_t), 2) end;
  -- Script 83: liquidación al propietario = la de la oportunidad o, si no, la de la ficha del vehículo (alta manual)
  liq := case when modal = 'gestion' then coalesce(o.gestion_liquidacion, (select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh)) end;
  aj := public.ventas_op_ajustes(p_op, veh);
  intereses := case when modal like 'nuevo%' then coalesce(d.intereses_cetelem, 0) else 0 end;
  pf := case when modal = 'gestion' then 0 else coalesce((aj ->> 'promo_fabricante')::numeric, 0) end;
  pc := case when modal = 'gestion' then 0 else coalesce((aj ->> 'promo_cliente')::numeric, 0) end;
  if modal = 'gestion' then
    -- Script 86: el margen (precio − propietario) lleva el IVA dentro; el IVA del margen es coste de la operación
    iva_mg := case when liq is null or sin_iva is null then null else round((sin_iva - liq) - (sin_iva - liq) / (1 + iva_t), 2) end;
    soportado := case when liq is null then null else round(liq + coalesce(iva_mg, 0) + coalesce(o.gestion_gastos, 0) + mo, 2) end;
  else
    soportado := case when p.coste_unitario is null then null else round(p.coste_unitario - pf + intereses + mo, 2) end;
  end if;
  margen := case when sin_iva is null or soportado is null then null else round(sin_iva - soportado, 2) end;
  return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
    'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
    'rebu', rebu, 'iva', case when modal = 'gestion' then 0 else iva_t end, 'sin_iva_vehiculo', modal = 'gestion',
    'coste_unitario', case when modal = 'gestion' then null else p.coste_unitario end, 'promo_fabricante', pf,
    'liquidacion', liq, 'iva_margen', iva_mg, 'liquidacion_origen', case when modal = 'gestion' then case when o.gestion_liquidacion is not null then 'oportunidad' when liq is not null then 'vehiculo' end end, 'gastos', case when modal = 'gestion' then o.gestion_gastos end, 'promo_cliente', pc, 'promociones', aj -> 'promociones',
    'intereses', intereses, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', soportado,
    'pvp_con_iva', pvp_iva, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
    'iva_importe', case when precio is not null and sin_iva is not null then round(precio - sin_iva, 2) end,
    'descuento_con_iva', case when pvp_iva is not null and precio is not null then round(pvp_iva - precio, 2) end,
    'margen', margen, 'margen_pct', case when margen is not null and sin_iva > 0 then round(margen / sin_iva, 4) end,
    'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
end $$;

create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
  rebu boolean; aj jsonb; g_liq numeric; g_ivam numeric; g_mi numeric; g_ma numeric; g_pa numeric; g_ci numeric; g_ca numeric;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  rebu := public.ventas_es_rebu(veh);
  if rebu and pvp is not null then pvp := public.ventas_precio_sin_iva(veh, pvp); end if;  -- PVP de un REBU = precio final
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  aj := public.ventas_op_ajustes(p_op, veh);
  -- Script 72: el precio de la oportunidad es el total de la operación; la comisión toma el precio del VEHÍCULO de la línea
  -- del cálculo (sin factura todavía). Sin cálculo, como antes.
  precio := coalesce(p_precio,
                     case when o.importe_final is null then (aj ->> 'precio_vehiculo_calculo')::numeric end,
                     case when o.importe_final is null and coalesce((aj ->> 'hay_calculo')::boolean, false) then pvp end,   -- script 76
                     case when modal = 'gestion' then coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto)   -- script 83: sin IVA
                          when rebu then public.ventas_precio_sin_iva(veh, coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto))
                          else round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2) end);
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'importe', e.importe, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  -- Ajustes de la venta (script 60, Jose 22/12/2026): promociones del fabricante (bajan el coste) y horas de
  -- preparación del vehículo (suben el coste al coste por hora del taller). Mismo dato en oferta, precio y ficha.
  -- Script 71 (Jose 24/12/2026): margen TOTAL de la oferta. Si la mano de obra taller se cobra, lo cobrado (sin IVA) sube
  -- el margen; el margen del pack y los accesorios del cálculo también suma.
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coste is not null then
    -- Script 86 (Jose 25/12/2026, «pon todos los accesorios al 8 %»): aquí solo el margen del VEHÍCULO (promociones del
    -- fabricante y descuentos al cliente); accesorios y mano de obra van aparte, al 8 % de su margen (más abajo)
    coste := coste - coalesce((aj ->> 'promo_fabricante')::numeric, 0)
             + coalesce((aj ->> 'dto_sin_iva')::numeric, 0);  -- script 72: el descuento al cliente baja el margen
  end if;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            coalesce(o.gestion_liquidacion, (select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh)),
                                            o.gestion_gastos);
  -- Script 86 (Jose 25/12/2026): gestión de venta. Margen de intermediación sin IVA = (precio − propietario) ÷ (1 + IVA)
  -- − gastos directos − descuentos al cliente sin IVA, al % de gestión; accesorios y mano de obra, al 8 % de su margen.
  if modal = 'gestion' and coalesce((r ->> 'aplica')::boolean, false) then
    g_liq := (r ->> 'liquidacion')::numeric;
    g_ivam := round((precio - g_liq) - (precio - g_liq) / (1 + iva_t), 2);
    g_mi := round(precio - g_liq - g_ivam - coalesce(o.gestion_gastos, 0) - coalesce((aj ->> 'dto_sin_iva')::numeric, 0), 2);
    g_ma := round(coalesce((aj ->> 'acc_margen')::numeric, 0) + coalesce((aj ->> 'mo_cobrado')::numeric, 0) - coalesce((aj ->> 'mo_coste')::numeric, 0), 2);
    g_pa := coalesce((par ->> 'comision_accesorios')::numeric, 0.08);
    g_ci := round(greatest(0, g_mi) * (r ->> 'porcentaje')::numeric, 2);
    g_ca := round(g_ma * g_pa, 2);
    r := r || jsonb_build_object('iva_margen', g_ivam, 'margen_intermediacion', g_mi, 'margen_accesorios', g_ma,
      'porcentaje_accesorios', g_pa, 'comision_intermediacion', g_ci, 'comision_accesorios', g_ca,
      'margen', round(g_mi + g_ma, 2), 'comision_total', greatest(0, round(g_ci + g_ca, 2)),
      'rendimiento', round(g_mi + g_ma - greatest(0, g_ci + g_ca), 2));
  end if;
  -- Script 86: nuevos y ocasión. Comisión del vehículo (fórmula de siempre) + 8 % del margen de accesorios y mano de obra
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coalesce((r ->> 'aplica')::boolean, false) then
    g_ma := round(coalesce((aj ->> 'acc_margen')::numeric, 0) + coalesce((aj ->> 'mo_cobrado')::numeric, 0) - coalesce((aj ->> 'mo_coste')::numeric, 0), 2);
    g_pa := coalesce((par ->> 'comision_accesorios')::numeric, 0.08);
    g_ci := coalesce((r ->> 'comision_total')::numeric, 0);
    g_ca := round(g_ma * g_pa, 2);
    r := r || jsonb_build_object('margen_vehiculo', r -> 'margen', 'comision_vehiculo', g_ci, 'margen_accesorios', g_ma,
      'porcentaje_accesorios', g_pa, 'comision_accesorios', g_ca,
      'margen', round((r ->> 'margen')::numeric + g_ma, 2), 'comision_total', greatest(0, round(g_ci + g_ca, 2)),
      'rendimiento', round((r ->> 'margen')::numeric + g_ma - greatest(0, g_ci + g_ca), 2));
  end if;
  if modal = 'nuevo_stock' and precio is not null then
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'gastos_directos', o.gestion_gastos,
    'liquidacion_vehiculo', (select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh), 'parametros', par, 'rebu', rebu, 'ajustes', aj,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;
revoke execute on function public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;

-- ======================================================================
-- 72. WHATSAPP DEL CHATBOT EN «ENTRADAS» (Jose 25/12/2026). Detalle: sql/ventas_sandbox_90_entradas_whatsapp.sql
-- ======================================================================
alter table public.ventas_entrada add column if not exists prioridad smallint;   -- la que pone el chatbot (5 = más interés)

-- 1. CARGA CON ORIGEN (solo service_role). Cada origen lleva su propio estado de lectura en ventas_sync_estado.
create or replace function public.ventas_entradas_cargar(p_filas jsonb, p_origen text)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare n int; v_leidos int := jsonb_array_length(coalesce(p_filas, '[]'::jsonb)); v_clave text;
begin
  v_clave := case p_origen when 'web' then 'correo_web' when 'whatsapp' then 'correo_whatsapp' end;
  if v_clave is null then raise exception 'Origen de entrada desconocido: %', p_origen; end if;
  insert into public.ventas_entrada (origen, ref, recibido_at, pagina, de_vehiculo, vehiculo_txt, nombre, telefono, email, provincia,
                                     localidad, cp, mensaje, leido, prioridad)
  select p_origen, e ->> 'ref', (e ->> 'recibido_at')::timestamptz, left(e ->> 'pagina', 500), coalesce((e ->> 'de_vehiculo')::boolean, false),
         left(e ->> 'vehiculo_txt', 200), left(e ->> 'nombre', 200), left(e ->> 'telefono', 60), left(e ->> 'email', 200),
         left(e ->> 'provincia', 100), left(e ->> 'localidad', 100), left(e ->> 'cp', 20), left(e ->> 'mensaje', 8000),
         coalesce((e ->> 'leido')::boolean, false), case when e ->> 'prioridad' ~ '^\d{1,2}$' then (e ->> 'prioridad')::smallint end
    from jsonb_array_elements(coalesce(p_filas, '[]'::jsonb)) e
   where nullif(trim(e ->> 'ref'), '') is not null and (e ->> 'recibido_at') is not null
  on conflict (ref) do nothing;
  get diagnostics n = row_count;
  insert into public.ventas_sync_estado as s (clave, ultimo_ok, ultimo_intento, ultimo_error, detalle)
  values (v_clave, now(), now(), null, jsonb_build_object('leidos', v_leidos, 'nuevos', n))
  on conflict (clave) do update set ultimo_ok = now(), ultimo_intento = now(), ultimo_error = null, detalle = excluded.detalle;
  return jsonb_build_object('leidos', v_leidos, 'nuevos', n);
end $$;
revoke execute on function public.ventas_entradas_cargar(jsonb, text) from public, anon, authenticated;
grant execute on function public.ventas_entradas_cargar(jsonb, text) to service_role;

-- 2. AÑADIR a una oportunidad abierta: el texto de la actividad dice por dónde llegó cada solicitud.
create or replace function public.ventas_entrada_anadir(p_ids uuid[], p_op uuid)
 returns void language plpgsql security definer set search_path to 'public'
as $$
declare txt text; v_nota text;
begin
  perform public.ventas_entrada_coger(p_ids);
  if not exists (select 1 from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
                  where o.id = p_op and not o.anulada and f.tipo in ('abierta', 'aplazada')) then
    raise exception 'Esa oportunidad ya no está abierta'; end if;
  select string_agg(case e.origen when 'whatsapp' then 'WhatsApp, resumen del chatbot (' else 'Solicitud por la web (' end
                    || to_char(e.recibido_at at time zone 'Europe/Madrid', 'DD/MM/YYYY HH24:MI') || ')'
                    || coalesce(' · ' || e.vehiculo_txt, '') || ': ' || coalesce(nullif(trim(e.mensaje), ''), '(sin mensaje)'),
                    E'\n\n' order by e.recibido_at),
         case (array_agg(e.origen order by e.recibido_at desc))[1] when 'whatsapp' then 'Contestar el WhatsApp' else 'Contestar la solicitud de la web' end
    into txt, v_nota
    from public.ventas_entrada e where e.id = any(p_ids);
  insert into public.ventas_actividad (oportunidad_id, autor_email, comentario, fecha_proxima_accion, proxima_nota)
  values (p_op, public.ventas_email(), txt, now(), v_nota);
  perform public.ventas_entrada_enlazar(p_ids, p_op);
end $$;
revoke execute on function public.ventas_entrada_anadir(uuid[], uuid) from public, anon;
grant execute on function public.ventas_entrada_anadir(uuid[], uuid) to authenticated;


-- ======================================================================
-- 73. GESTIÓN DE VENTA: MANDA EL PRECIO PROPIETARIO DE LA FICHA DEL VEHÍCULO (Jose 25/12/2026).
--     Detalle: sql/ventas_sandbox_87_gestion_propietario_del_vehiculo.sql. Rehace las dos funciones de la sección 71.
-- ======================================================================

create or replace function public.ventas_oferta_vehiculo(p_op uuid, p_vehiculo text default null, p_precio_con_iva numeric default null,
                                                         p_horas numeric default null, p_coste_hora numeric default null)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); iva_t numeric; veh text; d record; p record;
  modal text; rebu boolean; pvp_iva numeric; precio numeric; origen text; sin_iva numeric; aj jsonb;
  horas numeric; ch numeric; mo numeric; intereses numeric; pf numeric; pc numeric; soportado numeric; margen numeric;
  v jsonb; tipo text; trans date; obj numeric; obj_origen text; hay_calc boolean; det jsonb; liq numeric; iva_mg numeric;
begin
  if not ((select public.mi_rol()) in ('admin','comercial') or public.ventas_es_gestor()) then
    raise exception 'Sin permiso'; end if;
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(p_vehiculo, o.vehiculo_bc_no, o.precio_vehiculo_bc_no);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Elige antes el vehículo de la oportunidad (pestaña «Elección de vehículo»).'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.intereses_cetelem into d from public.ventas_vehiculo_datos vd where vd.no = veh;
  select x.descripcion, x.marca, x.modelo, x.coste_unitario, x.precio_venta, x.empresa into p from public.ventas_producto x where x.no = veh;
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  if modal is null or modal not in ('ocasion', 'nuevo_stock', 'nuevo_pedido', 'alquiler', 'gestion') then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo,
      'motivo', 'Este tipo de vehículo no tiene cálculo del precio.');
  end if;
  iva_t := coalesce((par ->> 'iva')::numeric, 0.21);
  horas := coalesce(p_horas, o.mo_horas_vehiculo, 0);
  ch := coalesce(p_coste_hora, o.mo_coste_hora, (par ->> 'mo_coste_hora')::numeric, 20);
  mo := round(horas * ch, 2);

  -- Script 73: ALQUILER. Precio = el del mes elegido con «Usar» / «Traer precio» (precio_detalle). Sin margen del vehículo.
  if modal = 'alquiler' then
    det := case when o.precio_detalle is not null and (o.precio_detalle ->> 'total') is not null
                 and coalesce(o.precio_vehiculo_bc_no, veh) = veh then o.precio_detalle end;
    hay_calc := exists (select 1 from public.ventas_oferta_conf c where c.oportunidad_id = p_op and c.estado = 'borrador');
    if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
    elsif det is not null then precio := (det ->> 'total')::numeric; origen := 'mes';
    elsif not hay_calc and coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) is not null
          and coalesce(o.precio_vehiculo_bc_no, veh) = veh then
      precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad';
    end if;
    if precio is null then
      return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal,
        'motivo', 'Fija antes el precio del mes: «Traer precio» o «Ver cuadro / otro mes» y «Usar».');
    end if;
    sin_iva := case when origen = 'mes' and (det ->> 'precio_sin_iva') is not null then (det ->> 'precio_sin_iva')::numeric
                    else round(precio / (1 + iva_t), 2) end;
    -- Precio objetivo, como en la comisión: el fijado en Compromiso o el del mes de la factura prevista
    v := public.ventas_alq_vehiculo(veh);
    tipo := public.ventas_op_tipo_calculo(o.tipo_comprador, o.exencion_confirmada);
    trans := public.ventas_alq_trans_op(p_op, veh);   -- script 79: el mes elegido con «Usar»
    if o.precio_objetivo is not null then obj := o.precio_objetivo; obj_origen := 'fijado';
    else obj := (public.ventas_alq_calculo(v, par, trans, tipo) ->> 'precio_sin_iva')::numeric; obj_origen := 'calculado'; end if;
    return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
      'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
      'rebu', false, 'iva', iva_t, 'coste_unitario', null, 'promo_fabricante', 0, 'promo_cliente', 0, 'promociones', '[]'::jsonb,
      'intereses', 0, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', null,
      'pvp_con_iva', null, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
      'iva_importe', round(precio - sin_iva, 2), 'descuento_con_iva', null, 'margen', null, 'margen_pct', null,
      'mes', det ->> 'mes', 'mes_n', (det ->> 'n')::int, 'tipo_comprador', coalesce(det ->> 'tipo', tipo),
      'iedmt', coalesce((det ->> 'iedmt_efectivo')::numeric, o.iedmt_liberty),
      'precio_objetivo_sin_iva', round(obj, 2), 'precio_objetivo_con_iva', round(obj * (1 + iva_t), 2), 'precio_objetivo_origen', obj_origen,
      'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
  end if;

  -- Nuevos, ocasión y (script 81) gestión de venta: como el script 72. En gestión el coste es la liquidación al
  -- propietario + los gastos directos (sin IVA, de la oportunidad); sin promociones ni intereses.
  rebu := public.ventas_es_rebu(veh);
  pvp_iva := coalesce(p.precio_venta, d.precio_venta);
  -- Script 83 (Jose 25/12/2026): en gestión de venta el vehículo NO lleva IVA; su precio de venta es el precio final
  if pvp_iva is not null and not rebu and modal <> 'gestion' then pvp_iva := round(pvp_iva * (1 + iva_t), 2); end if;   -- REBU: el PVP ya es el precio final
  -- Gestión (script 81): sin PVP no hay cálculo (el precio de la oportunidad es ya el total y no puede ser la partida)
  if modal = 'gestion' and pvp_iva is null and p_precio_con_iva is null then
    return jsonb_build_object('aplica', false, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal,
      'motivo', 'Pon antes el precio de venta del vehículo en su ficha: Stock › el vehículo › Precio de venta (sin IVA, es el precio final).');
  end if;
  if p_precio_con_iva is not null then precio := p_precio_con_iva; origen := 'escrito';
  elsif pvp_iva is not null then precio := pvp_iva; origen := 'pvp';
  else precio := coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto); origen := 'oportunidad'; end if;
  sin_iva := case when precio is null then null when modal = 'gestion' then precio
                  when rebu then public.ventas_precio_sin_iva(veh, precio) else round(precio / (1 + iva_t), 2) end;
  -- Script 83: liquidación al propietario = la de la oportunidad o, si no, la de la ficha del vehículo (alta manual)
  liq := case when modal = 'gestion' then coalesce((select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh), o.gestion_liquidacion) end;
  aj := public.ventas_op_ajustes(p_op, veh);
  intereses := case when modal like 'nuevo%' then coalesce(d.intereses_cetelem, 0) else 0 end;
  pf := case when modal = 'gestion' then 0 else coalesce((aj ->> 'promo_fabricante')::numeric, 0) end;
  pc := case when modal = 'gestion' then 0 else coalesce((aj ->> 'promo_cliente')::numeric, 0) end;
  if modal = 'gestion' then
    -- Script 86: el margen (precio − propietario) lleva el IVA dentro; el IVA del margen es coste de la operación
    iva_mg := case when liq is null or sin_iva is null then null else round((sin_iva - liq) - (sin_iva - liq) / (1 + iva_t), 2) end;
    soportado := case when liq is null then null else round(liq + coalesce(iva_mg, 0) + coalesce(o.gestion_gastos, 0) + mo, 2) end;
  else
    soportado := case when p.coste_unitario is null then null else round(p.coste_unitario - pf + intereses + mo, 2) end;
  end if;
  margen := case when sin_iva is null or soportado is null then null else round(sin_iva - soportado, 2) end;
  return jsonb_build_object('aplica', true, 'vehiculo', veh, 'tipo', d.tipo, 'modalidad', modal, 'empresa', p.empresa,
    'descripcion', coalesce(p.descripcion, trim(coalesce(p.marca, '') || ' ' || coalesce(p.modelo, ''))), 'marca', p.marca, 'modelo', p.modelo,
    'rebu', rebu, 'iva', case when modal = 'gestion' then 0 else iva_t end, 'sin_iva_vehiculo', modal = 'gestion',
    'coste_unitario', case when modal = 'gestion' then null else p.coste_unitario end, 'promo_fabricante', pf,
    'liquidacion', liq, 'iva_margen', iva_mg, 'liquidacion_origen', case when modal = 'gestion' then case when (select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh) is not null then 'vehiculo' when liq is not null then 'oportunidad' end end, 'gastos', case when modal = 'gestion' then o.gestion_gastos end, 'promo_cliente', pc, 'promociones', aj -> 'promociones',
    'intereses', intereses, 'horas', horas, 'coste_hora', ch, 'mo_coste', mo, 'coste_soportado', soportado,
    'pvp_con_iva', pvp_iva, 'precio_con_iva', precio, 'precio_origen', origen, 'precio_sin_iva', sin_iva,
    'iva_importe', case when precio is not null and sin_iva is not null then round(precio - sin_iva, 2) end,
    'descuento_con_iva', case when pvp_iva is not null and precio is not null then round(pvp_iva - precio, 2) end,
    'margen', margen, 'margen_pct', case when margen is not null and sin_iva > 0 then round(margen / sin_iva, 4) end,
    'precio_fijado', o.importe_final is not null, 'pactado', o.importe_compromiso is not null);
end $$;

create or replace function public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text)
 returns jsonb language plpgsql stable security definer set search_path to 'public'
as $$
declare
  o public.ventas_oportunidad; par jsonb := public.ventas_param(); veh text; d record; coste numeric; pvp numeric;
  modal text; iva_t numeric; precio numeric; origen text := 'oportunidad'; trans date; compra date; dias int; esp jsonb; r jsonb;
  rebu boolean; aj jsonb; g_liq numeric; g_ivam numeric; g_mi numeric; g_ma numeric; g_pa numeric; g_ci numeric; g_ca numeric;
begin
  select * into o from public.ventas_oportunidad where id = p_op;
  if not found then return jsonb_build_object('aplica', false, 'motivo', 'Oportunidad no encontrada'); end if;
  veh := coalesce(o.vehiculo_bc_no, p_vehiculo);
  if veh is null then return jsonb_build_object('aplica', false, 'motivo', 'Sin vehículo'); end if;
  select vd.tipo, vd.precio_venta, vd.factura_compra_fecha, vd.fecha_stock, vd.intereses_cetelem into d
    from public.ventas_vehiculo_datos vd where vd.no = veh;
  select p.coste_unitario, p.precio_venta into coste, pvp from public.ventas_producto p where p.no = veh;
  pvp := coalesce(pvp, d.precio_venta);
  rebu := public.ventas_es_rebu(veh);
  if rebu and pvp is not null then pvp := public.ventas_precio_sin_iva(veh, pvp); end if;  -- PVP de un REBU = precio final
  modal := public.ventas_comision_modalidad(d.tipo, d.factura_compra_fecha);
  iva_t := (par ->> 'iva')::numeric;
  trans := coalesce(o.fecha_real_factura, o.fecha_prevista_factura, current_date);
  aj := public.ventas_op_ajustes(p_op, veh);
  -- Script 72: el precio de la oportunidad es el total de la operación; la comisión toma el precio del VEHÍCULO de la línea
  -- del cálculo (sin factura todavía). Sin cálculo, como antes.
  precio := coalesce(p_precio,
                     case when o.importe_final is null then (aj ->> 'precio_vehiculo_calculo')::numeric end,
                     case when o.importe_final is null and coalesce((aj ->> 'hay_calculo')::boolean, false) then pvp end,   -- script 76
                     case when modal = 'gestion' then coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto)   -- script 83: sin IVA
                          when rebu then public.ventas_precio_sin_iva(veh, coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto))
                          else round(coalesce(o.importe_final, o.importe_compromiso, o.importe_previsto) / (1 + iva_t), 2) end);
  if p_precio is not null then origen := 'simulado'; elsif precio is null then precio := pvp; origen := 'pvp'; end if;
  compra := coalesce(d.factura_compra_fecha, d.fecha_stock);
  dias := case when compra is not null then trans - compra end;
  select jsonb_build_object('id', e.id, 'porcentaje', e.porcentaje, 'importe', e.importe, 'precio_objetivo', e.precio_objetivo, 'desde', e.desde,
                            'hasta', e.hasta, 'motivo', e.motivo, 'autorizado_por', e.autorizado_por) into esp
    from public.ventas_comision_especial e
   where e.vehiculo_bc_no = veh and e.desde <= trans and (e.hasta is null or e.hasta >= trans)
   order by e.desde desc, e.id desc limit 1;
  -- Ajustes de la venta (script 60, Jose 22/12/2026): promociones del fabricante (bajan el coste) y horas de
  -- preparación del vehículo (suben el coste al coste por hora del taller). Mismo dato en oferta, precio y ficha.
  -- Script 71 (Jose 24/12/2026): margen TOTAL de la oferta. Si la mano de obra taller se cobra, lo cobrado (sin IVA) sube
  -- el margen; el margen del pack y los accesorios del cálculo también suma.
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coste is not null then
    -- Script 86 (Jose 25/12/2026, «pon todos los accesorios al 8 %»): aquí solo el margen del VEHÍCULO (promociones del
    -- fabricante y descuentos al cliente); accesorios y mano de obra van aparte, al 8 % de su margen (más abajo)
    coste := coste - coalesce((aj ->> 'promo_fabricante')::numeric, 0)
             + coalesce((aj ->> 'dto_sin_iva')::numeric, 0);  -- script 72: el descuento al cliente baja el margen
  end if;
  r := public.ventas_comision_venta_formula(par, modal, precio, coste, d.intereses_cetelem, dias,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then pvp end,
                                            case when modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') then esp end,
                                            coalesce((select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh), o.gestion_liquidacion),
                                            o.gestion_gastos);
  -- Script 86 (Jose 25/12/2026): gestión de venta. Margen de intermediación sin IVA = (precio − propietario) ÷ (1 + IVA)
  -- − gastos directos − descuentos al cliente sin IVA, al % de gestión; accesorios y mano de obra, al 8 % de su margen.
  if modal = 'gestion' and coalesce((r ->> 'aplica')::boolean, false) then
    g_liq := (r ->> 'liquidacion')::numeric;
    g_ivam := round((precio - g_liq) - (precio - g_liq) / (1 + iva_t), 2);
    g_mi := round(precio - g_liq - g_ivam - coalesce(o.gestion_gastos, 0) - coalesce((aj ->> 'dto_sin_iva')::numeric, 0), 2);
    g_ma := round(coalesce((aj ->> 'acc_margen')::numeric, 0) + coalesce((aj ->> 'mo_cobrado')::numeric, 0) - coalesce((aj ->> 'mo_coste')::numeric, 0), 2);
    g_pa := coalesce((par ->> 'comision_accesorios')::numeric, 0.08);
    g_ci := round(greatest(0, g_mi) * (r ->> 'porcentaje')::numeric, 2);
    g_ca := round(g_ma * g_pa, 2);
    r := r || jsonb_build_object('iva_margen', g_ivam, 'margen_intermediacion', g_mi, 'margen_accesorios', g_ma,
      'porcentaje_accesorios', g_pa, 'comision_intermediacion', g_ci, 'comision_accesorios', g_ca,
      'margen', round(g_mi + g_ma, 2), 'comision_total', greatest(0, round(g_ci + g_ca, 2)),
      'rendimiento', round(g_mi + g_ma - greatest(0, g_ci + g_ca), 2));
  end if;
  -- Script 86: nuevos y ocasión. Comisión del vehículo (fórmula de siempre) + 8 % del margen de accesorios y mano de obra
  if modal in ('ocasion', 'nuevo_stock', 'nuevo_pedido') and coalesce((r ->> 'aplica')::boolean, false) then
    g_ma := round(coalesce((aj ->> 'acc_margen')::numeric, 0) + coalesce((aj ->> 'mo_cobrado')::numeric, 0) - coalesce((aj ->> 'mo_coste')::numeric, 0), 2);
    g_pa := coalesce((par ->> 'comision_accesorios')::numeric, 0.08);
    g_ci := coalesce((r ->> 'comision_total')::numeric, 0);
    g_ca := round(g_ma * g_pa, 2);
    r := r || jsonb_build_object('margen_vehiculo', r -> 'margen', 'comision_vehiculo', g_ci, 'margen_accesorios', g_ma,
      'porcentaje_accesorios', g_pa, 'comision_accesorios', g_ca,
      'margen', round((r ->> 'margen')::numeric + g_ma, 2), 'comision_total', greatest(0, round(g_ci + g_ca, 2)),
      'rendimiento', round((r ->> 'margen')::numeric + g_ma - greatest(0, g_ci + g_ca), 2));
  end if;
  if modal = 'nuevo_stock' and precio is not null then
    r := r || jsonb_build_object('simulacion_stock', public.ventas_nuevo_simular(veh, precio, least(trans, current_date)));
  end if;
  return r || jsonb_build_object('oportunidad', o.numero, 'responsable', o.responsable_email, 'vehiculo', veh,
    'vehiculo_candidato', o.vehiculo_bc_no is null, 'transmision', trans, 'fecha_compra', compra, 'pvp', pvp,
    'precio_real_origen', origen, 'incentivo_extra', 0, 'gastos_directos', o.gestion_gastos,
    'liquidacion_vehiculo', (select m.liquidacion from public.ventas_vehiculo_manual m where m.no = veh), 'parametros', par, 'rebu', rebu, 'ajustes', aj,
    'tramos_ocasion', (select jsonb_agg(jsonb_build_object('desde', t.dias_desde, 'hasta', t.dias_hasta, 'pct', t.porcentaje) order by t.dias_desde)
                         from public.ventas_comision_ocasion_tramo t));
end $$;
revoke execute on function public.ventas_comision_venta_calc(uuid, numeric, text) from public, anon;

-- ============================================================================
-- 74. Juntar apuntes seguidos del historial (Jose 26/12/2026)
-- Con el autoguardado de la ficha, corregir varias veces una misma casilla llenaría el historial. Si la misma persona vuelve a
-- cambiar el mismo dato de la misma oportunidad antes de 30 minutos, se actualiza su apunte: conserva la hora y el valor de
-- partida y queda el último valor. Solo afecta a los apuntes nuevos; no toca ni borra los que ya hay.
-- ============================================================================
create or replace function public.ventas_historial_juntar() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare h public.ventas_historial;
begin
  -- Solo los datos sencillos que se guardan solos. Fase, vehículo, precios, señal, factura, responsable, etc.: un apunte por cambio.
  if new.campo not in ('autocaravana_interes_txt','canal_id','campana_id','horizonte_id','presupuesto_cliente','financiacion',
                       'entrega_usado','peticiones_especiales','observaciones') then
    return new;
  end if;
  -- El último apunte de ese dato en esa oportunidad
  select * into h from public.ventas_historial x
   where x.oportunidad_id = new.oportunidad_id and x.campo = new.campo
   order by x.fecha desc, x.id desc limit 1 for update;
  -- Se junta si es de la misma persona, de hace menos de 30 minutos y enlaza con este (nadie lo ha cambiado entre medias)
  if found and h.autor_email = new.autor_email and h.fecha > now() - interval '30 minutes'
     and h.valor_nuevo is not distinct from new.valor_anterior then
    update public.ventas_historial set valor_nuevo = new.valor_nuevo where id = h.id;
    return null;   -- no se añade otro apunte
  end if;
  return new;
end $$;
revoke all on function public.ventas_historial_juntar() from public, anon, authenticated;

create trigger ventas_historial_juntar before insert on public.ventas_historial
  for each row execute function public.ventas_historial_juntar();

-- ============================================================================
-- 75. Cambiar el cliente de una oportunidad (Jose 26/12/2026)
-- Hasta Compromiso, quien puede editar la oportunidad. Desde Compromiso, solo administrador, jefe de ventas, gerente o
-- responsable del CRM (ventas_gestor). Con factura, nadie. Excepción: enlazar la oportunidad con la ficha que ese MISMO cliente
-- ya tenía (la de ahora no está vinculada con BC y coincide el NIF, el correo o el teléfono) no es cambiar de cliente.
-- El cambio queda en ventas_historial (campo ficha_id), que ya lo apunta el disparador ventas_oportunidad_traza.
-- ============================================================================
create or replace function public.ventas_oportunidad_cliente_reglas() returns trigger
language plpgsql security definer set search_path to 'public' as $$
declare f public.ventas_fase; a public.ventas_ficha; b public.ventas_ficha; t text;
begin
  if old.ficha_id is null or new.ficha_id is not distinct from old.ficha_id or public.ventas_email() is null then
    return new;   -- poner cliente a una anónima, sin cambio, o procesos sin usuario conectado
  end if;
  if new.ficha_id is null then raise exception 'La oportunidad no se puede quedar sin cliente: elige otro'; end if;
  select * into f from public.ventas_fase where id = old.fase_id;
  if old.factura_bc_no is not null or f.clave = 'facturada' or f.tipo = 'ganada' then
    raise exception 'La oportunidad ya tiene factura: no se puede cambiar el cliente'; end if;
  if not coalesce(f.compromiso, false) or (select public.mi_rol()) in ('admin') or public.ventas_es_gestor() then return new; end if;
  -- ¿Es el mismo cliente, que ya tenía ficha?
  select * into a from public.ventas_ficha where id = old.ficha_id;
  select * into b from public.ventas_ficha where id = new.ficha_id;
  t := right(regexp_replace(coalesce(a.telefono, ''), '\D', '', 'g'), 9);
  if a.bc_no is null and b.bc_no is not null and exists (
       select 1 from public.ventas_bc_cliente c where c.no = b.bc_no
          and ((nullif(trim(a.nif), '') is not null and regexp_replace(upper(a.nif), '[^A-Z0-9]', '', 'g') = regexp_replace(upper(coalesce(c.nif, '')), '[^A-Z0-9]', '', 'g'))
            or (a.email_norm is not null and a.email_norm = lower(trim(coalesce(c.email, ''))))
            or (length(t) = 9 and c.tels like '%' || t || '%'))) then
    return new; end if;
  raise exception 'Desde Compromiso, el cliente solo lo puede cambiar el jefe de ventas, el gerente o un administrador';
end $$;
revoke all on function public.ventas_oportunidad_cliente_reglas() from public, anon, authenticated;

create trigger ventas_oportunidad_cliente_reglas before update of ficha_id on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_cliente_reglas();

-- ============================================================================
-- 76. Retirar del stock y traer pedidos de venta de BC (Jose 26/12/2026)
-- 1. «Retirar del stock»: saca a mano un vehículo que BC o HQ siguen dando como disponible (comprometido fuera del CRM, pedido
--    de compra anulado, error…). No borra nada y no toca BC ni HQ. Como la marca está en una tabla propia y la aplica la vista
--    del stock, las cargas diarias no lo devuelven. Se puede recuperar. Queda quién y cuándo, también en el historial.
-- 2. «Traer pedido de BC»: crea (o completa) la oportunidad en Compromiso a partir de un pedido de venta abierto en BC y la deja
--    enlazada con él. El enlace va en una tabla propia porque la carga diaria reescribe ventas_bc_documento.
-- Las dos cosas, solo administrador, jefe de ventas, gerente o responsable del CRM (ventas_gestor).
-- ============================================================================

-- ---------------------------------------------------------------- 76.1 Vehículos retirados a mano
create table if not exists public.ventas_vehiculo_retirado (
  id bigint generated by default as identity not null,
  vehiculo_bc_no text not null,
  motivo text not null,
  nota text,
  retirado_por text not null,
  retirado_at timestamptz default now() not null,
  recuperado_por text,
  recuperado_at timestamptz,            -- vacío = sigue retirado
  constraint ventas_vehiculo_retirado_pkey primary key (id),
  constraint ventas_vehiculo_retirado_motivo_check check (motivo in ('comprometido_fuera', 'pedido_anulado', 'error', 'otro'))
);
create unique index if not exists ventas_vehiculo_retirado_activo_key on public.ventas_vehiculo_retirado (vehiculo_bc_no) where recuperado_at is null;
alter table public.ventas_vehiculo_retirado enable row level security;
revoke all on public.ventas_vehiculo_retirado from anon, authenticated;
grant select on public.ventas_vehiculo_retirado to authenticated;   -- solo lectura: se escribe con las funciones de abajo
drop policy if exists "ventas_vehiculo_retirado leer" on public.ventas_vehiculo_retirado;
create policy "ventas_vehiculo_retirado leer" on public.ventas_vehiculo_retirado for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- Vehículos a la venta: la misma vista (mismas columnas y orden) sin los retirados
do $$
declare c record; lista text := ''; extra text := '';
  especiales jsonb := jsonb_build_object(
    'hq_codigo', 'hq.codigo', 'hq_estatus', 'hq.estatus', 'hq_fecha_entrada', 'hq.fecha_entrada',
    'comprometido_en', '(select o.numero from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id'
      || ' where o.vehiculo_bc_no = p.no and not o.anulada and (f.compromiso or f.tipo = ''ganada'') limit 1)');
begin
  for c in select a.attname from pg_attribute a
            where a.attrelid = 'public.ventas_vehiculo_venta'::regclass and a.attnum > 0 and not a.attisdropped
            order by a.attnum loop
    lista := lista || case when lista = '' then '' else ', ' end
          || coalesce(especiales ->> c.attname, 'p.' || quote_ident(c.attname)) || ' as ' || quote_ident(c.attname);
  end loop;
  for c in select a.attname from pg_attribute a
            where a.attrelid = 'public.ventas_producto'::regclass and a.attnum > 0 and not a.attisdropped
              and a.attname not in (select b.attname from pg_attribute b
                                     where b.attrelid = 'public.ventas_vehiculo_venta'::regclass and b.attnum > 0)
            order by a.attnum loop
    extra := extra || ', p.' || quote_ident(c.attname);
  end loop;
  execute 'create or replace view public.ventas_vehiculo_venta with (security_invoker = true) as select ' || lista || extra || $v$
  from public.ventas_producto p
  left join lateral (
    select h.* from public.ventas_hq_vehiculo h
     where (p.codigo_ac is not null and h.codigo = p.codigo_ac)
        or (p.bastidor is not null and h.bastidor = p.bastidor)
        or (p.matricula is not null and h.matricula = p.matricula)
     limit 1) hq on true
 where not p.bloqueado
   and not exists (select 1 from public.ventas_vehiculo_retirado r where r.vehiculo_bc_no = p.no and r.recuperado_at is null)   -- retirado a mano
   and (case when p.no like 'MAN-%' then true   -- alta manual: a la venta mientras no esté de baja (Jose 13/12/2026)
             when lower(coalesce(p.tipo, '')) = 'alquiler'
             then hq.codigo is not null and lower(coalesce(hq.estatus, '')) <> 'vendida' and hq.fuera_flota_desde is null
             -- Nuevo y ocasión (Jose 14/12/2026): sin salida, sin pedido de venta, y en stock o con temporada
             else not p.con_salida and coalesce(p.cant_pedido_venta, 0) <= 0
                  and (coalesce(p.inventario, 0) >= 1 or nullif(trim(p.temporada), '') is not null) end)$v$;
end $$;

-- Vencimientos de compra: la misma vista sin los retirados que no tienen factura de compra. Con factura siguen saliendo: hay que pagarla.
create or replace view public.ventas_vehiculo_vencimiento with (security_invoker = true) as
with par as (select public.ventas_param() p),
cap as (
  select distinct on (bastidor_norm) bastidor_norm, capital_pendiente, fin as capital_fecha
    from public.ventas_cetelem_movimiento
   where bastidor_norm is not null and capital_pendiente is not null
   order by bastidor_norm, fin desc, id desc),
base as (
  select d.no, d.marca, d.modelo, d.bastidor, d.pagado, d.fecha_pagado, d.intereses_cetelem,
         d.factura_compra_no, d.factura_compra_fecha, d.factura_compra_vencimiento as primer_vencimiento,
         fc.importe_con_iva as factura_importe,
         (d.factura_compra_fecha + make_interval(months => coalesce((par.p ->> 'pago_definitivo_meses')::int, 12)))::date as pago_definitivo,
         pr.estado as prorroga_estado, pr.fecha_solicitud as prorroga_solicitud, pr.fecha_concesion as prorroga_concesion, pr.nota as prorroga_nota,
         case when pr.estado = 'concedida'
              then (d.factura_compra_fecha + make_interval(months => coalesce((par.p ->> 'pago_definitivo_meses')::int, 12)
                                                                + coalesce(pr.meses, (par.p ->> 'prorroga_meses')::int, 4)))::date end as pago_prorrogado,
         cap.capital_pendiente as capital_cetelem, cap.capital_fecha,
         coalesce(vp.cant_pedido_venta, 0) > 0 as con_pedido_venta,
         par.p
    from public.ventas_vehiculo_datos d
    cross join par
    left join lateral (
      select f.importe_con_iva from public.ventas_bc_factura_compra f
       where f.vehiculo_bc_no = d.no and coalesce(f.factura_no, f.no) = d.factura_compra_no limit 1) fc on true
    left join public.ventas_vehiculo_prorroga pr on pr.vehiculo_bc_no = d.no
    left join cap on cap.bastidor_norm = public.ventas_norm(d.bastidor)
    left join public.ventas_producto vp on vp.no = d.no
   where lower(coalesce(d.tipo, '')) = 'nuevo'
     -- Solo los que siguen siendo nuestros: fuera los vendidos o consumidos en BC (salida) y los bloqueados
     and not coalesce(vp.con_salida, false) and not coalesce(vp.bloqueado, false)
     -- Retirado del stock y sin factura de compra (pedido anulado o error): no hay nada que pagar (Jose 26/12/2026)
     and not (d.factura_compra_fecha is null and exists (select 1 from public.ventas_vehiculo_retirado r
                                                          where r.vehiculo_bc_no = d.no and r.recuperado_at is null)))
select b.no, b.marca, b.modelo, b.bastidor, b.factura_compra_no, b.factura_compra_fecha, b.primer_vencimiento,
       b.pago_definitivo, b.prorroga_estado, b.prorroga_solicitud, b.prorroga_concesion, b.prorroga_nota, b.pago_prorrogado,
       coalesce(b.pago_prorrogado, b.pago_definitivo) as pago_vigente,
       coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date as dias_pago,
       b.primer_vencimiento - current_date as dias_primer_vencimiento,
       b.pagado, b.fecha_pagado, b.intereses_cetelem,
       case when b.pagado then 0 else coalesce(b.capital_cetelem, b.factura_importe) end as capital_pendiente,
       case when b.capital_cetelem is not null then 'cetelem' when b.factura_importe is not null then 'factura' end as capital_origen,
       case
         when b.pagado then 'pagado'
         when b.factura_compra_fecha is null then 'pedido'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) < current_date then 'vencido'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_critico')::int then 'critico'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_urgente')::int then 'urgente'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_preferente')::int then 'preferente'
         when coalesce(b.pago_prorrogado, b.pago_definitivo) - current_date <= (b.p ->> 'semaforo_preventivo')::int then 'preventivo'
         when coalesce(b.intereses_cetelem, 0) > 0 or (b.primer_vencimiento is not null and b.primer_vencimiento < current_date) then 'financiado'
         else 'sin_vencer' end as semaforo
  , b.con_pedido_venta
  from base b;
revoke all on public.ventas_vehiculo_vencimiento from anon;
grant select on public.ventas_vehiculo_vencimiento to authenticated;

create or replace function public.ventas_vehiculo_retirar(p_no text, p_motivo text, p_nota text default null)
 returns void language plpgsql security definer set search_path to 'public'
as $$
declare e text := public.ventas_email(); n text := nullif(trim(p_nota), ''); v_op bigint;
begin
  if not (coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_es_gestor(), false)) then
    raise exception 'Solo el jefe de ventas, el gerente o un administrador pueden retirar un vehículo del stock'; end if;
  if p_motivo is null or p_motivo not in ('comprometido_fuera', 'pedido_anulado', 'error', 'otro') then raise exception 'Elige el motivo'; end if;
  if p_motivo = 'otro' and n is null then raise exception 'Escribe el motivo'; end if;
  if p_no like 'MAN-%' then raise exception 'El vehículo % es de alta manual: usa «Dar de baja»', p_no; end if;
  perform pg_advisory_xact_lock(hashtext('ventas_vehiculo:' || p_no));
  select o.numero into v_op from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
   where o.vehiculo_bc_no = p_no and not o.anulada and (f.compromiso or f.tipo = 'ganada') limit 1;
  if v_op is not null then raise exception 'El vehículo % está comprometido en la oportunidad %: ya no sale en el stock', p_no, v_op; end if;
  if not exists (select 1 from public.ventas_vehiculo_venta v where v.no = p_no) then
    raise exception 'El vehículo % no está en el stock a la venta. Recarga la página.', p_no; end if;
  insert into public.ventas_vehiculo_retirado (vehiculo_bc_no, motivo, nota, retirado_por) values (p_no, p_motivo, n, coalesce(e, 'sistema'));
  insert into public.ventas_vehiculo_historial (vehiculo_bc_no, autor_email, campo, valor_nuevo)
  values (p_no, coalesce(e, 'sistema'), 'retirado', case p_motivo when 'comprometido_fuera' then 'Comprometido fuera del CRM'
          when 'pedido_anulado' then 'Pedido de compra anulado' when 'error' then 'Error' else 'Otro' end || coalesce(': ' || n, ''));
end $$;

create or replace function public.ventas_vehiculo_recuperar(p_no text)
 returns void language plpgsql security definer set search_path to 'public'
as $$
declare e text := public.ventas_email(); k integer;
begin
  if not (coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_es_gestor(), false)) then
    raise exception 'Solo el jefe de ventas, el gerente o un administrador pueden devolver un vehículo al stock'; end if;
  update public.ventas_vehiculo_retirado set recuperado_por = coalesce(e, 'sistema'), recuperado_at = now()
   where vehiculo_bc_no = p_no and recuperado_at is null;
  get diagnostics k = row_count;
  if k = 0 then raise exception 'El vehículo % no está retirado. Recarga la página.', p_no; end if;
  insert into public.ventas_vehiculo_historial (vehiculo_bc_no, autor_email, campo, valor_nuevo)
  values (p_no, coalesce(e, 'sistema'), 'recuperado', 'Vuelve al stock');
end $$;

-- Un vehículo retirado no puede pasar a Compromiso aunque ya estuviera elegido en la oportunidad: antes hay que recuperarlo
create or replace function public.ventas_oportunidad_retirado()
 returns trigger language plpgsql security definer set search_path to 'public'
as $$
declare r public.ventas_vehiculo_retirado;
begin
  if new.anulada or new.vehiculo_bc_no is null
     or (tg_op = 'UPDATE' and new.fase_id is not distinct from old.fase_id and new.vehiculo_bc_no is not distinct from old.vehiculo_bc_no)
     or not exists (select 1 from public.ventas_fase f where f.id = new.fase_id and f.clave = 'compromiso') then return new; end if;
  select * into r from public.ventas_vehiculo_retirado where vehiculo_bc_no = new.vehiculo_bc_no and recuperado_at is null;
  if found then
    raise exception 'El vehículo % está retirado del stock desde el % (%). Para venderlo, el jefe de ventas tiene que recuperarlo antes en Stock.',
      new.vehiculo_bc_no, to_char(r.retirado_at at time zone 'Europe/Madrid', 'DD/MM/YYYY'), split_part(r.retirado_por, '@', 1); end if;
  return new;
end $$;
drop trigger if exists ventas_oportunidad_retirado on public.ventas_oportunidad;
create trigger ventas_oportunidad_retirado before insert or update on public.ventas_oportunidad
  for each row execute function public.ventas_oportunidad_retirado();

-- ---------------------------------------------------------------- 76.2 Pedidos de venta de BC sin oportunidad
create table if not exists public.ventas_bc_pedido_op (
  empresa text not null,
  numero text not null,                 -- nº del pedido de venta en BC
  oportunidad_id uuid not null,
  vehiculo_bc_no text,
  importe_pedido numeric(12,2),         -- total del pedido, IVA incluido, el día que se trajo
  creado_por text not null,
  creado_at timestamptz default now() not null,
  constraint ventas_bc_pedido_op_pkey primary key (empresa, numero),
  constraint ventas_bc_pedido_op_op_fkey foreign key (oportunidad_id) references public.ventas_oportunidad(id)
);
create index if not exists ventas_bc_pedido_op_op_idx on public.ventas_bc_pedido_op (oportunidad_id);
alter table public.ventas_bc_pedido_op enable row level security;
revoke all on public.ventas_bc_pedido_op from anon, authenticated;
grant select on public.ventas_bc_pedido_op to authenticated;        -- solo lectura: lo escribe ventas_pedido_bc_traer
drop policy if exists "ventas_bc_pedido_op leer" on public.ventas_bc_pedido_op;
create policy "ventas_bc_pedido_op leer" on public.ventas_bc_pedido_op for select to authenticated
  using ((select public.mi_rol()) in ('admin','comercial') or (select public.ventas_es_gestor()));

-- Pedidos abiertos en BC que aún no tienen oportunidad en el CRM (ni traída, ni enlazada por el «Nº documento externo»
-- con una ya comprometida). Si la oportunidad se anula, el pedido vuelve a la lista.
create or replace view public.ventas_bc_pedido_pendiente with (security_invoker = true) as
select d.empresa, d.numero, d.fecha, d.estado_bc, d.importe_sin_iva, d.importe_con_iva, d.vendedor, d.referencia,
       d.cliente_no, c.nombre as cliente_nombre, coalesce(c.movil, c.telefono) as cliente_telefono, c.email as cliente_email,
       (d.cliente_no is null or coalesce(c.nombre, '') ~* '\mvarios\M') as varios,
       fi.id as ficha_id,
       d.vehiculo_bc_no, p.no is not null as vehiculo_existe, p.marca, p.modelo, p.tipo, p.codigo_ac, p.matricula, p.precio_venta,
       coalesce(p.con_salida, false) as con_salida,
       co.id as comprometido_id, co.numero as comprometido_en,
       d.oportunidad_numero as op_referida,
       exists (select 1 from public.ventas_vehiculo_retirado r where r.vehiculo_bc_no = d.vehiculo_bc_no and r.recuperado_at is null) as retirado
  from public.ventas_bc_documento d
  left join public.ventas_bc_cliente_unico c on c.no = d.cliente_no
  left join lateral (select f.id from public.ventas_ficha f where f.bc_no = d.cliente_no order by f.created_at limit 1) fi on true
  left join public.ventas_producto p on p.no = d.vehiculo_bc_no
  left join lateral (select o.id, o.numero from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
                      where o.vehiculo_bc_no = d.vehiculo_bc_no and not o.anulada and (f.compromiso or f.tipo = 'ganada') limit 1) co on true
 where d.tipo = 'pedido' and d.activo
   and not exists (select 1 from public.ventas_bc_pedido_op x join public.ventas_oportunidad o on o.id = x.oportunidad_id
                    where x.empresa = d.empresa and x.numero = d.numero and not o.anulada)
   and not exists (select 1 from public.ventas_oportunidad o join public.ventas_fase f on f.id = o.fase_id
                    where o.numero = d.oportunidad_numero and not o.anulada and (f.compromiso or f.tipo = 'ganada'));
revoke all on public.ventas_bc_pedido_pendiente from anon;
grant select on public.ventas_bc_pedido_pendiente to authenticated;

-- Solo se elige un vehículo que esté a la venta (sección 25). Única excepción: el vehículo del pedido de BC que se está
-- trayendo, que por tener pedido de venta ya no sale en el stock. La marca la pone ventas_pedido_bc_traer y dura esa operación.
create or replace function public.ventas_oportunidad_vehiculo_libre()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public'
as $$
declare f record;
begin
  if new.vehiculo_bc_no is null then return new; end if;
  if tg_op = 'UPDATE' and new.vehiculo_bc_no is not distinct from old.vehiculo_bc_no then return new; end if;
  select clave, tipo into f from public.ventas_fase where id = new.fase_id;
  if f.clave = 'facturada' or f.tipo = 'ganada' then return new; end if;
  if current_setting('ventas.pedido_bc_vehiculo', true) = new.vehiculo_bc_no then return new; end if;
  if not exists (select 1 from public.ventas_vehiculo_venta v where v.no = new.vehiculo_bc_no) then
    raise exception 'El vehículo % ya no está a la venta (vendido, dado de baja o fuera de flota de HQ). Recarga la página y elige otro.',
      new.vehiculo_bc_no using errcode = 'P0001';
  end if;
  return new;
end $$;

-- Trae un pedido. p_datos:
--   oportunidad_id                      usar una oportunidad que ya existe (si ya está comprometida con ese vehículo, solo se enlaza)
--   ficha_id | cliente_no | nuevo{nombre,telefono,email}   quién es el cliente, solo si el pedido va a «Clientes varios»
--   ficha_id                            en los demás: ficha del CRM sin vincular que es ese mismo cliente de BC (se vincula)
--   responsable, canal_id, centro_id, observaciones        solo al crear
--   importe (IVA incl.), importe_senal, fecha_compromiso, prox_fecha, prox_nota
-- Todo o nada: si algo falla no se guarda nada. No escribe en BC.
create or replace function public.ventas_pedido_bc_traer(p_empresa text, p_numero text, p_datos jsonb)
 returns jsonb language plpgsql security definer set search_path to 'public'
as $$
declare
  e text := public.ventas_email(); d public.ventas_bc_documento; pr record; o public.ventas_oportunidad; fo public.ventas_fase;
  fc smallint; varios boolean; v_ficha uuid; fi public.ventas_ficha; v_no text; nom text; imp numeric; sen numeric; v_op uuid; v_num bigint;
  fcomp date; pfecha timestamptz; pnota text; nota text;
begin
  if not (coalesce((select public.mi_rol()) = 'admin', false) or coalesce(public.ventas_es_gestor(), false)) then
    raise exception 'Solo el jefe de ventas, el gerente o un administrador pueden traer un pedido de BC'; end if;
  perform pg_advisory_xact_lock(hashtext('ventas_pedido:' || p_empresa || '/' || p_numero));
  select * into d from public.ventas_bc_documento where tipo = 'pedido' and empresa = p_empresa and numero = p_numero;
  if not found or not d.activo then raise exception 'El pedido % ya no está abierto en BC (facturado o borrado). Recarga la lista.', p_numero; end if;
  select x.numero into v_num from public.ventas_bc_pedido_op k join public.ventas_oportunidad x on x.id = k.oportunidad_id
   where k.empresa = p_empresa and k.numero = p_numero and not x.anulada;
  if found then raise exception 'El pedido % ya está en la oportunidad %', p_numero, v_num; end if;
  select * into pr from public.ventas_producto p where p.no = d.vehiculo_bc_no;
  if not found then raise exception 'El vehículo % del pedido no está en la copia de vehículos de BC', coalesce(d.vehiculo_bc_no, '(sin nº)'); end if;
  nota := 'Pedido de venta ' || p_numero || ' traído de BC';

  -- ¿El pedido va a «Clientes varios»? Entonces no dice quién es el cliente
  select c.nombre into nom from public.ventas_bc_cliente_unico c where c.no = d.cliente_no;
  varios := d.cliente_no is null or coalesce(nom, '') ~* '\mvarios\M';

  if nullif(p_datos ->> 'oportunidad_id', '') is not null then
    select * into o from public.ventas_oportunidad where id = (p_datos ->> 'oportunidad_id')::uuid for update;
    if not found or o.anulada then raise exception 'La oportunidad elegida no existe o está anulada'; end if;
    select * into fo from public.ventas_fase where id = o.fase_id;
    if fo.tipo = 'perdida' then raise exception 'La oportunidad % está perdida: elige otra o crea una nueva', o.numero; end if;
    if (fo.compromiso or fo.tipo = 'ganada') and o.vehiculo_bc_no is distinct from d.vehiculo_bc_no then
      raise exception 'La oportunidad % está comprometida con otro vehículo (%)', o.numero, o.vehiculo_bc_no; end if;
    v_op := o.id; v_num := o.numero; v_ficha := o.ficha_id;
  end if;

  -- Cliente
  if not varios then
    select f.id into v_ficha from public.ventas_ficha f where f.bc_no = d.cliente_no order by f.created_at limit 1;
    if o.id is not null and o.ficha_id is not null and o.ficha_id is distinct from v_ficha then
      select * into fi from public.ventas_ficha where id = o.ficha_id;
      if fi.bc_no is not null or v_ficha is not null then
        raise exception 'El pedido es de % (BC %) y la oportunidad % es de otro cliente', coalesce(nom, 'otro cliente'), d.cliente_no, o.numero; end if;
      v_ficha := null;
    end if;
    if v_ficha is null then
      v_ficha := coalesce(o.ficha_id, nullif(p_datos ->> 'ficha_id', '')::uuid);
      if v_ficha is not null then   -- ficha que ya existía sin vincular: es este cliente de BC
        update public.ventas_ficha set bc_no = d.cliente_no, vinculado_bc_at = now(), vinculado_bc_por = coalesce(e, 'sistema') where id = v_ficha and bc_no is null;
        if not found then raise exception 'La ficha elegida ya está vinculada con otro cliente de BC'; end if;
      else
        insert into public.ventas_ficha (bc_no, vinculado_bc_at, vinculado_bc_por, created_by, updated_by)
        values (d.cliente_no, now(), coalesce(e, 'sistema'), coalesce(e, 'sistema'), coalesce(e, 'sistema')) returning id into v_ficha;
      end if;
    end if;
  elsif v_ficha is null then
    if nullif(p_datos ->> 'ficha_id', '') is not null then
      select f.id into v_ficha from public.ventas_ficha f where f.id = (p_datos ->> 'ficha_id')::uuid;
      if v_ficha is null then raise exception 'La ficha elegida no existe'; end if;
    elsif nullif(p_datos ->> 'cliente_no', '') is not null then
      v_no := p_datos ->> 'cliente_no';
      if v_no = d.cliente_no then raise exception 'Elige quién es el cliente: el pedido está a «Clientes varios»'; end if;
      if not public.ventas_cliente_bc_existe(v_no, null) then raise exception 'El cliente % no está en la copia de BC', v_no; end if;
      select f.id into v_ficha from public.ventas_ficha f where f.bc_no = v_no order by f.created_at limit 1;
      if v_ficha is null then
        insert into public.ventas_ficha (bc_no, vinculado_bc_at, vinculado_bc_por, created_by, updated_by)
        values (v_no, now(), coalesce(e, 'sistema'), coalesce(e, 'sistema'), coalesce(e, 'sistema')) returning id into v_ficha;
      end if;
    elsif nullif(trim(p_datos -> 'nuevo' ->> 'nombre'), '') is not null then
      insert into public.ventas_ficha (nombre, telefono, email, created_by, updated_by)
      values (trim(p_datos -> 'nuevo' ->> 'nombre'), nullif(trim(p_datos -> 'nuevo' ->> 'telefono'), ''), nullif(trim(p_datos -> 'nuevo' ->> 'email'), ''),
              coalesce(e, 'sistema'), coalesce(e, 'sistema')) returning id into v_ficha;
    else
      raise exception 'Indica quién es el cliente: el pedido está a «Clientes varios»';
    end if;
  end if;

  if o.id is not null and (fo.compromiso or fo.tipo = 'ganada') then
    -- Ya comprometida con ese vehículo: solo se enlaza. No cambian el precio, la señal ni la fase.
    if o.ficha_id is null then update public.ventas_oportunidad set ficha_id = v_ficha where id = o.id; end if;
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_nuevo)
    values (o.id, coalesce(e, 'sistema'), 'pedido_bc', p_numero);
  else
    imp := round(nullif(p_datos ->> 'importe', '')::numeric, 2); sen := round(nullif(p_datos ->> 'importe_senal', '')::numeric, 2);
    fcomp := nullif(p_datos ->> 'fecha_compromiso', '')::date; pfecha := nullif(p_datos ->> 'prox_fecha', '')::timestamptz; pnota := nullif(trim(p_datos ->> 'prox_nota'), '');
    if coalesce(imp, 0) <= 0 then raise exception 'Falta el precio total de la operación'; end if;
    if sen is null or sen < 0 then raise exception 'Falta el importe de la señal (0 si no hay)'; end if;
    if fcomp is null then raise exception 'Falta la fecha del compromiso'; end if;
    if pfecha is null or pnota is null then raise exception 'Indica la próxima acción: fecha y nota'; end if;
    select id into fc from public.ventas_fase where clave = 'compromiso';
    -- Si se había retirado del stock («comprometido fuera del CRM»), la retirada termina: ya tiene su oportunidad
    if exists (select 1 from public.ventas_vehiculo_retirado where vehiculo_bc_no = d.vehiculo_bc_no and recuperado_at is null) then
      update public.ventas_vehiculo_retirado set recuperado_por = coalesce(e, 'sistema'), recuperado_at = now()
       where vehiculo_bc_no = d.vehiculo_bc_no and recuperado_at is null;
      insert into public.ventas_vehiculo_historial (vehiculo_bc_no, autor_email, campo, valor_nuevo)
      values (d.vehiculo_bc_no, coalesce(e, 'sistema'), 'recuperado', nota);
    end if;
    perform set_config('ventas.pedido_bc_vehiculo', d.vehiculo_bc_no, true);
    if o.id is null then
      insert into public.ventas_oportunidad (ficha_id, canal_id, centro_origen_id, centro_responsable_id, responsable_email, fecha_entrada, fase_id,
             vehiculo_bc_no, importe_previsto, precio_vehiculo_bc_no, importe_compromiso, importe_senal, fecha_compromiso,
             fecha_proxima_accion, proxima_accion_nota, observaciones, created_by, updated_by)
      values (v_ficha, nullif(p_datos ->> 'canal_id', '')::bigint, nullif(p_datos ->> 'centro_id', '')::bigint, nullif(p_datos ->> 'centro_id', '')::bigint,
              coalesce(nullif(p_datos ->> 'responsable', ''), e), least(now(), coalesce(d.fecha, fcomp)::timestamp at time zone 'Europe/Madrid' + interval '12 hours'), fc,
              d.vehiculo_bc_no, imp, d.vehiculo_bc_no, imp, sen, fcomp, pfecha, pnota, nullif(trim(p_datos ->> 'observaciones'), ''),
              coalesce(e, 'sistema'), coalesce(e, 'sistema'))
      returning id, numero into v_op, v_num;
      insert into public.ventas_actividad (oportunidad_id, autor_email, comentario, fecha_proxima_accion, proxima_nota)
      values (v_op, coalesce(e, 'sistema'), nota, pfecha, pnota);
    else
      update public.ventas_oportunidad set ficha_id = coalesce(ficha_id, v_ficha), importe_previsto = imp, precio_vehiculo_bc_no = d.vehiculo_bc_no,
             precio_detalle = case when importe_previsto is not distinct from imp and precio_vehiculo_bc_no is not distinct from d.vehiculo_bc_no then precio_detalle end
       where id = o.id;
      insert into public.ventas_actividad (oportunidad_id, autor_email, comentario, fecha_proxima_accion, proxima_nota, fase_nueva_id, datos_fase)
      values (o.id, coalesce(e, 'sistema'), nota, pfecha, pnota, fc, jsonb_build_object('vehiculo_bc_no', d.vehiculo_bc_no,
              'importe_compromiso', imp, 'importe_senal', sen, 'fecha_compromiso', fcomp));
    end if;
    perform set_config('ventas.pedido_bc_vehiculo', '', true);
    insert into public.ventas_historial (oportunidad_id, autor_email, campo, valor_nuevo)
    values (v_op, coalesce(e, 'sistema'), 'pedido_bc', p_numero);
  end if;

  insert into public.ventas_bc_pedido_op as k (empresa, numero, oportunidad_id, vehiculo_bc_no, importe_pedido, creado_por)
  values (p_empresa, p_numero, v_op, d.vehiculo_bc_no, d.importe_con_iva, coalesce(e, 'sistema'))
  on conflict (empresa, numero) do update set oportunidad_id = excluded.oportunidad_id, vehiculo_bc_no = excluded.vehiculo_bc_no,
         importe_pedido = excluded.importe_pedido, creado_por = excluded.creado_por, creado_at = now();   -- la anterior estaba anulada
  return jsonb_build_object('id', v_op, 'numero', v_num);
end $$;

revoke all on function public.ventas_vehiculo_retirar(text, text, text), public.ventas_vehiculo_recuperar(text), public.ventas_oportunidad_retirado(),
                       public.ventas_oportunidad_vehiculo_libre(), public.ventas_pedido_bc_traer(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.ventas_vehiculo_retirar(text, text, text), public.ventas_vehiculo_recuperar(text),
                          public.ventas_pedido_bc_traer(text, text, jsonb) to authenticated;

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
