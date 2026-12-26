-- ======================================================================
-- CRM de ventas AC-LLAR · DESHACER LA ENTRADA de sql/ventas.sql
-- ======================================================================
-- *** BORRA EL CRM ENTERO Y TODOS SUS DATOS (oportunidades, fichas, ofertas, historial). NO SE PUEDE DESHACER. ***
--
-- Antes de llegar aquí, casi siempre basta con esconder el CRM: quitar de index.html la línea de ventas-crm.js y la pestaña
-- de motor.js. Las tablas ventas_ no las usa nadie más y no molestan a Alquiler ni a Taller.
--
-- Si de verdad hay que quitarlo:
--   1. Copia de seguridad de la base (o esperar a la diaria) y exportar las tablas ventas_ si ya hay datos de trabajo.
--   2. Cambiar 'NO' por 'SI' en la línea marcada y ejecutar el archivo entero.
--   3. A mano, fuera de este archivo: borrar las Edge Functions ventas-*, sus secretos VENTAS_* y los secretos ventas_sync_*
--      del Vault.
--
-- Qué toca: solo objetos creados por ventas.sql, uno a uno por su nombre, y las tareas programadas ventas-*. No toca perfiles,
-- mi_rol(), bc_*, crm_* ni nada del cockpit. No usa CASCADE: si algo de fuera dependiera de una tabla ventas_, da error y no
-- se borra nada (va todo en una transacción).
-- Generado a partir de ventas.sql y probado cargándolo en una base vacía: después queda igual que antes de la entrada.
-- Si ventas.sql cambia, hay que volver a generarlo.
-- ======================================================================
begin;

do $$
declare confirmo text := 'NO';   -- <<< cambiar a 'SI' para borrar el CRM
begin
  if confirmo <> 'SI' then raise exception 'No se ha borrado nada: falta confirmar (lee la cabecera del archivo)'; end if;
end $$;

-- Tareas programadas del CRM (nombre exacto; las de otras apps no se tocan)
do $$
declare r record;
begin
  if to_regclass('cron.job') is null then return; end if;
  for r in execute $q$ select jobid from cron.job where jobname in ('ventas-bc-sync-diario', 'ventas-bc-clientes-diario', 'ventas-hq-sync-diario', 'ventas-entrada-correo-5min') $q$ loop
    execute format('select cron.unschedule(%s::bigint)', r.jobid);
  end loop;
end $$;

-- Vistas (17)
drop view if exists
  public.ventas_bc_cliente_unico,
  public.ventas_bc_pedido_pendiente,
  public.ventas_comision_reparto,
  public.ventas_oportunidad_reparto,
  public.ventas_oportunidad_resumen,
  public.ventas_producto,
  public.ventas_stock_grado,
  public.ventas_stock_prioridad,
  public.ventas_vehiculo_compra_origen,
  public.ventas_vehiculo_datos,
  public.ventas_vehiculo_manual_coincide,
  public.ventas_vehiculo_rebu,
  public.ventas_vehiculo_revisar,
  public.ventas_vehiculo_uso,
  public.ventas_vehiculo_vencimiento,
  public.ventas_vehiculo_vendido,
  public.ventas_vehiculo_venta;

-- Tablas (49), con sus policies, triggers, índices y secuencias
drop table if exists
  public.ventas_accion,
  public.ventas_actividad,
  public.ventas_bc_cliente,
  public.ventas_bc_documento,
  public.ventas_bc_envio,
  public.ventas_bc_factura,
  public.ventas_bc_factura_compra,
  public.ventas_bc_pedido_compra,
  public.ventas_bc_pedido_op,
  public.ventas_bc_producto,
  public.ventas_catalogo,
  public.ventas_cetelem_archivo,
  public.ventas_cetelem_movimiento,
  public.ventas_comision,
  public.ventas_comision_coef,
  public.ventas_comision_especial,
  public.ventas_comision_ocasion_tramo,
  public.ventas_comision_tramo,
  public.ventas_empresa_doc,
  public.ventas_entrada,
  public.ventas_fase,
  public.ventas_ficha,
  public.ventas_gestor,
  public.ventas_historial,
  public.ventas_hq_vehiculo,
  public.ventas_iedmt_ccaa,
  public.ventas_modelo,
  public.ventas_objetivo,
  public.ventas_objetivo_historial,
  public.ventas_oferta,
  public.ventas_oferta_conf,
  public.ventas_oferta_conf_linea,
  public.ventas_oportunidad,
  public.ventas_oportunidad_catalogo,
  public.ventas_oportunidad_modelo,
  public.ventas_oportunidad_promocion,
  public.ventas_oportunidad_responsable,
  public.ventas_oportunidad_vehiculo,
  public.ventas_parametro,
  public.ventas_parametro_historial,
  public.ventas_promocion,
  public.ventas_recibo,
  public.ventas_sync_estado,
  public.ventas_vehiculo,
  public.ventas_vehiculo_historial,
  public.ventas_vehiculo_iva,
  public.ventas_vehiculo_manual,
  public.ventas_vehiculo_prorroga,
  public.ventas_vehiculo_retirado;

