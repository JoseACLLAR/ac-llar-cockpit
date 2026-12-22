-- ======================================================================
-- CRM de ventas AC-LLAR · script SANDBOX 61 (= sección 47 de sql/ventas.sql)
-- SOLO SANDBOX, SQL Editor. 22/12/2026. Requiere los scripts anteriores (hasta 60).
-- ======================================================================
-- RAPPEL POR CUMPLIMIENTO DE OBJETIVOS (Jose 22/12/2026): además de las promociones de campaña (Alquiladores,
-- Benidays, ferias…), los fabricantes pagan un rappel por objetivos, normalmente del 1,5 % al 2 %, distinto por marca.
-- Se distingue con la columna nueva «clase» de ventas_promocion: 'campana' | 'rappel'. Las promociones que ya existen
-- quedan como 'campana'. Al fabricante se le reclama TODO lo teórico (importe_fabricante); al cliente solo se le
-- repercute la parte que se decida (importe_cliente). Todo nuestro. No borra datos. Se puede repetir.
-- ======================================================================
alter table public.ventas_promocion add column if not exists clase text not null default 'campana';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ventas_promocion_clase_check') then
    alter table public.ventas_promocion add constraint ventas_promocion_clase_check check (clase in ('campana', 'rappel'));
  end if;
end $$;
