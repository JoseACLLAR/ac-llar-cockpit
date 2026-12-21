# CLAUDE.md — CRM de ventas AC-LLAR (rama `crm-ventas`)

Este fork (`JoseACLLAR/ac-llar-cockpit`, copia de `AC-LLAR/ac-llar-cockpit`) se usa **solo** para construir el CRM de ventas como módulo nuevo del cockpit. El cockpit está en uso diario por Alquiler, Taller y comerciales: cualquier fallo en producción se nota al momento en toda la empresa.

Fuente de las normas: PDF «CRM de ventas — Accesos, estructura y normas» (Enrique Rita, 06/12/2026) y `estructura_bd_cockpit.sql`. Si algo no está en esas fuentes, **no lo inventes: pregunta**.

## Reglas de oro (no negociables)

1. **Nunca contra producción.** Todo se prueba en el sandbox Supabase propio («AC-LLAR Sandbox CRM») y en esta rama `crm-ventas`.
2. **Nunca push, merge ni force-push a `main`**, ni PR al repo de la empresa. Cada push a `main` se publica al instante con GitHub Pages.
3. **No modificar, renombrar ni borrar nada existente**: tablas, columnas, funciones, policies, triggers, buckets, Edge Functions ni archivos. Solo se añade lo nuevo con prefijo `ventas_` / `ventas-*`.
4. **No escribir en HQ Rentals ni en tablas `bc_*`. En Business Central solo se escribe por la Edge Function propia `ventas-bc-escribe`** (Jose, 21/12/2026): ofertas, pedidos y alta o modificación de clientes; nunca facturas ni nada contable. Con una app de Entra solo para escribir, distinta de la de lectura; primero y hasta su OK, contra un entorno sandbox de BC; cada envío queda registrado. Clientes: enlazar con `bc_clientes` / `crm_clientes` por su identificador; no duplicar clientes.
5. **Ningún secreto en el código** (el repo es público): ni `service_role`, contraseñas, tokens de BC/HQ, secreto de Entra ni `.env`. Un secreto subido queda en el historial aunque se borre.
6. **Datos de prueba siempre inventados.** Nunca datos reales de clientes (RGPD), ni en el sandbox ni en prompts.

## Base de datos (SQL)

- Solo `CREATE` de objetos nuevos. Prohibido: `DROP`, `ALTER`/`RENAME`/`TRUNCATE` de tablas existentes, `DELETE` o `UPDATE` de datos ajenos.
- No añadir columnas obligatorias, triggers ni índices únicos a tablas existentes.
- Tablas nuevas con prefijo `ventas_` (el prefijo `crm_` ya es del CRM de taller).
- Todas con RLS activado y policies del tipo `(select public.mi_rol()) in (...)`. **Nunca** `using (true)` ni rol `anon`.
- No modificar `perfiles` ni `mi_rol()`. Añadir el rol `ventas` exige un **script probado en el sandbox** que cambie la restricción de roles de `perfiles` (hoy: admin, taller, comercial, alquiler) y revise `mi_rol()` en el mismo script. No darlo por hecho.
- No escribir directamente en tablas del taller (`crm_*`, `garantias`, `montajes`, `citas`…): tienen triggers que disparan cambios en cadena.
- No tocar `cockpit_kv` / `cockpit_items`, Auth, buckets existentes, pg_cron ni extensiones. No añadir tablas grandes al tiempo real ni lanzar consultas masivas.
- No llamar a `bc-oferta`, `bc-oferta-cliente` ni `crm-alta-bc` (escriben en BC real). No modificar ni redesplegar Edge Functions existentes.
- Guardar el SQL del CRM en `sql/ventas.sql` (archivo nuevo), listo para revisar y aplicar tal cual.

## Frontend

- Web estática sin build: React 18 por CDN, un `.js` por módulo. **Sin JSX, npm, Vite, TypeScript ni build**: usar `React.createElement`.
- Código nuevo solo en `ventas-crm.js` (y `ventas-*.js` si crece).
- El módulo expone su componente en `window.AcllarVentas` (igual que `taller-crm.js` expone `window.AcllarCRM`). Recibe `{ T, F }` (tema y tipografías) del cockpit.
- Usar el cliente Supabase que crea `nube.js`: `window.acllarCloud.sb`. No crear otro cliente.
- Claves de `localStorage` con prefijo `acllar_ventas_`.

## Archivos existentes que NO se tocan

`index.html`, `nube.js`, `motor.js`, `taller-*.js`, la carpeta `revision/` (incluido `sw.js`), imágenes/iconos, `.nojekyll`, `README.md`. No crear `.github/workflows` ni cambiar la configuración de Pages. No cambiar las versiones de React, supabase-js o XLSX. No reformatear ni «limpiar» código ajeno.

Excepción solo para pruebas locales en esta rama: apuntar la URL y la clave pública de Supabase al sandbox. Ese cambio **no** se incluye en lo que se pida publicar.

## Integración final (la hace el responsable, no el agente)

1. Repaso de la rama: solo archivos nuevos `ventas-*` y `sql/ventas.sql`.
2. Aplicar `sql/ventas.sql` en producción y el rol nuevo si hace falta.
3. Añadir `<script src="ventas-crm.js?v=1">` en `index.html` (y subir `?v=N` en cada cambio de un `.js`).
4. Añadir la pestaña en `motor.js` y decidir qué roles la ven.
5. Publicar en `main` y probar con cada rol.

## Checklist antes de pedir publicar

- [ ] Todo en `crm-ventas`, nada en `main`.
- [ ] Solo archivos nuevos (`ventas-*.js`, `sql/ventas.sql`); ningún archivo existente modificado.
- [ ] Sin URL/clave del sandbox en lo que se publica.
- [ ] Sin contraseñas, tokens ni `service_role` en archivos ni en el historial.
- [ ] Tablas `ventas_*` con RLS y policies con `mi_rol()`.
- [ ] SQL solo crea objetos nuevos.
- [ ] No escribe en HQ ni `bc_*`; en BC solo vía `ventas-bc-escribe` (ofertas, pedidos, clientes), probado en el sandbox de BC.
- [ ] Probado en el sandbox con al menos dos roles.
- [ ] No depende de nada que solo exista en el sandbox.

## Forma de trabajar del agente

- Responder en español, técnico y directo. Jose tiene nivel de desarrollo limitado: instrucciones paso a paso, indicando dónde se ejecuta cada cosa (sandbox, rama, archivo).
- Antes de proponer código o SQL, comprobar estas reglas y avisar si toca algo existente o es arriesgado.
- No cambiar alcance, fases, catálogos ni permisos sin aprobación de Jose; marcar lo no cerrado como «pendiente de decisión».
- Si una propuesta toca algo que ya existe: parar y valorar el impacto antes.