-- Funciones (125)
drop function if exists
  public.ventas_actividad_antes(),
  public.ventas_actividad_despues(),
  public.ventas_alq_calculo(p_v jsonb, p_par jsonb, p_mes date, p_tipo text, p_precio numeric, p_transmision date),
  public.ventas_alq_trans_op(p_op uuid, p_vehiculo text),
  public.ventas_alq_vehiculo(p_no text),
  public.ventas_bc_sync_clientes(p_empresa text, p_filas jsonb, p_ahora timestamp with time zone),
  public.ventas_bc_sync_clientes_cierre(p_empresas text[], p_ahora timestamp with time zone, p_detalle jsonb),
  public.ventas_bc_sync_compras(p_filas jsonb),
  public.ventas_bc_sync_documentos(p_filas jsonb),
  public.ventas_bc_sync_liquidaciones(p_filas jsonb),
  public.ventas_bc_sync_pedidos_compra(p_filas jsonb),
  public.ventas_bc_sync_productos(p_filas jsonb),
  public.ventas_bc_sync_regimen(p_filas jsonb),
  public.ventas_bc_sync_ventas(p_filas jsonb),
  public.ventas_cambiar_vehiculo(p_oportunidad uuid, p_vehiculo text, p_motivo text),
  public.ventas_catalogo_es(p_id bigint, p_lista text),
  public.ventas_cetelem_cargar(p_movimientos jsonb, p_guardar boolean),
  public.ventas_clave(p text),
  public.ventas_cliente_bc_existe(p_no text, p_empresa text),
  public.ventas_comision_alq_abc(p_par jsonb, p_tipo text, p_mes integer, p_neto_r numeric, p_neto_o numeric),
  public.ventas_comision_alq_calc(p_op uuid, p_precio numeric, p_vehiculo text),
  public.ventas_comision_calc(p_op uuid, p_precio numeric, p_vehiculo text),
  public.ventas_comision_comparar(p_desde date, p_hasta date),
  public.ventas_comision_interna(p_op uuid, p_precio numeric),
  public.ventas_comision_mes(p_par jsonb, p_calc jsonb),
  public.ventas_comision_modalidad(p_tipo text, p_factura_compra date),
  public.ventas_comision_previa(p_op uuid, p_estado jsonb),
  public.ventas_comision_recalcular(p_op uuid),
  public.ventas_comision_simular(p_op uuid, p_precio_sin_iva numeric),
  public.ventas_comision_simular(p_op uuid, p_precio_sin_iva numeric, p_vehiculo text),
  public.ventas_comision_venta_calc(p_op uuid, p_precio numeric, p_vehiculo text),
  public.ventas_comision_venta_formula(p_par jsonb, p_modalidad text, p_precio numeric, p_coste numeric, p_intereses numeric, p_dias integer, p_objetivo numeric, p_especial jsonb, p_liquidacion numeric, p_gastos numeric),
  public.ventas_comisiones_visibles(),
  public.ventas_cuadro_alquiler(p_no text),
  public.ventas_cuadro_alquiler_op(p_no text, p_op uuid),
  public.ventas_distribucion_clave(p text),
  public.ventas_email(),
  public.ventas_entrada_anadir(p_ids uuid[], p_op uuid),
  public.ventas_entrada_coger(p_ids uuid[]),
  public.ventas_entrada_descartar(p_ids uuid[], p_motivo text),
  public.ventas_entrada_enlazar(p_ids uuid[], p_op uuid),
  public.ventas_entrada_recuperar(p_id uuid),
  public.ventas_entrada_soltar(p_ids uuid[]),
  public.ventas_entradas_cargar(p_filas jsonb),
  public.ventas_entradas_cargar(p_filas jsonb, p_origen text),
  public.ventas_es_corresponsable(p_oportunidad uuid),
  public.ventas_es_gestor(),
  public.ventas_es_rebu(p_no text),
  public.ventas_factura_importe_vehiculo(p_factura text),
  public.ventas_fase_vendida(p_fase smallint),
  public.ventas_fija_objetivos(),
  public.ventas_hijo_vendida(),
  public.ventas_historial_juntar(),
  public.ventas_hq_sync_flota(p_filas jsonb),
  public.ventas_interes_traza(),
  public.ventas_interes_valida(),
  public.ventas_iva_desglose(p_no text, p_precio_con_iva numeric),
  public.ventas_meses_entre(p_desde date, p_hasta date),
  public.ventas_meses_naturales(p_desde date, p_hasta date),
  public.ventas_modelo_de(p_marca text, p_modelo text),
  public.ventas_modelo_fusionar(p_de bigint, p_en bigint),
  public.ventas_modelos_desde_bc(),
  public.ventas_norm(p text),
  public.ventas_nuevo_coste_futuro(p_u jsonb, p_par jsonb, p_t0 date, p_t1 date),
  public.ventas_nuevo_datos(p_no text),
  public.ventas_nuevo_datos_lote(p_nos text[]),
  public.ventas_nuevo_prioridad(),
  public.ventas_nuevo_simular(p_no text, p_precio numeric, p_fecha date),
  public.ventas_nuevo_simular_nucleo(u jsonb, p_precio numeric, p_fecha date, par jsonb, p_cands jsonb[]),
  public.ventas_objetivo_traza(),
  public.ventas_objetivos_guardar(p_filas jsonb),
  public.ventas_oferta_borrador_accesorios(p_conf uuid, p_lineas jsonb),
  public.ventas_oferta_borrador_guardar(p_op uuid, p_conf uuid, p_vehiculo text, p_precio_con_iva numeric, p_horas numeric, p_coste_hora numeric, p_notas text),
  public.ventas_oferta_borrador_textos(p_conf uuid, p_lineas jsonb),
  public.ventas_oferta_calculo_guardar(p_op uuid, p_conf uuid, p_vehiculo text, p_precio_con_iva numeric, p_horas numeric, p_coste_hora numeric, p_tarifa_hora numeric, p_cobra_mo boolean, p_notas text),
  public.ventas_oferta_conf_traza(),
  public.ventas_oferta_valida(),
  public.ventas_oferta_vehiculo(p_op uuid, p_vehiculo text, p_precio_con_iva numeric, p_horas numeric, p_coste_hora numeric),
  public.ventas_op_ajustes(p_op uuid, p_vehiculo text),
  public.ventas_op_promo_antes(),
  public.ventas_op_tipo_calculo(p_tipo text, p_confirmada boolean),
  public.ventas_op_vehiculo_antes(),
  public.ventas_op_vehiculo_despues(),
  public.ventas_oportunidad_aa_vendida(),
  public.ventas_oportunidad_cliente_reglas(),
  public.ventas_oportunidad_codigo(),
  public.ventas_oportunidad_de_referencia(p_ref text, p_fecha date),
  public.ventas_oportunidad_factura_unica(),
  public.ventas_oportunidad_gestion_traza(),
  public.ventas_oportunidad_precio_despues(),
  public.ventas_oportunidad_precio_reglas(),
  public.ventas_oportunidad_reglas(),
  public.ventas_oportunidad_resp_valida(),
  public.ventas_oportunidad_responsable_reglas(),
  public.ventas_oportunidad_retirado(),
  public.ventas_oportunidad_traza(),
  public.ventas_oportunidad_vehiculo_libre(),
  public.ventas_oportunidad_zf_importe_factura(),
  public.ventas_param(),
  public.ventas_parametro_traza(),
  public.ventas_parametro_traza2(),
  public.ventas_pedido_bc_traer(p_empresa text, p_numero text, p_datos jsonb),
  public.ventas_precio_a_oferta(p_conf uuid),
  public.ventas_precio_alquiler_usar(p_op uuid, p_vehiculo text, p_detalle jsonb, p_tipo_comprador text),
  public.ventas_precio_calculo_cerrar(p_conf uuid, p_dto_eur numeric, p_dto_pct numeric),
  public.ventas_precio_calculo_guardar(p_op uuid, p_conf uuid, p_vehiculo text, p_horas numeric, p_coste_hora numeric, p_tarifa_hora numeric, p_cobra_mo boolean, p_notas text),
  public.ventas_precio_lista_alquiler(p_nos text[]),
  public.ventas_precio_sin_iva(p_no text, p_precio_con_iva numeric),
  public.ventas_puede_cambiar_vendida(),
  public.ventas_puede_editar(p_oportunidad uuid),
  public.ventas_quitar_eleccion(p_oportunidad uuid, p_estado text),
  public.ventas_recibo_anular(p_recibo uuid, p_motivo text),
  public.ventas_recibo_emitir(p_op uuid, p_oferta uuid, p_importe numeric, p_fecha date, p_forma_pago text, p_notas text, p_datos jsonb),
  public.ventas_responsables(),
  public.ventas_sello(),
  public.ventas_sync_error(p_clave text, p_error text),
  public.ventas_vehiculo_al_interes(),
  public.ventas_vehiculo_antes(),
  public.ventas_vehiculo_asegurar(p_no text),
  public.ventas_vehiculo_manual_antes(),
  public.ventas_vehiculo_manual_traza(),
  public.ventas_vehiculo_pasar_a_bc(p_manual text, p_bc text),
  public.ventas_vehiculo_recuperar(p_no text),
  public.ventas_vehiculo_retirar(p_no text, p_motivo text, p_nota text),
  public.ventas_vehiculo_traza();

-- Secuencias sueltas
drop sequence if exists
  public.ventas_vehiculo_manual_seq;

commit;
