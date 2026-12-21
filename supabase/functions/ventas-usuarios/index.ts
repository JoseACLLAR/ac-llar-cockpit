// ======================================================================
// CRM de ventas AC-LLAR · Edge Function ventas-usuarios (cuentas de acceso)
//
// Jose 21/12/2026: ver, dar de alta y editar los usuarios desde el CRM (bloque «Usuarios del CRM» en Dirección).
// Solo la puede usar un ADMINISTRADOR (mi_rol() = 'admin'); se comprueba con la sesión de quien llama.
// Acciones (cuerpo JSON):
//   {"accion":"listar"}                                       cuentas de Auth: correo, alta, último acceso, desactivada
//   {"accion":"crear","email","password","rol","nombre"}      crea la cuenta ya confirmada y su fila en perfiles
//   {"accion":"password","id","password"}                     pone una contraseña nueva (mín. 8 caracteres)
//   {"accion":"desactivar","id"} / {"accion":"activar","id"}  bloquea o desbloquea la entrada (no borra nada)
// No borra cuentas. No toca a quien llama (no puede desactivarse ni cambiarse la contraseña a sí mismo aquí).
// SUPABASE_URL, SUPABASE_ANON_KEY y SUPABASE_SERVICE_ROLE_KEY los pone Supabase solo: ningún secreto en el código.
// ======================================================================

import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const ROLES = ["admin", "comercial", "taller", "alquiler"];
const env = (k: string) => { const v = Deno.env.get(k); if (!v) throw new Error(`Falta ${k}`); return v; };
const resp = (b: unknown, status = 200) => Response.json(b, { status, headers: CORS });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const usuario = createClient(env("SUPABASE_URL"), env("SUPABASE_ANON_KEY"),
      { auth: { persistSession: false }, global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } } });
    const { data: yo } = await usuario.auth.getUser();
    const { data: rol, error: e1 } = await usuario.rpc("mi_rol");
    if (!yo?.user || e1 || rol !== "admin") return resp({ ok: false, error: "Solo un administrador puede gestionar cuentas" }, 403);
    const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
    const c = await req.json().catch(() => ({}));
    const accion = String(c?.accion || "");

    if (accion === "listar") {
      const todos: unknown[] = [];
      for (let page = 1; page <= 20; page++) {
        const { data, error } = await sb.auth.admin.listUsers({ page, perPage: 200 });
        if (error) throw error;
        for (const u of data.users) todos.push({
          id: u.id, email: (u.email || "").toLowerCase(), creada: u.created_at, ultimo_login: u.last_sign_in_at ?? null,
          confirmada: !!u.email_confirmed_at, desactivada: !!(u.banned_until && new Date(u.banned_until) > new Date()),
        });
        if (data.users.length < 200) break;
      }
      return resp({ ok: true, cuentas: todos });
    }

    if (accion === "crear") {
      const email = String(c.email || "").trim().toLowerCase();
      const password = String(c.password || "");
      const r = String(c.rol || "comercial");
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return resp({ ok: false, error: "Correo no válido" }, 400);
      if (password.length < 8) return resp({ ok: false, error: "La contraseña necesita al menos 8 caracteres" }, 400);
      if (!ROLES.includes(r)) return resp({ ok: false, error: "Rol no válido" }, 400);
      const { data, error } = await sb.auth.admin.createUser({ email, password, email_confirm: true });
      if (error) throw error;
      const nombre = String(c.nombre || "").trim() || null;
      const { error: e2 } = await sb.from("perfiles").upsert({ email, rol: r, ...(nombre ? { nombre } : {}) }, { onConflict: "email" });
      if (e2) throw e2;
      return resp({ ok: true, id: data.user?.id });
    }

    const id = String(c.id || "");
    if (!/^[0-9a-f-]{36}$/i.test(id)) return resp({ ok: false, error: "Falta la cuenta" }, 400);
    if (id === yo.user.id) return resp({ ok: false, error: "Tu propia cuenta no se cambia desde aquí" }, 400);

    if (accion === "password") {
      const password = String(c.password || "");
      if (password.length < 8) return resp({ ok: false, error: "La contraseña necesita al menos 8 caracteres" }, 400);
      const { error } = await sb.auth.admin.updateUserById(id, { password });
      if (error) throw error;
      return resp({ ok: true });
    }
    if (accion === "desactivar" || accion === "activar") {
      const { error } = await sb.auth.admin.updateUserById(id, { ban_duration: accion === "desactivar" ? "876000h" : "none" });
      if (error) throw error;
      return resp({ ok: true });
    }
    return resp({ ok: false, error: "Acción no válida" }, 400);
  } catch (e) {
    return resp({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
  }
});
