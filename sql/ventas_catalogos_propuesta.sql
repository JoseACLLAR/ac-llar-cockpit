-- ======================================================================
-- CRM de ventas AC-LLAR · sql/ventas_catalogos_propuesta.sql
-- Valores iniciales de catálogos · SOLO SANDBOX
-- Estado: PENDIENTE DE AUDITAR (D-50). Proceden del Diccionario V2.0 §6.3-§6.5.
-- No aplicar en producción hasta que Jose confirme los valores.
-- Solo INSERT en tablas ventas_ nuevas. Ejecutar después de sql/ventas.sql.
-- ======================================================================

insert into public.ventas_catalogo (lista, nombre, orden)
select v.lista, v.nombre, v.orden
  from (values
  ('centro','Valencia',1),('centro','Castellón',2),('centro','Alicante',3),
  ('marca','Benimar',1),('marca','Roller Team',2),('marca','Mc Louis',3),('marca','Panamá',4),('marca','Otras',5),
  ('horizonte','Menos de un mes',1),('horizonte','1-3 meses',2),('horizonte','3-6 meses',3),
  ('horizonte','6-12 meses',4),('horizonte','Más de 12 meses',5),('horizonte','Sin determinar',6),
  ('canal','WhatsApp IA',1),('canal','WhatsApp directo',2),('canal','Correo',3),('canal','Correo Web',4),
  ('canal','Exposición',5),('canal','Feria',6),('canal','Teléfono',7),('canal','Facebook Ads',8),
  ('canal','Instagram',9),('canal','Otro',10),
  ('campana','Sin campaña / orgánico',1),('campana','Puertas Abiertas',2),('campana','Feria Caravaning Valencia',3),
  ('campana','Salón Internacional Caravaning Barcelona',4),('campana','Benidays',5),
  -- 09/12/2026 (Jose): sin «Indiferente» ni «Desconocido»; «Exalquiler» pasa a «Alquiler», detrás de Nuevo
  ('estado_vehiculo','Nuevo',1),('estado_vehiculo','Alquiler',2),('estado_vehiculo','Ocasión',3),
  ('estado_vehiculo','Gestión de venta',4),
  ('carroceria','Camper',1),('carroceria','Capuchina',2),('carroceria','Perfilada',3),('carroceria','Integral',4),
  ('carroceria','Urban Van',5),('carroceria','Caravana',6),
  ('distribucion','Literas',1),('distribucion','Camas gemelas',2),('distribucion','Cama central',3),
  ('distribucion','Cama transversal',4),('distribucion','Cama francesa',5),('distribucion','Cama basculante',6),
  ('distribucion','Otra',7),
  -- 09/12/2026 (Jose): la lista «resultado_contacto» desaparece (sustituida por la valoración del contacto)
  ('motivo_perdida','Precio',1),('motivo_perdida','Financiación',2),('motivo_perdida','Competencia',3),
  ('motivo_perdida','No responde',4),('motivo_perdida','Sin disponibilidad',5),('motivo_perdida','Otro',6),
  -- 11/12/2026 (Jose): base o chasis (primera palabra del campo «Chasis» de BC). Valores propuestos, por auditar.
  ('base','Fiat',1),('base','Ford',2),('base','Citroën',3),('base','Peugeot',4),('base','Mercedes-Benz',5),
  ('base','Renault',6),('base','Volkswagen',7),('base','Iveco',8)
  ) as v(lista, nombre, orden);

-- Modelos por marca (asociaciones sin auditar salvo Sport 325 → Benimar)
insert into public.ventas_modelo (marca_id, nombre, orden)
select c.id, v.nombre, v.orden
  from (values
  ('Benimar','Tessoro 440 UP',1),('Benimar','Tessoro 440 ES',2),('Benimar','Tessoro 444',3),('Benimar','Tessoro 463',4),
  ('Benimar','Tessoro 463 Up',5),('Benimar','Tessoro 468',6),('Benimar','Tessoro 481',7),('Benimar','Benivan 120 Up',8),
  ('Benimar','Benivan 144 UP',9),('Benimar','Mileo 263',10),('Benimar','Sport 325',11),('Benimar','Otros',99),
  ('Roller Team','Kr 235',1),('Roller Team','Kr 267',2),('Roller Team','Kr 279 M',3),('Roller Team','KR 288TL SE',4),
  ('Roller Team','Kr 295 TL',5),('Roller Team','Kr 298 TL',6),('Roller Team','Sport 340 Up',7),('Roller Team','Sport 344',8),
  ('Roller Team','Livingstone 2 Adv',9),('Roller Team','Otros',99),
  ('Mc Louis','Mc4 373',1),('Mc Louis','Otros',99),
  ('Panamá','P10+ LIMITED',1),('Panamá','P50 +',2),('Panamá','Otros',99),
  ('Otras','Peugeot boxer 335 (provisional)',1),('Otras','Otros',99)
  ) as v(marca, nombre, orden)
  join public.ventas_catalogo c on c.lista = 'marca' and c.nombre = v.marca;

-- Acciones comerciales (D-47). «Esperar decisión» y «Reactivar más adelante» no valen como actividad.
-- 09/12/2026 (Jose): añadida «Dar por perdida»; fuera «Preparar oferta», «Concertar prueba», «Realizar prueba», «Seguimiento oferta» y «Concertar visita»
-- (ya existe «Realizar visita»); «Seguimiento de pedido» pasa a «Realizar pedido». Orden según el proceso de venta.
-- Acciones de cierre (Jose 09/12/2026): «Facturada» pasa la oportunidad a Ganada (8) y «Dar por perdida» a Perdida (9).
insert into public.ventas_accion (nombre, orden, permitir_actividad, permitir_proxima_accion, fase_destino_id) values
  ('Llamar',1,true,true,null),('WhatsApp',2,true,true,null),('Correo electrónico',3,true,true,null),
  ('Enviar información',4,true,true,null),('Realizar visita',5,true,true,null),('Valorar vehículo usado',6,true,true,null),
  ('Consultar financiación',7,true,true,null),('Enviar oferta',8,true,true,null),
  ('Esperar decisión',9,false,true,null),('Realizar pedido',10,true,true,null),('Facturada',11,true,true,8),
  ('Reactivar más adelante',12,false,true,null),('Dar por perdida',13,true,true,9),('Otros',14,true,true,null);
