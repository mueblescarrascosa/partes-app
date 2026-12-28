import { api } from "./api.js";
import {
  $, $$, esc, ESTADOS, estadoInfo, idxEstado, colorAseg, linkLlamar, linkWhatsApp, linkMapa,
  fFecha, fFechaHora, fEuros, hace, toLocalInput, blobABase64, comprimirImagen, panelFirma, toast,
  importeLinea, totalesLineas, buscarEnTarifa, codigoAdicional, chipDias, recortarImagen, linkCalendario, diasParte, zonaDe, girarImagen,
} from "./util.js";
// pdf.js se carga solo cuando hace falta (si falla, no impide arrancar la app)
const cargarPDF = () => import("./pdf.js");

const CFG = window.APP_CONFIG;
const DEST = {
  get nombre() { return CFG.DESTINO_INFORMES?.nombre || "tramitador"; },
  get telefono() { return CFG.DESTINO_INFORMES?.telefono || ""; },
};
// "Conexión": el seguro no encarga el trabajo; el cliente pide presupuesto particular
// (se le manda a él, con IVA, y lo paga él: no entra en la relación de MULTIBETT)
const esConexion = (p) => p?.tipo === "conexion";
const ivaDe = (p) => (esConexion(p) ? Number(CFG.IVA_FACTURA ?? 21) : Number(CFG.IVA || 0));
const destinoDe = (p) => esConexion(p)
  ? { nombre: "el cliente", tel: p.telefono || "" }
  : { nombre: DEST.telefono ? DEST.nombre : "el tramitador", tel: DEST.telefono || p.tramitador_telefono || "" };
const aQuien = (q) => (q.startsWith("el ") ? "al " + q.slice(3) : "a " + q);
let ajustesCargados = false;
async function cargarAjustes() {
  try {
    const a = await api.leerAjustes();
    if (a.EMPRESA) CFG.EMPRESA = { ...CFG.EMPRESA, ...a.EMPRESA };
    if (a.DESTINO_INFORMES) CFG.DESTINO_INFORMES = { ...CFG.DESTINO_INFORMES, ...a.DESTINO_INFORMES };
    if (Array.isArray(a.ASEGURADORAS) && a.ASEGURADORAS.length) CFG.ASEGURADORAS = a.ASEGURADORAS;
    if (a.MENSAJE_CLIENTE) CFG.MENSAJE_CLIENTE = a.MENSAJE_CLIENTE;
    if (a.IVA != null && a.IVA !== "") CFG.IVA = Number(a.IVA);
    if (a.WHATSAPP_APP) CFG.WHATSAPP_APP = a.WHATSAPP_APP;
    if (Array.isArray(a.ZONAS)) CFG.ZONAS = a.ZONAS;
    if (a.PRECIOS_IA && typeof a.PRECIOS_IA === "object") CFG.PRECIOS_IA = a.PRECIOS_IA;
    if (a.DIAS_COBRO) CFG.DIAS_COBRO = Number(a.DIAS_COBRO);
    if (a.IVA_FACTURA != null && a.IVA_FACTURA !== "") CFG.IVA_FACTURA = Number(a.IVA_FACTURA);
    if (a.ULTIMA_COPIA) CFG.ULTIMA_COPIA = a.ULTIMA_COPIA;
    if (a.ULTIMA_COPIA_ARCHIVOS) CFG.ULTIMA_COPIA_ARCHIVOS = a.ULTIMA_COPIA_ARCHIVOS;
    ajustesCargados = true;
  } catch { /* se usan los valores de config.js */ }
}
const app = $("#app");
const S = {
  yo: null, miembros: [], partes: [],
  filtro: sessionGet("filtro") ?? "activos", busqueda: "", vista: sessionGet("vista") === "compacta" ? "compacta" : "tarjetas",
  orden: sessionGet("orden") ?? "recientes", filtroAseg: sessionGet("filtroAseg") ?? "", filtroZona: sessionGet("filtroZona") ?? "", fx: (() => { try { const fx = JSON.parse(sessionGet("fx") || "{}"); delete fx.dias; delete fx.entrada; delete fx.cita; return fx; } catch { return {}; } })(),   // al abrir, sin filtros de tiempo
  borrador: null, // parte nuevo pendiente de guardar {datos, archivo, mime}
  scroll: {},      // posición de cada vista al salir de ella, para volver al mismo sitio
  volverA: "/",    // a dónde lleva "volver" desde la ficha (lista, facturación, agenda…)
  navIds: [],      // orden de la lista de la que se abrió la ficha (para "‹ Anterior · Siguiente ›")
};

// Usuarios de solo lectura (miembros.solo_lectura, nunca un admin): ven los partes sin importes (lo bloquea Supabase:
// leen de las vistas partes_lector y eventos_lector) y solo pueden añadir notas, fotos y bocetos y borrar los suyos.
// En el modo demo se simula desde el menú de usuario.
const esLector = () => api.modo !== "supabase" ? sessionGet("demoLector") === "1" : !!(S.yo?.solo_lectura && !S.yo?.es_admin);
// Repartir partes entre técnicos ("Asignado"): oculto mientras todo lo lleva una sola persona.
// El dato se sigue guardando (al crear un parte se asigna a quien lo crea); con true vuelve a verse y a filtrarse.
const USAR_ASIGNADO = false;
const RUTAS_ESCRITURA = ["nuevo", "editar", "lineas", "lote", "revision", "papelera"];
// Usuarios sin permiso de precios: la app no les muestra importes (solo se oculta en pantalla; a los lectores, además, Supabase no se los da).
const verPrecios = () => !esLector() && (api.modo !== "supabase" ? sessionGet("demoSinPrecios") !== "1" : (S.yo?.es_admin || S.yo?.ver_precios !== false));
// Mismos permisos que las reglas de Supabase: el historial solo lo edita un admin; fotos y bocetos, su autor o un admin
const esAdmin = () => !esLector() && (api.modo !== "supabase" || !!S.yo?.es_admin);
const puedeBorrarFoto = (f) => esAdmin() || f.creado_por === S.yo?.user_id;
// Cambiar antes/después/otra: como modificar la foto en Supabase (su autor o un admin, nunca un lector); el parte firmado no
const puedeCambiarTipo = (f) => !esLector() && f.tipo !== "firmado" && puedeBorrarFoto(f);
function sessionGet(k) { try { return localStorage.getItem("pa_" + k); } catch { return null; } }
function sessionSet(k, v) { try { localStorage.setItem("pa_" + k, v); } catch { /* nada */ } }

// ------------------------------------------------------------------ Iconos
const I = {
  home: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h5v-6h4v6h5V9.5"/></svg>',
  cal: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
  bell: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>',
  phone: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.5 2.1L8 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7a2 2 0 0 1 1.7 2z"/></svg>',
  wa: '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2c0 1.3.9 2.5 1 2.7.1.2 1.8 2.8 4.4 3.9 1.6.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3z"/></svg>',
  map: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 10c0 7-9 13-9 13S3 17 3 10a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  plus: '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  cam: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>',
  file: '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>',
  edit: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/></svg>',
  more: '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>',
  search: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 4v6h-6M1 20v-6h6"/><path d="M3.5 9a9 9 0 0 1 14.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0 0 20.5 15"/></svg>',
  user: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg>',
  pdf: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M9 15h6M9 11h2"/></svg>',
  x: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6L6 18M6 6l12 12"/></svg>',
};

// ------------------------------------------------------------------ Sheet (panel inferior)
// Las ventanas (hojas) ocupan una entrada del historial: el botón "atrás" del móvil cierra la ventana
// en lugar de salir de la pantalla (y perder lo que hubiera detrás).
let sheetEnHistorial = false;
const quitarSheets = () => $$(".sheet-fondo").forEach((f) => f.remove());
function abrirSheet(html) {
  quitarSheets();
  const fondo = document.createElement("div");
  fondo.className = "sheet-fondo";
  fondo.innerHTML = `<div class="sheet" role="dialog"><div class="sheet-asa"></div>${html}</div>`;
  fondo.addEventListener("click", (e) => { if (e.target === fondo) cerrarSheetUsuario(); });
  document.body.appendChild(fondo);
  requestAnimationFrame(() => fondo.classList.add("abierto"));
  $$("[data-cerrar]", fondo).forEach((b) => b.addEventListener("click", cerrarSheetUsuario));
  if (!sheetEnHistorial) {
    if (!history.state?.sheet) history.pushState({ sheet: 1 }, "");
    sheetEnHistorial = true;
  }
  return $(".sheet", fondo);
}
// Cierre desde el código (p. ej. antes de navegar): quita la ventana y, si no se navega a otro sitio, retira su entrada del historial
function cerrarSheet() {
  quitarSheets();
  if (!sheetEnHistorial) return;
  sheetEnHistorial = false;
  const hash = location.hash;
  setTimeout(() => { if (!sheetEnHistorial && history.state?.sheet && location.hash === hash) history.back(); }, 0);
}
// Cierre por el usuario (Cerrar, Cancelar, tocar fuera)
function cerrarSheetUsuario() {
  quitarSheets();
  if (sheetEnHistorial) { sheetEnHistorial = false; history.back(); }
}
window.addEventListener("popstate", () => {
  if (sheetEnHistorial) { sheetEnHistorial = false; quitarSheets(); return; }   // atrás con una ventana abierta: solo se cierra
  if (history.state?.sheet && !$(".sheet-fondo")) history.back();              // entrada sobrante de una ventana ya cerrada
});

function cargando(on, texto = "Cargando…") {
  let c = $("#cargando");
  if (on) { c.querySelector("span").textContent = texto; c.classList.add("on"); } else c.classList.remove("on");
}

// Mensaje de error comprensible (sin conexión, contraseña incorrecta…) en lugar del texto técnico
function mensajeError(e) {
  const m = String(e?.message || e || "");
  if (!navigator.onLine || /Failed to fetch|NetworkError|Load failed|ERR_INTERNET|network request failed/i.test(m)) return "Sin conexión: no se ha podido completar. Inténtalo de nuevo cuando tengas cobertura.";
  if (/Invalid login credentials/i.test(m)) return "Email o contraseña incorrectos.";
  if (/Email not confirmed/i.test(m)) return "Ese email aún no está confirmado.";
  return m || "Error";
}
async function conCarga(texto, fn) {
  cargando(true, texto);
  try { return await fn(); }
  catch (e) {
    const msg = mensajeError(e);
    if (!/contraseña incorrectos|no está confirmado/.test(msg)) console.error(e);
    toast(msg, "error");
    if (e && typeof e === "object") e.avisado = true;   // ya se ha avisado en pantalla (ver unhandledrejection)
    throw e;
  }
  finally { cargando(false); }
}
// Un error que conCarga ya ha enseñado en pantalla no debe salir además como "Uncaught" en la consola
// (muchos botones no lo recogen porque no hay nada más que hacer). Los demás errores se siguen viendo.
window.addEventListener("unhandledrejection", (ev) => { if (ev.reason?.avisado) ev.preventDefault(); });

// ------------------------------------------------------------------ Copyright y versión
const pieCopyright = () => `<footer class="copyright">© ${new Date().getFullYear()} ${esc(CFG.AUTOR || "Alfonso Carrascosa Martínez")} · Todos los derechos reservados<br>${CFG.IDEA ? "Idea original: " + esc(CFG.IDEA) + "<br>" : ""}${CFG.HECHA_CON ? esc(CFG.HECHA_CON) + "<br>" : ""}Partes · versión ${esc(CFG.VERSION || "")}${CFG.FECHA_VERSION ? " (" + esc(CFG.FECHA_VERSION) + ")" : ""}</footer>`;

// ------------------------------------------------------------------ Barra de abajo (siempre a mano)
// Partes · Hoy · Agenda · Facturación · Todo. No sale en los formularios (nuevo, editar, códigos, lote), para no salir sin querer.
const SIN_TABBAR = ["nuevo", "editar", "lineas", "lote"];
function pintarTabbar(ruta) {
  let t = document.getElementById("tabbar");
  if (SIN_TABBAR.includes(ruta)) { t?.remove(); document.body.classList.remove("con-tabbar"); return; }
  if (!t) { t = document.createElement("nav"); t.id = "tabbar"; t.className = "tabbar"; document.body.appendChild(t); }
  document.body.classList.add("con-tabbar");
  const act = (r) => (r === ruta || (r === "" && ruta === "parte") ? "activo" : "");
  const n = $("#nResumen")?.textContent || "";
  t.innerHTML = `
    <a href="#/" class="${act("")}">${I.home}<span>Partes</span></a>
    <button type="button" id="tabHoy">${I.bell}<b class="badge" id="nResumen">${n}</b><span>Hoy</span></button>
    <a href="#/agenda" class="${act("agenda")}">${I.cal}<span>Agenda</span></a>
    ${esAdmin() ? `<a href="#/facturacion" class="${act("facturacion")}"><i class="tab-emoji">💶</i><span>Facturación</span></a>` : ""}
    <a href="#/todo" class="${act("todo")}"><i class="tab-emoji">☰</i><span>Todo</span></a>`;
  $("#tabHoy", t).onclick = async () => {
    if (!S.partes?.length) { try { S.partes = await api.listarPartes(); } catch { /* lo que haya */ } }
    sheetResumen(true);
  };
  if (S.partes?.length) sheetResumen(false, true);   // número de avisos al día
}

// ------------------------------------------------------------------ Todo: cada función de la app en un sitio, con buscador
const sinAcentos = (t) => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
function funcionesApp() {
  const lector = esLector(), admin = esAdmin(), jefe = !!S.yo?.es_admin, real = api.modo === "supabase";
  const f = admin && verPrecios() && S.partes?.length ? datosFacturacion() : null;
  return [
    { g: "Partes", i: "➕", t: "Nuevo parte", d: "Foto, PDF, varios a la vez, a mano o uno ya hecho", f: menuNuevo, si: !lector, k: "crear alta escanear subir foto pdf lote" },
    { g: "Partes", i: "✅", t: "¿Están hechos?", d: "Revisar autorizados y citas pasadas", ir: "/revision", n: lector ? 0 : candidatosRevision().length, si: !lector, k: "revision realizados" },
    { g: "Partes", i: "🔔", t: "Pendientes de hoy", d: "Citas, sin contactar, sin valorar, atascados…", f: () => sheetResumen(true), k: "resumen avisos" },
    { g: "Partes", i: "📅", t: "Agenda de citas", d: "Las citas por día y zona", ir: "/agenda", k: "calendario visitas" },
    { g: "Partes", i: "🗑", t: "Papelera", d: "Partes borrados: se pueden recuperar", ir: "/papelera", si: !lector, k: "borrados recuperar" },
    { g: "Partes", i: "📤", t: "Exportar partes (CSV)", d: "Para abrirlos en Excel", f: exportarCSV, si: !lector, k: "excel descargar" },
    { g: "Dinero", i: "💶", t: "Facturación mensual", d: "Relación del mes, facturas y cobros", ir: "/facturacion", n: f ? f.sinFacturarAnteriores.length : 0, si: admin, k: "factura cobro multibett relacion" },
    { g: "Dinero", i: "📋", t: "Tarifa", d: "Códigos y precios", ir: "/tarifa", si: jefe, k: "codigos precios baremo" },
    { g: "Ajustes y copias", i: "⚙️", t: "Ajustes y usuarios", d: "Empresa, mensajes, zonas, usuarios y permisos", ir: "/ajustes", si: jefe, k: "configuracion usuarios permisos empresa" },
    { g: "Ajustes y copias", i: "💾", t: "Copia de seguridad", d: "Descarga los datos de todos los partes", f: copiaSeguridad, si: admin, k: "backup" },
    { g: "Ajustes y copias", i: "🗂️", t: "Copia completa con archivos (ZIP)", d: "Datos, documentos, fotos y firmas", f: copiaCompleta, si: admin, k: "backup zip fotos" },
    { g: "Mi cuenta", i: "🔑", t: "Cambiar contraseña", f: cambiarPassword, si: real, k: "clave password" },
    { g: "Mi cuenta", i: "🛡️", t: "Código en el móvil (2FA)", d: "Además de la contraseña, un código de tu móvil", f: sheet2fa, si: real, k: "2fa doble factor seguridad autenticacion" },
    { g: "Mi cuenta", i: "🔢", t: window.PinApp?.tienePin() ? "Cambiar PIN" : "Crear PIN", d: "Para abrir la app sin la contraseña", f: () => window.PinApp?.cambiar(), si: real && !!window.PinApp, k: "pin bloqueo" },
    { g: "Mi cuenta", i: "📲", t: "Instalar como app", d: "Icono en la pantalla de inicio", f: instalarApp, si: !yaInstalada(), k: "instalar" },
    { g: "Mi cuenta", i: "👁", t: lector ? "Demo: volver a usuario normal" : "Demo: simular usuario de solo lectura", f: () => { sessionSet("demoLector", lector ? "0" : "1"); location.hash = "/"; router(); }, si: !real },
    { g: "Mi cuenta", i: "🚪", t: "Cerrar sesión", f: async () => { await api.salir(); S.yo = null; router(); }, si: real, k: "salir" },
  ].filter((x) => x.si !== false);
}
async function vistaTodo() {
  if (!S.partes?.length) { try { S.partes = await api.listarPartes(); } catch { S.partes = []; } }
  app.innerHTML = `
  <header class="barra"><h1>Todo</h1><span class="sub">${esc(S.yo?.nombre || "")}</span></header>
  <div class="buscador">${I.search}<input id="tBusca" type="search" placeholder="¿Qué buscas? Una función o un parte (nombre, expediente…)" autocomplete="off"></div>
  <main class="todo" id="todo"></main>
  ${pieCopyright()}`;
  sheetResumen(false, true);   // número de avisos en «Hoy»
  const fs = funcionesApp(), res = datosResumen().filter((x) => x.n && !x.accion);
  const boton = (x, i) => `<button class="todo-fila" data-i="${i}"><span class="todo-ico">${x.i}</span><span class="todo-txt"><b>${esc(x.t)}</b>${x.d ? `<small>${esc(x.d)}</small>` : ""}</span>${x.n ? `<b class="todo-n">${x.n}</b>` : ""}</button>`;
  const pinta = () => {
    const q = sinAcentos($("#tBusca").value.trim());
    const vale = (x) => !q || sinAcentos(`${x.g} ${x.t} ${x.d || ""} ${x.k || ""}`).includes(q);
    const partes = q.length >= 2 ? (S.partes || []).filter((p) => sinAcentos([p.nombre, p.expediente, p.num_encargo, p.num_siniestro, p.direccion, p.poblacion, p.telefono, p.aseguradora].join(" ")).includes(q)).slice(0, 8) : [];
    const grupos = [...new Set(fs.map((x) => x.g))];
    const rs = res.filter((x) => !q || sinAcentos(x.t).includes(q));
    $("#todo").innerHTML = `
      ${partes.length ? `<section class="tarjeta"><h3>Partes</h3>${partes.map((p) => `<a class="todo-fila" href="#/parte/${p.id}"><span class="todo-ico"><i class="fase-punto" style="--c:${estadoInfo(p.estado).color}"></i></span><span class="todo-txt"><b>${esc(tituloParte(p))}</b><small>${esc([p.aseguradora, p.expediente, p.poblacion, estadoInfo(p.estado).nombre].filter(Boolean).join(" · "))}</small></span></a>`).join("")}</section>` : ""}
      ${rs.length ? `<section class="tarjeta"><h3>Lo que tienes pendiente</h3>${rs.map((x) => `<button class="todo-fila" data-r="${res.indexOf(x)}"><span class="todo-txt"><b>${esc(x.t)}</b></span><b class="todo-n ${x.aviso ? "aviso" : ""}">${x.n}</b></button>`).join("")}</section>` : ""}
      ${grupos.map((g) => { const xs = fs.filter((x) => x.g === g && vale(x)); return xs.length ? `<section class="tarjeta"><h3>${esc(g)}</h3>${xs.map((x) => boton(x, fs.indexOf(x))).join("")}</section>` : ""; }).join("")}
      ${q && !partes.length && !rs.length && !fs.some(vale) ? '<div class="vacio">No hay nada con ese nombre.</div>' : ""}`;
    $$("[data-i]", $("#todo")).forEach((b) => b.onclick = () => { const x = fs[b.dataset.i]; if (x.ir) location.hash = x.ir; else x.f(); });
    $$("[data-r]", $("#todo")).forEach((b) => b.onclick = () => irAResumen(res[b.dataset.r]));
  };
  $("#tBusca").addEventListener("input", pinta);
  pinta();
}
async function cambiarPassword() {
  const pw = prompt("Nueva contraseña (mínimo 10 letras o números)");
  if (!pw) return;
  if (pw.length < 10) return toast("Mínimo 10 caracteres", "error");
  await conCarga("Guardando…", () => api.cambiarPassword(pw));
  toast("Contraseña cambiada", "ok"); cerrarSheet();
}

// ------------------------------------------------------------------ Router
window.addEventListener("hashchange", router);
async function router() {
  cerrarSheet();
  S.sel = null; document.getElementById("barraSel")?.remove(); document.body.classList.remove("con-sel");
  S.antesDeSalir = null;
  const h = location.hash.slice(1) || "/";
  const ses = await api.sesion();
  if (!ses) return vistaLogin();
  if ((await api.nivel2fa()).falta) return vistaCodigo2fa();
  if (!S.yo) {
    S.yo = await api.yo();
    try { S.miembros = await api.miembros(); } catch { S.miembros = []; }
  }
  if (!ajustesCargados) await cargarAjustes();
  if (api.modo === "supabase" && !S.yo?.nombre) return vistaSinAcceso();
  document.body.classList.toggle("sin-precios", !verPrecios());
  document.body.classList.toggle("solo-lectura", esLector());
  const [, ruta, id] = h.split("/");
  if (esLector() && RUTAS_ESCRITURA.includes(ruta)) { location.hash = "/"; return; }
  // Se apunta dónde estabas en la vista que dejas, y de dónde vienes al abrir una ficha
  const antes = document.body.dataset.vista;
  if (antes) S.scroll[antes] = window.scrollY;
  if (ruta === "parte" && ["lista", "facturacion", "agenda", "revision", "todo"].includes(antes)) S.volverA = antes === "lista" ? "/" : "/" + antes;
  if (ruta === "parte" && ["agenda", "todo"].includes(antes)) S.navIds = [];
  document.body.dataset.vista = ruta || "lista";
  pintarTabbar(ruta || "");
  window.scrollTo(0, 0);
  if (!ruta) return vistaLista();
  if (ruta === "todo") return vistaTodo();
  if (ruta === "nuevo") return vistaFormulario(null);
  if (ruta === "parte" && id) return vistaParte(id);
  if (ruta === "editar" && id) return vistaFormulario(id);
  if (ruta === "lineas" && id) return vistaLineas(id, h.split("/")[3] || "valoracion");
  if (ruta === "papelera") return vistaPapelera();
  if (ruta === "compartido") return vistaCompartido();
  if (ruta === "agenda") return vistaAgenda();
  if (ruta === "revision") return vistaRevision();
  if (ruta === "lote") return vistaLote();
  if (ruta === "facturacion") return esAdmin() ? vistaFacturacion() : (location.hash = "/");
  if (ruta === "tarifa") return S.yo?.es_admin ? vistaTarifa() : (location.hash = "/");
  if (ruta === "ajustes") return S.yo?.es_admin ? vistaAjustes() : (location.hash = "/");
  location.hash = "/";
}

// ------------------------------------------------------------------ Login
function vistaLogin() {
  app.innerHTML = `
  <div class="login">
    <div class="login-logo">${I.file}</div>
    <h1>Partes</h1>
    <p class="suave">Gestión de siniestros</p>
    <form id="fLogin" class="tarjeta">
      <label>Email<input type="email" name="email" autocomplete="username" required></label>
      <label>Contraseña<input type="password" name="password" autocomplete="current-password" required></label>
      <p class="aviso-rojo" id="loginError" hidden></p>
      <button class="btn primario ancho" type="submit">Entrar</button>
      ${api.entrarGoogle ? `<button class="btn ancho" type="button" id="conGoogle">Entrar con Google</button>` : ""}
      <button class="btn texto ancho" type="button" id="olvido">He olvidado la contraseña</button>
    </form>
    ${pieCopyright()}
  </div>`;
  $("#fLogin").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(e.target);
    const aviso = $("#loginError"); aviso.hidden = true;
    try { await conCarga("Entrando…", () => api.entrar(f.get("email"), f.get("password"))); }
    catch (err) { aviso.textContent = mensajeError(err); aviso.hidden = false; return; }
    S.yo = null; router();
setTimeout(() => { try { sessionStorage.removeItem("pa_recarga"); } catch { /* nada */ } }, 8000);
  });
  // Vuelta de Google con error (por ejemplo, una cuenta de Google sin acceso a la app)
  const vuelta = new URLSearchParams(location.hash.slice(1) || location.search.slice(1));
  if (vuelta.get("error_description") || vuelta.get("error")) {
    const aviso = $("#loginError");
    aviso.textContent = /signup|not allowed/i.test(vuelta.get("error_description") || "")
      ? "Esa cuenta de Google no tiene acceso. Elige la cuenta del trabajo." : "No se pudo entrar con Google. Inténtalo otra vez.";
    aviso.hidden = false;
    history.replaceState(null, "", location.pathname);
  }
  $("#conGoogle")?.addEventListener("click", async () => {
    try { await conCarga("Abriendo Google…", () => api.entrarGoogle()); }
    catch (err) { const aviso = $("#loginError"); aviso.textContent = mensajeError(err); aviso.hidden = false; }
  });
  $("#olvido").addEventListener("click", async () => {
    const email = $("#fLogin [name=email]").value;
    if (!email) return toast("Escribe tu email primero");
    try { await conCarga("Enviando…", () => api.recuperar(email)); } catch { return; }
    toast("Te hemos enviado un email para cambiar la contraseña", "ok");
  });
}

// Entrar: después de la contraseña, el código de 6 cifras de la app de autenticación (si lo tiene activado)
function vistaCodigo2fa() {
  app.innerHTML = `
  <div class="login">
    <div class="login-logo">${I.file}</div>
    <h1>Código de seguridad</h1>
    <p class="suave">Abre tu app de autenticación (Google Authenticator, Microsoft Authenticator…) y escribe el código de 6 cifras de «Partes».</p>
    <form id="f2fa" class="tarjeta">
      <label>Código<input name="codigo" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required autofocus></label>
      <p class="aviso-rojo" id="error2fa" hidden></p>
      <button class="btn primario ancho" type="submit">Entrar</button>
      <button class="btn texto ancho" type="button" id="salir2fa">Salir</button>
    </form>
    ${pieCopyright()}
  </div>`;
  $("#f2fa").addEventListener("submit", async (e) => {
    e.preventDefault();
    const codigo = new FormData(e.target).get("codigo").replace(/\D/g, "");
    const aviso = $("#error2fa"); aviso.hidden = true;
    try {
      const [f] = await api.factores2fa();
      if (!f) { S.yo = null; return router(); }
      await conCarga("Comprobando…", () => api.verificar2fa(f.id, codigo));
    } catch (err) {
      aviso.textContent = /invalid|expired/i.test(err?.message || "") ? "Código incorrecto o caducado. Espera al siguiente y prueba otra vez." : mensajeError(err);
      aviso.hidden = false; return;
    }
    S.yo = null; router();
  });
  $("#salir2fa").onclick = async () => { await api.salir(); S.yo = null; router(); };
}

// Mi cuenta > Código en el móvil: activar o quitar el 2FA
async function sheet2fa() {
  let fs = [];
  try { fs = await conCarga("Mirando…", () => api.factores2fa()); } catch { return; }
  if (fs.length) {
    abrirSheet(`<h2>Código en el móvil</h2>
      <p>✅ Activado. Al entrar con la contraseña en un móvil nuevo te pedirá también el código de tu app de autenticación.</p>
      <p class="suave">Si quitas el código, para entrar bastará la contraseña.</p>
      <button class="btn ancho" id="quitar2fa">Quitar el código</button>`);
    $("#quitar2fa").onclick = async () => {
      if (!confirm("¿Quitar el código en el móvil? Para entrar bastará la contraseña.")) return;
      try { for (const f of fs) await conCarga("Quitando…", () => api.quitar2fa(f.id)); } catch { return; }
      toast("Código quitado", "ok"); cerrarSheet();
    };
    return;
  }
  abrirSheet(`<h2>Código en el móvil</h2>
    <p>Además de la contraseña, al entrar en un móvil nuevo se pedirá un código de 6 cifras que cambia cada 30 segundos. Así, aunque alguien sepa tu contraseña, no puede entrar.</p>
    <ol class="suave"><li>Instala en tu móvil <b>Google Authenticator</b> o <b>Microsoft Authenticator</b>.</li><li>Pulsa «Empezar» y escanea el código QR con esa app.</li><li>Escribe el código de 6 cifras que te enseña.</li></ol>
    <button class="btn primario ancho" id="empezar2fa">Empezar</button>`);
  $("#empezar2fa").onclick = async () => {
    let r;
    try { r = await conCarga("Preparando…", () => api.activar2fa()); } catch { return; }
    abrirSheet(`<h2>Escanea el código</h2>
      <p class="suave">Con la app de autenticación: «Añadir» › «Escanear código QR».</p>
      <div style="background:#fff;padding:10px;border-radius:12px;width:220px;margin:8px auto"><img src="${esc(r.totp.qr_code)}" alt="Código QR" style="width:200px;height:200px;display:block"></div>
      <p class="suave">Si no puedes escanearlo, escribe a mano esta clave en la app:<br><code style="user-select:all;word-break:break-all">${esc(r.totp.secret)}</code></p>
      <form id="f2faAlta"><label>Código de 6 cifras<input name="codigo" inputmode="numeric" autocomplete="one-time-code" maxlength="6" required></label>
      <p class="aviso-rojo" id="error2faAlta" hidden></p>
      <button class="btn primario ancho" type="submit">Activar</button></form>`);
    $("#f2faAlta").addEventListener("submit", async (e) => {
      e.preventDefault();
      const aviso = $("#error2faAlta"); aviso.hidden = true;
      try { await conCarga("Comprobando…", () => api.verificar2fa(r.id, new FormData(e.target).get("codigo").replace(/\D/g, ""))); }
      catch (err) { aviso.textContent = /invalid|expired/i.test(err?.message || "") ? "Código incorrecto. Espera al siguiente y prueba otra vez." : mensajeError(err); aviso.hidden = false; return; }
      toast("Código en el móvil activado", "ok"); cerrarSheet();
    });
  };
}

function vistaSinAcceso() {
  app.innerHTML = `
  <div class="login"><h1>Sin acceso</h1>
    <p class="suave">Tu usuario (${esc(S.yo?.email)}) aún no está dado de alta en el equipo.<br>Pide al administrador que te añada en la tabla <b>miembros</b>.</p>
    <button class="btn" id="salir">Salir</button></div>`;
  $("#salir").onclick = async () => { await api.salir(); S.yo = null; router(); };
}

// ------------------------------------------------------------------ Lista
async function vistaLista() {
  app.innerHTML = `
  <header class="barra">
    <h1>Partes</h1>
    <div class="barra-acc">
      ${yaInstalada() ? "" : `<button class="btn peq instalar ${avisoInstalar ? "" : "oculto"}" id="btnInstalar">Instalar app</button>`}
      <button class="icono" id="recargar" aria-label="Recargar">${I.refresh}</button>
      <button class="icono" id="menuUsuario" aria-label="Usuario">${I.user}</button>
    </div>
  </header>
  ${api.modo === "demo" ? '<div class="demo">MODO DEMO · los datos solo se guardan en este navegador</div>' : ""}
  <div class="buscador">
    ${I.search}<input id="busca" type="search" placeholder="Buscar nombre, expediente, calle, teléfono…" value="${esc(S.busqueda)}">
  </div>
  <div class="chips" id="chips"></div>
  <div class="chips zonas" id="chipsZona"></div>
  <div class="filtros">
    <select id="fAseg" aria-label="Aseguradora"><option value="">Aseguradoras</option>${[...new Set(S.partes.map((p) => p.aseguradora).concat(CFG.ASEGURADORAS))].filter((a) => a && a !== "Otra").map((a) => `<option ${a === S.filtroAseg ? "selected" : ""}>${esc(a)}</option>`).join("")}</select>
    <select id="orden">
      ${[["fase", "Por fase"], ["recientes", "Últimos movidos"], ["antiguos", "Más días primero"], ["cita", "Próxima cita"], ["nuevos", "Últimos entrados"]].map(([v, t]) => `<option value="${v}" ${S.orden === v ? "selected" : ""}>${t}</option>`).join("")}
    </select>
    <button class="btn peq icono-txt" id="btnVista" title="Cambiar entre tarjetas y lista compacta" aria-label="Cambiar vista">${S.vista === "compacta" ? "▤" : "☰"}</button>
    <button class="btn peq icono-txt" id="btnFiltros" title="Más filtros" aria-label="Más filtros">⚙️<b id="nFiltros"></b></button>
    ${esLector() ? "" : '<button class="btn peq icono-txt" id="btnSel" title="Seleccionar varios (o mantén pulsado un parte)" aria-label="Seleccionar varios">☑</button>'}
  </div>
  <div class="res-lista" id="resLista"></div>
  <div class="filtros-activos" id="fActivos"></div>
  <div id="avisoLote"></div>
  <main id="lista" class="lista"><div class="vacio">Cargando…</div></main>
  ${esLector() ? "" : `<button class="fab" id="nuevo" aria-label="Nuevo parte">${I.plus}</button>`}`;

  $("#busca").addEventListener("input", (e) => { S.busqueda = e.target.value; pintarLista(); });
  $("#btnVista").addEventListener("click", () => { S.vista = S.vista === "compacta" ? "tarjetas" : "compacta"; sessionSet("vista", S.vista); $("#btnVista").textContent = S.vista === "compacta" ? "▤" : "☰"; pintarLista(); });
  $("#fAseg").addEventListener("change", (e) => { S.filtroAseg = e.target.value; sessionSet("filtroAseg", S.filtroAseg); pintarLista(); });
  $("#orden").addEventListener("change", (e) => { S.orden = e.target.value; sessionSet("orden", S.orden); pintarLista(); });
  $("#btnFiltros").addEventListener("click", sheetFiltros);
  $("#btnSel")?.addEventListener("click", () => { S.sel = S.sel ? null : new Set(); if (S.sel) toast("Toca los partes para elegirlos", "ok"); pintarLista(); });
  $("#nuevo")?.addEventListener("click", menuNuevo);
  $("#recargar").addEventListener("click", cargarPartes);
  $("#menuUsuario").addEventListener("click", menuUsuario);
  $("#btnInstalar")?.addEventListener("click", instalarApp);
  avisoLotePendiente();
  await cargarPartes();
  if (S.scroll.lista) window.scrollTo(0, S.scroll.lista);   // al volver de una ficha, donde estabas
  if (S.saltarResumen) S.saltarResumen = false; else sheetResumen(false);
}

async function cargarPartes() {
  try { S.partes = await api.listarPartes(); }
  catch (e) { toast("No se pudieron cargar los partes: " + e.message, "error"); S.partes = []; }
  pintarLista();
}

function pintarLista() {
  // Al buscar: sin distinguir tildes ni mayúsculas, y en TODOS los partes (los filtros son solo para mirar la lista)
  const q = sinAcentos(S.busqueda.trim());
  let base = S.partes;
  if (!q && S.filtroAseg) base = base.filter((p) => p.aseguradora === S.filtroAseg);
  const baseSinZona = base;
  if (!q && S.filtroZona) base = base.filter((p) => (zonaDe(p) || "-") === S.filtroZona);
  if (!q) base = base.filter(pasaFiltrosExtra);
  pintarFiltrosActivos();
  if (q) base = base.filter((p) =>
    sinAcentos([p.nombre, p.expediente, p.num_encargo, p.num_siniestro, p.direccion, p.poblacion, p.telefono, p.aseguradora, p.averia, p.poliza].join(" | ")).includes(q));

  const cuenta = (id) => base.filter((p) => p.estado === id).length;
  const chips = [
    { id: "activos", nombre: "Pendientes", n: base.filter((p) => p.estado !== "realizado").length },
    ...ESTADOS.map((e) => ({ ...e, n: cuenta(e.id) })),
    { id: "todos", nombre: "Todos", n: base.length },
  ];
  $("#chips").innerHTML = chips.map((c) =>
    `<button class="chip ${S.filtro === c.id ? "activo" : ""}" data-f="${c.id}" ${c.color ? `style="--c:${c.color}"` : ""}>${c.nombre}<b>${c.n}</b></button>`).join("");
  $$("#chips .chip").forEach((b) => b.addEventListener("click", () => { S.filtro = b.dataset.f; sessionSet("filtro", S.filtro); pintarLista(); }));
  const enFase = (p) => S.filtro === "todos" || (S.filtro === "activos" ? p.estado !== "realizado" : p.estado === S.filtro);
  const cz = (z) => baseSinZona.filter((p) => enFase(p) && (zonaDe(p) || "-") === z).length;
  const zonasChips = [{ id: "", nombre: "📍 Todas las zonas", n: baseSinZona.filter(enFase).length },
    ...(CFG.ZONAS || []).map((z) => ({ id: z.nombre, nombre: z.nombre, n: cz(z.nombre) })),
    { id: "-", nombre: "Sin zona", n: cz("-") }];
  $("#chipsZona").innerHTML = zonasChips.map((c) =>
    `<button class="chip ${S.filtroZona === c.id ? "activo" : ""}" data-z="${esc(c.id)}">${esc(c.nombre)}<b>${c.n}</b></button>`).join("");
  $$("#chipsZona .chip").forEach((b) => b.addEventListener("click", () => { S.filtroZona = b.dataset.z; sessionSet("filtroZona", S.filtroZona); pintarLista(); }));

  let lista = base;
  if (q) { /* buscando: todas las fases */ }
  else if (S.filtro === "activos") lista = base.filter((p) => p.estado !== "realizado");
  else if (S.filtro !== "todos") lista = base.filter((p) => p.estado === S.filtro);

  const ordenes = {
    recientes: (a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""),
    nuevos: (a, b) => (b.created_at || "").localeCompare(a.created_at || ""),
    antiguos: (a, b) => diasParte(b) - diasParte(a),
    cita: (a, b) => (a.fecha_cita ? 0 : 1) - (b.fecha_cita ? 0 : 1) || (a.fecha_cita || "").localeCompare(b.fecha_cita || ""),
    // Por fase: recibido → … → realizado y, dentro de cada fase, los que más días llevan primero
    fase: (a, b) => idxEstado(a.estado) - idxEstado(b.estado) || diasParte(b) - diasParte(a),
  };
  lista = [...lista].sort(ordenes[S.orden] || ordenes.recientes);
  // Orden de la lista para "‹ Anterior · Siguiente ›" en la ficha
  S.navIds = lista.map((p) => p.id);
  const nombreOrden = { fase: "por fase", recientes: "últimos movidos", antiguos: "más días primero", cita: "próxima cita", nuevos: "últimos entrados" };
  $("#resLista").textContent = lista.length ? `${lista.length} ${lista.length === 1 ? "parte" : "partes"} · ${q ? "buscando en todos (sin filtros)" : nombreOrden[S.orden] || nombreOrden.recientes}` : "";

  const cont = $("#lista");
  if (!lista.length) {
    cont.innerHTML = `<div class="vacio">${S.partes.length ? (q ? "Ningún parte coincide con la búsqueda." : "No hay partes con este filtro.") : esLector() ? "Aún no hay partes." : "Aún no hay partes.<br>Pulsa <b>+</b> para escanear el primero."}</div>`;
    return;
  }
  const pinta = S.vista === "compacta" ? filaParte : tarjetaParte;
  // Ordenado por fase: un encabezado al empezar cada fase
  cont.innerHTML = lista.map((p, i) => {
    if (S.orden !== "fase" || (i && lista[i - 1].estado === p.estado)) return pinta(p);
    const e = estadoInfo(p.estado);
    return `<h4 class="grupo-fase" style="--c:${e.color}">${e.nombre} <b>${lista.filter((x) => x.estado === p.estado).length}</b></h4>` + pinta(p);
  }).join("");
  const porId = (id) => S.partes.find((x) => x.id === id);
  $$(".parte", cont).forEach((el) => {
    let t = null, largo = false;
    el.addEventListener("pointerdown", () => { largo = false; if (esLector()) return; t = setTimeout(() => { largo = true; if (!S.sel) S.sel = new Set(); S.sel.add(el.dataset.id); navigator.vibrate?.(30); pintarLista(); }, 550); });
    ["pointerup", "pointerleave", "pointercancel"].forEach((ev) => el.addEventListener(ev, () => clearTimeout(t)));
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("click", (e) => {
      if (largo) { largo = false; return; }
      const bh = e.target.closest("[data-hecho]");
      if (bh) { e.stopPropagation(); sheetHechoRapido([porId(bh.dataset.hecho)], pintarLista); return; }
      if (e.target.closest("a")) return;
      if (S.sel) { S.sel.has(el.dataset.id) ? S.sel.delete(el.dataset.id) : S.sel.add(el.dataset.id); if (!S.sel.size) S.sel = null; pintarLista(); return; }
      location.hash = "/parte/" + el.dataset.id;
    });
  });
  pintarBarraSel();
}

function pintarBarraSel() {
  let b = $("#barraSel");
  document.body.classList.toggle("con-sel", !!S.sel);
  if (!S.sel) { b?.remove(); return; }
  if (!b) { b = document.createElement("div"); b.id = "barraSel"; b.className = "barra-sel"; document.body.appendChild(b); }
  const elegidos = [...S.sel].map((id) => S.partes.find((x) => x.id === id)).filter(Boolean);
  const pend = elegidos.filter((p) => p.estado !== "realizado");
  b.innerHTML = `<span><b>${elegidos.length}</b> elegido${elegidos.length === 1 ? "" : "s"}</span>
    <button class="btn peq" id="selTodos">Todos</button>
    <button class="btn peq primario" id="selHecho" style="--c:#16a34a" ${pend.length ? "" : "disabled"}>✓ Realizados${pend.length !== elegidos.length ? ` (${pend.length})` : ""}</button>
    <button class="btn peq texto" id="selFin">✕</button>`;
  $("#selFin", b).onclick = () => { S.sel = null; pintarLista(); };
  $("#selTodos", b).onclick = () => { $$("#lista .parte").forEach((el) => S.sel.add(el.dataset.id)); pintarLista(); };
  $("#selHecho", b).onclick = () => sheetHechoRapido(pend, () => { S.sel = null; pintarLista(); });
}

// ------------------------------------------------------------------ Más filtros
const hoyISO = () => new Date().toISOString().slice(0, 10);
const inicioDia = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const FILTROS_EXTRA = {
  tipo: { t: "Tipo", op: () => [["siniestro", "Encargos del seguro"], ["conexion", "Conexión (presupuesto particular)"]],
    fn: (p, v) => (v === "conexion" ? esConexion(p) : !esConexion(p)) },
  ...(USAR_ASIGNADO ? { tecnico: { t: "Técnico", op: () => [["-", "Sin asignar"], ...S.miembros.map((m) => [m.user_id, m.nombre])],
    fn: (p, v) => (v === "-" ? !p.asignado_a : p.asignado_a === v) } } : {}),
  dias: { t: "Antigüedad", op: () => [["7", "Más de 7 días"], ["15", "Más de 15 días"], ["30", "Más de 30 días"], ["60", "Más de 60 días (atascados)"]],
    fn: (p, v) => diasParte(p) > Number(v) },
  entrada: { t: "Entrada", op: () => [["hoy", "Hoy"], ["7", "Últimos 7 días"], ["mes", "Este mes"], ["mesant", "Mes pasado"]],
    fn: (p, v) => {
      const c = new Date(p.created_at), hoy = inicioDia();
      if (v === "hoy") return c >= hoy;
      if (v === "7") return c >= new Date(hoy - 6 * 864e5);
      const m0 = new Date(hoy.getFullYear(), hoy.getMonth(), 1);
      if (v === "mes") return c >= m0;
      const m1 = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
      return c >= m1 && c < m0;
    } },
  cita: { t: "Cita", op: () => [["hoy", "Hoy"], ["manana", "Mañana"], ["semana", "Próximos 7 días"], ["pasada", "Cita pasada sin visitar"], ["sin", "Contactado sin cita"]],
    fn: (p, v) => {
      const hoy = inicioDia(), f = p.fecha_cita ? new Date(p.fecha_cita) : null;
      if (v === "sin") return p.estado === "contactado" && !f;
      if (!f) return false;
      if (v === "hoy") return f >= hoy && f < new Date(+hoy + 864e5);
      if (v === "manana") return f >= new Date(+hoy + 864e5) && f < new Date(+hoy + 2 * 864e5);
      if (v === "semana") return f >= hoy && f < new Date(+hoy + 7 * 864e5);
      if (v === "pasada") return f < hoy && idxEstado(p.estado) < idxEstado("visitado");
      return true;
    } },
  falta: { t: "Le falta", op: () => [["telefono", "Teléfono"], ["direccion", "Dirección o población"], ["contactar", "Contactar (recibido hace más de 2 días)"],
      ["valorar", "Valoración (visitado sin valorar)"], ["autorizar", "Autorización (valorado hace más de 7 días)"], ["terminar", "Terminar (autorizado)"]],
    fn: (p, v) => {
      if (v === "telefono") return !/\d{9}/.test(String(p.telefono || "").replace(/\D/g, ""));
      if (v === "direccion") return !p.direccion || !p.poblacion;
      if (v === "contactar") return p.estado === "recibido" && diasParte(p) > 2;
      if (v === "valorar") return p.estado === "visitado" && !(p.lineas_valoracion || []).length && p.importe_valorado == null;
      if (v === "autorizar") return p.estado === "valorado" && (Date.now() - new Date(p.updated_at)) / 864e5 > 7;
      if (v === "terminar") return p.estado === "autorizado";
      return true;
    } },
  importe: { t: "Importe valorado", op: () => [["0-300", "Hasta 300 €"], ["300-1000", "300 € a 1.000 €"], ["1000-", "Más de 1.000 €"], ["sin", "Sin importe"]],
    fn: (p, v) => {
      const i = p.importe_valorado;
      if (v === "sin") return i == null;
      if (i == null) return false;
      const [a, b] = v.split("-").map((x) => (x === "" ? Infinity : Number(x)));
      return i >= a && i < b;
    } },
  otros: { t: "Otros", op: () => [["repetidos", "Solo repetidos"], ["norepetidos", "Sin repetidos"]],
    fn: (p, v) => {
      if (v === "repetidos") return !!p.repetido_de;
      if (v === "norepetidos") return !p.repetido_de;
      return true;
    } },
};
function filtrosDisponibles() {
  return Object.entries(FILTROS_EXTRA).filter(([k]) => k !== "importe" || verPrecios());
}
function pasaFiltrosExtra(p) {
  return Object.entries(S.fx || {}).every(([k, v]) => !v || !FILTROS_EXTRA[k] || (k === "importe" && !verPrecios()) || FILTROS_EXTRA[k].fn(p, v));
}
function guardarFx() { sessionSet("fx", JSON.stringify(S.fx)); }
function pintarFiltrosActivos() {
  const cont = $("#fActivos"); if (!cont) return;
  const act = Object.entries(S.fx || {}).filter(([k, v]) => v && FILTROS_EXTRA[k]);
  $("#nFiltros").textContent = act.length ? " " + act.length : "";
  cont.innerHTML = act.map(([k, v]) => {
    const f = FILTROS_EXTRA[k], t = (f.op().find(([x]) => x === v) || [v, v])[1];
    return `<button class="chip activo peq-chip" data-quitar="${k}">${esc(f.t)}: ${esc(t)} ✕</button>`;
  }).join("") + (act.length > 1 ? '<button class="chip peq-chip" data-quitar="*">Quitar todos</button>' : "");
  $$("[data-quitar]", cont).forEach((b) => b.onclick = () => {
    if (b.dataset.quitar === "*") S.fx = {}; else delete S.fx[b.dataset.quitar];
    guardarFx(); pintarLista();
  });
}
function sheetFiltros() {
  const s = abrirSheet(`
    <h2>Más filtros</h2>
    <div class="form-filtros">
      ${filtrosDisponibles().map(([k, f]) => `
        <label>${esc(f.t)}<select data-fx="${k}"><option value="">— Todos —</option>
          ${f.op().map(([v, t]) => `<option value="${esc(v)}" ${S.fx[k] === v ? "selected" : ""}>${esc(t)}</option>`).join("")}
        </select></label>`).join("")}
    </div>
    <p class="suave" id="fxCuenta"></p>
    <div class="pie-form"><button class="btn" id="fxLimpiar">Quitar filtros</button><button class="btn primario" data-cerrar>Ver resultados</button></div>`);
  const cuenta = () => { pintarLista(); $("#fxCuenta", s).textContent = `${$$("#lista .parte").length} partes con estos filtros`; };
  $$("[data-fx]", s).forEach((sel) => sel.addEventListener("change", () => { S.fx[sel.dataset.fx] = sel.value; if (!sel.value) delete S.fx[sel.dataset.fx]; guardarFx(); cuenta(); }));
  $("#fxLimpiar", s).onclick = () => { S.fx = {}; guardarFx(); $$("[data-fx]", s).forEach((x) => (x.value = "")); cuenta(); };
  cuenta();
}

// ------------------------------------------------------------------ Resumen de pendientes
const DIAS_COPIA = 7;   // aviso de copia de seguridad cada semana
function datosResumen() {
  const ps = S.partes || [];
  const cuenta = (k, v) => ps.filter((p) => FILTROS_EXTRA[k].fn(p, v)).length;
  return [
    { k: "cita", v: "hoy", t: "📅 Citas de hoy", n: cuenta("cita", "hoy"), aviso: false },
    { k: "cita", v: "pasada", t: "⏰ Cita pasada y sin marcar visitado", n: cuenta("cita", "pasada"), aviso: true },
    { k: "falta", v: "contactar", t: "📞 Sin contactar (más de 2 días)", n: cuenta("falta", "contactar"), aviso: true },
    { k: "cita", v: "sin", t: "🗓️ Contactados sin cita", n: cuenta("cita", "sin"), aviso: true },
    { k: "falta", v: "valorar", t: "📋 Visitados sin valorar", n: cuenta("falta", "valorar"), aviso: true },
    { k: "falta", v: "autorizar", t: "⏳ Valorados sin respuesta (más de 7 días)", n: cuenta("falta", "autorizar"), aviso: true },
    { k: "falta", v: "terminar", t: "🔧 Autorizados pendientes de hacer", n: cuenta("falta", "terminar"), aviso: false },
    ...(esLector() ? [] : [{ ir: "/revision", t: "✅ ¿Están hechos? Revisar autorizados y citas pasadas", n: candidatosRevision().length, aviso: true }]),
    { k: "dias", v: "30", t: "🔴 Atascados (más de 30 días)", n: ps.filter((p) => p.estado !== "realizado" && diasParte(p) > 30).length, aviso: true },
    ...(esAdmin() && ps.length ? (() => {
      const ult = CFG.ULTIMA_COPIA || sessionGet("ultimaCopia");
      const dias = ult ? Math.floor((Date.now() - new Date(ult)) / 864e5) : null;
      const toca = dias == null || dias >= DIAS_COPIA;
      const ultA = CFG.ULTIMA_COPIA_ARCHIVOS;
      const diasA = ultA ? Math.floor((Date.now() - new Date(ultA)) / 864e5) : null;
      const tocaA = diasA == null || diasA > DIAS_COPIA_ARCHIVOS;
      return [{ accion: copiaSeguridad, t: `💾 Copia de seguridad: ${ult ? (dias === 0 ? "hecha hoy" : `última hace ${dias} día${dias === 1 ? "" : "s"}`) : "nunca hecha"}${toca ? " · pulsa para descargarla" : ""}`, n: toca ? 1 : 0, aviso: toca },
        { accion: copiaCompleta, t: `🗂️ Copia completa con archivos (ZIP): ${ultA ? (diasA === 0 ? "hecha hoy" : `última hace ${diasA} día${diasA === 1 ? "" : "s"}`) : "nunca hecha"}${tocaA ? " · pulsa para hacerla (mejor desde el ordenador)" : ""}`, n: tocaA ? 1 : 0, aviso: tocaA }];
    })() : []),
    ...(verPrecios() && esAdmin() ? (() => {
      const f = datosFacturacion();
      return [
        { ir: "/facturacion", t: "🧾 Terminados de meses anteriores sin facturar", n: f.sinFacturarAnteriores.length, aviso: true },
        { ir: "/facturacion", t: "💶 Facturas vencidas sin cobrar", n: f.facturas.filter((x) => !x.cobrado && x.dias != null && x.dias < 0).length, aviso: true },
      ];
    })() : []),
  ];
}
function sheetResumen(forzar, soloContador) {
  const d = datosResumen();
  const avisos = d.filter((x) => x.aviso).reduce((a, x) => a + x.n, 0);
  const b = $("#nResumen"); if (b) b.textContent = avisos ? String(avisos) : "";
  if (soloContador) return;
  const hoy = new Date().toISOString().slice(0, 10);
  if (!forzar && (sessionGet("resumen") === hoy || !d.some((x) => x.n))) return;
  sessionSet("resumen", hoy);
  const s = abrirSheet(`
    <h2>Pendientes de hoy</h2>
    <div class="resumen">${d.filter((x) => x.n || forzar).map((x, i) => `
      <button class="res-fila ${x.n ? "" : "cero"} ${x.aviso && x.n ? "aviso" : ""}" data-i="${d.indexOf(x)}"><span>${x.t}</span><b>${x.n}</b></button>`).join("")}
    </div>
    <p class="suave">Pulsa una fila para ver esos partes. Este resumen sale una vez al día; puedes abrirlo con la campana 🔔.</p>
    <button class="btn texto ancho" data-cerrar>Cerrar</button>`);
  $$(".res-fila", s).forEach((el) => el.addEventListener("click", () => irAResumen(d[el.dataset.i])));
}
// Una fila del resumen: abre su pantalla, hace su acción o filtra la lista con esos partes
function irAResumen(x) {
  cerrarSheet();
  if (x.ir) { location.hash = x.ir; return; }
  if (x.accion) { x.accion(); return; }
  if (x.k === "dias") { S.fx = { dias: "30" }; S.filtro = "activos"; }
  else { S.fx = { [x.k]: x.v }; S.filtro = "todos"; }
  S.filtroZona = ""; sessionSet("filtroZona", ""); sessionSet("filtro", S.filtro); guardarFx();
  if (location.hash.replace("#", "") !== "/" && location.hash !== "") location.hash = "/"; else pintarLista();
}

// ------------------------------------------------------------------ Agenda de citas
async function vistaAgenda() {
  if (!S.partes?.length) { try { S.partes = await api.listarPartes(); } catch { S.partes = []; } }
  let zona = sessionGet("agendaZona") ?? "";
  app.innerHTML = `
  <header class="barra">
    <button class="icono" id="volver" aria-label="Volver">${I.back}</button>
    <h1>Agenda de citas</h1><span></span>
  </header>
  <div class="chips zonas" id="agZonas"></div>
  <main id="agenda" class="agenda"></main>`;
  $("#volver").onclick = () => (location.hash = "/");
  const dirDe = (p) => [p.direccion, p.codigo_postal, p.poblacion].filter(Boolean).join(", ");
  const pinta = () => {
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const conCita = S.partes.filter((p) => p.fecha_cita && p.estado !== "realizado" && (!zona || (zonaDe(p) || "-") === zona));
    const pasadas = conCita.filter((p) => new Date(p.fecha_cita) < hoy && idxEstado(p.estado) < idxEstado("visitado"));
    const prox = conCita.filter((p) => new Date(p.fecha_cita) >= hoy).sort((a, b) => a.fecha_cita.localeCompare(b.fecha_cita));
    const sinCita = S.partes.filter((p) => p.estado === "contactado" && !p.fecha_cita && (!zona || (zonaDe(p) || "-") === zona));
    const zs = [{ id: "", n: "📍 Todas" }, ...(CFG.ZONAS || []).map((z) => ({ id: z.nombre, n: z.nombre })), { id: "-", n: "Sin zona" }];
    $("#agZonas").innerHTML = zs.map((z) => `<button class="chip ${zona === z.id ? "activo" : ""}" data-z="${esc(z.id)}">${esc(z.n)}</button>`).join("");
    $$("#agZonas .chip").forEach((b) => b.onclick = () => { zona = b.dataset.z; sessionSet("agendaZona", zona); pinta(); });
    const dias = new Map();
    const diaLocal = (iso) => new Date(iso).toLocaleDateString("sv-SE");
    for (const p of prox) { const k = diaLocal(p.fecha_cita); if (!dias.has(k)) dias.set(k, []); dias.get(k).push(p); }
    const item = (p) => `
      <div class="ag-item" data-id="${p.id}">
        <div class="ag-hora">${p.fecha_cita ? new Date(p.fecha_cita).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" }) : "—"}</div>
        <div class="ag-info"><b>${esc(tituloParte(p))}</b><small>${esc(dirDe(p) || "Sin dirección")}${zonaDe(p) ? ` · ${esc(zonaDe(p))}` : ""}</small>
          <small>${esc(p.aseguradora || "")} ${esc(p.expediente || "")} · ${estadoInfo(p.estado).nombre}</small></div>
        <div class="ag-acc">
          ${p.telefono ? `<a class="mini tel" href="${linkLlamar(p.telefono)}" aria-label="Llamar">${I.phone}</a>` : ""}
          ${dirDe(p) ? `<a class="mini" href="${linkMapa(p)}" target="_blank" rel="noopener" aria-label="Cómo llegar">${I.map}</a>` : ""}
        </div>
      </div>`;
    const nombreDia = (k) => {
      const d = new Date(k + "T12:00:00"), dd = Math.floor((d - hoy) / 864e5);
      const base = d.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" });
      return (dd === 0 ? "Hoy · " : dd === 1 ? "Mañana · " : "") + base.charAt(0).toUpperCase() + base.slice(1);
    };
    const ruta = (ps) => {
      const dirs = ps.map(dirDe).filter(Boolean);
      if (!dirs.length) return "";
      const dest = dirs.at(-1), way = dirs.slice(0, -1).slice(0, 9);
      return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(dest)}${way.length ? "&waypoints=" + encodeURIComponent(way.join("|")) : ""}`;
    };
    let html = "";
    if (pasadas.length) html += `<section class="ag-dia pasadas"><h3>⏰ Citas pasadas sin marcar visitado (${pasadas.length})</h3>${pasadas.map(item).join("")}</section>`;
    for (const [k, ps] of dias) {
      const r = ruta(ps);
      html += `<section class="ag-dia"><div class="h3-fila"><h3>${nombreDia(k)} <small>(${ps.length})</small></h3>${r && ps.length > 1 ? `<a class="btn peq" href="${r}" target="_blank" rel="noopener">🗺️ Ruta del día</a>` : ""}</div>${ps.map(item).join("")}</section>`;
    }
    if (sinCita.length) html += `<section class="ag-dia"><h3>🗓️ Contactados sin cita (${sinCita.length})</h3>${sinCita.map((p) => item({ ...p, fecha_cita: null })).join("")}</section>`;
    $("#agenda").innerHTML = html || '<div class="vacio">No hay citas próximas.<br>Las citas se ponen al marcar un parte como <b>Contactado</b>.</div>';
    $$(".ag-item", $("#agenda")).forEach((el) => el.addEventListener("click", (e) => { if (!e.target.closest("a")) location.hash = "/parte/" + el.dataset.id; }));
  };
  pinta();
}

// ------------------------------------------------------------------ Copia de seguridad (Excel)
// El libro de la copia (partes, líneas e historial): lo usan la copia en Excel y la copia completa en ZIP
async function libroCopia({ partes, eventos }) {
  await cargarXLSX();
  const precios = verPrecios();
  const exp = new Map(partes.map((p) => [p.id, p]));
  const nombre = (uid) => S.miembros.find((m) => m.user_id === uid)?.nombre ?? "";
  const hojaPartes = partes.map((p) => ({
    Aseguradora: p.aseguradora, Expediente: p.expediente, "Nº encargo": p.num_encargo, "Nº siniestro": p.num_siniestro, Póliza: p.poliza,
    Estado: estadoInfo(p.estado).nombre, "En papelera": p.borrado_at ? "Sí" : "", Repetido: p.repetido_de ? "Sí" : "",
    Nombre: p.nombre, Teléfono: p.telefono, "Teléfono 2": p.telefono2, Perjudicado: p.perjudicado_nombre || "", "Tel. perjudicado": p.perjudicado_telefono || "", Dirección: p.direccion, CP: p.codigo_postal, Población: p.poblacion,
    Provincia: p.provincia, Zona: zonaDe(p), Tipo: esConexion(p) ? "Conexión" : "Seguro", Avería: p.averia, Tramitador: p.tramitador_nombre, "Tel. tramitador": p.tramitador_telefono,
    "Fecha encargo": p.fecha_encargo, Cita: p.fecha_cita ? fFechaHora(p.fecha_cita) : "", Asignado: nombre(p.asignado_a),
    ...(precios ? { "Valorado (€)": p.importe_valorado, "Autorizado (€)": p.importe_autorizado } : {}),
    Entrada: fFechaHora(p.created_at), "Último cambio": fFechaHora(p.updated_at), Días: diasParte(p),
  }));
  const hojaLineas = [];
  for (const p of partes) for (const [tipo, ls] of [["Valoración", p.lineas_valoracion], ["Autorizado", p.lineas_autorizadas], ["Realizado", p.lineas_realizadas]])
    for (const l of ls || []) hojaLineas.push({ Expediente: p.expediente, Cliente: p.nombre, Tipo: tipo, Código: l.codigo, Descripción: l.descripcion, Cantidad: Number(l.cantidad),
      ...(precios ? { "Precio (€)": Number(l.precio), "Dto %": Number(l.dto) || 0, "Importe (€)": importeLinea(l) } : {}) });
  const hojaHist = eventos.map((e) => ({ Expediente: exp.get(e.parte_id)?.expediente ?? "", Cliente: exp.get(e.parte_id)?.nombre ?? "",
    Fecha: fFechaHora(e.created_at), Fase: e.estado ? estadoInfo(e.estado).nombre : "Nota", Nota: e.nota ?? "", Usuario: nombre(e.creado_por) }));
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(hojaPartes), "Partes");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(hojaLineas.length ? hojaLineas : [{ Info: "Sin líneas" }]), "Líneas");
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(hojaHist.length ? hojaHist : [{ Info: "Sin historial" }]), "Historial");
  return new Uint8Array(XLSX.write(wb, { bookType: "xlsx", type: "array" }));
}
const nombreCopia = (ext) => `copia_partes_${new Date().toISOString().slice(0, 10)}.${ext}`;

async function copiaSeguridad() {
  try {
    await conCarga("Preparando copia…", async () => {
      const out = await libroCopia(await api.exportarTodo());
      descargar(new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), nombreCopia("xlsx"));
      const ahora = new Date().toISOString();
      sessionSet("ultimaCopia", ahora);
      CFG.ULTIMA_COPIA = ahora;
      // Se apunta en los ajustes compartidos para que el aviso valga para todos los móviles
      if (esAdmin()) {
        try { await api.fusionarAjustes({ ULTIMA_COPIA: ahora }); } catch { /* no pasa nada */ }
      }
    });
    sheetResumen(false, true);
    toast("Copia descargada", "ok");
  } catch { /* conCarga avisa */ }
}

// ------------------------------------------------------------------ Copia completa (ZIP: Excel + todos los archivos)
const DIAS_COPIA_ARCHIVOS = 30;   // la campana avisa si la última copia completa de archivos tiene más de 30 días
const AVISO_TAMANO_COPIA = 300e6; // a partir de aquí, mejor desde el ordenador (el ZIP se monta en memoria)
async function cargarFflate() {
  if (window.fflate) return;
  await new Promise((ok, ko) => {
    const sc = document.createElement("script");
    sc.src = "https://cdn.jsdelivr.net/npm/fflate@0.8.2/umd/index.js";
    sc.integrity = "sha384-DT0Ls0mO7JmjTnT+oBuMhEJzYJO1zUqzuuMXNdnOmOQRIpN2BgSjvBV/j50NngIT";
    sc.crossOrigin = "anonymous";
    sc.onload = ok; sc.onerror = () => ko(new Error("No se pudo cargar el generador de ZIP (¿sin conexión?)"));
    document.head.appendChild(sc);
  });
}
const fTam = (b) => b >= 1e6 ? `${(b / 1e6).toLocaleString("es-ES", { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1e3))} kB`;
// Nombres de carpeta sin tildes ni caracteres raros, para que el ZIP se abra bien en cualquier ordenador
const sinRaros = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w .,()-]+/g, "_").replace(/\s+/g, " ").trim().slice(0, 50);

async function copiaCompleta() {
  let lista, datos;
  try {
    lista = await conCarga("Contando archivos…", () => api.listarArchivos());
  } catch { return; }
  const total = lista.reduce((a, x) => a + x.size, 0);
  const movil = matchMedia("(pointer: coarse)").matches;
  if (!confirm(`Se van a descargar ${lista.length} archivos (${fTam(total)}), más la copia en Excel, en un ZIP.\n`
    + `Tarda unos minutos: no salgas de la app mientras tanto.`
    + (total > AVISO_TAMANO_COPIA ? `\n\n⚠️ Es mucho para montarlo en ${movil ? "el móvil" : "el navegador"}: si puedes, hazlo desde el ordenador.` : "")
    + `\n\n¿Empezar?`)) return;

  const resultados = new Array(lista.length);
  cargando(true, "Preparando la copia en Excel…");
  try {
    datos = await api.exportarTodo();
    const xlsx = await libroCopia(datos);
    // Descarga de 3 en 3 (con más, Supabase a veces responde "Too many connections"); cada archivo se intenta
    // hasta 3 veces, esperando 1 y 3 segundos entre intentos, y se comprueba que pesa lo mismo que en Supabase
    const ESPERAS = [0, 1000, 3000];
    const uno = async (a) => {
      let motivo = "";
      for (const espera of ESPERAS) {
        if (espera) await new Promise((r) => setTimeout(r, espera));
        try {
          const b = await api.descargarArchivo(a.path);
          if (!b) throw new Error("vacío");
          if (a.size && b.size !== a.size) throw new Error(`descarga cortada (${b.size} de ${a.size} bytes)`);
          return { ok: true, datos: new Uint8Array(await b.arrayBuffer()) };
        } catch (e) { motivo = e.message || "error"; }
      }
      return { ok: false, motivo };
    };
    let siguiente = 0, hechos = 0;
    const trabajador = async () => {
      while (siguiente < lista.length) {
        const k = siguiente++;
        resultados[k] = await uno(lista[k]);
        cargando(true, `Descargando archivos: ${++hechos} de ${lista.length}…`);
      }
    };
    cargando(true, `Descargando archivos: 0 de ${lista.length}…`);
    await Promise.all([1, 2, 3].map(trabajador));

    cargando(true, "Montando el ZIP…");
    await cargarFflate();
    await new Promise((r) => setTimeout(r, 50));   // que se vea el mensaje antes del trabajo pesado
    const partes = new Map(datos.partes.map((p) => [p.id, p]));
    const fotoDe = new Map((datos.fotos || []).map((f) => [f.path, f]));
    const carpetaDe = (id) => {
      const p = partes.get(id);
      if (!p) return `sin_parte_${sinRaros(id).slice(0, 8)}`;
      return `${p.borrado_at ? "PAPELERA_" : ""}${[p.aseguradora, p.expediente, p.nombre].map(sinRaros).filter(Boolean).join("_")}_${id.slice(0, 8)}`;
    };
    const TIPOS = { antes: "Foto antes", despues: "Foto después", firmado: "Parte firmado", boceto: "Boceto", otra: "Otra foto" };
    const queEs = (ruta, p) => {
      const nombre = ruta.split("/").pop(), f = fotoDe.get(ruta);
      if (f) return TIPOS[f.tipo] || "Foto";
      if (p?.documento_path === ruta) return "Documento original";
      if (p?.firma_path === ruta) return "Firma del cliente";
      if (/^documento/i.test(nombre)) return "Documento anterior";
      if (/\.pdf$/i.test(nombre)) return "Informe PDF";
      return "Otro";
    };
    const zip = {}, filas = [], fallos = [];
    lista.forEach((a, k) => {
      const [id, ...resto] = a.path.split("/");
      const carpeta = resto.length ? carpetaDe(id) : "", nombre = resto.length ? resto.join("/") : id;
      const r = resultados[k];
      if (r.ok) zip[`archivos/${carpeta ? carpeta + "/" : ""}${nombre}`] = [r.datos, { level: 0 }];   // fotos y PDF ya van comprimidos
      else fallos.push({ ruta: a.path, motivo: r.motivo });
      filas.push([carpeta, nombre, queEs(a.path, partes.get(id)), (a.size / 1e3).toLocaleString("es-ES", { maximumFractionDigits: 0 }), r.ok ? "OK" : `FALLO: ${r.motivo}`, a.path]);
    });
    const hoy = new Date();
    const csv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const indice = "﻿" + [["Carpeta", "Archivo", "Qué es", "Tamaño (kB)", "Estado", "Ruta en Supabase"], ...filas].map((f) => f.map(csv).join(";")).join("\r\n");
    const okN = lista.length - fallos.length, okBytes = lista.reduce((s, a, k) => s + (resultados[k].ok ? a.size : 0), 0);
    const leeme = "﻿" + [
      `COPIA COMPLETA · Partes · ${fFechaHora(hoy.toISOString())}`, "",
      fallos.length
        ? `⚠️ COPIA INCOMPLETA: ${fallos.length} de ${lista.length} archivos NO se han podido descargar (ver la lista al final y la columna Estado de INDICE.csv). Repite la copia: suele ser la conexión o que Supabase estaba saturado en ese momento.`
        : `✅ Copia completa: ${lista.length} de ${lista.length} archivos descargados y comprobados.`,
      "",
      `Archivos en el ZIP: ${okN} (${fTam(okBytes)}) de ${lista.length} (${fTam(total)}).`,
      `Partes: ${datos.partes.length} (${datos.partes.filter((p) => p.borrado_at).length} en la papelera).`, "",
      "Contenido:",
      `- ${nombreCopia("xlsx")}: la copia en Excel de siempre (partes, líneas e historial).`,
      "- INDICE.csv: una fila por archivo, con lo que es y si se ha descargado bien (se abre con Excel).",
      "- archivos/: una carpeta por parte, con nombre aseguradora_expediente_cliente_código.",
      "  Las que empiezan por PAPELERA_ son partes que están en la papelera.",
      ...(fallos.length ? ["", "ARCHIVOS QUE FALTAN:", ...fallos.map((f) => `- ${f.ruta}: ${f.motivo}`)] : []),
    ].join("\r\n");
    zip["LEEME.txt"] = [fflate.strToU8(leeme), { level: 6 }];
    zip["INDICE.csv"] = [fflate.strToU8(indice), { level: 6 }];
    zip[nombreCopia("xlsx")] = [xlsx, { level: 0 }];   // un .xlsx ya es un ZIP
    const nombreZip = `copia_completa_${hoy.toISOString().slice(0, 10)}${fallos.length ? `_INCOMPLETA_${fallos.length}_fallos` : ""}.zip`;
    descargar(new Blob([fflate.zipSync(zip)], { type: "application/zip" }), nombreZip);

    // La copia en Excel de dentro siempre está completa; la de archivos solo cuenta si no ha fallado ninguno
    const ahora = hoy.toISOString();
    sessionSet("ultimaCopia", ahora); CFG.ULTIMA_COPIA = ahora;
    if (!fallos.length) CFG.ULTIMA_COPIA_ARCHIVOS = ahora;
    try { await api.fusionarAjustes({ ULTIMA_COPIA: ahora, ...(fallos.length ? {} : { ULTIMA_COPIA_ARCHIVOS: ahora }) }); } catch { /* no pasa nada */ }
    cargando(false);
    sheetResumen(false, true);
    if (!fallos.length) { toast(`✅ Copia completa: ${lista.length} archivos (${fTam(total)}) + Excel`, "ok"); return; }
    abrirSheet(`
      <h2 style="color:#b91c1c">⚠️ Copia incompleta</h2>
      <p>No se han podido descargar <b>${fallos.length}</b> de ${lista.length} archivos. El ZIP se ha guardado como <b>${esc(nombreZip)}</b>; en <b>LEEME.txt</b> e <b>INDICE.csv</b> están marcados los que faltan.</p>
      <p><b>Repite la copia</b> para tener una completa. Suele ser la conexión o que Supabase estaba saturado en ese momento.</p>
      <ul class="suave" style="max-height:40vh;overflow:auto">${fallos.map((f) => `<li>${esc(f.ruta)} — ${esc(f.motivo)}</li>`).join("")}</ul>
      <button class="btn primario ancho" data-cerrar>Entendido</button>`);
  } catch (e) {
    console.error(e); toast("No se pudo hacer la copia: " + (e.message || "error"), "error");
  } finally { cargando(false); }
}

// ------------------------------------------------------------------ Gasto de la IA
async function pintarUsoIA() {
  const cont = $("#usoIA"); if (!cont) return;
  const hoy = new Date(), m0 = new Date(hoy.getFullYear(), hoy.getMonth(), 1), m1 = new Date(hoy.getFullYear(), hoy.getMonth() - 1, 1);
  let filas;
  try { filas = await api.usoIA(m1.toISOString()); }
  catch { cont.innerHTML = '<p class="suave">Aún no hay datos de gasto (se empiezan a contar desde esta versión).</p>'; return; }
  const usd = (n) => n.toLocaleString("es-ES", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + " $";
  const resumen = (xs) => {
    const cl = xs.filter((x) => x.proveedor !== "gemini"), ge = xs.length - cl.length;
    const total = xs.reduce((a, x) => a + Number(x.coste_usd || 0), 0);
    const conPrecio = cl.filter((x) => x.coste_usd != null).length;
    return { n: xs.length, cl: cl.length, ge, total, media: conPrecio ? total / conPrecio : 0 };
  };
  const sinPrecio = filas.filter((x) => x.coste_usd == null && x.proveedor !== "gemini");
  const este = resumen(filas.filter((x) => new Date(x.created_at) >= m0));
  const ant = resumen(filas.filter((x) => new Date(x.created_at) < m0));
  const mes = (d) => d.toLocaleDateString("es-ES", { month: "long" });
  cont.innerHTML = `
    <div class="kpis">
      <div class="kpi"><b>${este.n}</b><span>lecturas en ${mes(hoy)}</span></div>
      <div class="kpi"><b>${usd(este.total)}</b><span>gastado en ${mes(hoy)}</span></div>
      <div class="kpi"><b>${este.media ? este.media.toLocaleString("es-ES", { minimumFractionDigits: 3, maximumFractionDigits: 3 }) + " $" : "—"}</b><span>media por lectura (Claude)</span></div>
    </div>
    ${sinPrecio.length ? `<p class="aviso-rojo">⚠️ ${sinPrecio.length} lectura${sinPrecio.length > 1 ? "s" : ""} con un modelo sin precio (<b>${esc([...new Set(sinPrecio.map((x) => x.modelo))].join(", "))}</b>): no se están sumando al gasto. Añade su tarifa en "Tarifas de la IA".</p>` : ""}
    <p class="suave">${este.cl} con Claude${este.ge ? ` · ${este.ge} con Gemini (gratis)` : ""}. ${mes(m1).charAt(0).toUpperCase() + mes(m1).slice(1)}: ${ant.n} lecturas · ${usd(ant.total)}.</p>`;
}

// ------------------------------------------------------------------ Espacio usado
async function pintarEspacio() {
  const cont = $("#espacio"); if (!cont) return;
  let u;
  try { u = await api.usoAlmacenamiento(); } catch { cont.innerHTML = '<p class="suave">No se pudo consultar el espacio.</p>'; return; }
  if (!u) { cont.innerHTML = '<p class="suave">Sin datos.</p>'; return; }
  const mb = (b) => (b / 1048576).toLocaleString("es-ES", { maximumFractionDigits: b > 1e8 ? 0 : 1 }) + " MB";
  const barra = (usado, total, txt) => {
    const pct = Math.min(100, Math.round(usado / total * 100));
    const col = pct >= 90 ? "#dc2626" : pct >= 75 ? "#f59e0b" : "#16a34a";
    return `<div class="espacio-fila"><div class="h3-fila"><span>${txt}</span><b>${mb(usado)} de ${mb(total)} · ${pct}%</b></div>
      <div class="barra-prog"><i style="width:${pct}%;background:${col}"></i></div></div>`;
  };
  const LIM_ARCH = 1024 * 1048576, LIM_BD = 500 * 1048576;
  const pctA = u.archivos_bytes / LIM_ARCH;
  const medio = u.archivos_n ? u.archivos_bytes / u.archivos_n : 0;
  const quedan = medio ? Math.max(0, Math.floor((LIM_ARCH - u.archivos_bytes) / medio)) : null;
  cont.innerHTML = barra(u.archivos_bytes, LIM_ARCH, `Fotos y documentos (${u.archivos_n.toLocaleString("es-ES")} archivos)`)
    + barra(u.bd_bytes, LIM_BD, "Datos de los partes")
    + `<p class="suave">Límites del plan gratuito de Supabase.${quedan != null ? ` Al ritmo actual caben unos <b>${quedan.toLocaleString("es-ES")}</b> archivos más.` : ""}</p>`
    + (pctA >= 0.75 ? `<p class="aviso-rojo">⚠️ El espacio para fotos se está llenando. Descarga una copia de seguridad y avísame para ampliar o limpiar fotos antiguas.</p>` : "");
}

async function cargarXLSX() {
  if (window.XLSX) return;
  await new Promise((ok, ko) => {
    const sc = document.createElement("script");
    sc.src = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
    sc.integrity = "sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw";
    sc.crossOrigin = "anonymous";
    sc.onload = ok; sc.onerror = () => ko(new Error("No se pudo cargar el generador de Excel (¿sin conexión?)"));
    document.head.appendChild(sc);
  });
}

// ------------------------------------------------------------------ Facturación mensual
const DIAS_COBRO = () => Number(CFG.DIAS_COBRO ?? 60);
const IVA_FACT = () => Number(CFG.IVA_FACTURA ?? 21);
const conIVA = (base) => { const iva = Math.round(base * IVA_FACT()) / 100; return { base, iva, total: Math.round((base + iva) * 100) / 100 }; };
// Lo que se factura: los códigos autorizados; si no hay, el importe autorizado; si no, lo realizado; si no, lo valorado.
// Un parte cerrado sin hacer el trabajo (fin de servicio) solo factura lo que se eligió al cerrarlo (lineas_realizadas), o nada.
function importeParte(p) {
  if (p.cierre) return p.cierre.facturar ? totalesLineas(p.lineas_realizadas || [], 0).base : 0;
  if ((p.lineas_autorizadas || []).length) return totalesLineas(p.lineas_autorizadas, 0).base;
  if (p.importe_autorizado != null) return Number(p.importe_autorizado);
  if ((p.lineas_realizadas || []).length) return totalesLineas(p.lineas_realizadas, 0).base;
  if ((p.lineas_valoracion || []).length) return totalesLineas(p.lineas_valoracion, 0).base;
  if (p.importe_valorado != null) return Number(p.importe_valorado);
  return null;
}
// Las líneas que van en la factura (mismo orden que importeParte)
const lineasFactura = (p) => p.cierre ? (p.cierre.facturar ? p.lineas_realizadas || [] : []) : [p.lineas_autorizadas, p.lineas_realizadas, p.lineas_valoracion].find((l) => (l || []).length) || [];
// Fin de servicio: por qué se cierra un parte sin hacer el trabajo
const MOTIVOS_CIERRE = [
  { id: "rechazado",   nombre: "El cliente lo rechaza",        corto: "Rechazado" },
  { id: "anulado",     nombre: "La compañía lo anula",          corto: "Anulado" },
  { id: "indemnizado", nombre: "Acepta una indemnización",      corto: "Indemnizado" },
  { id: "otro",        nombre: "Otro motivo",                   corto: "Cerrado" },
];
const motivoCierre = (c) => MOTIVOS_CIERRE.find((m) => m.id === c?.motivo) ?? MOTIVOS_CIERRE[3];
const textoCierre = (c) => c ? `${motivoCierre(c).corto}${c.motivo === "otro" && c.motivo_txt ? `: ${c.motivo_txt}` : ""}` : "";
const diaAISO = (d) => (d ? new Date(`${d}T12:00:00`).toISOString() : null);
// Día en que se hizo una foto: fecha EXIF de la cámara (DateTimeOriginal) o, si no la tiene, la fecha del archivo
async function fechaDeFoto(file) {
  try {
    const v = new DataView(await file.slice(0, 256 * 1024).arrayBuffer());
    if (v.getUint16(0) === 0xFFD8) {
      for (let o = 2; o < v.byteLength - 4;) {
        const marca = v.getUint16(o), largo = v.getUint16(o + 2);
        if (marca === 0xFFE1 && v.getUint32(o + 4) === 0x45786966) {   // "Exif"
          const t = o + 10, le = v.getUint16(t) === 0x4949;
          const u16 = (x) => v.getUint16(t + x, le), u32 = (x) => v.getUint32(t + x, le);
          const buscar = (ifd, tag) => { const n = u16(ifd); for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; if (u16(e) === tag) return u32(e + 8); } return null; };
          const ifd0 = u32(4), exif = buscar(ifd0, 0x8769);
          const off = (exif && buscar(exif, 0x9003)) || buscar(ifd0, 0x0132);
          if (off) {
            const txt = String.fromCharCode(...new Uint8Array(v.buffer, t + off, 10));   // "AAAA:MM:DD"
            if (/^\d{4}:\d{2}:\d{2}$/.test(txt)) return txt.replace(/:/g, "-");
          }
          break;
        }
        if ((marca & 0xFF00) !== 0xFF00) break;
        o += 2 + largo;
      }
    }
  } catch { /* sin EXIF */ }
  return file.lastModified ? new Date(file.lastModified).toLocaleDateString("sv-SE") : null;
}

// Al saltar a una fase, se anotan también las anteriores que faltaban, en su orden, unos segundos antes cada una
// prog.n = eventos ya guardados: si falla a mitad, al reintentar no se repiten
async function anotarFase(p, destino, nota, prog = { n: 0 }) {
  const desde = idxEstado(p.estado), hasta = idxEstado(destino);
  const ahora = Date.now();
  const faltan = destino && hasta > desde + 1 ? ESTADOS.slice(desde + 1, hasta) : [];
  for (let i = prog.n; i < faltan.length; i++) {
    await api.anadirEvento(p.id, faltan[i].id, "Marcado automáticamente al pasar a una fase posterior.",
      new Date(ahora - (faltan.length - i) * 1000).toISOString());   // segundos antes: el orden queda siempre el establecido
    prog.n = i + 1;
  }
  if (prog.n <= faltan.length) { await api.anadirEvento(p.id, destino, nota, new Date(ahora).toISOString()); prog.n = faltan.length + 1; }
}

// ---- Marcar partes hechos rápido (uno, varios o revisando los atascados)
const hoyDia = () => new Date().toLocaleDateString("sv-SE");
// Fecha propuesta del trabajo: la de la última cita si ya pasó; si no, hoy
function fechaPropuesta(p) {
  if (p.fecha_cita) { const d = new Date(p.fecha_cita).toLocaleDateString("sv-SE"); if (d <= hoyDia()) return d; }
  return hoyDia();
}
const avisosHecho = (p) => [
  !esConexion(p) && importeParte(p) == null ? "sin importe" : "",
  !esConexion(p) && !(p.lineas_autorizadas || []).length && !(p.lineas_valoracion || []).length ? "sin códigos" : "",
].filter(Boolean);

async function marcarHechos(lista, diaDe) {
  let n = 0;
  await conCarga("Marcando…", async () => {
    for (const p of lista) {
      cargando(true, `Marcando ${++n} de ${lista.length}…`);
      const realizado_at = diaDe(p) === hoyDia() ? new Date().toISOString() : diaAISO(diaDe(p));
      await api.actualizarParte(p.id, { estado: "realizado", realizado_at });
      await anotarFase(p, "realizado", "Marcado como hecho desde la lista (sin fotos ni firma).");
      Object.assign(p, { estado: "realizado", realizado_at });
    }
  });
  toast(lista.length === 1 ? "Marcado como realizado" : `${lista.length} partes marcados como realizados`, "ok");
}

// Alta rápida de un parte que ya está hecho: lo mínimo para facturarlo y luego sus códigos
function sheetAltaHecho() {
  const opc = [...new Set(CFG.ASEGURADORAS)].filter(Boolean);
  const s = abrirSheet(`
    <h2>✓ Parte ya hecho</h2>
    <form id="fAltaHecho" class="form">
      <label>Aseguradora<select name="aseguradora" required><option value="">— Elegir —</option>${opc.map((a) => `<option>${esc(a)}</option>`).join("")}</select></label>
      <label>Nº expediente<input name="expediente" required autocomplete="off"></label>
      <label>Nombre del cliente <small class="suave">(opcional)</small><input name="nombre" autocomplete="off"></label>
      <label>Dirección<input name="direccion" required autocomplete="off"></label>
      <label>Población<input name="poblacion" autocomplete="off"></label>
      <label>Fecha en que se hizo<input type="date" name="dia" value="${hoyDia()}" max="${hoyDia()}" required></label>
      <p class="suave">Al guardar se abren los <b>códigos realizados</b> para añadirlos.</p>
      <div class="pie-form"><button type="button" class="btn" data-cerrar>Cancelar</button><button type="submit" class="btn primario" style="--c:#16a34a">Guardar y poner códigos</button></div>
    </form>`);
  $("#fAltaHecho", s).addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    const dia = f.dia; delete f.dia;
    for (const k in f) f[k] = String(f[k]).trim() || null;
    const realizado_at = dia === hoyDia() ? new Date().toISOString() : diaAISO(dia);
    // ¿Ya existe ese expediente?
    const ya = (await buscarRepetidos({ aseguradora: f.aseguradora, expediente: f.expediente })).find((r) => r.fuerte && !r.p.borrado_at)?.p;
    if (ya) {
      if (ya.estado === "realizado") { alert(`Ya tienes el expediente ${f.expediente} (${ya.nombre || "sin nombre"}): ${infoParte(ya)}.\n\nNo se crea otro.`); return; }
      if (!confirm(`Ya tienes el expediente ${f.expediente} (${ya.nombre || "sin nombre"}): ${infoParte(ya)}.\n\n¿Marcar ese como hecho en vez de crear otro?`)) return;
      cerrarSheet();
      try { if (ya.estado !== "realizado") await marcarHechos([ya], () => dia); } catch { return; }
      location.hash = `/lineas/${ya.id}/realizados`; return;
    }
    const datos = aMayus({ ...f, estado: "realizado", realizado_at });
    datos.tipo = detectarTipo(datos);
    cerrarSheet();
    try {
      const n = await conCarga("Guardando…", async () => {
        const n = await api.crearParte(datos);
        await anotarFase({ ...n, estado: "recibido" }, "realizado", "Alta rápida de un parte ya hecho.");
        return n;
      });
      S.partes = [n, ...(S.partes || [])];
      toast("Parte guardado como hecho. Ahora pon los códigos.", "ok");
      location.hash = `/lineas/${n.id}/realizados`;
    } catch { /* conCarga avisa */ }
  });
}

function sheetHechoRapido(lista, alTerminar) {
  const uno = lista.length === 1;
  const s = abrirSheet(`
    <h2>✓ Marcar ${uno ? "como realizado" : `${lista.length} partes como realizados`}</h2>
    <div class="hecho-lista">${lista.map((p) => `<div><b>${esc(p.nombre || "Sin nombre")}</b> <small>${esc(p.aseguradora || "")} ${esc(p.expediente || "")} · ${estadoInfo(p.estado).nombre}</small>
      ${avisosHecho(p).length ? `<small class="rojo"> ⚠️ ${avisosHecho(p).join(", ")}</small>` : ""}</div>`).join("")}</div>
    <form id="fHecho" class="form">
      ${uno ? "" : `<label class="check"><input type="radio" name="modo" value="cita" checked> Cada uno con la fecha de su cita (si no tiene, hoy)</label>
      <label class="check"><input type="radio" name="modo" value="misma"> La misma fecha para todos</label>`}
      <label id="lDia" ${uno ? "" : 'class="oculto"'}>Fecha en que se hizo el trabajo<input type="date" name="dia" value="${fechaPropuesta(lista[0])}" max="${hoyDia()}"></label>
      ${uno && lista[0].fecha_cita && fechaPropuesta(lista[0]) !== hoyDia() ? '<small class="suave">Propuesta: la fecha de su última cita.</small>' : ""}
      <p class="suave">Se marca sin fotos ni firma. Si luego tienes la foto del parte firmado, añádela desde la ficha.</p>
      <div class="pie-form"><button type="button" class="btn" data-cerrar>Cancelar</button><button type="submit" class="btn primario" style="--c:#16a34a">Marcar ${uno ? "" : `(${lista.length})`}</button></div>
    </form>`);
  $$("input[name=modo]", s).forEach((r) => r.addEventListener("change", () => $("#lDia", s).classList.toggle("oculto", r.value !== "misma" || !r.checked)));
  $("#fHecho", s).addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const misma = uno || f.get("modo") === "misma";
    const dia = f.get("dia") || hoyDia();
    cerrarSheet();
    try { await marcarHechos(lista, (p) => (misma ? dia : fechaPropuesta(p))); } catch { /* conCarga avisa */ }
    alTerminar?.();
  });
}

// Partes que probablemente ya están hechos y nadie ha marcado
const POSPUESTOS = () => { try { return JSON.parse(sessionGet("revPospuestos") || "{}"); } catch { return {}; } };
function candidatosRevision() {
  const pos = POSPUESTOS(), ahora = Date.now();
  return (S.partes || []).filter((p) => {
    if (p.estado === "realizado" || p.borrado_at) return false;
    if (pos[p.id] && pos[p.id] > ahora) return false;
    const autorizadoViejo = p.estado === "autorizado" && (ahora - new Date(p.updated_at)) / 864e5 > 5;
    const citaPasada = p.fecha_cita && idxEstado(p.estado) >= idxEstado("valorado") && (ahora - new Date(p.fecha_cita)) / 864e5 > 1;
    return autorizadoViejo || citaPasada;
  }).sort((a, b) => (a.updated_at || "").localeCompare(b.updated_at || ""));
}

async function vistaRevision() {
  try { S.partes = await api.listarPartes(); } catch { /* lo que haya */ }
  app.innerHTML = `
  <header class="barra">
    <button class="icono" id="volver" aria-label="Volver">${I.back}</button>
    <h1>¿Están hechos?</h1><span></span>
  </header>
  <main id="rev" class="revision"></main>`;
  $("#volver").onclick = () => (location.hash = "/");
  const pinta = () => {
    const lista = candidatosRevision();
    const p = lista[0];
    if (!p) { $("#rev").innerHTML = '<div class="vacio">✅ No queda ningún parte por revisar.<br><a href="#/">Volver a la lista</a></div>'; return; }
    $("#rev").innerHTML = `
      <p class="suave">Quedan <b>${lista.length}</b>. Autorizados hace más de 5 días o con la cita ya pasada.</p>
      <section class="tarjeta rev-card">
        <div class="parte-top"><span class="aseg" style="--ase:${colorAseg(p.aseguradora)}">${esc(p.aseguradora || "")}</span><span class="exp">${esc(p.expediente || "")}</span>
          <span class="estado" style="--c:${estadoInfo(p.estado).color}">${estadoInfo(p.estado).nombre}</span></div>
        <div class="parte-nombre">${esc(tituloParte(p))}</div>
        <div class="parte-dir">${esc([p.nombre ? p.direccion : "", p.poblacion].filter(Boolean).join(", "))}</div>
        ${p.averia ? `<div class="parte-averia">${esc(p.averia)}</div>` : ""}
        <p class="suave">${p.fecha_cita ? `Última cita: ${fFechaHora(p.fecha_cita)} · ` : ""}Último cambio ${hace(p.updated_at)}${avisosHecho(p).length ? ` · <span class="rojo">⚠️ ${avisosHecho(p).join(", ")}</span>` : ""}</p>
        <label>Fecha del trabajo<input type="date" id="revDia" value="${fechaPropuesta(p)}" max="${hoyDia()}"></label>
        <div class="rev-botones">
          <button class="btn primario grande" id="revSi" style="--c:#16a34a">✓ Hecho</button>
          <button class="btn grande" id="revNo">Aún no</button>
          <a class="btn grande" href="#/parte/${p.id}">Abrir</a>
        </div>
        <p class="suave">«Aún no» lo quita de esta lista durante 7 días.</p>
      </section>`;
    $("#revSi").onclick = async () => { const dia = $("#revDia").value || hoyDia(); try { await marcarHechos([p], () => dia); } catch { return; } pinta(); };
    $("#revNo").onclick = () => { const pos = POSPUESTOS(); pos[p.id] = Date.now() + 7 * 864e5; sessionSet("revPospuestos", JSON.stringify(pos)); pinta(); };
  };
  pinta();
}

// ---- Partes ya facturados: se puede cambiar todo, pero avisando (factura_enviada: true / false / null = no consta)
const envioFactura = (p) => p.factura_enviada === true ? `enviada a ${DEST.nombre} el ${fFecha(p.facturado_at)}`
  : p.factura_enviada === false ? "sin enviar" : "envío: no consta";
function avisoFactura(p) {
  if (!p.factura_ref) return "";
  return `<div class="aviso factura-info">🧾 En la factura <b>${esc(p.factura_ref)}</b>${p.facturado_at ? ` (${fFecha(p.facturado_at)})` : ""} · ${envioFactura(p)}${p.cobrado_at ? ` · cobrada el ${fFecha(p.cobrado_at)}` : ""}</div>`;
}
// Antes de guardar algo que cambia lo facturado: sin enviar, solo avisa; enviada o no consta, pide confirmación
function puedeCambiarFacturado(p, que) {
  if (!p?.factura_ref) return true;
  if (p.factura_enviada === false) { toast(`Está en la factura ${p.factura_ref} (sin enviar): la relación saldrá con el cambio`, "ok"); return true; }
  const como = p.factura_enviada ? `ya se envió a ${DEST.nombre} el ${fFecha(p.facturado_at)}` : `puede que ya se enviara a ${DEST.nombre} (no consta)`;
  return confirm(`⚠️ Este parte está en la factura ${p.factura_ref}, que ${como}.\nSi cambias ${que}, no coincidirá con lo enviado.\n\n¿Guardar igualmente?`);
}
// Y después, si la factura no estaba solo marcada, queda anotado en el historial
async function anotarCambioFacturado(p, que) {
  if (!p?.factura_ref || p.factura_enviada === false) return;
  try { await api.anadirEvento(p.id, null, `Cambiado ${que} con el parte ya en la factura ${p.factura_ref} (${envioFactura(p)}).`); } catch { /* no impide el cambio */ }
}

function sheetFechaRealizado(p, alGuardar) {
  const hoy = new Date().toLocaleDateString("sv-SE");
  const s = abrirSheet(`
    <h2>📅 Fecha del trabajo</h2>
    <p class="suave">${esc(p.nombre || "")} · ${esc(p.aseguradora || "")} ${esc(p.expediente || "")}</p>
    <form id="fFechaR" class="form">
      <label>Día en que se hizo el trabajo<input type="date" name="dia" required value="${new Date(p.realizado_at || Date.now()).toLocaleDateString("sv-SE")}" max="${hoy}"></label>
      <p class="suave">El parte entra en la facturación del mes de esta fecha.${p.factura_ref ? ` <b>Ojo:</b> ya está en la factura ${esc(p.factura_ref)}.` : ""}</p>
      <div class="pie-form"><button type="button" class="btn" data-cerrar>Cancelar</button><button type="submit" class="btn primario">Guardar</button></div>
    </form>`);
  $("#fFechaR", s).addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const dia = new FormData(ev.target).get("dia");
    const realizado_at = diaAISO(dia);
    if (!puedeCambiarFacturado(p, "la fecha de terminado")) return;
    cerrarSheet();
    const cambios = { realizado_at, ...mesFacturaAlCambiarFecha(p, realizado_at) };
    try {
      await conCarga("Guardando…", () => api.actualizarParte(p.id, cambios));
      await anotarCambioFacturado(p, "la fecha de terminado");
      Object.assign(p, cambios);
      toast(`Fecha cambiada: cuenta en ${nombreMes(mesEfectivo(p)).toLowerCase()}`, "ok");
      alGuardar?.();
    } catch { /* conCarga avisa */ }
  });
}
const mesDe = (iso) => iso ? new Date(iso).toLocaleDateString("sv-SE").slice(0, 7) : "";
// El mes en que se factura: el elegido a mano o, si no hay, el mes en que se terminó.
const mesEfectivo = (p) => p.mes_factura || mesDe(p.realizado_at);
// Si se cambia la fecha de terminado a otro mes, el mes de factura guardado deja de valer:
// se quita para que el parte cuente en el mes de la fecha nueva.
const mesFacturaAlCambiarFecha = (p, realizado_at) =>
  p.mes_factura && realizado_at && mesDe(realizado_at) !== p.mes_factura ? { mes_factura: null } : {};
function selectorMesFactura(p) {
  const base = new Date(); base.setDate(15);
  const meses = [];
  for (let d = 2; d >= -6; d--) { const m = new Date(base); m.setMonth(base.getMonth() + d); meses.push(m.toLocaleDateString("sv-SE").slice(0, 7)); }
  if (p.mes_factura && !meses.includes(p.mes_factura)) meses.push(p.mes_factura);
  return `<select class="fact-mes" data-mesfact="${p.id}" aria-label="Mes de factura"><option value="">Mes en que se terminó</option>${meses.map((m) => `<option value="${m}" ${m === p.mes_factura ? "selected" : ""}>Facturar en ${nombreMes(m).toLowerCase()}</option>`).join("")}</select>`;
}
const nombreMes = (k) => { const [a, m] = k.split("-"); const t = new Date(+a, +m - 1, 1).toLocaleDateString("es-ES", { month: "long", year: "numeric" }); return t.charAt(0).toUpperCase() + t.slice(1); };
const sumarDias = (fecha, d) => { const x = new Date(fecha + "T12:00:00"); x.setDate(x.getDate() + d); return x; };

function datosFacturacion() {
  // Los cerrados sin facturar nada (fin de servicio) no van a la facturación
  const term = (S.partes || []).filter((p) => p.estado === "realizado" && !esConexion(p) && !(p.cierre && !p.cierre.facturar));
  const mesActual = mesDe(new Date().toISOString());
  const sinFacturarAnteriores = term.filter((p) => !p.factura_ref && p.realizado_at && mesEfectivo(p) < mesActual);
  const facturas = new Map();
  for (const p of term.filter((x) => x.factura_ref)) {
    const k = p.factura_ref + "|" + (p.facturado_at || "");
    if (!facturas.has(k)) facturas.set(k, { ref: p.factura_ref, fecha: p.facturado_at, partes: [], cobrado: p.cobrado_at });
    facturas.get(k).partes.push(p);
  }
  const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
  const lista = [...facturas.values()].map((f) => ({ ...f, total: conIVA(f.partes.reduce((a, p) => a + (importeParte(p) || 0), 0)).total,
    vence: f.fecha ? sumarDias(f.fecha, DIAS_COBRO()) : null, cobrado: f.partes.every((p) => p.cobrado_at) ? f.partes[0].cobrado_at : null }))
    .map((f) => ({ ...f, dias: f.vence ? Math.floor((f.vence - hoy) / 864e5) : null }))
    .sort((a, b) => (b.fecha || "").localeCompare(a.fecha || ""));
  return { term, sinFacturarAnteriores, facturas: lista };
}

async function vistaFacturacion() {
  try { S.partes = await api.listarPartes(); } catch { /* se usa lo que haya */ }
  let mes = sessionGet("factMes") || mesDe(new Date().toISOString());
  // Si vuelves de abrir un parte desde aquí, se recupera lo que tenías marcado y dónde estabas
  const vuelta = S.factVuelta && S.factVuelta.mes === mes ? S.factVuelta : null;
  S.factVuelta = null;
  const sel = new Set(vuelta ? vuelta.ids : []);
  const abiertos = new Set(vuelta ? vuelta.abiertos : []);
  app.innerHTML = `
  <header class="barra">
    <button class="icono" id="volver" aria-label="Volver">${I.back}</button>
    <h1>Facturación mensual</h1><span></span>
  </header>
  <main class="fact" id="fact"></main>`;
  $("#volver").onclick = () => (location.hash = "/");
  const pinta = () => {
    const { term, sinFacturarAnteriores, facturas } = datosFacturacion();
    const meses = [...new Set([mesDe(new Date().toISOString()), ...term.map(mesEfectivo).filter(Boolean)])].sort().reverse();
    if (!meses.includes(mes)) mes = meses[0];
    const delMes = term.filter((p) => mesEfectivo(p) === mes).sort((a, b) => (a.realizado_at || "").localeCompare(b.realizado_at || ""));
    if (!sel.size) delMes.filter((p) => !p.factura_ref).forEach((p) => sel.add(p.id));
    const elegidos = delMes.filter((p) => sel.has(p.id));
    const total = elegidos.reduce((a, p) => a + (importeParte(p) || 0), 0);
    const sinImporte = elegidos.filter((p) => importeParte(p) == null).length;
    const pendientes = facturas.filter((f) => !f.cobrado);
    const pendTotal = pendientes.reduce((a, f) => a + f.total, 0);
    const lineasFila = lineasFactura;
    // Cada fila: casilla para marcar, datos (al tocarlos se ven sus códigos) y "Ver ›" para abrir el parte
    const fila = (p) => {
      const imp = importeParte(p), ls = lineasFila(p);
      const est = (p.cobrado_at ? `<em class="ok">Cobrado ${fFecha(p.cobrado_at)}</em>` : p.factura_ref ? `<em>Facturado · ${esc(p.factura_ref)}</em>` : "")
        + (p.factura_ref ? `<button type="button" class="quitar-fact" data-quitar="${p.id}">Quitar de la factura</button>` : "");
      return `<div class="fact-fila ${p.factura_ref ? "facturado" : ""}" data-fila="${p.id}">
        <label class="fact-check"><input type="checkbox" data-id="${p.id}" ${sel.has(p.id) ? "checked" : ""}></label>
        <span class="fact-info" data-desplegar="${p.id}"><b>${esc(tituloParte(p))} <i class="fact-flecha">${abiertos.has(p.id) ? "▾" : "▸"}</i></b><small><button type="button" class="fecha-btn" data-fecha="${p.id}" title="Cambiar la fecha">📅 ${fFecha(p.realizado_at)}</button> · ${esc(p.aseguradora || "")} ${esc(p.expediente || "")}</small><small class="fact-dir">📍 ${esc([p.direccion, [p.codigo_postal, p.poblacion].filter(Boolean).join(" "), p.provincia].filter(Boolean).join(", ") || "Sin dirección")}</small>${est}</span>
        <span class="fact-der"><b class="fact-imp ${imp == null ? "sin" : ""}">${imp == null ? "sin importe" : fEuros(imp)}</b><a class="btn peq fact-ver" href="#/parte/${p.id}" data-ver="${p.id}">Ver ›</a>${selectorMesFactura(p)}</span>
        ${abiertos.has(p.id) ? `<div class="fact-lineas">${ls.length ? ls.map((l) => `<div><span><b>${esc(l.codigo || "—")}</b> ${esc(l.descripcion || "")}</span><span>${Number(l.cantidad) || 0}×<span class="precio"> ${fEuros(importeLinea(l))}</span></span></div>`).join("") : `<p class="suave">Sin códigos. ${esc((p.averia || "").slice(0, 140))}</p>`}</div>` : ""}
      </div>`;
    };
    const porFacturar = delMes.filter((p) => !p.factura_ref), yaFacturados = delMes.filter((p) => p.factura_ref);
    $("#fact").innerHTML = `
      ${sinFacturarAnteriores.length ? `<div class="aviso-rojo">🧾 Hay <b>${sinFacturarAnteriores.length}</b> parte(s) terminados en meses anteriores sin facturar:
        <span class="aviso-meses">${[...new Set(sinFacturarAnteriores.map(mesEfectivo))].sort().map((m) => `<button type="button" class="btn peq" data-irmes="${m}" title="${nombreMes(m)}">${nombreMes(m).replace(/^(\S{3})\S* de (\d{4})$/, "$1 $2")} (${sinFacturarAnteriores.filter((p) => mesEfectivo(p) === m).length}) ›</button>`).join("")}</span></div>` : ""}
      <section class="tarjeta">
        <div class="h3-fila"><h3>Terminados en</h3>
          <select id="fMes">${meses.map((m) => `<option value="${m}" ${m === mes ? "selected" : ""}>${nombreMes(m)}</option>`).join("")}</select></div>
        ${delMes.length ? `
        ${porFacturar.length ? `<h4 class="fact-grupo">Por facturar <b>${porFacturar.length}</b></h4><div class="fact-lista">${porFacturar.map(fila).join("")}</div>` : '<p class="suave">Todos los partes de este mes ya están facturados.</p>'}
        ${yaFacturados.length ? `<h4 class="fact-grupo">Ya facturados <b>${yaFacturados.length}</b></h4><div class="fact-lista">${yaFacturados.map(fila).join("")}</div>` : ""}
        <div class="fact-total"><span>${elegidos.length} seleccionados${sinImporte ? ` · <b class="rojo">${sinImporte} sin importe</b>` : ""}</span>
          <div class="fact-desglose"><span>Base imponible</span><b>${fEuros(total)}</b><span>IVA ${IVA_FACT()}%</span><b>${fEuros(conIVA(total).iva)}</b><span>Total factura</span><b class="grande">${fEuros(conIVA(total).total)}</b></div></div>
        <div class="lista-botones">
          <button class="btn primario grande" id="fEnviar" style="--c:#16a34a" ${elegidos.some((p) => !p.factura_ref) ? "" : "disabled"}>${I.wa}<span><b>Enviar relación y marcar facturado</b><small>Te pide el nº de factura, manda el PDF a ${esc(DEST.nombre)} y cuenta ${DIAS_COBRO()} días para el cobro</small></span></button>
          <button class="btn grande" id="fPDF" ${elegidos.length ? "" : "disabled"}>${I.pdf}<span><b>Solo el PDF</b><small>Ver o descargar sin marcar nada</small></span></button>
          <button class="btn grande" id="fXLS" ${elegidos.length ? "" : "disabled"}>📊<span><b>Relación en Excel</b></span></button>
          <button class="btn texto ancho" id="fMarcar" ${elegidos.some((p) => !p.factura_ref) ? "" : "disabled"}>Solo marcar como facturados (sin enviar)</button>
        </div>` : '<p class="suave">No hay partes terminados en este mes. Un parte cuenta aquí cuando lo marcas como <b>Realizado</b>.</p>'}
      </section>
      <section class="tarjeta">
        <div class="h3-fila"><h3>Pendiente de cobro</h3><b>${fEuros(pendTotal)} <small>IVA incl.</small></b></div>
        ${pendientes.length ? pendientes.map((f) => `
          <div class="factura ${f.dias != null && f.dias < 0 ? "vencida" : ""}">
            <div><b>Factura ${esc(f.ref)}</b><small>${f.fecha ? fFecha(f.fecha) : ""} · ${f.partes.length} partes · ${fEuros(f.total)} (IVA incl.)</small>
              <small>${f.vence ? (f.dias < 0 ? `⚠️ Vencida hace ${-f.dias} días (${fFecha(f.vence)})` : `Cobro previsto ${fFecha(f.vence)} · en ${f.dias} días`) : ""}</small></div>
            <button class="btn peq" data-cobrar="${esc(f.ref)}|${esc(f.fecha || "")}">Cobrada</button>
          </div>`).join("") : '<p class="suave">Nada pendiente de cobro.</p>'}
        ${facturas.filter((f) => f.cobrado).slice(0, 5).map((f) => `<div class="factura cobrada"><div><b>Factura ${esc(f.ref)}</b><small>${fEuros(f.total)} IVA incl. · cobrada ${fFecha(f.cobrado)}</small></div>
          <button class="btn peq texto" data-descobrar="${esc(f.ref)}|${esc(f.fecha || "")}">Deshacer</button></div>`).join("")}
      </section>`;
    $("#fMes").onchange = (e) => { mes = e.target.value; sessionSet("factMes", mes); sel.clear(); pinta(); };
    $$("#fact [data-irmes]").forEach((b) => (b.onclick = () => { mes = b.dataset.irmes; sessionSet("factMes", mes); sel.clear(); pinta(); }));
    $$("#fact [data-mesfact]").forEach((s) => s.addEventListener("change", async () => {
      const p = term.find((x) => x.id === s.dataset.mesfact); if (!p) return;
      const v = s.value || null;
      if (!puedeCambiarFacturado(p, "el mes de factura")) { s.value = p.mes_factura || ""; return; }
      try {
        await conCarga("Guardando…", () => api.actualizarParte(p.id, { mes_factura: v }));
        p.mes_factura = v;
        await anotarCambioFacturado(p, "el mes de factura");
        try { await api.anadirEvento(p.id, null, v ? `Mes de factura: ${nombreMes(v).toLowerCase()}` : "Mes de factura: el mes en que se terminó"); } catch { /* no impide el cambio */ }
        sel.delete(p.id);
        pinta();
      } catch { s.value = p.mes_factura || ""; }
    }));
    $$("#fact .fecha-btn").forEach((b) => b.addEventListener("click", (e) => {
      e.preventDefault(); e.stopPropagation();
      const p = term.find((x) => x.id === b.dataset.fecha); if (p) sheetFechaRealizado(p, () => pinta());
    }));
    // Corregir un parte facturado por error: vuelve a "sin facturar" (y sin cobrar) y queda anotado en su historial
    $$("#fact [data-quitar]").forEach((b) => b.addEventListener("click", async (e) => {
      e.preventDefault(); e.stopPropagation();
      const p = term.find((x) => x.id === b.dataset.quitar); if (!p) return;
      const ref = p.factura_ref;
      if (!confirm(`¿Quitar a ${p.nombre || "este parte"} de la factura ${ref}?\nVolverá a "sin facturar"${p.cobrado_at ? " y se quitará también el cobro" : ""}.`)) return;
      const cambios = { factura_ref: null, facturado_at: null, cobrado_at: null, factura_enviada: null };
      try {
        await conCarga("Guardando…", async () => {
          await api.actualizarParte(p.id, cambios);
          await api.anadirEvento(p.id, null, `Quitado de la factura ${ref}.`);
        });
        Object.assign(p, cambios); sel.delete(p.id);
        toast(`Quitado de la factura ${ref}`, "ok"); pinta();
      } catch { /* conCarga avisa */ }
    }));
    $$("#fact .fact-fila input").forEach((c) => c.onchange = () => { c.checked ? sel.add(c.dataset.id) : sel.delete(c.dataset.id); pinta(); });
    $$("#fact [data-desplegar]").forEach((x) => x.addEventListener("click", (e) => {
      if (e.target.closest("button")) return;   // la fecha y "Quitar de la factura" van aparte
      const id = x.dataset.desplegar; abiertos.has(id) ? abiertos.delete(id) : abiertos.add(id); pinta();
    }));
    // "Ver ›": se apunta lo marcado y el orden del mes, para volver aquí igual y poder pasar de un parte al siguiente
    $$("#fact [data-ver]").forEach((a) => a.addEventListener("click", () => {
      S.factVuelta = { mes, ids: [...sel], abiertos: [...abiertos] };
      S.navIds = [...porFacturar, ...yaFacturados].map((p) => p.id);
    }));
    const lineasDe = lineasFactura;
    const filasExp = () => elegidos.map((p) => ({ ...p, importe: importeParte(p) || 0, lineas: lineasDe(p), autorizado: !p.cierre && !(p.lineas_autorizadas || []).length && p.importe_autorizado != null,
      trabajo: (p.cierre ? `[${textoCierre(p.cierre)}] ` : "") + (lineasDe(p).map((l) => `${l.codigo || ""} ${l.descripcion || ""}`.trim()).join("; ") || (p.averia || "").slice(0, 90)) }));
    // Todos los archivos empiezan por el nombre de la empresa, para que MULTIBETT vea de quién vienen
    const nombreRelacion = async (ext, ref) => {
      const { empresaArchivo, slug } = await cargarPDF();
      return `${empresaArchivo()}_Relacion_${mes}${ref ? "_Fra-" + slug(ref) : ""}.${ext}`;
    };
    // Genera el PDF y lo comparte (o descarga). Devuelve true si se ha enviado/descargado.
    const enviarPDFRelacion = async (ref) => {
      const blob = await conCarga("Generando PDF…", async () => (await cargarPDF()).generarRelacion(filasExp(),
        `RELACIÓN DE TRABAJOS · ${nombreMes(mes).toUpperCase()}${ref ? " · FRA. " + ref : ""}`, DEST.nombre, IVA_FACT()));
      const nombre = await nombreRelacion("pdf", ref);
      const file = new File([blob], nombre, { type: "application/pdf" });
      if (navigator.canShare?.({ files: [file] })) {
        try { await navigator.share({ files: [file], title: nombre }); return true; }
        catch (e) { if (e.name === "AbortError") return false; }
      }
      descargar(blob, nombre); return true;
    };
    const pedirFactura = (aMarcar) => {
      const sinImp = aMarcar.filter((p) => importeParte(p) == null);
      if (sinImp.length && !confirm(`${sinImp.length} parte(s) no tienen importe (${sinImp.map((p) => p.nombre || p.expediente).join(", ")}). ¿Facturarlos igualmente a 0 €?`)) return null;
      const ref = prompt(`Nº de factura para ${aMarcar.length} parte(s) (${fEuros(conIVA(aMarcar.reduce((a, p) => a + (importeParte(p) || 0), 0)).total)} IVA incl.):`, `${mes}`);
      return ref && ref.trim() ? ref.trim() : null;
    };
    // enviada: true si se mandó la relación ("Enviar relación…"), false si solo se marcó
    const marcarFacturados = async (aMarcar, ref, enviada) => {
      const fecha = new Date().toLocaleDateString("sv-SE");
      // Una sola actualización para todos: o quedan todos facturados o ninguno
      const cambios = { factura_ref: ref, facturado_at: fecha, cobrado_at: null, factura_enviada: !!enviada };
      await conCarga("Guardando…", async () => { await api.actualizarVarios(aMarcar.map((p) => p.id), cambios); aMarcar.forEach((p) => Object.assign(p, cambios)); });
      toast(`Factura ${ref} anotada. Cobro previsto: ${fFecha(sumarDias(fecha, DIAS_COBRO()))}`, "ok"); sel.clear(); pinta();
    };
    $("#fEnviar")?.addEventListener("click", async () => {
      const aMarcar = elegidos.filter((p) => !p.factura_ref);
      const ref = pedirFactura(aMarcar); if (!ref) return;
      try {
        const ok = await enviarPDFRelacion(ref);
        if (!ok && !confirm("No se ha enviado el PDF. ¿Marcar igualmente los partes como facturados?")) return;
        await marcarFacturados(aMarcar, ref, ok);
      } catch { /* conCarga avisa */ }
    });
    $("#fPDF")?.addEventListener("click", async () => { try { await enviarPDFRelacion(null); } catch { /* conCarga avisa */ } });
    $("#fXLS")?.addEventListener("click", async () => {
      try {
        await conCarga("Generando Excel…", async () => {
          await cargarXLSX();
          const filas = filasExp().map((p) => ({ Terminado: fFecha(p.realizado_at), Aseguradora: p.aseguradora, Expediente: p.expediente, Encargo: p.num_encargo,
            Cliente: p.nombre, Dirección: p.direccion || "", Población: [p.codigo_postal, p.poblacion].filter(Boolean).join(" "),
            Códigos: (p.lineas || []).map((l) => l.codigo || "").filter(Boolean).join("\n"), Trabajo: (p.lineas || []).length ? p.lineas.map((l) => `${l.codigo ? l.codigo + " · " : ""}${Number(l.cantidad) && Number(l.cantidad) !== 1 ? l.cantidad + " × " : ""}${l.descripcion || ""}${l.precio != null ? " · " + fEuros(importeLinea(l)) : ""}`).join("\n") : p.trabajo, "Importe sin IVA (€)": p.importe, Factura: p.factura_ref || "" }));
          const t = conIVA(filas.reduce((a, f) => a + (f["Importe sin IVA (€)"] || 0), 0));
          filas.push({}, { Trabajo: "Base imponible", "Importe sin IVA (€)": t.base }, { Trabajo: `IVA ${IVA_FACT()}%`, "Importe sin IVA (€)": t.iva }, { Trabajo: "TOTAL", "Importe sin IVA (€)": t.total });
          const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(filas), nombreMes(mes).slice(0, 30));
          descargar(new Blob([XLSX.write(wb, { bookType: "xlsx", type: "array" })], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), await nombreRelacion("xlsx"));
        });
      } catch { /* conCarga avisa */ }
    });
    $("#fMarcar")?.addEventListener("click", async () => {
      const aMarcar = elegidos.filter((p) => !p.factura_ref);
      const ref = pedirFactura(aMarcar); if (!ref) return;
      try { await marcarFacturados(aMarcar, ref, false); } catch { /* conCarga avisa */ }
    });
    const cambiarCobro = async (clave, valor) => {
      const [ref, fecha] = clave.split("|");
      const ps = (S.partes || []).filter((p) => p.factura_ref === ref && (p.facturado_at || "") === fecha);
      try { await conCarga("Guardando…", async () => { await api.actualizarVarios(ps.map((p) => p.id), { cobrado_at: valor }); ps.forEach((p) => (p.cobrado_at = valor)); }); pinta(); } catch { /* conCarga avisa */ }
    };
    $$("[data-cobrar]").forEach((b) => b.onclick = () => { if (confirm(`¿Marcar la factura ${b.dataset.cobrar.split("|")[0]} como cobrada hoy?`)) cambiarCobro(b.dataset.cobrar, new Date().toLocaleDateString("sv-SE")); });
    $$("[data-descobrar]").forEach((b) => b.onclick = () => cambiarCobro(b.dataset.descobrar, null));
  };
  pinta();
  if (vuelta && S.scroll.facturacion) window.scrollTo(0, S.scroll.facturacion);
}

// Modalidad (asistencia: mano de obra cubierta, material no), avisos de cobertura y límite de importe
const esAsistencia = (p) => /asist/i.test(p.modalidad || "") || /material/i.test(p.aviso_cobertura || "");
function avisoCobertura(p) {
  if (!p.modalidad && !p.aviso_cobertura && !p.limite_importe) return "";
  const t = [];
  if (p.modalidad) t.push(`<b>Modalidad: ${esc(p.modalidad)}</b>${esAsistencia(p) && !p.aviso_cobertura ? " · revisa si el material está cubierto" : ""}`);
  if (p.aviso_cobertura) t.push(`⚠️ ${esc(p.aviso_cobertura)}`);
  if (p.limite_importe) t.push(`💶 Límite: <b>${fEuros(p.limite_importe)}</b>`);
  return `<div class="aviso cobertura-info">🧰 ${t.join("<br>")}</div>`;
}

// Título de un parte en las listas: el nombre; si no lo hay, la calle, destacada (📍); si tampoco, «Sin nombre».
const tituloParte = (p) => (p.nombre || "").trim() || ((p.direccion || "").trim() ? "📍 " + p.direccion.trim() : "Sin nombre");

// Importes para la lista, sin entrar al parte: valoración, autorizado y realizado (de los códigos o, si no hay, del importe guardado).
function importesLista(p) {
  const de = (ls, imp) => ((ls || []).length ? totalesLineas(ls, 0).base : imp != null ? Number(imp) : null);
  if (p.cierre) { const f = importeParte(p); return f ? [["A facturar", f]] : []; }
  const val = de(p.lineas_valoracion, p.importe_valorado), aut = de(p.lineas_autorizadas, p.importe_autorizado), rea = de(p.lineas_realizadas, null);
  const r = [];
  if (val != null && aut != null && Math.abs(val - aut) < 0.005) r.push(["Valorado y autorizado", aut]);
  else { if (val != null) r.push(["Valoración", val]); if (aut != null) r.push(["Autorizado", aut]); }
  if (rea != null && (aut == null || Math.abs(rea - aut) >= 0.005)) r.push(["Realizado", rea]);
  return r;
}

// Vista compacta: una línea por parte (fase, nombre, población, días y cita), para ver muchos de un vistazo
function filaParte(p) {
  const imp = verPrecios() ? importeParte(p) : null;
  const e = estadoInfo(p.estado);
  return `
  <article class="parte fila ${S.sel?.has(p.id) ? "elegido" : ""}" data-id="${p.id}" style="--ase:${colorAseg(p.aseguradora)}">
    ${S.sel ? `<span class="sel-marca">${S.sel.has(p.id) ? "☑" : "☐"}</span>` : ""}
    ${S.orden === "fase" ? `<span class="fase-punto" style="--c:${e.color}" title="${e.nombre}"></span>` : `<span class="estado" style="--c:${e.color}">${e.nombre}</span>`}
    <span class="fila-txt"><b>${esc(tituloParte(p))}</b><small>${p.cierre ? `🏁 ${esc(textoCierre(p.cierre))} · ` : ""}${esc([p.poblacion, p.aseguradora, p.expediente].filter(Boolean).join(" · "))}</small></span>
    ${p.fecha_cita && p.estado === "contactado" ? `<small class="fila-cita">📅 ${new Date(p.fecha_cita).toLocaleString("es-ES", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}</small>` : ""}
    ${imp != null ? `<small class="fila-imp precio">${fEuros(imp)}</small>` : ""}
    ${chipDias(p)}
  </article>`;
}

function tarjetaParte(p) {
  const imps = verPrecios() ? importesLista(p) : [];
  const e = estadoInfo(p.estado);
  const asignado = USAR_ASIGNADO ? S.miembros.find((m) => m.user_id === p.asignado_a)?.nombre : null;
  return `
  <article class="parte ${S.sel?.has(p.id) ? "elegido" : ""}" data-id="${p.id}" style="--ase:${colorAseg(p.aseguradora)}">
    <div class="parte-top">
      ${S.sel ? `<span class="sel-marca">${S.sel.has(p.id) ? "☑" : "☐"}</span>` : ""}
      <span class="aseg">${esc(p.aseguradora)}</span>
      <span class="exp">${esc(p.expediente || "sin nº")}</span>
      ${p.repetido_de ? '<span class="rep-badge" title="Parte repetido con cambios">🔁 Repetido</span>' : ""}
      ${esConexion(p) ? '<span class="cx-badge" title="Presupuesto particular para el cliente">💬 Conexión</span>' : ""}
      ${p.cierre ? `<span class="cx-badge" title="Fin de servicio sin hacer el trabajo">🏁 ${esc(textoCierre(p.cierre))}</span>` : ""}
      ${esAsistencia(p) ? `<span class="cx-badge as-badge" title="${esc(p.aviso_cobertura || "Asistencia")}">🧰 ${esc(p.modalidad || "Asistencia")}</span>` : ""}
      ${p.limite_importe ? `<span class="cx-badge lim-badge" title="Límite de importe">💶 ≤ ${fEuros(p.limite_importe)}</span>` : ""}
      ${chipDias(p)}
      <span class="estado" style="--c:${e.color}">${e.nombre}</span>
    </div>
    <div class="parte-nombre">${esc(tituloParte(p))}</div>
    <div class="parte-dir">${esc([p.nombre ? p.direccion : "", p.poblacion].filter(Boolean).join(", "))}${zonaDe(p) ? ` <span class="zona">${esc(zonaDe(p))}</span>` : ""}</div>
    ${p.averia ? `<div class="parte-averia">${esc(p.averia)}</div>` : ""}
    ${imps.length ? `<div class="parte-importe">${imps.map(([t, v]) => `${t}: <b>${fEuros(v)}</b>`).join(" · ")}</div>` : ""}
    <div class="parte-pie">
      <span>${p.fecha_cita && ["contactado"].includes(p.estado) ? `📅 Cita ${fFechaHora(p.fecha_cita)}` : hace(p.updated_at)}${asignado ? " · " + esc(asignado) : ""}</span>
      <span class="parte-acc">
        ${p.estado !== "realizado" && !esLector() ? `<button class="mini hecho" data-hecho="${p.id}" aria-label="Marcar como realizado" title="Marcar como realizado">✓</button>` : ""}
        ${p.telefono ? `<a class="mini wa" href="${linkWhatsApp(p.telefono)}" target="_blank" rel="noopener" aria-label="WhatsApp">${I.wa}</a>
        <a class="mini tel" href="${linkLlamar(p.telefono)}" aria-label="Llamar">${I.phone}</a>` : ""}
      </span>
    </div>
  </article>`;
}

function menuUsuario() {
  const s = abrirSheet(`
    <h2>${esc(S.yo?.nombre || "Usuario")}</h2>
    <p class="suave">${esc(S.yo?.email || "")}</p>
    <div class="lista-botones">
      ${S.yo?.es_admin ? '<button class="btn primario ancho" id="irAjustes">⚙️ Ajustes y usuarios</button>' : ""}
      ${esAdmin() ? '<button class="btn ancho" id="irFact">💶 Facturación mensual</button>' : ""}
      ${api.modo === "supabase" ? '<button class="btn ancho" id="cambiarPw">Cambiar contraseña</button>' : ""}
      ${api.modo === "supabase" ? '<button class="btn ancho" id="ir2fa">🛡️ Código en el móvil (2FA)</button>' : ""}
      ${api.modo === "supabase" && window.PinApp ? `<button class="btn ancho" id="cambiarPin">${window.PinApp.tienePin() ? "Cambiar PIN" : "Crear PIN"}</button>` : ""}
      ${yaInstalada() ? "" : '<button class="btn ancho" id="instalarMenu">Instalar como app</button>'}
      ${esLector() ? "" : `<button class="btn ancho" id="irPapelera">🗑 Papelera (partes borrados)</button>
      <button class="btn ancho" id="exportar">Exportar partes (CSV)</button>`}
      ${api.modo !== "supabase" ? `<button class="btn ancho" id="demoLector">${esLector() ? "Demo: volver a usuario normal" : "Demo: simular usuario de solo lectura"}</button>` : ""}
      ${api.modo === "supabase" ? '<button class="btn ancho peligro" id="salir">Cerrar sesión</button>' : ""}
      <button class="btn texto ancho" data-cerrar>Cerrar</button>
    </div>
    ${pieCopyright()}`);
  $("#salir", s)?.addEventListener("click", async () => { await api.salir(); S.yo = null; cerrarSheet(); router(); });
  $("#exportar", s)?.addEventListener("click", exportarCSV);
  $("#irPapelera", s)?.addEventListener("click", () => { cerrarSheet(); location.hash = "/papelera"; });
  $("#demoLector", s)?.addEventListener("click", () => { sessionSet("demoLector", esLector() ? "0" : "1"); cerrarSheet(); location.hash = "/"; router(); });
  $("#irAjustes", s)?.addEventListener("click", () => { cerrarSheet(); location.hash = "/ajustes"; });
  $("#irFact", s)?.addEventListener("click", () => { cerrarSheet(); location.hash = "/facturacion"; });
  $("#instalarMenu", s)?.addEventListener("click", instalarApp);
  $("#cambiarPw", s)?.addEventListener("click", cambiarPassword);
  $("#ir2fa", s)?.addEventListener("click", () => { cerrarSheet(); sheet2fa(); });
  $("#cambiarPin", s)?.addEventListener("click", () => { cerrarSheet(); window.PinApp?.cambiar(); });
}

function exportarCSV() {
  const cols = ["aseguradora", "expediente", "num_encargo", "num_siniestro", "poliza", "estado", "nombre", "telefono", "direccion", "codigo_postal", "poblacion", "averia", "importe_valorado", "importe_autorizado", "fecha_cita", "created_at", "updated_at"];
  if (!verPrecios()) cols.splice(0, cols.length, ...cols.filter((c) => !c.startsWith("importe")));
  const q = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = "﻿" + [cols.join(";"), ...S.partes.map((p) => cols.map((c) => q(p[c])).join(";"))].join("\n");
  descargar(new Blob([csv], { type: "text/csv" }), `partes_${new Date().toISOString().slice(0, 10)}.csv`);
}

function descargar(blob, nombre) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = nombre;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ------------------------------------------------------------------ Nuevo parte: escanear
function menuNuevo() {
  S.fotosPendientes = null;
  const s = abrirSheet(`
    <h2>Nuevo parte</h2>
    <div class="lista-botones">
      <button class="btn grande" id="nCam">${I.cam}<span><b>Hacer foto al parte</b><small>Con la cámara del móvil</small></span></button>
      <button class="btn grande" id="nArch">${I.file}<span><b>Subir PDF o imagen</b><small>Desde archivos, correo o descargas</small></span></button>
      <button class="btn grande" id="nLote">${I.file}<span><b>Subir varios partes a la vez</b><small>Elige varios PDF o fotos: uno por parte</small></span></button>
      <button class="btn grande" id="nMano">${I.edit}<span><b>Crear a mano</b><small>Sin documento</small></span></button>
      <button class="btn grande" id="nHecho" style="--c:#16a34a">✓<span><b>Parte ya hecho (alta rápida)</b><small>Expediente, dirección, fecha y códigos realizados</small></span></button>
    </div>`);
  $("#nHecho", s).onclick = () => { cerrarSheet(); setTimeout(sheetAltaHecho, 50); };
  $("#nCam", s).onclick = () => { cerrarSheet(); $("#inCamara").click(); };
  $("#nArch", s).onclick = () => { cerrarSheet(); $("#inArchivo").click(); };
  $("#nLote", s).onclick = () => { cerrarSheet(); $("#inLote").click(); };
  $("#nMano", s).onclick = () => { S.borrador = { datos: {} }; cerrarSheet(); location.hash = "/nuevo"; };
}

// Lee con IA; si la foto está girada, la endereza y la vuelve a leer (las tablas giradas se leen mal).
// Devuelve { datos, lectura, giro } — giro = grados aplicados (para girar también la foto que se guarda).
// Llamada a la IA con reintentos si falla la conexión (cobertura, servidor actualizándose…)
async function extraerConReintento(b64, mime, aviso = () => {}) {
  for (let intento = 1; ; intento++) {
    try { return await api.extraer(b64, mime); }
    catch (e) {
      const red = /fetch|network|conexi|timeout|503|502|504/i.test(String(e?.message || e));
      if (!red || intento >= 3) throw e;
      aviso(`Sin conexión con el servidor, reintentando (${intento}/2)…`);
      await new Promise((r) => setTimeout(r, 3000 * intento));
    }
  }
}

// Lado mayor de la foto que se manda a la IA: el modelo la lee hasta 2576 px (las cifras pequeñas salen mejor)
const LADO_IA = 2576;

async function leerConIA(lectura, mime, aviso = () => {}) {
  let datos = await extraerConReintento(await blobABase64(lectura), mime, aviso);
  if (mime === "application/pdf") return { datos, lectura, giro: 0 };
  let giro = 0;
  for (let i = 0; i < 2; i++) {
    const g = ((Number(datos?.orientacion) || 0) % 360 + 360) % 360;
    if (![90, 180, 270].includes(g)) break;
    aviso("La foto está girada: enderezando y leyendo otra vez…");
    lectura = await girarImagen(lectura, g);
    giro = (giro + g) % 360;
    datos = await extraerConReintento(await blobABase64(lectura), mime, aviso);
  }
  return { datos, lectura, giro };
}

// Avisos de datos que parecen mal colocados
function avisosLectura(d = {}) {
  const out = [], sin = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  if (d.nombre && d.tramitador_nombre && sin(d.nombre) === sin(d.tramitador_nombre)) out.push("El nombre del cliente es igual que el del tramitador/gestor");
  if (d.nombre && /^(vecino|asegurado|cliente)$/i.test(d.nombre.trim())) out.push("El nombre del cliente no es un nombre");
  const dir = d.direccion || "";
  if (dir && (dir.length > 60 || /\b(da[ñn]os?|humedad|aver[ií]a|valorar|reparar|sustituir|puerta|mueble|filtraci|fuga|rotura)\b/i.test(dir))) out.push("La dirección parece la descripción del daño");
  if (dir && !/\d/.test(dir) && !/s\/n/i.test(dir)) out.push("La dirección no tiene número");
  return out;
}

// Campos leídos por la IA que no cuadran con el formato de su aseguradora: { campo: motivo }
function camposDudosos(d = {}) {
  const out = {}, sin = (x) => String(x || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const aseg = sin(d.aseguradora), exp = String(d.expediente || "").replace(/\s/g, ""), enc = String(d.num_encargo || "").replace(/\s/g, "");
  if (aseg.includes("santaluc")) {
    if (exp && !/^91\d{7}$/.test(exp)) out.expediente = "El nº de expediente de Santalucía tiene 9 cifras y empieza por 91";
    if (enc && !/^\d{8}$/.test(enc)) out.num_encargo = "El nº de encargo de Santalucía tiene 8 cifras, sin letras";
  } else if (aseg.includes("iris")) {
    if (exp && !/^IM\d{8}$/i.test(exp)) out.expediente = "El expediente de Iris Global es IM y 8 cifras";
  } else if (aseg.includes("mapfre")) {
    if (exp && !/^V\d{8}$/i.test(exp)) out.expediente = "El expediente de Mapfre es V y 8 cifras";
  }
  if (enc && /\d{1,2}\/\d{1,2}\/\d{2,4}/.test(enc)) out.num_encargo = "El nº de encargo parece una fecha";
  if (exp && enc && exp === enc) out.num_encargo = "El nº de encargo es igual que el expediente";
  for (const [k, txt] of [["telefono", "El teléfono"], ["telefono2", "El teléfono 2"], ["perjudicado_telefono", "El teléfono del perjudicado"]]) {
    const t = String(d[k] || "").replace(/[\s.\-]/g, "");
    if (t && !/^(\+?34)?[6-9]\d{8}$/.test(t)) out[k] = `${txt} no tiene 9 cifras`;
  }
  const nom = sin(d.nombre);
  if (nom && (/mapfre|mafre|santaluc|iris global|\bs\.\s?a\.?$|\*|\bfalta\b|\burgente\b/.test(nom))) out.nombre = "El nombre parece la aseguradora o una nota, no el cliente";
  return out;
}

async function procesarArchivo(file) {
  if (!file) return;
  if (esLector()) return toast("Tu usuario es de solo lectura: no puede crear partes", "error");
  const esPDF = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  let blob = file, lectura = file, mime = esPDF ? "application/pdf" : "image/jpeg";
  try {
    if (!esPDF) {
      cargando(true, "Preparando foto…");
      const grande = await comprimirImagen(file, 3000, 0.92);
      cargando(false);
      const recorte = await recortarImagen(grande);
      if (!recorte) return;                                   // cancelado
      cargando(true, "Preparando foto…");
      blob = await comprimirImagen(grande, 2000, 0.85);       // se guarda la foto entera
      lectura = await comprimirImagen(recorte, LADO_IA, 0.88); // la IA la lee con más detalle
    }
    if (lectura.size > 9.5 * 1024 * 1024) throw new Error("El archivo pesa demasiado (máx. 9 MB)");
    cargando(true, "Leyendo el parte con IA…");
    const r = await leerConIA(lectura, mime, (t) => cargando(true, t));
    if (r.giro) blob = r.lectura === lectura ? blob : (blob === lectura ? r.lectura : await girarImagen(blob, r.giro));
    S.borrador = { datos: normalizar(r.datos), archivo: blob, mime };
    irANuevo();
  } catch (e) {
    console.error(e);
    toast("No se pudo leer: " + e.message + ". Puedes rellenarlo a mano.", "error");
    S.borrador = { datos: {}, archivo: blob, mime };
    irANuevo();
  } finally { cargando(false); }
}

// ------------------------------------------------------------------ Archivos compartidos desde WhatsApp u otras apps
async function leerCompartidos() {
  if (!("caches" in window)) return [];
  const c = await caches.open("partes-compartido");
  const files = [];
  S.diagCompartir = null;
  const d = await c.match("diagnostico");
  if (d) { try { S.diagCompartir = await d.json(); } catch { /* nada */ } await c.delete("diagnostico"); }
  for (const req of await c.keys()) {
    const r = await c.match(req);
    if (!r) continue;
    const blob = await r.blob();
    const nombre = decodeURIComponent(r.headers.get("x-nombre") || "archivo");
    files.push(new File([blob], nombre, { type: r.headers.get("content-type") || blob.type }));
    await c.delete(req);
  }
  return files;
}

async function vistaCompartido() {
  const nuevos = await leerCompartidos();
  if (nuevos.length || S.diagCompartir) S.compartidos = nuevos;   // un envío nuevo sustituye al anterior
  const files = S.compartidos || [];
  history.replaceState(null, "", location.pathname + "#/");
  S.saltarResumen = true;
  await vistaLista();
  if (!files.length) {
    const dg = S.diagCompartir || {};
    const s = abrirSheet(`
      <h2>No ha llegado el archivo</h2>
      <p>La app se abrió desde WhatsApp pero no recibió la foto. Puedes elegirla directamente:</p>
      <div class="lista-botones">
        <button class="btn primario grande" id="dgElegir">${I.file}<span><b>Elegir la foto o PDF</b><small>Desde la galería o descargas</small></span></button>
        <button class="btn texto ancho" data-cerrar>Cerrar</button>
      </div>
      <details class="suave"><summary>Detalle técnico (mándame captura de esto)</summary>
        <pre class="diag">${esc(JSON.stringify(dg, null, 1) || "sin datos: no pasó por el service worker")}</pre></details>`);
    $("#dgElegir", s).onclick = () => { cerrarSheet(); $("#inArchivo").click(); };
    return;
  }
  const esPDF = (f) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);
  const imgs = files.filter((f) => !esPDF(f) && /^image\//.test(f.type || "image/"));
  const s = abrirSheet(`
    <h2>Archivos recibidos</h2>
    <p>Has compartido <b>${files.length}</b> ${files.length === 1 ? "archivo" : "archivos"}${imgs.length && imgs.length !== files.length ? ` (${imgs.length} fotos)` : ""}. ¿Qué quieres hacer?</p>
    <div class="lista-botones">
      ${esLector() ? "" : `<button class="btn grande" id="cNuevo">${I.file}<span><b>Nuevo parte</b><small>Leer ${files.length > 1 ? "el primero" : "el documento"} con IA${files.length > 1 && imgs.length > 1 ? " (las demás fotos se añaden al guardar)" : ""}</small></span></button>
      ${files.length > 1 ? `<button class="btn grande" id="cLote">${I.file}<span><b>Varios partes (uno por archivo)</b><small>Lee los ${files.length} con IA y los revisas antes de guardar</small></span></button>` : ""}`}
      ${imgs.length ? `<button class="btn grande" id="cFotos">${I.cam}<span><b>Añadir ${imgs.length === 1 ? "la foto" : "las " + imgs.length + " fotos"} a un parte</b><small>Fotos del daño o del trabajo terminado</small></span></button>` : ""}
      ${esLector() && !imgs.length ? '<p class="suave">Tu usuario solo puede añadir fotos a un parte: comparte fotos, no documentos.</p>' : ""}
    </div>`);
  $("#cNuevo", s)?.addEventListener("click", () => {
    cerrarSheet();
    const [primero, ...resto] = files;
    S.fotosPendientes = resto.filter((f) => imgs.includes(f));
    S.compartidos = null;
    procesarArchivo(primero);
  });
  $("#cFotos", s)?.addEventListener("click", () => elegirParteParaFotos(imgs));
  $("#cLote", s)?.addEventListener("click", () => { cerrarSheet(); S.compartidos = null; iniciarLote(files); });
}

function elegirParteParaFotos(imgs) {
  const sin = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const s = abrirSheet(`
    <h2>¿A qué parte?</h2>
    <input type="search" id="bParte" placeholder="Buscar por nombre, expediente, dirección…" autocomplete="off">
    <div id="lParte" class="lista-elegir"></div>`);
  const pinta = () => {
    const q = sin($("#bParte", s).value);
    const lista = (S.partes || []).filter((p) => !q || sin([p.nombre, p.expediente, p.direccion, p.poblacion, p.aseguradora].join(" ")).includes(q)).slice(0, 30);
    $("#lParte", s).innerHTML = lista.length ? lista.map((p) => `
      <button class="btn fila-elegir" data-id="${p.id}">
        <b>${esc(tituloParte(p))}</b>
        <small>${esc(p.aseguradora || "")}${p.expediente ? " · " + esc(p.expediente) : ""}${p.direccion ? " · " + esc(p.direccion) : ""}</small>
      </button>`).join("") : '<p class="vacio">No hay partes que coincidan.</p>';
  };
  $("#bParte", s).addEventListener("input", pinta);
  $("#lParte", s).addEventListener("click", async (ev) => {
    const b = ev.target.closest("[data-id]"); if (!b) return;
    const p = S.partes.find((x) => x.id === b.dataset.id); if (!p) return;
    const tipo = idxEstado(p.estado) >= idxEstado("autorizado") ? "despues" : "antes";
    sheetPreviaFotos(`Fotos para ${p.nombre || p.expediente || "el parte"}`, imgs, async (giros) => {
      try {
        await subirFotos(p, imgs, tipo, giros);
        S.compartidos = null;
        toast(`${imgs.length === 1 ? "Foto añadida" : imgs.length + " fotos añadidas"} al parte`, "ok");
        location.hash = "/parte/" + p.id;
      } catch (e) { toast("No se pudieron subir: " + e.message, "error"); }
      finally { cargando(false); }
    });
  });
  pinta();
  setTimeout(() => $("#bParte", s).focus(), 200);
}

// ------------------------------------------------------------------ Partes repetidos
const CAMPOS_TXT = {
  expediente: "expediente", num_encargo: "nº encargo", num_siniestro: "nº siniestro", poliza: "póliza", fecha_encargo: "fecha encargo",
  nombre: "nombre", direccion: "dirección", codigo_postal: "C.P.", poblacion: "población", provincia: "provincia",
  telefono: "teléfono", telefono2: "teléfono 2", perjudicado_nombre: "perjudicado", perjudicado_telefono: "teléfono del perjudicado", averia: "avería", tramitador_nombre: "tramitador",
  tramitador_telefono: "tel. tramitador", tramitador_email: "email tramitador",
};
const normRef = (x) => String(x ?? "").replace(/[\s.\-\/]/g, "").toUpperCase();

async function buscarRepetidos(d) {
  let lista = S.partes?.length ? S.partes : [];
  if (!lista.length) { try { lista = S.partes = await api.listarPartes(); } catch { lista = []; } }
  const res = new Map();
  const add = (x, motivo, fuerte) => { const r = res.get(x.id); if (!r || (fuerte && !r.fuerte)) res.set(x.id, { p: x, motivo, fuerte }); };
  const exp = normRef(d.expediente), enc = normRef(d.num_encargo), sin = normRef(d.num_siniestro);
  const tel = String(d.telefono || "").replace(/\D/g, "").slice(-9);
  for (const x of lista) {
    const mismaAseg = normRef(x.aseguradora) === normRef(d.aseguradora);
    if (exp && (exp.length >= 5 || mismaAseg) && [x.expediente, x.num_siniestro].some((v) => normRef(v) === exp)) add(x, "mismo expediente", true);
    else if (enc && enc.length >= 5 && normRef(x.num_encargo) === enc) add(x, "mismo nº de encargo", true);
    else if (sin && sin.length >= 5 && [x.expediente, x.num_siniestro].some((v) => normRef(v) === sin)) add(x, "mismo nº de siniestro", true);
    else if (tel.length === 9 && [x.telefono, x.telefono2].some((v) => String(v || "").replace(/\D/g, "").slice(-9) === tel)) add(x, "mismo teléfono", false);
  }
  if (d.aseguradora && d.expediente) {
    try {
      const dup = await api.buscarDuplicado(d.aseguradora, d.expediente);
      if (dup?.borrado_at) add({ ...dup, aseguradora: d.aseguradora, expediente: d.expediente }, "mismo expediente (en la papelera)", true);
    } catch { /* nada */ }
  }
  return [...res.values()].sort((a, b) => b.fuerte - a.fuerte).slice(0, 3);
}

// Compara un parte nuevo con uno existente. Solo cuenta como cambio lo que tiene valor en los dos.
const limpiaTxt = (t) => String(t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9ñ]+/g, " ").trim();
function mismaAveria(a, b) {
  const pal = (t) => new Set(limpiaTxt(t).split(" ").filter((w) => w.length >= 4));
  const A = pal(a), B = pal(b);
  if (!A.size || !B.size) return limpiaTxt(a) === limpiaTxt(b);
  let c = 0; for (const w of A) if (B.has(w)) c++;
  return c / Math.min(A.size, B.size) >= 0.6;
}
function compararPartes(n, v) {
  const diffs = [], faltan = [];
  const reglas = {
    expediente: [(a, b) => normRef(a) === normRef(b), false],
    num_encargo: [(a, b) => normRef(a) === normRef(b), true],
    num_siniestro: [(a, b) => normRef(a) === normRef(b), true],
    fecha_encargo: [(a, b) => String(a).slice(0, 10) === String(b).slice(0, 10), true],
    averia: [mismaAveria, true],
    telefono: [(a, b) => String(a).replace(/\D/g, "").slice(-9) === String(b).replace(/\D/g, "").slice(-9), false],
    direccion: [(a, b) => { const x = limpiaTxt(a), y = limpiaTxt(b); return x === y || x.includes(y) || y.includes(x); }, false],
    nombre: [(a, b) => { const x = limpiaTxt(a), y = limpiaTxt(b); return x === y || x.includes(y) || y.includes(x); }, false],
  };
  for (const [k, [igual, trabajo]] of Object.entries(reglas)) {
    const a = String(n[k] ?? "").trim(), b = String(v[k] ?? "").trim();
    if (!a) continue;
    if (!b) { faltan.push(k); continue; }
    if (!igual(a, b)) diffs.push({ k, trabajo, txt: k === "averia" ? "descripción distinta" : `${CAMPOS_TXT[k]} ${k === "fecha_encargo" ? fFecha(a) : a} (antes ${k === "fecha_encargo" ? fFecha(b) : b})` });
  }
  return { diffs, faltan, identico: !diffs.length };
}

// Busca el parte "original" más parecido (mismo expediente / encargo / siniestro) y lo compara.
async function analizarRepeticion(d) {
  const reps = (await buscarRepetidos(d)).filter((r) => r.fuerte);
  if (!reps.length) return null;
  const cands = reps.map((r) => ({ ...r, cmp: compararPartes(d, r.p) }))
    .sort((a, b) => (normRef(b.p.aseguradora) === normRef(d.aseguradora)) - (normRef(a.p.aseguradora) === normRef(d.aseguradora))
      || b.cmp.identico - a.cmp.identico || a.cmp.diffs.length - b.cmp.diffs.length);
  const c = cands[0];
  return { orig: c.p, motivo: c.motivo, ...c.cmp };
}

// Resumen de un parte existente para avisos de repetido: estado, en qué mes está y su importe
function infoParte(x) {
  const t = [];
  if (x.borrado_at) t.push("en la papelera");
  else if (x.estado === "realizado" && x.realizado_at) {
    t.push(`terminado en ${nombreMes(mesDe(x.realizado_at)).toLowerCase()}`);
    if (!esConexion(x)) t.push(x.factura_ref ? `facturado (fra. ${x.factura_ref})` : "sin facturar");
  } else t.push(`${estadoInfo(x.estado).nombre.toLowerCase()} · entró en ${nombreMes(mesDe(x.created_at)).toLowerCase()}`);
  if (verPrecios()) {
    const val = (x.lineas_valoracion || []).length ? totalesLineas(x.lineas_valoracion).base : x.importe_valorado;
    if (val != null) t.push(`valoración ${fEuros(val)}`);
    const aut = (x.lineas_autorizadas || []).length ? totalesLineas(x.lineas_autorizadas).base : x.importe_autorizado;
    if (aut != null) t.push(`autorizado ${fEuros(aut)}`);
  }
  return t.join(" · ");
}

async function avisoRepetido(d) {
  const [rep, todos] = await Promise.all([analizarRepeticion(d), buscarRepetidos(d)]);
  const form = $("#fParte");
  if (!form) return;
  $(".aviso.repetido")?.remove();
  const debiles = todos.filter((r) => !r.fuerte);
  if (!rep && !debiles.length) return;
  const div = document.createElement("div");
  div.className = "aviso repetido";
  const filaP = (x, extra) => `
      <div class="rep-fila">
        <div><b>${esc(x.nombre || "Sin nombre")}</b><small>${esc(x.aseguradora || "")}${x.expediente ? " · " + esc(x.expediente) : ""}${x.num_encargo ? " · enc. " + esc(x.num_encargo) : ""}${extra ? " — " + esc(extra) : ""}</small><small class="rep-info">📌 ${esc(infoParte(x))}</small></div>
        <div class="rep-botones"><button type="button" class="btn" data-abrir="${x.id}">Abrir</button></div>
      </div>`;
  let html = "";
  if (rep?.identico) {
    html = `<b>⛔ Este parte ya lo tienes (es igual)</b>${filaP(rep.orig, rep.motivo)}
      <small>No se guardará otro igual.${rep.faltan.length ? ` El nuevo trae datos que faltan en el que tienes (${rep.faltan.map((k) => CAMPOS_TXT[k]).join(", ")}).` : ""}</small>
      ${rep.faltan.length ? `<button type="button" class="btn primario" data-act="${rep.orig.id}">Completar el que ya tengo</button>` : ""}`;
  } else if (rep) {
    html = `<b>🔁 Parte repetido con cambios</b>${filaP(rep.orig, rep.motivo)}
      <ul class="rep-cambios">${rep.diffs.map((x) => `<li>${esc(x.txt)}</li>`).join("")}</ul>
      <small>Al guardar se creará como <b>parte nuevo marcado "Repetido"</b> y enlazado al anterior.</small>
      <button type="button" class="btn" data-act="${rep.orig.id}">No, actualizar el anterior en su lugar</button>`;
  }
  if (debiles.length && !(rep && debiles.every((r) => r.p.id === rep.orig.id))) {
    html += `<b style="margin-top:6px">ℹ️ Mismo teléfono que:</b>${debiles.filter((r) => r.p.id !== rep?.orig.id).map((r) => filaP(r.p, "")).join("")}`;
  }
  div.innerHTML = html;
  form.before(div);
  div.addEventListener("click", (ev) => {
    const a = ev.target.closest("[data-abrir]"), u = ev.target.closest("[data-act]");
    if (a) { S.borrador = null; S.fotosPendientes = null; location.hash = "/parte/" + a.dataset.abrir; }
    if (u) actualizarExistente(u.dataset.act, Object.fromEntries(new FormData(form)));
  });
}

async function actualizarExistente(pid, f) {
  try {
    await conCarga("Actualizando parte…", async () => {
      const ex = await api.obtenerParte(pid);
      const cambios = {}, rellenos = [], distintos = [];
      for (const k of Object.keys(CAMPOS_TXT)) {
        const nuevo = f[k] == null ? "" : String(f[k]).trim();
        const viejo = ex[k] == null ? "" : String(ex[k]).trim();
        if (!nuevo) continue;
        if (!viejo) { cambios[k] = nuevo; rellenos.push(CAMPOS_TXT[k]); }
        else if (normRef(nuevo) !== normRef(viejo) && k !== "averia") distintos.push(`${CAMPOS_TXT[k]}: ${nuevo} (antes ${viejo})`);
        else if (k === "averia" && !viejo.includes(nuevo.slice(0, 40))) distintos.push(`avería nueva: ${nuevo}`);
      }
      if (ex.borrado_at) await api.restaurarParte(pid);
      if (S.borrador?.archivo) {
        const pdf = S.borrador.mime === "application/pdf";
        if (!ex.documento_path || pdf) {
          cambios.documento_path = await api.subirArchivo(`${pid}/documento_${Date.now()}.${pdf ? "pdf" : "jpg"}`, S.borrador.archivo, S.borrador.mime);
        } else {
          const path = await api.subirArchivo(`${pid}/documento_${Date.now()}.jpg`, S.borrador.archivo, "image/jpeg");
          await api.anadirFoto(pid, path, "otra");
        }
      }
      if (Object.keys(cambios).length) await api.actualizarParte(pid, cambios);
      if (S.fotosPendientes?.length) { await subirFotos({ id: pid }, S.fotosPendientes, idxEstado(ex.estado) >= idxEstado("autorizado") ? "despues" : "antes"); }
      const nota = ["Parte recibido de nuevo.",
        rellenos.length ? "Se han rellenado: " + rellenos.join(", ") + "." : "",
        distintos.length ? "Diferencias en el nuevo (no se han cambiado): " + distintos.join(" · ") + "." : "",
        S.borrador?.archivo ? (S.borrador.mime === "application/pdf" || !ex.documento_path ? "Documento actualizado." : "El documento nuevo se ha guardado en Fotos.") : "",
        ex.borrado_at ? "Recuperado de la papelera." : ""].filter(Boolean).join(" ");
      await api.anadirEvento(pid, null, nota);
    });
    S.borrador = null; S.fotosPendientes = null;
    toast("Parte actualizado", "ok");
    location.replace("#/parte/" + pid);
  } catch { /* conCarga ya avisa */ }
}

// ------------------------------------------------------------------ Subida de varios partes (lote)
const CAMPOS_PARTE = ["aseguradora", "expediente", "num_encargo", "num_siniestro", "poliza", "fecha_encargo", "nombre", "direccion",
  "codigo_postal", "poblacion", "provincia", "telefono", "telefono2", "perjudicado_nombre", "perjudicado_telefono", "averia", "tramitador_nombre", "tramitador_telefono", "tramitador_email",
  "modalidad", "aviso_cobertura", "limite_importe"];
const MAX_LOTE = 20;

// ---- La tanda en curso se guarda en el móvil (IndexedDB): si se sale sin querer o se cierra la app, se puede recuperar
const loteDB = () => new Promise((res, rej) => {
  const r = indexedDB.open("partes-lote", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
});
async function loteIDB(modo, valor) {
  try {
    const db = await loteDB();
    return await new Promise((res, rej) => {
      const tx = db.transaction("kv", modo === "leer" ? "readonly" : "readwrite"), st = tx.objectStore("kv");
      const r = modo === "leer" ? st.get("lote") : modo === "borrar" ? st.delete("lote") : st.put(valor, "lote");
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  } catch (e) { console.warn("lote IDB", e); return null; }
}
let tGuardarLote;
function persistirLote() {
  clearTimeout(tGuardarLote);
  tGuardarLote = setTimeout(() => {
    const lote = S.lote;
    if (!lote?.some((x) => ["ok", "pendiente", "leyendo", "error"].includes(x.estado))) { loteIDB("borrar"); return; }
    loteIDB("guardar", { fecha: Date.now(), items: lote.map(({ avisos, ...x }) => x) });
  }, 400);
}
const lotePendiente = (items) => (items || []).filter((x) => x.estado === "ok" && x.sel).length;
async function recuperarLote() {
  if (S.lote) return S.lote;
  const g = await loteIDB("leer");
  if (!g?.items?.length) return null;
  if (Date.now() - g.fecha > 7 * 864e5) { loteIDB("borrar"); return null; }   // más de una semana: se descarta
  S.lote = g.items.map((x) => (x.estado === "leyendo" ? { ...x, estado: "pendiente" } : x));
  revisarLote();
  return S.lote;
}
function descartarLote() { S.lote = null; S.antesDeSalir = null; loteIDB("borrar"); }
async function avisoLotePendiente() {
  const el = $("#avisoLote"); if (!el) return;
  const lote = await recuperarLote();
  const n = lotePendiente(lote), porLeer = (lote || []).filter((x) => x.estado === "pendiente").length;
  if (!n && !porLeer) { el.innerHTML = ""; return; }
  el.innerHTML = `<div class="aviso lote-pend">📥 Tienes una subida en masa sin terminar: <b>${n}</b> parte${n === 1 ? "" : "s"} leído${n === 1 ? "" : "s"} sin guardar${porLeer ? ` y ${porLeer} por leer` : ""}.
    <div class="dos"><button class="btn peq" id="loteSeguir">Continuar</button><button class="btn peq texto" id="loteTirar">Descartar</button></div></div>`;
  $("#loteSeguir").onclick = () => { location.hash = "/lote"; if (S.lote.some((x) => x.estado === "pendiente")) procesarLote(); };
  $("#loteTirar").onclick = () => { if (confirm("¿Descartar esos partes leídos? Habría que volver a escanearlos.")) { descartarLote(); el.innerHTML = ""; } };
}

function iniciarLote(files) {
  if (esLector()) return toast("Tu usuario es de solo lectura: no puede crear partes", "error");
  if (files.length > MAX_LOTE) { toast(`Máximo ${MAX_LOTE} archivos por tanda. Se cogen los ${MAX_LOTE} primeros.`, "error"); files = files.slice(0, MAX_LOTE); }
  if (lotePendiente(S.lote) && !confirm("Tienes otra subida en masa con partes leídos sin guardar. ¿Descartarla y empezar esta?")) return;
  S.lote = files.map((f, i) => ({ i, file: f, nombre: f.name, estado: "pendiente", sel: true }));
  if (location.hash === "#/lote") vistaLote(); else location.hash = "/lote";
  procesarLote();
}

async function procesarLote() {
  const lote = S.lote; if (!lote) return;
  const siguiente = () => lote.find((x) => x.estado === "pendiente");
  const trabajador = async () => {
    for (let it = siguiente(); it; it = siguiente()) {
      it.estado = "leyendo"; pintarLote();
      try {
        const esPDF = it.file.type === "application/pdf" || /\.pdf$/i.test(it.file.name);
        it.mime = esPDF ? "application/pdf" : "image/jpeg";
        const lec = esPDF ? it.file : await comprimirImagen(it.file, LADO_IA, 0.88);
        if (lec.size > 9.5 * 1024 * 1024) throw new Error("pesa más de 9 MB");
        const r = await leerConIA(lec, it.mime);
        it.blob = esPDF ? it.file : await comprimirImagen(it.file, 2000, 0.85, r.giro); it.giro = r.giro;
        it.datos = normalizar(r.datos);
        it.rep = await analizarRepeticion(it.datos).catch(() => null);
        it.estado = "ok";
      } catch (e) { it.estado = "error"; it.error = e.message; it.sel = false; }
      if (S.lote !== lote) return;
      revisarLote(); pintarLote();
    }
  };
  await Promise.all([trabajador(), trabajador()]);
}

// Marca repetidos (con partes ya guardados y dentro de la propia tanda)
function revisarLote() {
  const vistos = new Map();
  for (const it of S.lote || []) {
    if (it.estado !== "ok") continue;
    it.avisos = [];
    const d = it.datos;
    const clave = normRef(d.aseguradora) + "|" + normRef(d.expediente) + "|" + normRef(d.num_encargo);
    if (d.expediente && vistos.has(clave)) { it.avisos.push({ t: `⛔ Igual que el nº ${vistos.get(clave) + 1} de esta tanda`, grave: true }); if (!it.tocado) it.sel = false; }
    else if (d.expediente) vistos.set(clave, it.i);
    if (it.rep?.identico) { it.avisos.push({ t: `⛔ Ya lo tienes (${it.rep.orig.nombre || "sin nombre"} · ${infoParte(it.rep.orig)})`, grave: true }); if (!it.tocado) it.sel = false; }
    else if (it.rep) it.avisos.push({ t: `🔁 Repetido con cambios (el anterior: ${infoParte(it.rep.orig)}): ${it.rep.diffs.map((x) => x.txt).join(", ")}` });
    if (!d.aseguradora) it.avisos.push({ t: "⚠️ Sin aseguradora" });
    if (!d.expediente) it.avisos.push({ t: "⚠️ Sin expediente" });
    if (!/^(\+?34)?[6-9]\d{8}$/.test(d.telefono || "")) it.avisos.push({ t: "⚠️ Sin teléfono completo" });
    for (const t of avisosLectura(d)) it.avisos.push({ t: "⚠️ " + t, grave: true });
  }
}

async function vistaLote() {
  if (!S.lote?.length) await recuperarLote();
  if (!S.lote?.length) { location.hash = "/"; return; }
  app.innerHTML = `
  <header class="barra">
    <button class="icono" id="volver" aria-label="Volver">${I.back}</button>
    <h1>Subir varios partes</h1><span></span>
  </header>
  <div class="aviso" id="loteAviso"></div>
  <main id="loteLista" class="lote"></main>
  <div class="pie-form lote-pie"><button class="btn" id="loteCancelar">Descartar</button><button class="btn primario" id="loteGuardar">Guardar</button></div>`;
  S.antesDeSalir = () => !S.lote?.some((x) => x.estado === "ok" && x.sel) || confirm("Hay partes leídos sin guardar. ¿Salir y descartarlos?");
  const salir = () => { if (!S.antesDeSalir()) return; descartarLote(); location.hash = "/"; };
  $("#volver").onclick = salir;
  $("#loteCancelar").onclick = salir;
  $("#loteGuardar").onclick = guardarLote;
  pintarLote();
}

function pintarLote() {
  persistirLote();
  const cont = $("#loteLista"); if (!cont || !S.lote) return;
  const n = S.lote.length, hechos = S.lote.filter((x) => ["ok", "error", "guardado"].includes(x.estado)).length;
  const sel = S.lote.filter((x) => x.estado === "ok" && x.sel).length;
  $("#loteAviso").innerHTML = hechos < n
    ? `Leyendo con IA… <b>${hechos} de ${n}</b>. No cierres la app mientras tanto.<div class="barra-prog"><i style="width:${Math.round(hechos / n * 100)}%"></i></div>`
    : `Revisa los datos: la IA puede equivocarse. Toca un parte para corregirlo. Se guardarán <b>${sel}</b>.`;
  $("#loteGuardar").textContent = `Guardar ${sel} parte${sel === 1 ? "" : "s"}`;
  $("#loteGuardar").disabled = hechos < n || !sel;
  cont.innerHTML = S.lote.map((it) => {
    const d = it.datos || {};
    const cab = it.estado === "ok" || it.estado === "guardado"
      ? `<b>${esc(d.aseguradora || "¿Aseguradora?")} · ${esc(d.expediente || "sin expediente")}</b><span>${esc(d.nombre || "Sin nombre")}</span>
         <small>${esc([d.direccion, d.poblacion].filter(Boolean).join(", ") || "Sin dirección")}${d.telefono ? " · " + esc(d.telefono) : ""}</small>`
      : `<b>${esc(it.nombre)}</b><small>${it.estado === "error" ? "❌ No se pudo leer: " + esc(it.error || "") : it.estado === "leyendo" ? "⏳ Leyendo…" : "En cola"}</small>`;
    return `<div class="lote-item ${it.estado} ${it.sel ? "" : "desmarcado"}" data-i="${it.i}">
      <label class="lote-check">${it.estado === "ok" ? `<input type="checkbox" ${it.sel ? "checked" : ""}>` : it.estado === "guardado" ? "✅" : ""}</label>
      <div class="lote-info">${cab}${(it.avisos || []).map((a) => `<em class="${a.grave ? "grave" : ""}">${esc(a.t)}</em>`).join("")}</div>
      ${it.estado === "ok" ? `<button class="btn peq" data-editar>Corregir</button>` : ""}
      ${it.estado === "error" && it.file ? `<button class="btn peq" data-reintentar>Reintentar</button>` : ""}
    </div>`;
  }).join("");
  $$(".lote-item", cont).forEach((el) => {
    const it = S.lote[el.dataset.i];
    el.querySelector("input[type=checkbox]")?.addEventListener("change", (e) => { it.sel = e.target.checked; it.tocado = true; pintarLote(); });
    el.querySelector("[data-editar]")?.addEventListener("click", () => editarItemLote(it));
    el.querySelector("[data-reintentar]")?.addEventListener("click", () => { it.estado = "pendiente"; it.error = null; it.sel = true; pintarLote(); procesarLote(); });
  });
}

function editarItemLote(it) {
  const d = it.datos;
  const opc = [...new Set([...CFG.ASEGURADORAS, d.aseguradora].filter(Boolean))];
  const c = (k, t, tipo = "text") => `<label>${t}<input name="${k}" type="${tipo}" value="${esc(d[k] ?? "")}"></label>`;
  const s = abrirSheet(`
    <h2>Corregir parte</h2>
    <form id="fLote" class="form">
      <label>Aseguradora<select name="aseguradora"><option value="">— Elegir —</option>${opc.map((a) => `<option ${a === d.aseguradora ? "selected" : ""}>${esc(a)}</option>`).join("")}</select></label>
      <div class="dos">${c("expediente", "Nº expediente")}${c("num_encargo", "Nº encargo")}</div>
      ${c("nombre", "Nombre")}
      <div class="dos">${c("telefono", "Teléfono", "tel")}${c("telefono2", "Teléfono 2", "tel")}</div>
      <div class="dos">${c("perjudicado_nombre", "Perjudicado")}${c("perjudicado_telefono", "Tel. perjudicado", "tel")}</div>
      ${c("direccion", "Dirección")}
      <div class="dos">${c("codigo_postal", "C.P.")}${c("poblacion", "Población")}</div>
      <label>Avería<textarea name="averia" rows="3">${esc(d.averia ?? "")}</textarea></label>
      <div class="pie-form"><button type="button" class="btn" data-cerrar>Cancelar</button><button type="submit" class="btn primario">Aplicar</button></div>
    </form>`);
  $("#fLote", s).addEventListener("submit", async (e) => {
    e.preventDefault();
    Object.assign(d, Object.fromEntries(new FormData(e.target)));
    for (const k in d) if (typeof d[k] === "string") d[k] = d[k].trim();
    it.rep = await analizarRepeticion(d).catch(() => null);
    it.sel = !it.rep?.identico; it.tocado = false;
    cerrarSheet(); revisarLote(); pintarLote();
  });
}

async function guardarLote() {
  const items = S.lote.filter((x) => x.estado === "ok" && x.sel);
  if (!items.length) return;
  const sinAseg = items.filter((x) => !x.datos.aseguradora);
  if (sinAseg.length) return toast(`Falta la aseguradora en ${sinAseg.length} parte(s). Pulsa "Corregir".`, "error");
  let ok = 0, fallos = 0;
  cargando(true, "Guardando…");
  for (const it of items) {
    cargando(true, `Guardando ${ok + fallos + 1} de ${items.length}…`);
    try {
      const f = {};
      for (const k of CAMPOS_PARTE) f[k] = it.datos[k] ? it.datos[k] : null;
      f.tipo = detectarTipo(it.datos);
      aMayus(f);
      if (f.fecha_encargo && !/^\d{4}-\d{2}-\d{2}$/.test(f.fecha_encargo)) f.fecha_encargo = null;
      const rep = await analizarRepeticion(f).catch(() => null);
      if (rep?.identico) { it.estado = "error"; it.error = "ya existía igual; no se ha guardado"; fallos++; continue; }
      if (rep) { f.repetido_de = rep.orig.id; f.cambios_repetido = rep.diffs.map((x) => x.txt).join(" · "); }
      await cargarTarifa();
      const n = await api.crearParte(conLineasIA({ ...f, asignado_a: S.yo?.user_id ?? null, datos_ia: it.datos }, it.datos));
      const ext = it.mime === "application/pdf" ? "pdf" : "jpg";
      const path = await api.subirArchivo(`${n.id}/documento.${ext}`, it.blob, it.mime);
      await api.actualizarParte(n.id, { documento_path: path });
      if (f.repetido_de) api.anadirEvento(f.repetido_de, null, `Ha llegado otro parte repetido con cambios (${f.cambios_repetido}). Se ha guardado como parte nuevo.`).catch(() => {});
      S.partes = [n, ...(S.partes || [])];
      it.estado = "guardado"; it.sel = false; ok++;
    } catch (e) { it.estado = "error"; it.error = e.message; fallos++; }
  }
  cargando(false);
  if (!fallos) { descartarLote(); toast(`${ok} partes guardados`, "ok"); location.hash = "/"; }
  else { toast(`${ok} guardados, ${fallos} con problemas (revísalos)`, "error"); pintarLote(); }
}

function irANuevo() {
  if (location.hash === "#/nuevo") vistaFormulario(null); else location.hash = "/nuevo";
}

// Conexión: la IA lo marca si el parte lo dice; en Mapfre, además, el expediente empieza por A (los encargos, por V)
// Aseguradora según la forma del expediente (la misma regla que usa la app de facturas)
function asegDeExpediente(exp) {
  const e = String(exp || "").trim().toUpperCase();
  if (/^AS\.\s*\d/.test(e)) return "Asyrep";
  if (/^IM\s*\d/.test(e)) return "Iris Global";
  if (/^V\s*\d/.test(e)) return "Mapfre";
  if (/^91\d{5,}$/.test(e)) return "Santalucía";
  return "";
}

function detectarTipo(r) {
  if (/conexi/i.test(r.tipo || "")) return "conexion";
  if (r.aseguradora === "Mapfre" && /^A[\s-]?\d/i.test((r.expediente || "").trim())) return "conexion";
  return "siniestro";
}

// Campos que se guardan siempre en MAYÚSCULAS (la base de datos también lo fuerza)
const CAMPOS_MAYUS = ["expediente", "num_encargo", "num_siniestro", "poliza", "codigo_postal", "averia"];
const CAMPOS_TITULO = ["nombre", "direccion", "poblacion", "provincia", "tramitador_nombre", "perjudicado_nombre"];
const PARTICULAS = new Set(["de", "del", "la", "las", "los", "el", "y", "e"]);
// "MARIA DEL MAR VILCHEZ" → "Maria del Mar Vilchez"; "CL ADARVES BAJOS 37 3a" → "Cl Adarves Bajos 37 3A"
const tipoTitulo = (t) => String(t).trim().split(/\s+/).map((w, i) => {
  if (/\d/.test(w)) return w.toLocaleUpperCase("es-ES");
  const l = w.toLocaleLowerCase("es-ES");
  if (i > 0 && PARTICULAS.has(l)) return l;
  return l.replace(/(^|[^a-záéíóúüñç0-9])([a-záéíóúüñç])/g, (m, a, b) => a + b.toLocaleUpperCase("es-ES"));
}).join(" ");
const aMayus = (o) => {
  for (const k of CAMPOS_MAYUS) if (typeof o[k] === "string") o[k] = o[k].toLocaleUpperCase("es-ES");
  for (const k of CAMPOS_TITULO) if (typeof o[k] === "string" && o[k].trim()) o[k] = tipoTitulo(o[k]);
  return o;
};

// Los partes que llegan valorados (p. ej. Santalucía) traen el código pero no el precio: se pone el de la tarifa.
// Devuelve las líneas (copias) y cuántas se han rellenado. Las que ya tienen precio no se tocan.
function conPrecioTarifa(ls) {
  let n = 0;
  const lineas = (ls || []).map((l) => {
    if (!l || Number(l.precio) || !l.codigo) return l;
    const t = (S.tarifa || []).find((c) => c.codigo === l.codigo);
    if (!t || !Number(t.precio)) return l;
    n++;
    return { ...l, precio: Number(t.precio), descripcion: l.descripcion || t.descripcion || "" };
  });
  return { lineas, n };
}

// Si el parte trae códigos, viene valorado y autorizado: se guardan en ambas (sin precio, con el de la tarifa)
function conLineasIA(f, datos) {
  const ls = conPrecioTarifa((datos?.lineas || []).filter((l) => l && (l.codigo || l.descripcion))).lineas;
  if (!ls.length) return f;
  const base = totalesLineas(ls).base;
  f.lineas_valoracion = ls; f.importe_valorado = base;
  if (!esConexion(f)) { f.lineas_autorizadas = ls; f.importe_autorizado = base; }
  return f;
}

function normalizar(d = {}) {
  const r = {};
  const num = (v) => { const n = Number(String(v ?? "").replace(/[^\d,.-]/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".")); return isFinite(n) ? n : 0; };
  const lineasIA = (Array.isArray(d.lineas) ? d.lineas : []).map((l) => ({
    codigo: String(l?.codigo ?? "").trim().toUpperCase(), descripcion: String(l?.descripcion ?? "").trim(),
    cantidad: num(l?.cantidad) || 1, precio: num(l?.precio), dto: 0 })).filter((l) => l.codigo || l.descripcion);
  for (const [k, v] of Object.entries(d)) if (k !== "lineas") r[k] = v === null || v === "null" ? "" : String(v).trim();
  // Nombre siempre delante de los apellidos
  if (r.nombre_pila && r.apellidos) r.nombre = `${r.nombre_pila} ${r.apellidos}`;
  else if (/^[^,]+,[^,]+$/.test(r.nombre || "")) { const [ap, no] = r.nombre.split(","); r.nombre = `${no.trim()} ${ap.trim()}`; }
  delete r.nombre_pila; delete r.apellidos;
  if (r.limite_importe) r.limite_importe = num(r.limite_importe) ? String(num(r.limite_importe)) : "";
  // Unifica el nombre de la aseguradora con la lista
  const a = (r.aseguradora || "").toLowerCase();
  const sin = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const match = a && CFG.ASEGURADORAS.find((x) => sin(a).includes(sin(x)) || sin(x).includes(sin(a)));
  if (match && match !== "Otra") r.aseguradora = match;
  if (r.fecha_encargo && !/^\d{4}-\d{2}-\d{2}$/.test(r.fecha_encargo)) r.fecha_encargo = "";
  // Números de referencia con puntos de miles (915.978.190 → 915978190)
  for (const k of ["expediente", "num_encargo", "num_siniestro", "poliza"]) {
    if (/^\d{1,3}(\.\d{3})+$/.test(r[k] || "")) r[k] = r[k].replace(/\./g, "");
  }
  for (const k of ["telefono", "telefono2", "perjudicado_telefono", "tramitador_telefono"]) {
    if (r[k] && /^[\d\s.\-+]+$/.test(r[k])) r[k] = r[k].replace(/[\s.\-]/g, "");
    if (/^(\+|00)34\d{9}$/.test(r[k] || "")) r[k] = r[k].replace(/^(\+|00)34/, "");
  }
  // Teléfono ilegible o tapado: busca teléfonos escritos en la descripción
  const telOK = (t) => /^(\+?34)?[6-9]\d{8}$/.test(t || "");
  const enTexto = [...new Set(((r.averia || "").match(/(?<!\d)[6-9](?:[\s.]?\d){8}(?!\d)/g) || [])
    .map((t) => t.replace(/[\s.]/g, "")))]
    .filter((t) => ![r.tramitador_telefono, r.perjudicado_telefono, CFG.DESTINO_INFORMES?.telefono, r.expediente, r.num_encargo, r.num_siniestro, r.poliza]
      .some((x) => x && String(x).replace(/\D/g, "") === t));
  if (!telOK(r.telefono)) {
    if (enTexto.length) r.telefono = enTexto.shift();
  } else {
    const i = enTexto.indexOf(r.telefono.replace(/^\+?34/, ""));
    if (i >= 0) enTexto.splice(i, 1);
  }
  if (!telOK(r.telefono2) && enTexto.length) r.telefono2 = enTexto.shift();
  r.tipo = detectarTipo(r);
  const out = aMayus(r);
  if (lineasIA.length) out.lineas = lineasIA;
  return out;
}

// ------------------------------------------------------------------ Formulario (nuevo / editar)
async function vistaFormulario(id) {
  let p;
  if (id) p = await conCarga("Cargando…", () => api.obtenerParte(id));
  else {
    if (!S.borrador) S.borrador = { datos: {} };
    p = { ...S.borrador.datos, asignado_a: S.yo.user_id };
    // Parte a mano: la fecha de encargo es hoy salvo que se cambie
    if (!p.fecha_encargo && !S.borrador.archivo) p.fecha_encargo = new Date().toLocaleDateString("sv-SE");
  }
  const opcAseg = [...new Set([...CFG.ASEGURADORAS, p.aseguradora].filter(Boolean))];
  const dud = !id && S.borrador?.archivo ? camposDudosos(p) : {};
  const campo = (n, label, tipo = "text", extra = "") =>
    `<label>${label}<input name="${n}" type="${tipo}" value="${esc(p[n] ?? "")}" ${dud[n] ? `class="dudoso" title="${esc(dud[n])}"` : ""} ${extra}></label>`;

  app.innerHTML = `
  <header class="barra">
    <button class="icono" id="volver" aria-label="Volver">${I.back}</button>
    <h1>${id ? "Editar parte" : "Nuevo parte"}</h1><span></span>
  </header>
  ${!id && S.borrador?.archivo ? `<div class="aviso">Revisa los datos leídos antes de guardar. La IA puede equivocarse.${Object.keys(dud).length ? `<br><b>Mira con el papel los campos en ámbar:</b><br>${Object.entries(dud).filter(([k]) => k !== "telefono").map(([, t]) => "· " + esc(t)).concat(dud.telefono ? ["· El teléfono (avisado más abajo)"] : []).join("<br>")}` : ""}</div>` : ""}
  ${!id && !S.borrador?.archivo ? `<div class="aviso">Solo hace falta la <b>aseguradora</b>; rellena lo que tengas y el resto se completa luego con «Editar datos y cita» o con «Leer documento».</div>` : ""}
  ${!id && S.fotosPendientes?.length ? `<div class="aviso">Al guardar se añadirán también ${S.fotosPendientes.length === 1 ? "1 foto compartida" : S.fotosPendientes.length + " fotos compartidas"}.</div>` : ""}
  <form id="fParte" class="form">
    <div class="tarjeta">
      <label>Aseguradora
        <select name="aseguradora" required>
          <option value="">— Elegir —</option>
          ${opcAseg.map((a) => `<option ${a === p.aseguradora ? "selected" : ""}>${esc(a)}</option>`).join("")}
        </select>
      </label>
      <div class="dos">${campo("expediente", "Nº expediente")}${campo("num_encargo", "Nº encargo")}</div>
      <div class="dos">${campo("num_siniestro", "Nº siniestro")}${campo("poliza", "Póliza")}</div>
      ${campo("fecha_encargo", "Fecha de encargo", "date")}
      ${id && p.realizado_at ? `<label>Fecha en que se hizo el trabajo<input name="realizado_dia" type="date" value="${new Date(p.realizado_at).toLocaleDateString("sv-SE")}" max="${new Date().toLocaleDateString("sv-SE")}"><small class="suave">Decide en qué mes entra en la facturación.</small></label>` : ""}
      <label>Tipo de parte
        <select name="tipo">
          <option value="siniestro" ${esConexion(p) ? "" : "selected"}>Encargo del seguro</option>
          <option value="conexion" ${esConexion(p) ? "selected" : ""}>Conexión · presupuesto particular (con IVA, lo paga el cliente)</option>
        </select>
      </label>
      ${!id && S.borrador?.archivo && esConexion(p) ? '<p class="aviso-campo">💬 Parece un parte de <b>Conexión</b> (presupuesto para el cliente). Cámbialo si no lo es.</p>' : ""}
    </div>
    <div class="tarjeta">
      ${campo("nombre", "Nombre del asegurado", "text", 'autocomplete="off"')}
      ${!id && S.borrador?.archivo
        ? (/^(\+?34)?[6-9]\d{8}$/.test(p.telefono || "")
          ? '<p class="aviso-campo">⚠️ Comprueba el teléfono cifra a cifra con el papel.</p>'
          : '<p class="aviso-campo">⚠️ No se ha podido leer un teléfono completo (9 cifras). Míralo en la descripción del trabajo o pídeselo al tramitador.</p>')
        : ""}
      ${!id && (S.borrador?.datos?.lineas || []).length ? `<div class="aviso">📋 El parte trae <b>${S.borrador.datos.lineas.length} código(s)</b>${verPrecios() ? ` por ${fEuros(totalesLineas(S.borrador.datos.lineas).base)}` : ""}: se guardarán como <b>valoración ya autorizada</b>.<br><small>${S.borrador.datos.lineas.map((l) => esc(`${l.codigo} ${l.descripcion}`.trim())).join(" · ")}</small></div>` : ""}
      ${!id && S.borrador?.archivo ? avisosLectura(p).map((t) => `<p class="aviso-campo">⚠️ ${esc(t)}: revísalo con el papel.</p>`).join("") : ""}
      <div class="dos">${campo("telefono", "Teléfono", "tel")}${campo("telefono2", "Teléfono 2", "tel")}</div>
      <div class="dos">${campo("perjudicado_nombre", "Perjudicado (tercero)")}${campo("perjudicado_telefono", "Tel. perjudicado", "tel")}</div>
      <div class="dos">${campo("modalidad", "Modalidad (Asistencia, Reparación…)")}${campo("limite_importe", "Límite de importe (€)", "number", 'step="0.01" inputmode="decimal"')}</div>
      ${campo("aviso_cobertura", "Aviso de cobertura (p. ej. material no cubierto)")}
      ${campo("direccion", "Dirección")}
      <div class="tres">${campo("codigo_postal", "C.P.", "text", 'inputmode="numeric"')}${campo("poblacion", "Población")}${campo("provincia", "Provincia")}</div>
    </div>
    <div class="tarjeta">
      <label>Avería / daño<textarea name="averia" rows="4">${esc(p.averia ?? "")}</textarea></label>
    </div>
    <div class="tarjeta">
      ${campo("tramitador_nombre", "Tramitador")}
      <div class="dos">${campo("tramitador_telefono", "Tel. tramitador", "tel")}${campo("tramitador_email", "Email tramitador", "email")}</div>
    </div>
    ${id ? `<div class="tarjeta">
      <label>Fecha y hora de la cita<input type="datetime-local" name="fecha_cita" value="${toLocalInput(p.fecha_cita)}"></label>
      <div class="dos precio">${campo("importe_valorado", "Valorado (€ sin IVA)", "number", 'step="0.01" inputmode="decimal"')}${campo("importe_autorizado", "Autorizado (€)", "number", 'step="0.01" inputmode="decimal"')}</div>
    </div>` : ""}
    ${USAR_ASIGNADO ? `<div class="tarjeta">
      <label>Asignado a
        <select name="asignado_a"><option value="">— Sin asignar —</option>
          ${S.miembros.map((m) => `<option value="${m.user_id}" ${m.user_id === p.asignado_a ? "selected" : ""}>${esc(m.nombre)}</option>`).join("")}
        </select>
      </label>
    </div>` : ""}
    <div class="pie-form">
      <button type="button" class="btn" id="cancelar">Cancelar</button>
      <button type="submit" class="btn primario">Guardar</button>
    </div>
  </form>`;

  if (!id && S.borrador?.archivo) S.antesDeSalir = () => confirm("Se perderán los datos leídos de este parte. ¿Salir sin guardar?");
  $("#volver").onclick = $("#cancelar").onclick = () => { if (S.antesDeSalir && !S.antesDeSalir()) return; S.antesDeSalir = null; history.back(); };
  if (!id && (S.borrador?.archivo || S.fotosPendientes?.length)) avisoRepetido(p);
  // Sin aseguradora elegida, se deduce por la forma del expediente (V… Mapfre, IM… Iris, 91… Santalucía, AS. Asyrep)
  // Al corregir un campo marcado en ámbar deja de estarlo
  $$("#fParte input.dudoso").forEach((el) => el.addEventListener("input", () => el.classList.remove("dudoso"), { once: true }));
  $("#fParte [name=expediente]").addEventListener("change", () => {
    const sa = $("#fParte [name=aseguradora]"), a = asegDeExpediente($("#fParte [name=expediente]").value);
    if (!sa.value && a && [...sa.options].some((o) => o.value === a)) { sa.value = a; sa.dispatchEvent(new Event("change")); toast(`Aseguradora: ${a} (por el nº de expediente)`); }
  });
  // Mapfre con expediente que empieza por A → Conexión
  $$("#fParte [name=expediente], #fParte [name=aseguradora]").forEach((el) => el.addEventListener("change", () => {
    const f = Object.fromEntries(new FormData($("#fParte")));
    if (detectarTipo({ ...f, tipo: "" }) === "conexion" && f.tipo !== "conexion") { $("#fParte [name=tipo]").value = "conexion"; toast("Marcado como Conexión (Mapfre, expediente con A)"); }
  }));
  if (!id) {
    let tRep;
    $$("#fParte [name=expediente], #fParte [name=num_encargo], #fParte [name=num_siniestro], #fParte [name=aseguradora]").forEach((el) =>
      ["change", "input"].forEach((evn) => el.addEventListener(evn, () => { clearTimeout(tRep); tRep = setTimeout(() => { const fp = $("#fParte"); if (fp) avisoRepetido(Object.fromEntries(new FormData(fp))); }, 500); })));
  }
  $("#fParte").addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = aMayus(Object.fromEntries(new FormData(e.target)));
    for (const k in f) if (f[k] === "") f[k] = null;
    if (f.fecha_cita) f.fecha_cita = new Date(f.fecha_cita).toISOString();
    if ("realizado_dia" in f) { if (f.realizado_dia) f.realizado_at = diaAISO(f.realizado_dia); delete f.realizado_dia; }
    for (const k of ["importe_valorado", "importe_autorizado", "limite_importe"]) if (f[k] != null) f[k] = Number(String(f[k]).replace(",", "."));
    if (!f.aseguradora) return toast("Elige la aseguradora", "error");
    try {
      if (id) {
        const num = (v) => (v == null || v === "" ? null : Number(v));
        const tocaFactura = ["importe_valorado", "importe_autorizado"].some((k) => k in f && num(f[k]) !== num(p[k]))
          || ("realizado_at" in f && f.realizado_at && mesDe(f.realizado_at) !== mesDe(p.realizado_at));
        if (tocaFactura && !puedeCambiarFacturado(p, "los importes o la fecha de terminado")) return;
        if ("realizado_at" in f) Object.assign(f, mesFacturaAlCambiarFecha(p, f.realizado_at));
        await conCarga("Guardando…", () => api.actualizarParte(id, f));
        if (tocaFactura) await anotarCambioFacturado(p, "los importes o la fecha de terminado");
        toast("Guardado", "ok");
        location.replace("#/parte/" + id);
      } else {
        const rep = await analizarRepeticion(f);
        if (rep?.identico) {
          if (rep.orig.borrado_at) {
            if (confirm(`Este parte ya lo tienes (igual) y está en la papelera. ¿Recuperarlo?`)) {
              await conCarga("Recuperando…", () => api.restaurarParte(rep.orig.id));
              S.borrador = null; return (location.hash = "/parte/" + rep.orig.id);
            }
            return;
          }
          if (confirm(`Este parte ya lo tienes y es igual (${rep.orig.nombre ?? ""}, ${rep.motivo}).\n${infoParte(rep.orig)}\n\nNo se guarda otro.\n\n¿Abrir el que ya tienes?`)) {
            S.borrador = null; S.fotosPendientes = null; location.hash = "/parte/" + rep.orig.id;
          }
          return;
        }
        if (rep) {
          f.repetido_de = rep.orig.id;
          f.cambios_repetido = rep.diffs.map((x) => x.txt).join(" · ");
        }
        const nuevo = await conCarga("Guardando…", async () => {
          await cargarTarifa();
          const n = await api.crearParte(conLineasIA({ ...f, datos_ia: S.borrador?.archivo ? S.borrador.datos : null }, S.borrador?.datos));
          if (S.borrador?.archivo) {
            const ext = S.borrador.mime === "application/pdf" ? "pdf" : "jpg";
            const path = await api.subirArchivo(`${n.id}/documento.${ext}`, S.borrador.archivo, S.borrador.mime);
            await api.actualizarParte(n.id, { documento_path: path });
          }
          if (S.fotosPendientes?.length) {
            try { await subirFotos(n, S.fotosPendientes, "antes"); } catch (e) { toast("El parte se guardó, pero no las fotos: " + e.message, "error"); }
            S.fotosPendientes = null;
          }
          return n;
        });
        if (f.repetido_de) api.anadirEvento(f.repetido_de, null, `Ha llegado otro parte repetido con cambios (${f.cambios_repetido}). Se ha guardado como parte nuevo.`).catch(() => {});
        S.borrador = null;
        toast(f.repetido_de ? "Parte creado (marcado como repetido)" : "Parte creado", "ok");
        location.replace("#/parte/" + nuevo.id);
      }
    } catch (err) {
      if (String(err.message).includes("partes_aseg_exp_uq")) toast("La base de datos todavía no admite partes repetidos con cambios (falta un paso de configuración)", "error");
    }
  });
}

// ------------------------------------------------------------------ Detalle
// "‹ Anterior · Siguiente ›": recorre los partes en el orden de la lista (o de la facturación) desde la que se abrió la ficha
function navPartes(id) {
  const ids = S.navIds || [], i = ids.indexOf(id);
  if (i < 0 || ids.length < 2) return "";
  const ant = ids[i - 1], sig = ids[i + 1];
  return `<nav class="nav-partes">
    ${ant ? `<a class="btn peq" href="#/parte/${ant}">‹ Anterior</a>` : "<span></span>"}
    <span class="suave">${i + 1} de ${ids.length}</span>
    ${sig ? `<a class="btn peq" href="#/parte/${sig}">Siguiente ›</a>` : "<span></span>"}
  </nav>`;
}

async function vistaParte(id) {
  let p;
  try { p = await conCarga("Cargando…", () => api.obtenerParte(id)); }
  catch { location.hash = "/"; return; }
  const e = estadoInfo(p.estado), idx = idxEstado(p.estado);
  const sig = ESTADOS[idx + 1];
  const asignado = S.miembros.find((m) => m.user_id === p.asignado_a)?.nombre;
  const nombreDe = (uid) => S.miembros.find((m) => m.user_id === uid)?.nombre ?? "";
  const dirCompleta = [p.direccion, [p.codigo_postal, p.poblacion].filter(Boolean).join(" "), p.provincia].filter(Boolean).join(", ");
  const msgCliente = plantilla(CFG.MENSAJE_CLIENTE, p);
  if (!S.partes?.length) { try { S.partes = await api.listarPartes(); } catch { /* nada */ } }
  const original = p.repetido_de ? (S.partes || []).find((x) => x.id === p.repetido_de) : null;
  const repetidos = (S.partes || []).filter((x) => x.repetido_de === p.id);

  app.innerHTML = `
  <header class="barra" style="--ase:${colorAseg(p.aseguradora)}">
    <button class="icono" id="volver" aria-label="Volver">${I.back}</button>
    <h1 class="h1-exp"><span class="aseg">${esc(p.aseguradora)}</span> ${esc(p.expediente || "")}</h1>
    ${esLector() ? "<span></span>" : `<button class="icono" id="menuParte" aria-label="Más opciones">${I.more}</button>`}
  </header>
  ${navPartes(p.id)}

  ${avisoFactura(p)}
  ${avisoCobertura(p)}
  ${esConexion(p) ? `<div class="aviso cx-info">💬 <b>Conexión · presupuesto particular.</b> No es un encargo del seguro: el presupuesto se manda al cliente, con IVA (${ivaDe(p)} %), y lo paga él. No entra en la relación de ${esc(DEST.nombre)}.</div>` : ""}
  ${p.repetido_de ? `<div class="aviso repetido-info">🔁 <b>Parte repetido</b>${p.cambios_repetido ? ` · Cambios: ${esc(p.cambios_repetido)}` : ""}
    <br>${original ? `<a href="#/parte/${original.id}">Ver el parte anterior (${esc(original.estado ? estadoInfo(original.estado).nombre : "")}, ${fFecha(original.created_at)})</a>` : "El parte anterior ya no está en la lista (puede estar en la papelera)."}</div>` : ""}
  ${repetidos.length ? `<div class="aviso repetido-info">🔁 Este parte tiene ${repetidos.length === 1 ? "un repetido posterior" : repetidos.length + " repetidos posteriores"}: ${repetidos.map((x) => `<a href="#/parte/${x.id}">${fFecha(x.created_at)}${x.num_encargo ? " · enc. " + esc(x.num_encargo) : ""}</a>`).join(" · ")}</div>` : ""}
  <section class="cabecera">
    <div class="nombre">${esc(tituloParte(p))}</div>
    ${dirCompleta ? `<a class="dir" href="${linkMapa(p)}" target="_blank" rel="noopener">${esc(dirCompleta)}</a>` : ""}
    ${p.telefono ? `<div class="tel-txt">${esc(p.telefono)}${p.telefono2 ? " · " + esc(p.telefono2) : ""}</div>` : ""}
    <div class="acciones">
      <a class="accion ${p.telefono ? "" : "off"}" href="${p.telefono ? linkLlamar(p.telefono) : "#"}">${I.phone}<span>Llamar</span></a>
      <a class="accion wa ${p.telefono ? "" : "off"}" href="${p.telefono ? linkWhatsApp(p.telefono, msgCliente) : "#"}" target="_blank" rel="noopener">${I.wa}<span>WhatsApp</span></a>
      <a class="accion ${dirCompleta ? "" : "off"}" href="${dirCompleta ? linkMapa(p) : "#"}" target="_blank" rel="noopener">${I.map}<span>Cómo llegar</span></a>
      <button class="accion ${p.telefono ? "" : "off"}" id="aContacto">${I.user}<span>Contacto</span></button>
    </div>
    ${p.telefono2 ? `<div class="tel2">Tel. 2: <a href="${linkLlamar(p.telefono2)}">llamar</a> · <a href="${linkWhatsApp(p.telefono2, msgCliente)}" target="_blank" rel="noopener">WhatsApp</a></div>` : ""}
    ${p.perjudicado_nombre || p.perjudicado_telefono ? `<div class="tel2 perj">👤 Perjudicado: <b>${esc(p.perjudicado_nombre || "sin nombre")}</b>${p.perjudicado_telefono ? ` · ${esc(p.perjudicado_telefono)} · <a href="${linkLlamar(p.perjudicado_telefono)}">llamar</a> · <a href="${linkWhatsApp(p.perjudicado_telefono, "")}" target="_blank" rel="noopener">WhatsApp</a>` : ""}</div>` : ""}
  </section>

  <section class="tarjeta">
    <div class="pasos">
      ${ESTADOS.map((s, i) => `
        <button class="paso ${i < idx ? "hecho" : ""} ${i === idx ? "actual" : ""}" data-estado="${s.id}" style="--c:${s.color}" ${esLector() ? "disabled" : ""}>
          <i>${i < idx ? "✓" : i + 1}</i><span>${s.nombre}</span>
        </button>`).join("")}
    </div>
    <div class="estado-actual" style="--c:${e.color}">${chipDias(p, true)} · Estado: <b>${e.nombre}</b>${p.fecha_cita && idx < 2 ? ` · Cita ${fFechaHora(p.fecha_cita)}` : ""}</div>
    ${p.cierre ? `<div class="fecha-realizado" style="border-left:4px solid #b45309;padding-left:.6em">🏁 <b>Servicio finalizado: ${esc(textoCierre(p.cierre))}</b>${p.realizado_at ? ` · ${fFecha(p.realizado_at)}` : ""}
      <br><small>${p.cierre.facturar ? `Se factura: ${esc((p.lineas_realizadas || []).map((l) => l.descripcion || l.codigo).join(", ") || "—")}<span class="precio"> (${fEuros(importeParte(p))})</span>` : "No se factura nada"}${p.cierre.nota ? ` · ${esc(p.cierre.nota)}` : ""}</small>
      ${esLector() ? "" : `<br><button type="button" class="btn peq" id="editarCierre">✏️ Cambiar</button> <button type="button" class="btn peq" id="reabrir">↩ Reabrir el parte</button>`}</div>`
    : p.estado === "realizado" && p.realizado_at ? `<div class="fecha-realizado">Hecho el <b>${fFecha(p.realizado_at)}</b>${esLector() ? "" : ` <button type="button" class="btn peq" id="cambiarFechaR">📅 Cambiar fecha</button>`}</div>` : ""}
    <div class="lista-botones">
      ${sig && !esLector() ? `<button class="btn primario ancho" id="avanzar" style="--c:${sig.color}">Marcar como ${sig.nombre.toLowerCase()} →</button>` : ""}
      ${idx >= idxEstado("visitado") && !esLector() ? `<button class="btn primario ancho" id="informe" style="--c:#16a34a">${I.wa} ${esConexion(p) ? `Enviar ${p.cierre ? "fin de servicio" : p.estado === "realizado" ? "trabajo terminado" : "presupuesto"} al cliente` : `Enviar ${p.cierre ? "fin de servicio" : p.estado === "realizado" ? "trabajo terminado" : "visita"} a ${esc(DEST.nombre)}`}</button>` : ""}
    </div>
    <!-- Todo lo que se puede hacer con el parte, a la vista (antes había cosas escondidas en el menú ⋮) -->
    <div class="acc-grid">
      <button type="button" id="nota">📝<span>Nota</span></button>
      ${esLector() ? "" : `
      <button type="button" id="aEditar">✏️<span>Editar datos y cita</span></button>
      <a href="#/lineas/${p.id}/${idx >= idxEstado("autorizado") ? "realizados" : "valoracion"}">📋<span>Códigos</span></a>
      <button type="button" id="aFoto">📷<span>Fotos</span></button>
      <button type="button" id="aInforme">📄<span>Informe / PDF</span></button>
      <button type="button" id="alTaller">📤<span>Al taller</span></button>
      <button type="button" id="aDoc" title="Sube el documento del seguro (PDF o foto) y la IA rellena los datos que falten">🔄<span>Leer documento</span></button>
      ${p.estado !== "realizado" && !p.cierre ? '<button type="button" id="finServicio">🏁<span>Fin de servicio</span></button>' : ""}`}
    </div>
  </section>

  <section class="tarjeta">
    <h3>${esConexion(p) ? "Trabajo solicitado" : "Avería / daño"}</h3>
    <p class="pre">${esc(p.averia || "—")}</p>
  </section>
  ${(p.lineas_autorizadas || []).length && !esConexion(p) ? seccionLineas(p, "autorizados")
    : idx >= idxEstado("visitado") || (p.lineas_valoracion || []).length ? seccionLineas(p, "valoracion") : ""}
  ${idx >= idxEstado("autorizado") || (p.lineas_realizadas || []).length ? seccionLineas(p, "realizados") : ""}

  <section class="tarjeta datos">
    <h3>Datos</h3>
    ${dato("Nº encargo", p.num_encargo)}
    ${dato("Nº siniestro", p.num_siniestro)}
    ${dato("Póliza", p.poliza)}
    ${dato("Fecha encargo", fFecha(p.fecha_encargo))}
    ${p.fecha_cita ? `<div class="dato"><span>Cita</span><b>${fFechaHora(p.fecha_cita)} · <a href="${linkCalendario(p)}" target="_blank" rel="noopener">📅 Añadir al calendario</a></b></div>` : ""}
    ${verPrecios() ? dato("Valorado (sin IVA)", fEuros(p.importe_valorado)) + dato("Autorizado", fEuros(p.importe_autorizado)) : ""}
    ${USAR_ASIGNADO ? `<div class="dato"><span>Asignado</span><b>${esLector() ? esc(asignado || "—") : `
      <select id="asignar"><option value="">— Sin asignar —</option>
        ${S.miembros.map((m) => `<option value="${m.user_id}" ${m.user_id === p.asignado_a ? "selected" : ""}>${esc(m.nombre)}</option>`).join("")}
      </select>`}</b></div>` : ""}
    ${p.tramitador_nombre || p.tramitador_telefono || p.tramitador_email ? `
      <div class="dato"><span>Tramitador</span><b>${esc(p.tramitador_nombre || "")}
        ${p.tramitador_telefono ? `<br><a href="${linkLlamar(p.tramitador_telefono)}">${esc(p.tramitador_telefono)}</a> · <a href="${linkWhatsApp(p.tramitador_telefono)}" target="_blank" rel="noopener">WhatsApp</a>` : ""}
        ${p.tramitador_email ? `<br><a href="mailto:${esc(p.tramitador_email)}">${esc(p.tramitador_email)}</a>` : ""}</b></div>` : ""}
    ${p.documento_path ? `<button class="btn ancho" id="verDoc">${I.file} Ver parte original</button>` : ""}
  </section>

  <section class="tarjeta">
    <div class="h3-fila"><h3>Fotos (${fotosDe(p).length})</h3><button class="btn peq" id="addFoto">${I.cam} Añadir</button></div>
    <div class="fotos" id="fotos">${fotosDe(p).length ? "" : '<p class="suave">Sin fotos</p>'}</div>
  </section>

  <section class="tarjeta">
    <div class="h3-fila"><h3>Bocetos (${bocetosDe(p).length})</h3><button class="btn peq" id="addBoceto">✏️ Dibujar</button></div>
    <div class="fotos" id="bocetos">${bocetosDe(p).length ? "" : '<p class="suave">Dibuja el mueble, medidas… Es solo para uso interno: no se envía en los informes.</p>'}</div>
  </section>

  <section class="tarjeta">
    <h3>Historial</h3>
    <ol class="historial">
      ${[...p.eventos].reverse().map((ev) => {
        const s = ev.estado ? estadoInfo(ev.estado) : null;
        return `<li style="--c:${s ? s.color : "#94a3b8"}">
          <div class="h-cab"><b>${s ? s.nombre : "Nota"}</b><span>${fFechaHora(ev.created_at)}${nombreDe(ev.creado_por) ? " · " + esc(nombreDe(ev.creado_por)) : ""}</span></div>
          ${ev.nota ? `<p class="pre">${esc(ev.nota)}</p>` : ""}
          ${esAdmin() ? `<button class="editar-ev" data-id="${ev.id}" aria-label="Editar">${I.edit}</button>` : ""}
        </li>`;
      }).join("")}
    </ol>
  </section>
  ${esLector() ? "" : `<div class="zona-borrar"><button class="btn ancho peligro" id="aPapelera">🗑 Borrar este parte</button>
    <p class="suave">Va a la papelera (icono de la persona → Papelera) y se puede recuperar.</p></div>`}
  <div style="height:40px"></div>`;

  $("#volver").onclick = () => (location.hash = S.volverA || "/");
  $("#menuParte")?.addEventListener("click", () => menuParte(p));
  if (S.abrirInforme === p.id) { S.abrirInforme = null; setTimeout(() => flujoInforme(p), 300); }
  $("#aContacto").onclick = () => guardarContacto(p);
  // Autorizar = confirmar la valoración código a código (si hay códigos valorados)
  const irAFase = (dest) => {
    if (p.cierre) { reabrirParte(p); return; }   // cerrado por fin de servicio: primero se reabre
    if (dest === "autorizado" && !esConexion(p) && (p.lineas_valoracion || []).length && idxEstado(p.estado) < idxEstado("autorizado")) { location.hash = `/lineas/${p.id}/autorizados`; return; }
    sheetFase(p, dest);
  };
  $("#avanzar")?.addEventListener("click", () => irAFase(sig.id));
  $("#informe")?.addEventListener("click", () => flujoInforme(p));
  $("#nota").onclick = () => sheetFase(p, null);
  $("#alTaller")?.addEventListener("click", () => sheetTaller(p));
  $("#aEditar")?.addEventListener("click", () => (location.hash = "/editar/" + p.id));
  $("#aFoto")?.addEventListener("click", () => sheetFotos(p));
  $("#aInforme")?.addEventListener("click", () => flujoInforme(p));
  $("#aDoc")?.addEventListener("click", () => { toast("Elige el PDF o la foto del parte del seguro: la IA rellenará los datos que falten", "info"); releerDocumento(p); });
  $("#cambiarFechaR")?.addEventListener("click", () => sheetFechaRealizado(p, () => vistaParte(p.id)));
  $("#finServicio")?.addEventListener("click", () => sheetCierre(p));
  $("#editarCierre")?.addEventListener("click", () => sheetCierre(p));
  $("#reabrir")?.addEventListener("click", () => reabrirParte(p));
  if (!esLector()) $$(".paso").forEach((b) => b.addEventListener("click", () => {
    const dest = b.dataset.estado;
    if (dest === p.estado) return;
    irAFase(dest);
  }));
  $("#asignar")?.addEventListener("change", async (ev) => {
    await conCarga("Guardando…", () => api.actualizarParte(p.id, { asignado_a: ev.target.value || null }));
    toast("Asignado", "ok");
  });
  $("#verDoc")?.addEventListener("click", async () => {
    const w = window.open("", "_blank");
    const url = await api.urlArchivo(p.documento_path);
    if (w) w.location = url; else location.href = url;
  });
  $("#addFoto").onclick = () => sheetFotos(p);
  $("#addBoceto").onclick = () => nuevoBoceto(p);
  $$(".editar-ev").forEach((b) => b.addEventListener("click", () => sheetEvento(p, p.eventos.find((e) => String(e.id) === b.dataset.id))));
  $("#aPapelera")?.addEventListener("click", () => enviarPapelera(p));
  pintarFotos(p);
}

const htmlTotales = (t, iva = CFG.IVA) => iva
  ? `<span>Base imponible</span><b>${fEuros(t.base)}</b><span>IVA ${iva}%</span><b>${fEuros(t.iva)}</b><span>Total</span><b class="grande">${fEuros(t.total)}</b>`
  : `<span>Total (sin IVA)</span><b class="grande">${fEuros(t.base)}</b>`;

const CAMPO_LINEAS = { valoracion: "lineas_valoracion", autorizados: "lineas_autorizadas", realizados: "lineas_realizadas" };
function seccionLineas(p, tipo) {
  const lineas = p[CAMPO_LINEAS[tipo]] || [];
  const t = totalesLineas(lineas, ivaDe(p));
  const titulo = tipo === "realizados" ? "Trabajos realizados" : tipo === "autorizados" ? "Valoración autorizada" : (esConexion(p) ? "Presupuesto" : "Valoración");
  const vacio = tipo === "realizados" ? "Sin trabajos anotados. Al editarlos se copian los autorizados (o los de la valoración) para que solo cambies lo que haya variado." : "Sin códigos. Busca por código o por descripción.";
  return `<section class="tarjeta">
    <div class="h3-fila"><h3>${titulo}</h3>
      ${esLector() ? "" : `<span>${tipo === "valoracion" && lineas.length && !esConexion(p) && idxEstado(p.estado) >= idxEstado("valorado") ? `<a class="btn peq primario" href="#/lineas/${p.id}/autorizados">Autorizar</a> ` : ""}<a class="btn peq" href="#/lineas/${p.id}/${tipo}">${lineas.length ? "Editar" : "+ Códigos"}</a></span>`}</div>
    ${tipo === "autorizados" ? `<p class="suave" style="font-size:.85em;margin:.2em 0 .6em">Esto es lo que se factura<span class="precio">. Valorado: ${fEuros(totalesLineas(p.lineas_valoracion || []).base)}</span>${esLector() ? "" : ` · <a href="#/lineas/${p.id}/valoracion">ver valoración original</a>`}</p>` : ""}
    ${lineas.length ? `<div class="lineas-mini">${lineas.map((l) => `
      <div><span><b>${esc(l.codigo || "—")}</b> ${esc(l.descripcion)}</span><span>${Number(l.cantidad)}×<span class="precio"> · ${fEuros(importeLinea(l))}${Number(l.dto) ? ` <small>(-${Number(l.dto)}%)</small>` : ""}</span></span></div>`).join("")}</div>
      <div class="totales precio">${htmlTotales(t, ivaDe(p))}</div>`
      : `<p class="suave">${vacio}</p>`}
  </section>`;
}

const dato = (k, v) => (v ? `<div class="dato"><span>${k}</span><b>${esc(v)}</b></div>` : "");

function plantilla(t, p) {
  const averia = (p.averia || "").split(/[.\n]/)[0].slice(0, 80).toLowerCase();
  return t.replace(/\{(\w+)\}/g, (_, k) => ({
    nombre: (p.nombre || "").split(" ")[0] || "", empresa: CFG.EMPRESA.nombre, aseguradora: p.aseguradora || "",
    expediente: p.expediente || "", averia_corta: averia || "la incidencia",
  }[k] ?? ""));
}

// Bocetos: dibujos internos (se guardan como fotos de tipo "boceto" y nunca salen en informes)
const fotosDe = (p) => (p.fotos || []).filter((f) => f.tipo !== "boceto");
// Orden de las fotos en la ficha y al enviarlas: parte firmado, antes, después y otras (cada grupo por fecha)
const ORDEN_FOTOS = { firmado: 0, antes: 1, despues: 2, otra: 3 };
const ordenarFotos = (fs) => [...fs].sort((x, y) => ((ORDEN_FOTOS[x.tipo] ?? 3) - (ORDEN_FOTOS[y.tipo] ?? 3)) || String(x.created_at).localeCompare(String(y.created_at)));
// Chrome en Android no deja compartir más de 10 archivos (ni más de 50 MB) de una vez: da «Permission denied».
// Se reparten en tandas, en el mismo orden, y cada tanda se manda con un toque (compartir necesita un toque cada vez).
const MAX_ARCHIVOS_TANDA = 10, MAX_BYTES_TANDA = 45 * 1024 * 1024;
function tandasArchivos(files) {
  const out = [];
  for (const f of files) {
    const t = out.at(-1);
    if (t && t.length < MAX_ARCHIVOS_TANDA && t.reduce((a, x) => a + x.size, 0) + f.size <= MAX_BYTES_TANDA) t.push(f);
    else out.push([f]);
  }
  return out;
}
// Botón que comparte las fotos por tandas: «Enviar las 14 fotos» → «Enviar fotos 11 a 14 (2.ª tanda)». antesDeLaPrimera()
// se llama solo en el primer toque (copiar el texto). Devuelve una función que pinta el rótulo del botón.
function botonTandas(btn, files, rotulo, antesDeLaPrimera) {
  const tandas = tandasArchivos(files);
  let i = 0;
  const pintar = () => {
    const b = btn.querySelector("b"), sm = btn.querySelector("small");
    if (tandas.length === 1) return;
    const desde = tandas.slice(0, i).reduce((a, t) => a + t.length, 0) + 1, hasta = desde + (tandas[i] || []).length - 1;
    if (i >= tandas.length) { b.textContent = "✅ Todas enviadas"; if (sm) sm.textContent = "Toca otra vez para mandarlas de nuevo desde la primera"; return; }
    b.textContent = `Enviar fotos ${desde} a ${hasta} (tanda ${i + 1} de ${tandas.length})`;
    if (sm) sm.textContent = i === 0 ? `WhatsApp solo deja ${MAX_ARCHIVOS_TANDA} de una vez: van en ${tandas.length} tandas, en orden. ${rotulo}` : "Vuelve aquí y toca para mandar la siguiente tanda al mismo chat";
  };
  pintar();
  btn.addEventListener("click", async () => {
    if (i >= tandas.length) i = 0;
    if (i === 0 && antesDeLaPrimera) await antesDeLaPrimera();
    try { await navigator.share({ files: tandas[i] }); i++; pintar(); }
    catch (e) {
      if (e.name === "AbortError") return;
      toast("No se pudo compartir: " + (e.name === "NotAllowedError" ? "el móvil no ha dejado mandar estas fotos. Prueba otra vez o descárgalas." : e.message), "error");
    }
  });
}
const bocetosDe = (p) => (p.fotos || []).filter((f) => f.tipo === "boceto");
const cargarBoceto = () => import("./boceto.js");

async function nuevoBoceto(p, fondo = null, reemplaza = null, esFoto = false) {
  let abrirBoceto;
  try { ({ abrirBoceto } = await cargarBoceto()); } catch { toast("No se pudo abrir el editor de dibujo", "error"); return; }
  const blob = await abrirBoceto({ fondo, foto: esFoto || fondo?.type === "image/jpeg", titulo: `${esFoto ? "Sobre foto" : "Boceto"} · ${p.nombre || p.expediente || ""}` });
  if (!blob) return;
  await conCarga("Guardando dibujo…", async () => {
    const jpg = blob.type === "image/jpeg";
    const path = await api.subirArchivo(`${p.id}/boceto_${Date.now()}.${jpg ? "jpg" : "png"}`, blob, jpg ? "image/jpeg" : "image/png");
    await api.anadirFoto(p.id, path, "boceto");
    if (reemplaza) await api.borrarFoto(reemplaza).catch(() => {});
  });
  toast("Dibujo guardado", "ok");
  vistaParte(p.id);
}

function pintarBocetos(p) {
  const cont = $("#bocetos"), lista = bocetosDe(p);
  if (!cont || !lista.length) return;
  cont.innerHTML = lista.map((f) => `<figure data-id="${f.id}" class="boceto-mini"><img alt="Boceto" loading="lazy"><figcaption>${fFecha(f.created_at)}</figcaption></figure>`).join("");
  for (const f of lista) {
    const fig = cont.querySelector(`figure[data-id="${f.id}"]`);
    api.urlArchivo(f.path).then((u) => { fig.querySelector("img").src = u; }).catch(() => {});
    fig.addEventListener("click", () => {
      // Un boceto ajeno no se puede borrar: al dibujar encima se guarda como boceto nuevo y el original se queda
      const propio = puedeBorrarFoto(f);
      const s = abrirSheet(`
        <h2>Boceto</h2>
        <div class="lista-botones">
          <button class="btn ancho" id="bVer">👁 Verlo en grande</button>
          <button class="btn ancho" id="bEditar">✏️ ${propio ? "Seguir dibujando encima" : "Dibujar encima (se guarda como boceto nuevo)"}</button>
          ${propio ? '<button class="btn ancho peligro" id="bBorrar">🗑 Borrar boceto</button>' : ""}
          <button class="btn texto ancho" data-cerrar>Cerrar</button>
        </div>`);
      $("#bVer", s).onclick = async () => { cerrarSheet(); window.open(await api.urlArchivo(f.path), "_blank"); };
      $("#bEditar", s).onclick = async () => {
        cerrarSheet();
        let fondo;
        try { fondo = await conCarga("Abriendo…", () => api.descargarArchivo(f.path)); } catch { return; }
        nuevoBoceto(p, fondo, propio ? f : null);
      };
      $("#bBorrar", s)?.addEventListener("click", async () => {
        if (!confirm("¿Borrar este boceto?")) return;
        cerrarSheet();
        await conCarga("Borrando…", () => api.borrarFoto(f));
        vistaParte(p.id);
      });
    });
  }
}

async function pintarFotos(p) {
  pintarBocetos(p);
  const cont = $("#fotos");
  const fotos = ordenarFotos(fotosDe(p));   // parte firmado, antes, después y otras
  if (!fotos.length) return;
  const etiquetas = { antes: "Antes", despues: "Después", firmado: "📄 Parte firmado", otra: "" };
  cont.innerHTML = fotos.map((f) => `
    <figure data-id="${f.id}"><img alt="" loading="lazy"><figcaption>${etiquetas[f.tipo] || ""}</figcaption>
      ${puedeBorrarFoto(f) ? `<button class="borrar-foto" aria-label="Borrar foto">${I.x}</button>` : ""}</figure>`).join("");
  for (const f of fotos) {
    const fig = cont.querySelector(`figure[data-id="${f.id}"]`);
    api.urlArchivo(f.path).then((u) => { fig.querySelector("img").src = u; }).catch(() => {});
    fig.querySelector("img").addEventListener("click", () => {
      const s = abrirSheet(`
        <h2>Foto</h2>
        ${puedeCambiarTipo(f) ? `<p class="suave" style="margin:0 0 .3em">Esta foto es de:</p><div class="seg" id="fTipo">${[["antes", "Antes"], ["despues", "Después"], ["otra", "Otra"]].map(([v, n]) => `<button type="button" data-v="${v}" class="${f.tipo === v ? "on" : ""}">${n}</button>`).join("")}</div>` : ""}
        <div class="lista-botones">
          <button class="btn ancho" id="fVer">👁 Verla en grande</button>
          <button class="btn ancho" id="fDibujar">✏️ Dibujar encima (medidas, daños…)</button>
          ${puedeBorrarFoto(f) ? '<button class="btn ancho" id="fGirar">↻ Enderezar</button>' : ""}
          <button class="btn texto ancho" data-cerrar>Cerrar</button>
        </div>
        <p class="suave">El dibujo se guarda aparte, en Bocetos (interno). La foto original no se toca.</p>`);
      $("#fVer", s).onclick = async () => { cerrarSheet(); window.open(await api.urlArchivo(f.path), "_blank"); };
      $("#fGirar", s)?.addEventListener("click", () => enderezarFoto(p, f));
      $$("#fTipo button", s).forEach((bt) => bt.addEventListener("click", async () => {
        if (bt.dataset.v === f.tipo) return;
        try { await conCarga("Cambiando…", () => api.cambiarTipoFoto(f, bt.dataset.v)); } catch { return; }
        cerrarSheet(); toast(`Foto pasada a «${bt.textContent}»`, "ok"); vistaParte(p.id);
      }));
      $("#fDibujar", s).onclick = async () => {
        cerrarSheet();
        let fondo;
        try { fondo = await conCarga("Abriendo foto…", () => api.descargarArchivo(f.path)); } catch { return; }
        if (!fondo) return toast("No se pudo abrir la foto", "error");
        nuevoBoceto(p, fondo, null, true);
      };
    });
    fig.querySelector(".borrar-foto")?.addEventListener("click", async () => {
      if (!confirm("¿Borrar esta foto?")) return;
      await conCarga("Borrando…", () => api.borrarFoto(f));
      vistaParte(p.id);
    });
  }
}

// Vista previa de fotos antes de guardarlas: miniaturas con ↻ para enderezar las que el móvil guardó de lado o del revés
// (la orientación que guarda el móvil ya se respeta; esto es para cuando se equivoca). Devuelve los giros elegidos.
function previaFotos(cont, files) {
  const giros = files.map(() => 0);
  const urls = files.map((f) => URL.createObjectURL(f));
  cont.innerHTML = files.length ? `<div class="previa-fotos">${urls.map((u, i) => `<figure><img src="${u}" alt=""><button type="button" class="girar" data-i="${i}" aria-label="Girar 90 grados">↻</button></figure>`).join("")}</div>
    <small class="suave">Toca ↻ para enderezar una foto que haya salido de lado o del revés.</small>` : "";
  $$(".girar", cont).forEach((b) => b.addEventListener("click", () => {
    const i = Number(b.dataset.i);
    giros[i] = (giros[i] + 90) % 360;
    b.previousElementSibling.style.transform = `rotate(${giros[i]}deg)`;
  }));
  return { giros, liberar: () => urls.forEach((u) => URL.revokeObjectURL(u)) };
}
function sheetPreviaFotos(titulo, files, alGuardar) {
  const s = abrirSheet(`
    <h2>${esc(titulo)}</h2>
    <div id="pvLista"></div>
    <div class="pie-form">
      <button type="button" class="btn" data-cerrar>Cancelar</button>
      <button type="button" class="btn primario" id="pvGuardar">Guardar${files.length > 1 ? ` (${files.length})` : ""}</button>
    </div>`);
  const pv = previaFotos($("#pvLista", s), files);
  $("#pvGuardar", s).onclick = () => { cerrarSheet(); alGuardar(pv.giros); pv.liberar(); };
}

// ---- Enviar al taller: bocetos, fotos, trabajos, notas y medidas al grupo de WhatsApp del taller.
// WhatsApp no deja abrir un grupo con un enlace: las imágenes van por el menú de compartir (el texto se copia
// para pegarlo, porque si va junto WhatsApp lo repite en cada imagen) y el texto solo, con un enlace sin número
// que deja elegir el chat o el grupo. Nunca lleva importes.
function sheetTaller(p) {
  const bocetos = bocetosDe(p), fotos = fotosDe(p);
  const lineas = [p.lineas_realizadas, p.lineas_autorizadas, p.lineas_valoracion].find((l) => (l || []).length) || [];
  const notas = (p.eventos || []).filter((e) => e.nota && !/^(Marcado automáticamente|Parte recibido de nuevo|Ha llegado otro parte|Preparado mensaje|Cambiado .* factura|Quitado de la factura)/.test(e.nota));
  const etiqueta = { antes: "Antes", despues: "Después", firmado: "Parte firmado", otra: "Foto" };
  const check = (name, value, texto, marcado) => `<label class="check"><input type="checkbox" name="${name}" value="${esc(value)}" ${marcado ? "checked" : ""}> ${texto}</label>`;
  const s = abrirSheet(`
    <h2>📤 Enviar al taller</h2>
    <p class="suave">Elige qué mandar. Después eliges WhatsApp y el grupo del taller.</p>
    <form id="fTaller" class="form">
      ${check("mapa", "1", "Dirección con enlace al mapa", true)}
      ${p.telefono ? check("tel", "1", "Teléfono del cliente", false) : ""}
      ${lineas.length ? check("trabajos", "1", `Trabajos del parte (${lineas.length} código${lineas.length === 1 ? "" : "s"}, sin precios)`, true) : ""}
      ${bocetos.length ? `<b>Bocetos</b>${bocetos.map((f, i) => check("img", f.id, `Boceto ${i + 1} · ${fFecha(f.created_at)}`, true)).join("")}` : ""}
      ${fotos.length ? `<b>Fotos</b>${ordenarFotos(fotos).map((f, i) => check("img", f.id, `${etiqueta[f.tipo] || "Foto"} ${i + 1} · ${fFecha(f.created_at)}`, false)).join("")}` : ""}
      ${notas.length ? `<b>Notas del historial</b>${notas.map((e) => check("nota", e.id, esc(e.nota.length > 90 ? e.nota.slice(0, 90) + "…" : e.nota), false)).join("")}` : ""}
      <label>Medidas, acabados, colores…<textarea name="extra" rows="4" placeholder="Ej.: hueco 82 × 203 cm, roble natural, tirador negro"></textarea></label>
      <div class="pie-form"><button type="button" class="btn" data-cerrar>Cancelar</button><button type="submit" class="btn primario">Preparar</button></div>
    </form>`);
  $("#fTaller", s).addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const dir = [p.direccion, [p.codigo_postal, p.poblacion].filter(Boolean).join(" ")].filter(Boolean).join(", ");
    const L = [`*🛠 Parte ${[p.aseguradora, p.expediente].filter(Boolean).join(" ")}*${p.num_encargo ? ` (enc. ${p.num_encargo})` : ""}`, `👤 ${p.nombre || "Sin nombre"}`];
    if (dir) L.push(`📍 ${dir}`);
    if (f.get("mapa") && dir) L.push(linkMapa(p));
    if (f.get("tel") && p.telefono) L.push(`📞 ${p.telefono}`);
    if (f.get("trabajos") && lineas.length) L.push("", "*Trabajos:*", ...lineas.map((l) => `- ${[l.codigo, l.descripcion].filter(Boolean).join(" ")}${Number(l.cantidad) && Number(l.cantidad) !== 1 ? ` × ${Number(l.cantidad)}` : ""}`));
    const notasElegidas = notas.filter((e) => f.getAll("nota").includes(String(e.id)));
    if (notasElegidas.length) L.push("", "*Notas:*", ...notasElegidas.map((e) => `- ${e.nota.trim()}`));
    const extra = (f.get("extra") || "").trim();
    if (extra) L.push("", "*Medidas / acabados:*", extra);
    const elegidas = [...bocetos, ...ordenarFotos(fotos)].filter((x) => f.getAll("img").includes(String(x.id)));
    let files = [];
    try {
      files = await conCarga("Preparando imágenes…", () => Promise.all(elegidas.map(async (x, i) => {
        const b = await api.descargarArchivo(x.path);
        const ext = (b.type || "").includes("png") ? "png" : "jpg";
        return new File([b], `${String(i + 1).padStart(2, "0")}_${x.tipo === "boceto" ? "boceto" : ({ firmado: "parte-firmado", antes: "antes", despues: "despues" }[x.tipo] || "foto")}.${ext}`, { type: b.type || "image/jpeg" });
      })));
    } catch { return; }
    enviarAlTaller(L.join("\n"), files);
  });
}
function enviarAlTaller(texto, files) {
  const puedeFotos = files.length && navigator.canShare?.({ files: tandasArchivos(files)[0] });
  const s = abrirSheet(`
    <h2>📤 Enviar al taller</h2>
    <label>Mensaje<textarea id="txtTaller" rows="9">${esc(texto)}</textarea></label>
    <div class="lista-botones">
      ${files.length ? `<button class="btn primario grande" id="tFotos" style="--c:#16a34a">${I.wa}<span><b>${puedeFotos ? `Enviar ${files.length === 1 ? "la imagen" : `las ${files.length} imágenes`}` : `Descargar ${files.length === 1 ? "la imagen" : `las ${files.length} imágenes`}`}</b><small>${puedeFotos ? "Elige WhatsApp y el grupo; el texto queda copiado para pegarlo" : "Y copia el texto para pegarlo con ellas"}</small></span></button>` : ""}
      <button class="btn grande" id="tTexto">${I.wa}<span><b>${files.length ? "Solo el texto" : "Enviar por WhatsApp"}</b><small>Abre WhatsApp para elegir el chat o el grupo</small></span></button>
      <button class="btn grande" id="tCopiar">📋<span><b>Copiar texto</b></span></button>
      <button class="btn texto ancho" data-cerrar>Cerrar</button>
    </div>`);
  const txt = () => $("#txtTaller", s).value;
  const copiar = async () => { try { await navigator.clipboard.writeText(txt()); return true; } catch { return false; } };
  if (!puedeFotos) $("#tFotos", s)?.addEventListener("click", async () => {
    const copiado = await copiar();
    files.forEach((x) => descargar(x, x.name)); toast(copiado ? "Imágenes descargadas y texto copiado" : "Imágenes descargadas", "ok");
  });
  else if ($("#tFotos", s)) botonTandas($("#tFotos", s), files, "El texto se copia al tocar la primera.", async () => {
    const copiado = await copiar();
    toast(copiado ? "Texto copiado: en WhatsApp mantén pulsado «Añade un comentario» y pega" : "No se pudo copiar el texto: usa luego «Solo el texto»", copiado ? "ok" : "error");
  });
  // Enlace sin número: WhatsApp deja elegir el chat o el grupo (y el móvil, con qué WhatsApp abrirlo si hay dos)
  $("#tTexto", s).addEventListener("click", () => { location.href = "https://wa.me/?text=" + encodeURIComponent(txt()); });
  $("#tCopiar", s).addEventListener("click", async () => { const ok = await copiar(); toast(ok ? "Texto copiado" : "No se pudo copiar", ok ? "ok" : "error"); });
}

// Enderezar una foto ya guardada (su autor o un admin, como al borrarla). Se guarda girada como foto nueva, con el mismo
// tipo y la misma fecha (mismo sitio en la ficha y los informes), y después se borra la original. Así no hace falta
// sobrescribir archivos (el lector no puede). Si falla el borrado quedan las dos y la torcida se borra a mano.
async function enderezarFoto(p, f) {
  let blob;
  try { blob = await conCarga("Abriendo foto…", () => api.descargarArchivo(f.path)); } catch { return; }
  if (!blob) return toast("No se pudo abrir la foto", "error");
  sheetPreviaFotos("Enderezar foto", [blob], async ([g]) => {
    if (!g) return;
    try {
      await conCarga("Guardando…", async () => {
        const girada = await girarImagen(blob, g);
        const path = await api.subirArchivo(`${p.id}/foto_${Date.now()}_1.jpg`, girada, "image/jpeg");
        await api.anadirFoto(p.id, path, f.tipo, f.created_at);
        try { await api.borrarFoto(f); } catch { toast("Foto enderezada, pero no se pudo borrar la original: bórrala a mano", "error"); }
      });
      toast("Foto enderezada", "ok");
    } catch { /* conCarga avisa */ }
    vistaParte(p.id);
  });
}

// prog.n = fotos ya guardadas: si falla a mitad, al reintentar se sigue por la siguiente sin duplicar
async function subirFotos(p, files, tipo, giros = [], prog = { n: 0 }) {
  // Solo hay un parte firmado: el nuevo sustituye al anterior, pero el anterior no se borra hasta tener el nuevo guardado
  const previos = tipo === "firmado" ? (p.fotos || []).filter((f) => f.tipo === "firmado") : [];
  if (tipo === "firmado") files = files.slice(0, 1);
  for (let k = prog.n; k < files.length; k++) {
    cargando(true, `Subiendo foto ${k + 1} de ${files.length}…`);
    const blob = await comprimirImagen(files[k], 1600, 0.8, giros[k] || 0);
    const path = await api.subirArchivo(`${p.id}/foto_${Date.now()}_${k + 1}.jpg`, blob, "image/jpeg");
    await api.anadirFoto(p.id, path, tipo);
    prog.n = k + 1;
  }
  // Si esto falla quedan dos firmados: se usa siempre el último (firmadoDe) y el viejo se puede borrar a mano
  for (const f of previos) await api.borrarFoto(f).catch(() => {});
}

function sheetFotos(p) {
  const tipoDef = idxEstado(p.estado) >= idxEstado("autorizado") ? "despues" : "antes";
  const s = abrirSheet(`
    <h2>Añadir fotos</h2>
    <div class="seg" id="tipoFoto">
      ${[["antes", "Antes"], ["despues", "Después"], ["firmado", "Parte firmado"], ["otra", "Otra"]].filter(([v]) => v !== "firmado" || !esLector()).map(([v, n]) => `<button type="button" data-v="${v}" class="${v === tipoDef ? "on" : ""}">${n}</button>`).join("")}
    </div>
    <div class="lista-botones">
      <label class="btn grande">${I.cam}<span><b>Hacer foto</b></span><input type="file" accept="image/*" capture="environment" hidden id="fCam"></label>
      <label class="btn grande">${I.file}<span><b>Elegir de la galería</b></span><input type="file" accept="image/*" multiple hidden id="fGal"></label>
      <button class="btn texto ancho" data-cerrar>Cancelar</button>
    </div>`);
  let tipo = tipoDef;
  $$("#tipoFoto button", s).forEach((b) => b.onclick = () => {
    tipo = b.dataset.v; $$("#tipoFoto button", s).forEach((x) => x.classList.toggle("on", x === b));
    $("#fGal", s).multiple = tipo !== "firmado";
  });
  const alElegir = (ev) => {
    let files = [...ev.target.files]; if (!files.length) return;
    if (tipo === "firmado") files = files.slice(0, 1);
    const nombres = { antes: "Fotos de antes", despues: "Fotos de después", firmado: "Parte firmado", otra: "Otras fotos" };
    sheetPreviaFotos(nombres[tipo] || "Fotos", files, async (giros) => {
      try { await subirFotos(p, files, tipo, giros); toast("Fotos guardadas", "ok"); }
      catch (e) { toast("Error subiendo fotos: " + e.message, "error"); }
      finally { cargando(false); vistaParte(p.id); }
    });
  };
  $("#fCam", s).onchange = alElegir; $("#fGal", s).onchange = alElegir;
}

// Tarjeta de contacto (.vcf): nombre, teléfono, dirección, expediente y descripción. Nada más.
function vcardParte(p) {
  const e = (t) => String(t ?? "").replace(/\\/g, "\\\\").replace(/\r?\n/g, "\\n").replace(/([,;])/g, "\\$1");
  const nombre = (p.nombre || "Cliente").trim();
  const L = ["BEGIN:VCARD", "VERSION:3.0", `FN:${e(nombre)}`, `N:;${e(nombre)};;;`];
  for (const t of [p.telefono, p.telefono2].filter(Boolean)) L.push(`TEL;TYPE=CELL:${String(t).replace(/\s/g, "")}`);
  if (p.direccion || p.poblacion) L.push(`ADR;TYPE=HOME:;;${e(p.direccion)};${e(p.poblacion)};${e(p.provincia)};${e(p.codigo_postal)};`);
  const nota = [p.expediente ? `Exp. ${p.expediente}` : "", p.averia || ""].filter(Boolean).join("\n");
  if (nota) L.push(`NOTE:${e(nota)}`);
  L.push("END:VCARD");
  return L.join("\r\n") + "\r\n";
}

async function guardarContacto(p) {
  if (!p.telefono) return toast("Este parte no tiene teléfono", "error");
  const nombreArch = `${(p.nombre || "cliente").replace(/[^\wÀ-ÿ ]+/g, "").trim().replace(/\s+/g, "_") || "cliente"}.vcf`;
  const file = new File([vcardParte(p)], nombreArch, { type: "text/vcard" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: p.nombre || "Contacto" }); return; }
    catch (e) { if (e.name === "AbortError") return; }
  }
  descargar(file, nombreArch);
  toast("Contacto descargado: ábrelo para guardarlo en Contactos", "ok");
}

function menuParte(p) {
  const s = abrirSheet(`
    <h2>Parte ${esc(p.expediente || "")}</h2>
    <div class="lista-botones">
      <button class="btn ancho" id="mEditar">${I.edit} Editar datos, cita e importes</button>
      <button class="btn ancho" id="mDoc">${I.cam} Cambiar documento / volver a leer con IA</button>
      <button class="btn ancho" id="mInforme">${I.pdf} Enviar informe: PDF o mensaje (en cualquier fase)</button>
      <button class="btn ancho peligro" id="mBorrar">🗑 Borrar parte (a la papelera)</button>
      <button class="btn texto ancho" data-cerrar>Cerrar</button>
    </div>
    <p class="suave">Para cambiar de fase (también hacia atrás) toca el círculo de la fase en la ficha.</p>`);
  $("#mEditar", s).onclick = () => { location.hash = "/editar/" + p.id; };
  $("#mInforme", s).onclick = () => flujoInforme(p);
  $("#mBorrar", s).onclick = () => enviarPapelera(p);
  $("#mDoc", s).onclick = () => { cerrarSheet(); releerDocumento(p); };
}

async function enviarPapelera(p) {
  if (!confirm(`¿Borrar el parte ${p.aseguradora} ${p.expediente || ""} (${p.nombre || "sin nombre"})?\nIrá a la papelera y podrás recuperarlo.`)) return;
  await conCarga("Borrando…", () => api.aPapelera(p.id));
  cerrarSheet(); toast("Parte enviado a la papelera"); location.hash = "/";
}

function releerDocumento(p) {
  const inp = document.createElement("input");
  inp.type = "file"; inp.accept = "application/pdf,image/*";
  inp.onchange = async () => {
    const file = inp.files[0]; if (!file) return;
    const esPDF = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    let blob = file, lectura = file;
    const mime = esPDF ? "application/pdf" : "image/jpeg";
    try {
      if (!esPDF) {
        const grande = await comprimirImagen(file, 3000, 0.92);
        const recorte = await recortarImagen(grande); if (!recorte) return;
        blob = await comprimirImagen(grande, 2000, 0.85);
        lectura = await comprimirImagen(recorte, LADO_IA, 0.88);
      }
      const r = await conCarga("Leyendo con IA…", () => leerConIA(lectura, mime));
      if (r.giro) blob = blob === lectura ? r.lectura : await girarImagen(blob, r.giro);
      const datos = normalizar(r.datos);
      const vacios = Object.keys(datos).filter((k) => datos[k] && (p[k] == null || p[k] === "") && k in p);
      const distintos = Object.keys(datos).filter((k) => datos[k] && p[k] && String(p[k]) !== datos[k] && k in p);
      const s = abrirSheet(`
        <h2>Datos leídos</h2>
        ${vacios.length ? `<p>Se rellenarán <b>${vacios.length}</b> campos vacíos: ${vacios.map(esc).join(", ")}.</p>` : "<p>No hay campos vacíos que rellenar.</p>"}
        ${distintos.length ? `<label class="check"><input type="checkbox" id="sobrescribir"> Sustituir también ${distintos.length} campos que ya tenían otro valor (${distintos.map(esc).join(", ")})</label>` : ""}
        <label class="check"><input type="checkbox" id="guardarDoc" checked> Guardar este documento como parte original</label>
        <div class="pie-form"><button class="btn" data-cerrar>Cancelar</button><button class="btn primario" id="aplicar">Aplicar</button></div>`);
      $("#aplicar", s).onclick = async () => {
        const cambios = {};
        vacios.forEach((k) => (cambios[k] = datos[k]));
        if ($("#sobrescribir", s)?.checked) distintos.forEach((k) => (cambios[k] = datos[k]));
        await conCarga("Guardando…", async () => {
          if ($("#guardarDoc", s).checked) cambios.documento_path = await api.subirArchivo(`${p.id}/documento_${Date.now()}.${esPDF ? "pdf" : "jpg"}`, blob, mime);
          if (Object.keys(cambios).length) await api.actualizarParte(p.id, cambios);
        });
        cerrarSheet(); toast("Parte actualizado", "ok"); vistaParte(p.id);
      };
    } catch (e) { cargando(false); toast("No se pudo leer: " + e.message, "error"); }
  };
  inp.click();
}

function sheetEvento(p, ev) {
  if (!ev) return;
  const s = abrirSheet(`
    <h2>${ev.estado ? "Fase " + esc(estadoInfo(ev.estado).nombre) : "Nota"}</h2>
    <form id="fEv" class="form">
      <label>Fecha y hora<input type="datetime-local" name="fecha" value="${toLocalInput(ev.created_at)}"></label>
      <label>Texto<textarea name="nota" rows="4">${esc(ev.nota || "")}</textarea></label>
      <p class="aviso-rojo" id="evError" hidden></p>
      <div class="pie-form"><button type="button" class="btn peligro" id="borrarEv">Borrar</button><button class="btn primario">Guardar</button></div>
    </form>
    ${ev.estado ? '<p class="suave">Borrar esta línea no cambia la fase actual del parte. Para cambiar de fase toca el círculo de la fase.</p>' : ""}`);
  // Si falla (p. ej. sin conexión), la ventana sigue abierta con lo escrito y un aviso, como al añadir una nota
  const fallo = (err) => { const x = $("#evError", s); x.textContent = `${mensajeError(err)} La línea del historial no ha cambiado.`; x.hidden = false; };
  $("#fEv", s).addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(e.target));
    $("#evError", s).hidden = true;
    try { await conCarga("Guardando…", () => api.editarEvento(ev.id, { nota: f.nota.trim() || null, ...(f.fecha ? { created_at: new Date(f.fecha).toISOString() } : {}) })); }
    catch (err) { return fallo(err); }
    cerrarSheet(); toast("Guardado", "ok"); vistaParte(p.id);
  });
  $("#borrarEv", s).onclick = async () => {
    if (!confirm("¿Borrar esta línea del historial?")) return;
    $("#evError", s).hidden = true;
    try { await conCarga("Borrando…", () => api.borrarEvento(ev.id)); }
    catch (err) { return fallo(err); }
    cerrarSheet(); vistaParte(p.id);
  };
}

const DIAS_PAPELERA = 90;               // "Vaciar" borra los que llevan más de 90 días en la papelera
const DIAS_COPIA_ANTES_DE_VACIAR = 7;  // y avisa si la última copia completa (ZIP) tiene más de 7 días

async function vistaPapelera() {
  let lista = [];
  try { lista = await conCarga("Cargando…", () => api.listarPapelera()); } catch { /* nada */ }
  const viejos = lista.filter((p) => p.borrado_at && Date.now() - new Date(p.borrado_at) > DIAS_PAPELERA * 864e5);
  app.innerHTML = `
  <header class="barra">
    <button class="icono" id="volver" aria-label="Volver">${I.back}</button>
    <h1>Papelera <small class="sub">${lista.length}</small></h1><span></span>
  </header>
  ${S.yo?.es_admin ? `<div class="papelera-vaciar"><button class="btn ancho" id="vaciar">🧹 Vaciar partes de más de ${DIAS_PAPELERA} días en la papelera (${viejos.length})</button></div>` : ""}
  <main class="lista">${lista.length ? lista.map((p) => `
    <article class="parte papel" style="--ase:${colorAseg(p.aseguradora)}">
      <div class="parte-top"><span class="aseg">${esc(p.aseguradora)}</span><span class="exp">${esc(p.expediente || "")}</span><small class="suave">borrado ${hace(p.borrado_at)}</small></div>
      <div class="parte-nombre">${esc(tituloParte(p))}</div>
      <div class="lista-botones dos">
        <button class="btn" data-r="${p.id}">↩ Recuperar</button>
        ${S.yo?.es_admin ? `<button class="btn peligro" data-b="${p.id}">Borrar para siempre</button>` : ""}
      </div>
    </article>`).join("") : '<div class="vacio">La papelera está vacía.</div>'}</main>`;
  $("#volver").onclick = () => (location.hash = "/");
  $$("[data-r]").forEach((b) => b.onclick = async () => {
    await conCarga("Recuperando…", () => api.restaurarParte(b.dataset.r));
    toast("Parte recuperado", "ok"); vistaPapelera();
  });
  $$("[data-b]").forEach((b) => b.onclick = async () => {
    if (!confirm("Se borrará para siempre, con sus fotos y notas. ¿Seguro?")) return;
    await conCarga("Borrando…", () => api.borrarParte(b.dataset.b));
    toast("Borrado definitivamente"); vistaPapelera();
  });
  $("#vaciar")?.addEventListener("click", () => vaciarPapelera(viejos));
}

// Vaciar a mano (nada automático) los partes que llevan más de DIAS_PAPELERA días en la papelera: enseña la lista,
// avisa si la copia completa (ZIP) no es reciente y los borra uno a uno con el borrado seguro de borrarParte
// (si fallan los archivos de un parte, ese parte no se borra y sigue en la papelera).
function vaciarPapelera(viejos) {
  if (!viejos.length) return toast(`No hay partes de más de ${DIAS_PAPELERA} días en la papelera`);
  const ult = CFG.ULTIMA_COPIA_ARCHIVOS;
  const dias = ult ? Math.floor((Date.now() - new Date(ult)) / 864e5) : null;
  const sinCopia = dias == null || dias > DIAS_COPIA_ANTES_DE_VACIAR;
  const n = viejos.length;
  const s = abrirSheet(`
    <h2>Vaciar la papelera</h2>
    <p>Se borrarán <b>para siempre</b> ${n === 1 ? "este parte, que lleva" : `estos ${n} partes, que llevan`} más de ${DIAS_PAPELERA} días en la papelera, con todas sus fotos, documentos e informes:</p>
    <ul class="vaciar-lista">${viejos.map((p) => `<li><b>${esc(p.aseguradora || "")} ${esc(p.expediente || "")}</b> · ${esc(p.nombre || "Sin nombre")}<br><small class="suave">En la papelera desde el ${fFecha(p.borrado_at)}</small></li>`).join("")}</ul>
    ${sinCopia
      ? `<p class="aviso-rojo">⚠️ ${ult ? `La última copia completa (ZIP) es de hace ${dias} días` : "Aún no se ha hecho ninguna copia completa (ZIP)"}: antes de borrar para siempre, haz una.</p>`
      : `<p class="suave">Última copia completa (ZIP): ${fFecha(ult)}.</p>`}
    <div class="lista-botones">
      ${sinCopia ? '<button class="btn primario ancho" id="vCopia">🗂️ Hacer la copia completa primero</button>' : ""}
      <button class="btn peligro ancho" id="vBorrar">${sinCopia ? "Borrar sin hacer copia" : `🗑 Borrar ${n === 1 ? "el parte" : `los ${n} partes`} para siempre`}</button>
      <button class="btn texto ancho" data-cerrar>Cancelar</button>
    </div>`);
  $("#vCopia", s)?.addEventListener("click", async () => {
    cerrarSheet();
    await copiaCompleta();
    if (location.hash === "#/papelera") vistaPapelera();   // vuelve con la fecha de copia al día
  });
  $("#vBorrar", s).addEventListener("click", async () => {
    if (!confirm(`Se borrarán para siempre ${n} parte(s) con todas sus fotos, documentos e informes.\nNo se puede deshacer. ¿Seguro?`)) return;
    cerrarSheet();
    const fallos = [];
    for (let i = 0; i < n; i++) {
      cargando(true, `Borrando ${i + 1} de ${n}…`);
      try { await api.borrarParte(viejos[i].id); }
      catch (e) { fallos.push({ p: viejos[i], motivo: mensajeError(e) }); }
    }
    cargando(false);
    await vistaPapelera();
    if (!fallos.length) return toast(`${n === 1 ? "Parte borrado" : `${n} partes borrados`} para siempre`, "ok");
    abrirSheet(`
      <h2 style="color:#b91c1c">⚠️ No se han podido borrar todos</h2>
      <p>Se han borrado ${n - fallos.length} de ${n}. ${fallos.length === 1 ? "Este sigue" : "Estos siguen"} en la papelera; puedes volver a intentarlo:</p>
      <ul class="vaciar-lista">${fallos.map((f) => `<li><b>${esc(f.p.aseguradora || "")} ${esc(f.p.expediente || "")}</b> · ${esc(f.p.nombre || "Sin nombre")}<br><small class="suave">${esc(f.motivo)}</small></li>`).join("")}</ul>
      <button class="btn primario ancho" data-cerrar>Entendido</button>`);
  });
}

// ------------------------------------------------------------------ Cambio de fase
const PREGUNTA = {
  null: "Nota",
  recibido: "Comentario (opcional)",
  contactado: "¿Qué te ha dicho el cliente?",
  visitado: "Observaciones de la visita",
  valorado: "Detalle de la valoración",
  autorizado: "Comentario de la autorización",
  realizado: "Trabajo realizado",
};

function sheetFase(p, destino) {
  const info = destino ? estadoInfo(destino) : null;
  const atras = destino && idxEstado(destino) < idxEstado(p.estado);
  // Borrador de la nota en el móvil: si se cierra la app o falla el guardado, no se pierde lo escrito
  const claveNota = `notaBorrador_${p.id}_${destino || "nota"}`;
  const borrador = sessionGet(claveNota) || "";
  const s = abrirSheet(`
    <h2>${info ? `${atras ? "Volver a" : "Marcar como"} <span style="color:${info.color}">${info.nombre}</span>` : "Añadir nota"}</h2>
    <form id="fFase" class="form">
      <label>${PREGUNTA[destino]}<textarea name="nota" rows="4" placeholder="${destino === "contactado" ? "Ej.: le viene bien el martes por la tarde, hay que llamar antes de ir…" : ""}">${esc(borrador)}</textarea></label>
      ${borrador ? '<small class="suave" style="margin-top:-.4em">📝 Nota recuperada: no se llegó a guardar.</small>' : ""}
      ${destino === "contactado" ? `<label>Fecha y hora de la visita<input type="datetime-local" name="fecha_cita" value="${toLocalInput(p.fecha_cita)}"></label>` : ""}
      ${destino === "valorado" ? `<a class="btn ancho" href="#/lineas/${p.id}/valoracion">📋 ${(p.lineas_valoracion || []).length ? "Revisar" : "Meter"} códigos de la tarifa</a>
        <label class="precio">Importe valorado (€, sin IVA)<input type="number" step="0.01" inputmode="decimal" name="importe_valorado" value="${(p.lineas_valoracion || []).length ? totalesLineas(p.lineas_valoracion).base : (p.importe_valorado ?? "")}"></label>` : ""}
      ${destino === "autorizado" ? `<label class="precio">Importe autorizado (€)<input type="number" step="0.01" inputmode="decimal" name="importe_autorizado" value="${(p.lineas_autorizadas || []).length ? totalesLineas(p.lineas_autorizadas).base : (p.importe_autorizado ?? p.importe_valorado ?? "")}"></label>` : ""}
      ${destino === "visitado" ? `<label class="btn ancho">${I.cam} Fotos de antes (opcional)<input type="file" accept="image/*" multiple hidden name="fotos" data-tipo="antes"></label><small class="suave" id="nFotos"></small><div id="pvFotos"></div>` : ""}
      ${destino === "realizado" ? `<label>Fecha en que se hizo el trabajo<input type="date" name="realizado_dia" value="${fechaPropuesta(p)}" max="${new Date().toLocaleDateString("sv-SE")}"></label>
        <small class="suave" style="margin-top:-.4em" id="nDia">${fechaPropuesta(p) !== hoyDia() ? "Propuesta: la fecha de su última cita. " : ""}Si añades la foto del parte firmado, se pone la fecha de la foto. Decide el mes de la facturación.</small>
        <a class="btn ancho" href="#/lineas/${p.id}/realizados">📋 ${(p.lineas_realizadas || []).length ? "Revisar" : "Anotar"} trabajos realizados (códigos)</a>
        <label class="btn ancho primario">📄 Foto del parte firmado<input type="file" accept="image/*" capture="environment" hidden name="firmado"></label><small class="suave" id="nFirmado">${firmadoDe(p) ? "Ya hay un parte firmado; si haces otra foto se sustituye." : "Una sola foto. Irá la primera al enviar el trabajo terminado."}</small><div id="pvFirmado"></div>
        <label class="btn ancho">${I.cam} Fotos del trabajo terminado<input type="file" accept="image/*" multiple hidden name="fotos" data-tipo="despues"></label><small class="suave" id="nFotos"></small><div id="pvFotos"></div>
        <div class="firma-caja"><div class="h3-fila"><b>Firma del cliente</b><button type="button" class="btn texto peq" id="limpiarFirma">Borrar</button></div>
          <canvas id="firma"></canvas><small class="suave">${p.firma_path ? "Ya hay una firma guardada; si firmas de nuevo se sustituye." : "Opcional. Pide al cliente que firme con el dedo."}</small></div>` : ""}
      <p class="aviso-rojo" id="fError" hidden>No se ha podido guardar. Revisa la conexión y vuelve a pulsar <b>Guardar</b>: lo que ya se había guardado no se repite.</p>
      <div class="pie-form">
        <button type="button" class="btn" data-cerrar>Cancelar</button>
        <button type="submit" class="btn primario" ${info ? `style="--c:${info.color}"` : ""}>Guardar</button>
      </div>
    </form>`);
  $("textarea[name=nota]", s).addEventListener("input", (e) => sessionSet(claveNota, e.target.value));
  const inFotos = $("input[name=fotos]", s);
  const inFirmado = $("input[name=firmado]", s);
  // Lo ya guardado en un intento anterior que falló a mitad (para no repetirlo al reintentar)
  const hecho = { firmado: { n: 0 }, fotos: { n: 0 }, eventos: { n: 0 } };
  // La fecha del trabajo se toma sola de la foto del parte firmado (o de la última foto del después)
  const inDia = $("input[name=realizado_dia]", s);
  const fechaDesdeFotos = async () => {
    if (!inDia) return;
    let dia = null, origen = "";
    if (inFirmado?.files.length) { dia = await fechaDeFoto(inFirmado.files[0]); origen = "del parte firmado"; }
    else if (inFotos?.files.length) { const ds = (await Promise.all([...inFotos.files].map(fechaDeFoto))).filter(Boolean).sort(); dia = ds.at(-1); origen = "de las fotos"; }
    const hoy = new Date().toLocaleDateString("sv-SE");
    if (dia && dia <= hoy) { inDia.value = dia; $("#nDia", s).textContent = `📷 Fecha tomada ${origen} (${fFecha(dia + "T12:00:00")}). Cámbiala si no es correcta.`; }
  };
  // Miniaturas con ↻ para enderezar antes de guardar
  let pvFirmado = null, pvFotos = null;
  inFirmado?.addEventListener("change", () => { hecho.firmado.n = 0; if (inFirmado.files.length) $("#nFirmado", s).textContent = "✅ Parte firmado listo para guardar"; pvFirmado?.liberar(); pvFirmado = previaFotos($("#pvFirmado", s), [...inFirmado.files]); fechaDesdeFotos(); });
  inFotos?.addEventListener("change", () => { hecho.fotos.n = 0; $("#nFotos", s).textContent = `${inFotos.files.length} foto(s) seleccionada(s)`; pvFotos?.liberar(); pvFotos = previaFotos($("#pvFotos", s), [...inFotos.files]); fechaDesdeFotos(); });
  let firma = null;
  if (destino === "realizado") {
    firma = panelFirma($("#firma", s));
    $("#limpiarFirma", s).onclick = () => firma.limpiar();
  }
  $("#fFase", s).addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = new FormData(ev.target);
    const nota = (f.get("nota") || "").trim() || null;
    if (!destino && !nota) return toast("Escribe la nota", "error");
    const cambios = {};
    if (destino) cambios.estado = destino;
    if (destino === "realizado") {
      const dia = f.get("realizado_dia");
      cambios.realizado_at = dia && dia !== new Date().toLocaleDateString("sv-SE") ? diaAISO(dia) : new Date().toISOString();
    }
    else if (destino && p.estado === "realizado") cambios.realizado_at = null;
    if (f.has("fecha_cita")) cambios.fecha_cita = f.get("fecha_cita") ? new Date(f.get("fecha_cita")).toISOString() : null;
    if (f.has("importe_valorado")) cambios.importe_valorado = f.get("importe_valorado") === "" ? null : Number(f.get("importe_valorado"));
    if (f.has("importe_autorizado")) cambios.importe_autorizado = f.get("importe_autorizado") === "" ? null : Number(f.get("importe_autorizado"));
    const fotos = inFotos ? [...inFotos.files] : [];
    const firmadoFile = inFirmado?.files[0] || null;
    const firmaBlob = firma && !firma.vacio ? await firma.aBlob() : null;
    // La ventana sigue abierta hasta que todo esté guardado: si falla, no se pierde nada y se puede reintentar
    const sacaDeRealizado = destino && p.estado === "realizado" && destino !== "realizado";
    const queFactura = sacaDeRealizado ? "la fase (deja de estar realizado)" : "el importe";
    const tocaFactura = sacaDeRealizado || "importe_valorado" in cambios || "importe_autorizado" in cambios;
    if (tocaFactura && !hecho.avisado && !puedeCambiarFacturado(p, queFactura)) return;
    hecho.avisado = true;   // al reintentar tras un fallo no se vuelve a preguntar
    const btn = ev.target.querySelector("[type=submit]");
    btn.disabled = true; $("#fError", s).hidden = true;
    try {
      await conCarga("Guardando…", async () => {
        if (firmadoFile) await subirFotos(p, [firmadoFile], "firmado", pvFirmado?.giros, hecho.firmado);
        if (fotos.length) await subirFotos(p, fotos, inFotos.dataset.tipo, pvFotos?.giros, hecho.fotos);
        // La firma y los cambios del parte se pueden repetir sin duplicar nada (mismo archivo, mismos valores)
        if (firmaBlob) cambios.firma_path = await api.subirArchivo(`${p.id}/firma.png`, firmaBlob, "image/png");
        cargando(true, "Guardando…");
        if (Object.keys(cambios).length) await api.actualizarParte(p.id, cambios);
        if (destino && !atras) await anotarFase(p, destino, nota, hecho.eventos);
        else if (!hecho.eventos.n) { await api.anadirEvento(p.id, destino, nota); hecho.eventos.n = 1; }
      });
    } catch {
      btn.disabled = false; $("#fError", s).hidden = false;
      return;
    }
    if (tocaFactura) await anotarCambioFacturado(p, queFactura);
    sessionSet(claveNota, "");
    cerrarSheet();
    try {
      toast(destino ? `Marcado como ${info.nombre.toLowerCase()}` : "Nota añadida", "ok");
      await vistaParte(p.id);
      // El envío a MULTIBETT se ofrece al valorar y al terminar (no al visitar)
      if (destino === "realizado" || destino === "valorado") {
        const nuevo = await api.obtenerParte(p.id);
        flujoInforme(nuevo);
      }
    } catch { vistaParte(p.id); }
  });
}

// ------------------------------------------------------------------ Fin de servicio
// El parte termina sin hacer el trabajo: el cliente lo rechaza, la compañía lo anula, acepta una indemnización…
// Pasa a «realizado» y, si se factura algo (la visita, horas u otro concepto), solo esas líneas van a lineas_realizadas.
// En cierre se guarda cómo estaba (estado_antes, lineas_antes) para poder reabrirlo tal cual.
async function sheetCierre(p) {
  await cargarTarifa();
  const c = p.cierre || {};
  const deTarifa = (cod, def) => ({ ...def, ...((S.tarifa || []).find((t) => t.codigo === cod) || {}) });
  const hora = deTarifa("HORA", { codigo: "HORA", descripcion: "Hora de mano de obra o visita sin actuación final", precio: 21 });
  // La visita del fin de servicio es la 5187, «visita sin actuación final» (no la 500 de 46,63 €).
  const visita = deTarifa("5187", { codigo: "5187", descripcion: "Visita sin actuación final", precio: 21 });
  if (visita.codigo === hora.codigo) visita.descripcion = "Visita sin actuación final";   // misma línea de tarifa que las horas: se distingue por el texto
  const ant = c.facturar ? p.lineas_realizadas || [] : [];
  const lVisita = ant.find((l) => l.codigo === "500" || (l.codigo === visita.codigo && (visita.codigo !== hora.codigo || l.descripcion === visita.descripcion)));
  const lHora = ant.find((l) => l.codigo === hora.codigo && l !== lVisita);
  const otra = ant.find((l) => l !== lVisita && l !== lHora && l.codigo !== visita.codigo && l.codigo !== hora.codigo);
  const motivo0 = c.motivo || "rechazado";
  const s = abrirSheet(`
    <h2>🏁 Fin de servicio</h2>
    <form id="fCierre" class="form">
      <p class="suave">El parte se da por terminado sin hacer el trabajo: sale de pendientes y, si facturas algo, va a la facturación del mes.</p>
      <b>¿Por qué se cierra?</b>
      ${MOTIVOS_CIERRE.map((m) => `<label class="check"><input type="radio" name="motivo" value="${m.id}" ${motivo0 === m.id ? "checked" : ""}> ${m.nombre}</label>`).join("")}
      <label id="lMotivo" ${motivo0 === "otro" ? "" : "hidden"}>¿Cuál?<input name="motivo_txt" value="${esc(c.motivo_txt || "")}" placeholder="Ej.: lo arregla otro gremio"></label>
      <label>Nota (opcional)<textarea name="nota" rows="2" placeholder="Ej.: no quiere obras ahora; la compañía le paga la indemnización y lo arregla él">${esc(c.nota || "")}</textarea></label>
      <b>¿Se factura algo?</b>
      <label class="check"><input type="checkbox" name="f_visita" ${lVisita || !p.cierre ? "checked" : ""}> La visita <small class="suave">(${esc(visita.codigo)}<span class="precio"> · ${fEuros(visita.precio)}</span>)</small></label>
      <label class="check"><input type="checkbox" name="f_horas" ${lHora ? "checked" : ""}> Horas de trabajo <small class="suave">(${esc(hora.codigo)}<span class="precio"> · ${fEuros(hora.precio)}/h</span>)</small></label>
      <label id="lHoras" ${lHora ? "" : "hidden"}>¿Cuántas horas?<input type="number" name="horas" step="0.5" min="0.5" inputmode="decimal" value="${lHora?.cantidad || 1}"></label>
      <label class="check"><input type="checkbox" name="f_otro" ${otra ? "checked" : ""}> Otra cosa</label>
      <div id="dOtro" ${otra ? "" : "hidden"}><label>Concepto<input name="otro_desc" value="${esc(otra?.descripcion || "")}" placeholder="Ej.: desplazamiento, informe…"></label>
        <label class="precio">Importe (€, sin IVA)<input type="number" step="0.01" inputmode="decimal" name="otro_precio" value="${otra?.precio ?? ""}"></label></div>
      <small class="suave">Si no marcas nada, no se factura y el parte no sale en la facturación.</small>
      <label>Fecha del cierre<input type="date" name="dia" value="${p.realizado_at ? new Date(p.realizado_at).toLocaleDateString("sv-SE") : hoyDia()}" max="${hoyDia()}"></label>
      <p class="aviso-rojo" id="fError" hidden>No se ha podido guardar. Revisa la conexión y vuelve a pulsar <b>Cerrar el parte</b>.</p>
      <div class="pie-form">
        <button type="button" class="btn" data-cerrar>Cancelar</button>
        <button type="submit" class="btn primario" style="--c:#b45309">${p.cierre ? "Guardar" : "Cerrar el parte"}</button>
      </div>
    </form>`);
  const F = $("#fCierre", s);
  const tog = () => { $("#lMotivo", s).hidden = F.motivo.value !== "otro"; $("#lHoras", s).hidden = !F.f_horas.checked; $("#dOtro", s).hidden = !F.f_otro.checked; };
  F.addEventListener("change", tog); tog();
  F.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const lineas = [];
    if (F.f_visita.checked) lineas.push({ codigo: visita.codigo, descripcion: visita.descripcion, cantidad: 1, precio: Number(visita.precio) || 0 });
    if (F.f_horas.checked) { const h = Number(F.horas.value); if (!(h > 0)) return toast("Pon cuántas horas", "error"); lineas.push({ codigo: hora.codigo, descripcion: hora.descripcion, cantidad: h, precio: Number(hora.precio) || 0 }); }
    if (F.f_otro.checked) { const d = F.otro_desc.value.trim(), pr = Number(F.otro_precio.value);
      if (!d || !(pr > 0)) return toast("Pon el concepto y el importe de lo que facturas", "error");
      lineas.push({ codigo: "OTRO", descripcion: d, cantidad: 1, precio: pr }); }
    if (F.motivo.value === "otro" && !F.motivo_txt.value.trim()) return toast("Di el motivo", "error");
    if (!puedeCambiarFacturado(p, "el fin de servicio y lo que se factura")) return;
    const cierre = { motivo: F.motivo.value, motivo_txt: F.motivo.value === "otro" ? F.motivo_txt.value.trim() : null, nota: F.nota.value.trim() || null, facturar: lineas.length > 0,
      fecha: new Date().toISOString(), estado_antes: c.estado_antes ?? p.estado, lineas_antes: c.lineas_antes !== undefined ? c.lineas_antes : (p.lineas_realizadas || []) };
    const dia = F.dia.value;
    const cambios = { cierre, estado: "realizado", realizado_at: dia && dia !== hoyDia() ? diaAISO(dia) : new Date().toISOString(), lineas_realizadas: lineas };   // la columna no admite null: sin nada que facturar va vacía
    const btn = ev.target.querySelector("[type=submit]"); btn.disabled = true; $("#fError", s).hidden = true;
    try {
      await conCarga("Guardando…", async () => {
        await api.actualizarParte(p.id, cambios);
        // En el historial, sin importes (lo leen también quienes no ven precios)
        const que = lineas.length ? `Se factura: ${lineas.map((l) => l.codigo === hora.codigo ? `${Number(l.cantidad).toLocaleString("es-ES")} h` : l.descripcion).join(", ")}.` : "No se factura nada.";
        const txt = `Fin de servicio: ${textoCierre(cierre)}. ${que}${cierre.nota ? " " + cierre.nota : ""}`;
        if (p.estado !== "realizado") await anotarFase(p, "realizado", txt); else await api.anadirEvento(p.id, null, txt);
      });
    } catch { btn.disabled = false; $("#fError", s).hidden = false; return; }
    await anotarCambioFacturado(p, "el fin de servicio");
    cerrarSheet();
    toast(`Parte cerrado: ${textoCierre(cierre)}${lineas.length ? "" : " (sin facturar)"}`, "ok");
    await vistaParte(p.id);
    // Como al terminar un trabajo: se ofrece avisar del cierre (a MULTIBETT o, en una conexión, al cliente)
    try { flujoInforme(await api.obtenerParte(p.id)); } catch { /* se puede mandar luego desde la ficha */ }
  });
}
// Reabrir un parte cerrado por error: vuelve a la fase y a las líneas que tenía antes del cierre
async function reabrirParte(p) {
  const c = p.cierre; if (!c) return;
  const antes = estadoInfo(c.estado_antes || "visitado");
  if (!confirm(`¿Reabrir el parte? Vuelve a «${antes.nombre}» y deja de contar como terminado${c.facturar ? " (y sale de la facturación)" : ""}.`)) return;
  if (!puedeCambiarFacturado(p, "el fin de servicio (se reabre el parte)")) return;
  try {
    await conCarga("Reabriendo…", async () => {
      await api.actualizarParte(p.id, { cierre: null, estado: antes.id, realizado_at: null, lineas_realizadas: c.lineas_antes || [] });
      await api.anadirEvento(p.id, antes.id, `Reabierto: se deshace el fin de servicio (${textoCierre(c)}).`);
    });
  } catch { toast("No se ha podido reabrir. Revisa la conexión.", "error"); return; }
  await anotarCambioFacturado(p, "el fin de servicio (reabierto)");
  toast(`Parte reabierto: vuelve a ${antes.nombre.toLowerCase()}`, "ok");
  vistaParte(p.id);
}

// ------------------------------------------------------------------ Informe y envío (PDF o mensaje + fotos)
function textoInforme(p, conPrecios) {
  const final = p.estado === "realizado", cie = p.cierre;
  // Cerrado por fin de servicio: solo lo que se factura (o nada), nunca la valoración de lo que no se hizo
  const lineas = cie ? (cie.facturar ? p.lineas_realizadas || [] : []) : final && (p.lineas_realizadas || []).length ? p.lineas_realizadas : p.lineas_valoracion || [];
  const ev = p.eventos || [];
  const fechaDe = (estado) => [...ev].reverse().find((e) => e.estado === estado)?.created_at;
  // Sin observaciones: las notas del historial son internas (como en el PDF). Solo lo justo para tramitar.
  const L = [];
  const cx = esConexion(p);
  if (cx) {
    L.push(`*${final ? "TRABAJO TERMINADO" : "PRESUPUESTO"}*`);
    L.push(`Cliente: ${p.nombre || "—"}`);
  } else {
  L.push(`*${cie ? `SERVICIO FINALIZADO SIN REPARACIÓN (${textoCierre(cie).toUpperCase()})` : final ? "TRABAJO TERMINADO" : "VISITA REALIZADA"}*`);
  L.push(`${p.aseguradora || ""} · Exp. ${p.expediente || "—"}${p.num_encargo ? " · Encargo " + p.num_encargo : ""}${p.num_siniestro ? " · Siniestro " + p.num_siniestro : ""}`);
  L.push(`Cliente: ${p.nombre || "—"}${p.telefono ? " · Tel. " + p.telefono : ""}`);
  }
  const dir = [p.direccion, p.codigo_postal, p.poblacion].filter(Boolean).join(", ");
  if (dir) L.push(`Dirección: ${dir}`);
  if (p.averia) L.push(`${cx ? "Trabajo" : "Avería"}: ${p.averia}`);
  const fv = fechaDe("visitado"), fr = fechaDe("realizado");
  if (fv) L.push(`Visita: ${fFecha(fv)}`);
  if (final && fr) L.push(`${cie ? "Cerrado" : "Terminado"}: ${fFecha(fr)}`);
  if (cie) { L.push(`Motivo: ${motivoCierre(cie).nombre}${cie.motivo_txt ? ` (${cie.motivo_txt})` : ""}`); if (cie.nota) L.push(cie.nota); if (!cie.facturar) L.push("No se factura nada."); }
  if (lineas.length) {
    L.push(""); L.push(`*${cie ? "Se factura" : final && (p.lineas_realizadas || []).length ? "Trabajos realizados" : (cx ? "Presupuesto" : "Valoración")}:*`);
    for (const l of lineas) {
      const cant = Number(l.cantidad || 1).toLocaleString("es-ES");
      L.push(`- ${l.codigo ? l.codigo + " " : ""}${l.descripcion || ""} × ${cant}${conPrecios ? " = " + fEuros(importeLinea(l)) : ""}`);
    }
    if (conPrecios) {
      const iva = ivaDe(p), t = totalesLineas(lineas, iva);
      L.push(iva ? `*TOTAL: ${fEuros(t.total)}* (IVA ${iva}% incl.)` : `*TOTAL (sin IVA): ${fEuros(t.base)}*`);
    }
  } else if (conPrecios && p.importe_valorado != null) {
    L.push(""); L.push(cx && ivaDe(p) ? `*Presupuesto: ${fEuros(p.importe_valorado * (1 + ivaDe(p) / 100))}* (IVA ${ivaDe(p)}% incl.)` : `*Valoración: ${fEuros(p.importe_valorado)}*`);
  }
  L.push(""); L.push(CFG.EMPRESA?.nombre || "");
  return L.join("\n").trim();
}

const firmadoDe = (p) => (p.fotos || []).filter((f) => f.tipo === "firmado").at(-1) || null;
// Grupos de fotos que se pueden mandar con el trabajo terminado, en este orden: parte firmado, antes, después, otras
const GRUPOS_ENVIO = [["firmado", "Parte firmado"], ["antes", "Fotos del antes"], ["despues", "Fotos del después"], ["otra", "Otras fotos"]];
function fotosParaEnvio(p, sel) {
  const fotos = fotosDe(p).filter((f) => f.tipo !== "firmado");   // los bocetos son internos: nunca se envían
  if (p.estado === "realizado") {
    const firmado = firmadoDe(p);
    const de = { firmado: firmado ? [firmado] : [], antes: ordenarFotos(fotos.filter((f) => f.tipo === "antes")),
      despues: ordenarFotos(fotos.filter((f) => f.tipo === "despues")), otra: ordenarFotos(fotos.filter((f) => !["antes", "despues"].includes(f.tipo))) };
    if (!sel) return de;
    return GRUPOS_ENVIO.flatMap(([k]) => (sel[k] ? de[k] : []));
  }
  return ordenarFotos(fotos.filter((f) => f.tipo !== "despues"));
}

async function flujoInforme(pIn) {
  cerrarSheet();
  let p;
  try { p = await conCarga("Preparando…", () => api.obtenerParte(pIn.id)); } catch { return; }
  const final = p.estado === "realizado";
  // En el trabajo terminado se elige qué fotos van (se recuerda la última elección)
  const grupos = final ? fotosParaEnvio(p) : null;
  let sel = { firmado: true, antes: true, despues: true, otra: false };
  try { Object.assign(sel, JSON.parse(sessionGet("fotosEnvio") || "{}")); } catch { /* por defecto */ }
  let fotos = final ? fotosParaEnvio(p, sel) : fotosParaEnvio(p);
  const textoMsg = () => `Texto escrito${fotos.length ? ` y ${fotos.length} foto${fotos.length > 1 ? "s" : ""} adjunta${fotos.length > 1 ? "s" : ""}` : " (sin fotos)"}`;
  const hayLineas = (p.lineas_valoracion || []).length || (p.lineas_realizadas || []).length || p.importe_valorado != null;
  let precios = verPrecios() && (esConexion(p) || sessionGet("precios") !== "0");
  const tipoInf = p.cierre ? "fin de servicio" : p.estado === "realizado" ? "trabajo terminado" : (esConexion(p) ? "presupuesto" : idxEstado(p.estado) >= idxEstado("valorado") ? "valoración" : "visita");
  const s = abrirSheet(`
    <h2>Enviar ${tipoInf} ${esc(aQuien(destinoDe(p).nombre))}</h2>
    ${esConexion(p) && !p.telefono ? '<p class="aviso-campo">⚠️ Este parte no tiene teléfono del cliente.</p>' : ""}
    ${hayLineas && verPrecios() ? `<label class="check"><input type="checkbox" id="conPrecios" ${precios ? "checked" : ""}> Incluir precios en ${esConexion(p) ? "el presupuesto" : "la valoración"}</label>
    <p class="suave" id="txtPrecios">${precios ? "Códigos, cantidades, precios y total." : "Solo códigos, descripción y cantidades (sin precios ni total)."}</p>` : ""}
    ${final && GRUPOS_ENVIO.some(([k]) => grupos[k].length) ? `<div class="fotos-envio"><b>Fotos que van en el mensaje</b> <small class="suave">(en este orden)</small>
      ${GRUPOS_ENVIO.filter(([k]) => grupos[k].length).map(([k, n]) => `<label class="check"><input type="checkbox" data-grupo="${k}" ${sel[k] ? "checked" : ""}> ${n} (${grupos[k].length})</label>`).join("")}</div>` : ""}
    <div class="lista-botones">
      <button class="btn primario grande" id="envPDF" style="--c:#16a34a">${I.pdf}<span><b>PDF</b><small>Informe completo en un archivo PDF</small></span></button>
      <button class="btn grande" id="envMsg">${I.wa}<span><b>Mensaje + fotos</b><small id="txtMsgFotos">${textoMsg()}</small></span></button>
      <button class="btn texto ancho" data-cerrar>Cerrar</button>
    </div>`);
  $("#conPrecios", s)?.addEventListener("change", (e) => {
    precios = e.target.checked; if (!esConexion(p)) sessionSet("precios", precios ? "1" : "0");
    $("#txtPrecios", s).textContent = precios ? "Códigos, cantidades, precios y total." : "Solo códigos, descripción y cantidades (sin precios ni total).";
  });
  $("#envPDF", s).onclick = () => enviarPDF(p, precios);
  $$(".fotos-envio input", s).forEach((c) => c.addEventListener("change", () => {
    sel[c.dataset.grupo] = c.checked; sessionSet("fotosEnvio", JSON.stringify(sel));
    fotos = fotosParaEnvio(p, sel); $("#txtMsgFotos", s).textContent = textoMsg();
  }));
  $("#envMsg", s).onclick = () => enviarMensaje(p, precios, fotos);
}

async function enviarMensaje(p, precios, fotosSel) {
  const texto = textoInforme(p, precios);
  let files = [];
  if (fotosSel.length) {
    try {
      files = await conCarga("Preparando fotos…", async () => {
        const out = [];
        let n = 0;
        for (const f of fotosSel) {
          const b = await api.descargarArchivo(f.path);
          // Número de 2 cifras y tipo en el nombre: el orden se mantiene aunque se ordenen por nombre
          const tipoN = { firmado: "parte-firmado", antes: "antes", despues: "despues" }[f.tipo] || "foto";
          if (b) out.push(new File([b], `${(p.expediente || "parte").replace(/[^\w-]/g, "")}_${String(++n).padStart(2, "0")}_${tipoN}.jpg`, { type: b.type || "image/jpeg" }));
        }
        return out;
      });
    } catch { files = []; }
  }
  const { tel, nombre: quien } = destinoDe(p);
  const puedeFotos = files.length && navigator.canShare?.({ files: tandasArchivos(files)[0] });
  cerrarSheet();
  const s = abrirSheet(`
    <h2>Mensaje para ${esc(quien)}</h2>
    <textarea id="txtMsg" rows="10">${esc(texto)}</textarea>
    <div class="lista-botones">
      ${puedeFotos ? `<button class="btn primario grande" id="msgFotos" style="--c:#16a34a">${I.wa}<span><b>Enviar ${files.length} foto${files.length > 1 ? "s" : ""} + texto</b><small>Van juntas en un grupo. El texto se copia: pégalo una vez en «Añade un comentario»</small></span></button>` : ""}
      ${tel ? `<button class="btn grande" id="msgSolo">${I.wa}<span><b>${puedeFotos ? "Solo el texto" : "Enviar por WhatsApp"}</b><small>Abre el chat ${esc(quien.startsWith("el ") ? "del " + quien.slice(3) : "de " + quien)} con el mensaje escrito</small></span></button>` : ""}
      <button class="btn grande" id="msgCopiar">📋<span><b>Copiar texto</b><small>Para pegarlo donde quieras</small></span></button>
      <button class="btn texto ancho" data-cerrar>Cerrar</button>
    </div>
    ${files.length && !puedeFotos ? '<p class="suave">Este navegador no deja adjuntar fotos directamente: envía el texto y adjunta las fotos desde la galería.</p>' : ""}`);
  const txt = () => $("#txtMsg", s).value;
  // Sin "text": si se pasa, WhatsApp lo repite en cada foto. Las fotos van en grupo y el texto se pega una sola vez.
  if ($("#msgFotos", s)) botonTandas($("#msgFotos", s), files, "El texto se copia al tocar la primera.", async () => {
    let copiado = false;
    try { await navigator.clipboard.writeText(txt()); copiado = true; } catch { /* sin permiso */ }
    toast(copiado ? "Texto copiado: en WhatsApp mantén pulsado «Añade un comentario» y pega" : "No se pudo copiar el texto: usa luego «Solo el texto»", copiado ? "ok" : "error");
  });
  $("#msgSolo", s)?.addEventListener("click", () => { location.href = linkWhatsApp(tel, txt()); });
  $("#msgCopiar", s).onclick = async () => {
    try { await navigator.clipboard.writeText(txt()); toast("Texto copiado", "ok"); } catch { toast("No se pudo copiar", "error"); }
  };
}

const DIAS_ENLACE_PDF = 7;   // validez del enlace al PDF que se manda por WhatsApp (lleva datos personales)
async function enviarPDF(pIn, precios) {
  cerrarSheet();
  let blob, nombre, p, enlace = null;
  try {
    ({ blob, nombre, p } = await conCarga("Generando PDF…", async () => {
      const p = await api.obtenerParte(pIn.id);
      const { generarInforme } = await cargarPDF();
      const r = await generarInforme(p, api, S.miembros, { precios, iva: ivaDe(p) });
      // Cada informe con nombre único: un enlace ya enviado enseña siempre la versión que se envió (se conservan todas).
      // El PDF que se comparte o descarga mantiene su nombre de siempre (r.nombre).
      const marca = new Date().toISOString().replace(/[-:]/g, "").replace("T", "_").slice(0, 15);
      const path = await api.subirArchivo(`${p.id}/informe_${marca}_${r.nombre}`, r.blob, "application/pdf");
      await api.actualizarParte(p.id, { informe_path: path });
      if (api.modo === "supabase") { try { enlace = await api.urlArchivo(path, 60 * 60 * 24 * DIAS_ENLACE_PDF); } catch { /* sin enlace */ } }
      return { ...r, p };
    }));
  } catch { return; }

  const file = new File([blob], nombre, { type: "application/pdf" });
  const puedeCompartir = !!(navigator.canShare && navigator.canShare({ files: [file] }));
  const tipoInf = p.estado === "realizado" ? "Trabajo terminado" : "Visita realizada";
  const texto = esConexion(p)
    ? `Hola${p.nombre ? " " + p.nombre.split(/\s+/)[0] : ""}, le enviamos ${p.estado === "realizado" ? "el resumen del trabajo realizado" : "el presupuesto que nos pidió"}. Cualquier duda nos dice. ${CFG.EMPRESA?.nombre || ""}`
    : `${tipoInf} - ${p.aseguradora} exp. ${p.expediente || ""}${p.num_encargo ? " (encargo " + p.num_encargo + ")" : ""} - ${p.nombre || ""}.`;
  const { tel, nombre: quien } = destinoDe(p);
  const s = abrirSheet(`
    <h2>PDF listo</h2>
    <p class="suave">${esc(nombre)}${precios ? "" : " · sin precios"}</p>
    <div class="lista-botones">
      ${puedeCompartir ? `<button class="btn primario grande" id="compartir" style="--c:#16a34a">${I.wa}<span><b>Enviar PDF por WhatsApp</b><small>Elige WhatsApp y luego ${esc(aQuien(quien))}</small></span></button>` : ""}
      ${tel ? `<a class="btn grande" id="waEnlace" target="_blank" rel="noopener" href="${linkWhatsApp(tel, texto + (enlace ? "\n" + enlace : ""))}">${I.wa}<span><b>WhatsApp directo ${esc(aQuien(quien))}</b><small>${enlace ? `Mensaje con enlace al PDF (válido ${DIAS_ENLACE_PDF} días)` : "Abre el chat; adjunta el PDF descargado"}</small></span></a>` : ""}
      <button class="btn grande" id="descargar">${I.pdf}<span><b>Descargar / ver PDF</b></span></button>
      <button class="btn texto ancho" data-cerrar>Cerrar</button>
    </div>
    ${!tel ? `<p class="suave">Consejo: añade el teléfono ${esConexion(p) ? "del cliente" : "del tramitador"} en "Editar datos" para abrir su chat directamente.</p>` : ""}`);
  $("#compartir", s)?.addEventListener("click", async () => {
    try { await navigator.share({ files: [file], title: nombre, text: texto }); }
    catch (e) { if (e.name !== "AbortError") toast("No se pudo compartir: " + e.message, "error"); }
  });
  $("#descargar", s).onclick = () => descargar(blob, nombre);
}



// ------------------------------------------------------------------ Tarifa y líneas
async function cargarTarifa(forzar = false) {
  if (S.tarifa && !forzar) return S.tarifa;
  try { S.tarifa = await api.listarTarifa(); } catch { S.tarifa = []; }
  return S.tarifa;
}

async function vistaLineas(id, tipo) {
  let p;
  try { p = await conCarga("Cargando…", () => api.obtenerParte(id)); } catch { location.hash = "/"; return; }
  await cargarTarifa();
  if (!CAMPO_LINEAS[tipo]) tipo = "valoracion";
  const campo = CAMPO_LINEAS[tipo];
  let lineas = JSON.parse(JSON.stringify(p[campo] || []));
  let copiado = "";
  const origen = tipo === "realizados" ? ((p.lineas_autorizadas || []).length ? ["lineas_autorizadas", "autorizados"] : ["lineas_valoracion", "de la valoración"])
    : tipo === "autorizados" ? ["lineas_valoracion", "de la valoración"] : null;
  if (origen && !lineas.length && (p[origen[0]] || []).length) { lineas = JSON.parse(JSON.stringify(p[origen[0]])); copiado = origen[1]; }
  // Códigos que llegaron sin precio: se les pone el de la tarifa (hay que guardar para que quede).
  const conPrecio = conPrecioTarifa(lineas);
  lineas = conPrecio.lineas;
  let sucio = copiado || conPrecio.n > 0;

  app.innerHTML = `
  <header class="barra">
    <button class="icono" id="volver" aria-label="Volver">${I.back}</button>
    <h1>${tipo === "realizados" ? "Trabajos realizados" : tipo === "autorizados" ? "Autorizar" : "Valoración"} <small class="sub">${esc(p.expediente || "")}</small></h1>
    <button class="btn peq guardar" id="guardarL">${tipo === "autorizados" && idxEstado(p.estado) < idxEstado("autorizado") ? "Autorizar" : "Guardar"}</button>
  </header>
  ${conPrecio.n ? `<div class="aviso">${conPrecio.n === 1 ? "Un código venía" : `${conPrecio.n} códigos venían`} sin precio: te pongo el de la tarifa. Revísalo y guarda.</div>` : ""}
  ${copiado ? `<div class="aviso">He copiado los códigos ${copiado}. ${tipo === "autorizados" ? "Quita o añade lo que no te hayan autorizado y pulsa arriba. Esto es lo que se factura." : "Cambia solo lo que haya variado y guarda."}</div>` : ""}
  <div class="buscador">${I.search}<input id="bT" type="search" placeholder="Código o descripción (p.ej. 5108, rodapié, galce)" autocomplete="off"></div>
  <div class="chips cats" id="catsT"></div>
  <div id="resT" class="resultados"></div>
  <section class="tarjeta">
    <div class="h3-fila"><h3>Líneas</h3>
      <span><button class="btn peq" id="libre">+ Línea libre</button> <button class="btn peq" id="dtoTodo">% Dto a todo</button></span></div>
    <div id="lineas"></div>
    <div id="totales" class="totales precio"></div>
  </section>
  <div style="height:60px"></div>`;

  const pintarTotales = () => {
    const t = totalesLineas(lineas, ivaDe(p));
    const lim = Number(p.limite_importe) || 0;
    $("#totales").innerHTML = htmlTotales(t, ivaDe(p))
      + (lim && t.base > lim ? `<p class="aviso-campo">⚠️ Pasa del límite del parte (${fEuros(lim)}): ${fEuros(t.base - lim)} de más.</p>` : "")
      + (lim && t.base <= lim ? `<p class="suave">Límite del parte: ${fEuros(lim)}</p>` : "");
  };
  const pintarLineas = () => {
    const c = $("#lineas");
    if (!lineas.length) { c.innerHTML = '<p class="suave">Aún no hay líneas. Busca arriba por código o descripción y pulsa en el resultado para añadirlo.</p>'; pintarTotales(); return; }
    c.innerHTML = lineas.map((l, i) => `
      <div class="linea" data-i="${i}">
        <div class="linea-cab"><b>${esc(l.codigo || "Libre")}</b><button class="icono oscuro borrarL" aria-label="Quitar">${I.x}</button></div>
        <textarea class="desc" rows="2">${esc(l.descripcion)}</textarea>
        <div class="linea-num">
          <label>Cant.<input class="cant" type="number" inputmode="decimal" step="0.01" min="0" value="${l.cantidad}"></label>
          <label class="precio">Precio €<input class="prec" type="number" inputmode="decimal" step="0.01" value="${l.precio}"></label>
          <label class="precio">Dto %<input class="dto" type="number" inputmode="decimal" step="0.5" min="0" max="100" value="${l.dto || 0}"></label>
          <div class="imp precio"><span>Importe</span><b>${fEuros(importeLinea(l))}</b></div>
        </div>
      </div>`).join("");
    $$(".linea", c).forEach((el) => {
      const i = Number(el.dataset.i), l = lineas[i];
      const upd = () => { sucio = true; el.querySelector(".imp b").textContent = fEuros(importeLinea(l)); pintarTotales(); };
      el.querySelector(".cant").oninput = (e) => { l.cantidad = Number(e.target.value.replace(",", ".")) || 0; upd(); };
      el.querySelector(".cant").onchange = () => { if (repartirAdicionales(l)) pintarLineas(); };
      el.querySelector(".prec").oninput = (e) => { l.precio = Number(e.target.value.replace(",", ".")) || 0; upd(); };
      el.querySelector(".dto").oninput = (e) => { l.dto = Math.min(100, Number(e.target.value.replace(",", ".")) || 0); upd(); };
      el.querySelector(".desc").oninput = (e) => { l.descripcion = e.target.value; sucio = true; };
      el.querySelector(".borrarL").onclick = () => { lineas.splice(i, 1); sucio = true; pintarLineas(); };
    });
    pintarTotales();
  };
  // Si un código "1ª Ud." pasa de 1 unidad, el resto va a su "Ud. adicional"
  const sumarLinea = (c, n) => {
    const ex = lineas.find((l) => l.codigo === c.codigo);
    if (ex && !Number(ex.precio) && Number(c.precio)) ex.precio = Number(c.precio);   // venía sin precio
    if (ex) ex.cantidad = Math.round(((Number(ex.cantidad) || 0) + n) * 100) / 100;
    else lineas.push({ codigo: c.codigo, descripcion: c.descripcion, cantidad: n, precio: Number(c.precio), dto: 0 });
  };
  const repartirAdicionales = (l) => {
    const ad = codigoAdicional(S.tarifa, l.codigo);
    const extra = (Number(l.cantidad) || 0) - 1;
    if (!ad || extra <= 0) return false;
    l.cantidad = 1;
    sumarLinea(ad, extra);
    const la = lineas.find((x) => x.codigo === ad.codigo); if (la && !la.dto && l.dto) la.dto = l.dto;
    toast(`${extra} ud. pasan al ${ad.codigo} (Ud. adicional)`, "ok");
    return true;
  };
  const anadir = (c) => {
    const ex = lineas.find((l) => l.codigo === c.codigo);
    const ad = codigoAdicional(S.tarifa, c.codigo);
    if (ex && ad) { sumarLinea(ad, 1); toast(`+1 ud. adicional (${ad.codigo})`, "ok"); }
    else { sumarLinea(c, 1); toast(`${c.codigo} añadido`, "ok"); }
    sucio = true; pintarLineas();
  };
  // Categorías de la tarifa para buscar rápido
  const cats = [...new Set(S.tarifa.filter((c) => c.activo !== false).map((c) => c.categoria || "Otros"))];
  let catSel = null;
  const pintarRes = (r, vacio) => {
    $("#resT").innerHTML = vacio ? '<p class="suave" style="padding:0 16px">Sin resultados. Puedes añadir una línea libre.</p>'
      : r.map((c) => `<button class="res" data-c="${esc(c.codigo)}"><b>${esc(c.codigo)}</b><span>${esc(c.descripcion)}</span><em class="precio">${fEuros(c.precio)}</em></button>`).join("");
    $$("#resT .res").forEach((b) => b.onclick = () => anadir(S.tarifa.find((c) => c.codigo === b.dataset.c)));
  };
  const pintarCats = () => {
    $("#catsT").innerHTML = cats.map((c) => `<button class="chip ${c === catSel ? "activo" : ""}" data-cat="${esc(c)}">${esc(c)}</button>`).join("");
    $$("#catsT .chip").forEach((b) => b.onclick = () => {
      catSel = catSel === b.dataset.cat ? null : b.dataset.cat;
      $("#bT").value = ""; pintarCats();
      pintarRes(catSel ? S.tarifa.filter((c) => c.activo !== false && (c.categoria || "Otros") === catSel) : []);
    });
  };
  pintarCats();
  $("#bT").addEventListener("input", (e) => {
    const r = buscarEnTarifa(S.tarifa, e.target.value);
    if (e.target.value.trim()) { catSel = null; pintarCats(); }
    pintarRes(r, e.target.value.trim() && !r.length);
  });
  $("#libre").onclick = () => { lineas.push({ codigo: "", descripcion: "", cantidad: 1, precio: 0, dto: 0 }); sucio = true; pintarLineas(); $$("#lineas .desc").at(-1)?.focus(); };
  $("#dtoTodo").onclick = () => {
    const d = prompt("Descuento (%) para todas las líneas", "0"); if (d == null) return;
    const n = Math.min(100, Math.max(0, Number(String(d).replace(",", ".")) || 0));
    lineas.forEach((l) => (l.dto = n)); sucio = true; pintarLineas();
  };
  S.antesDeSalir = () => !sucio || confirm("Hay cambios sin guardar. ¿Salir sin guardar?");
  $("#volver").onclick = () => { if (!S.antesDeSalir()) return; S.antesDeSalir = null; location.hash = "/parte/" + id; };
  $("#guardarL").onclick = async () => {
    const limpias = lineas.filter((l) => l.descripcion.trim() || l.codigo).map((l) => ({ ...l, cantidad: Number(l.cantidad) || 0, precio: Number(l.precio) || 0, dto: Number(l.dto) || 0 }));
    const cambios = { [campo]: limpias };
    if (tipo === "valoracion") cambios.importe_valorado = totalesLineas(limpias).base;
    // Guardar la valoración con códigos deja el parte como valorado (y ofrece mandarla)
    const valoraAhora = tipo === "valoracion" && limpias.length && idxEstado(p.estado) < idxEstado("valorado");
    if (valoraAhora) cambios.estado = "valorado";
    const autorizaAhora = tipo === "autorizados" && limpias.length && idxEstado(p.estado) < idxEstado("autorizado");
    if (tipo === "autorizados") {
      cambios.importe_autorizado = limpias.length ? totalesLineas(limpias).base : null;
      if (autorizaAhora) cambios.estado = "autorizado";
    }
    if (!puedeCambiarFacturado(p, "los códigos")) return;
    await conCarga("Guardando…", async () => {
      await api.actualizarParte(id, cambios);
      await anotarCambioFacturado(p, "los códigos");
      // Sin importes en el historial: lo leen también usuarios que no ven precios
      if (autorizaAhora) await anotarFase(p, "autorizado", `Valoración confirmada: ${limpias.length} código(s).`);
      if (valoraAhora) await anotarFase(p, "valorado", `Valoración: ${limpias.length} código(s).`);
    });
    sucio = false; toast(valoraAhora ? "Valoración guardada: parte valorado" : "Guardado", "ok");
    if (valoraAhora) S.abrirInforme = id;
    location.hash = "/parte/" + id;
  };
  pintarLineas();
}

async function vistaTarifa() {
  await cargarTarifa(true);
  app.innerHTML = `
  <header class="barra">
    <button class="icono" id="volver" aria-label="Volver">${I.back}</button>
    <h1>Tarifa <small class="sub">${S.tarifa.length} códigos</small></h1>
    <button class="btn peq guardar" id="nuevoCod">+ Nuevo</button>
  </header>
  <div class="buscador">${I.search}<input id="bT" type="search" placeholder="Buscar código o descripción" autocomplete="off"></div>
  <div id="listaT" class="resultados"></div>`;
  const pintar = () => {
    const q = $("#bT").value;
    const lista = q.trim() ? buscarEnTarifa(S.tarifa.map((c) => ({ ...c, activo: true })), q, 500) : S.tarifa;
    let cat = null;
    $("#listaT").innerHTML = lista.map((c) => {
      const cab = !q.trim() && c.categoria !== cat ? `<h4 class="cat">${esc((cat = c.categoria) || "Otros")}</h4>` : "";
      return `${cab}<button class="res ${c.activo === false ? "inactivo" : ""}" data-c="${esc(c.codigo)}"><b>${esc(c.codigo)}</b><span>${esc(c.descripcion)}</span><em class="precio">${fEuros(c.precio)}</em></button>`;
    }).join("") || '<p class="suave" style="padding:0 16px">Sin resultados.</p>';
    $$("#listaT .res").forEach((b) => b.onclick = () => editarCodigo(S.tarifa.find((c) => c.codigo === b.dataset.c)));
  };
  const editarCodigo = (c) => {
    const nuevo = !c; c = c || { codigo: "", descripcion: "", precio: 0, categoria: "", activo: true };
    const cats = [...new Set(S.tarifa.map((x) => x.categoria).filter(Boolean))];
    const s = abrirSheet(`
      <h2>${nuevo ? "Nuevo código" : "Código " + esc(c.codigo)}</h2>
      <form id="fCod" class="form">
        <label>Código<input name="codigo" value="${esc(c.codigo)}" ${nuevo ? "required" : "readonly"}></label>
        <label>Descripción<textarea name="descripcion" rows="3" required>${esc(c.descripcion)}</textarea></label>
        <div class="dos"><label>Precio (€)<input name="precio" type="number" step="0.01" inputmode="decimal" value="${c.precio}" required></label>
          <label>Categoría<input name="categoria" list="cats" value="${esc(c.categoria || "")}"></label></div>
        <datalist id="cats">${cats.map((x) => `<option value="${esc(x)}">`).join("")}</datalist>
        <label class="check"><input type="checkbox" name="activo" ${c.activo !== false ? "checked" : ""}> Activo (sale en las búsquedas)</label>
        <div class="pie-form">${nuevo ? '<button type="button" class="btn" data-cerrar>Cancelar</button>' : '<button type="button" class="btn peligro" id="borrarCod">Borrar</button>'}<button class="btn primario">Guardar</button></div>
      </form>`);
    $("#fCod", s).addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      const cod = f.codigo.trim();
      if (nuevo && S.tarifa.some((x) => x.codigo === cod)) return toast("Ese código ya existe", "error");
      await conCarga("Guardando…", () => api.guardarCodigo({ codigo: cod, descripcion: f.descripcion.trim(), precio: Number(String(f.precio).replace(",", ".")) || 0, categoria: f.categoria.trim() || null, activo: !!f.activo, orden: c.orden ?? (Math.max(0, ...S.tarifa.map((x) => x.orden || 0)) + 1) }));
      await cargarTarifa(true); cerrarSheet(); pintar(); toast("Guardado", "ok");
    });
    $("#borrarCod", s)?.addEventListener("click", async () => {
      if (!confirm(`¿Borrar el código ${c.codigo}? Los partes que ya lo tengan no cambian.`)) return;
      await conCarga("Borrando…", () => api.borrarCodigo(c.codigo));
      await cargarTarifa(true); cerrarSheet(); pintar(); toast("Borrado");
    });
  };
  $("#volver").onclick = () => (location.hash = "/ajustes");
  $("#nuevoCod").onclick = () => editarCodigo(null);
  $("#bT").addEventListener("input", pintar);
  pintar();
}

// ------------------------------------------------------------------ Ajustes (solo administrador)
async function vistaAjustes() {
  const E = CFG.EMPRESA, D = CFG.DESTINO_INFORMES || {};
  let partes = S.partes;
  if (!partes.length) { try { partes = S.partes = await api.listarPartes(); } catch { partes = []; } }
  const ahora = new Date(), mes = ahora.toISOString().slice(0, 7);
  const cuenta = (f) => partes.filter(f).length;
  const porAseg = {};
  partes.forEach((p) => { porAseg[p.aseguradora] = (porAseg[p.aseguradora] || 0) + 1; });
  const tarjetaNum = (n, t, c = "") => `<div class="kpi" ${c ? `style="--c:${c}"` : ""}><b>${n}</b><span>${t}</span></div>`;

  app.innerHTML = `
  <header class="barra">
    <button class="icono" id="volver" aria-label="Volver">${I.back}</button>
    <h1>Ajustes</h1><span></span>
  </header>

  <section class="tarjeta">
    <h3>Resumen</h3>
    <div class="kpis">
      ${tarjetaNum(cuenta((p) => p.estado !== "realizado"), "Pendientes")}
      ${tarjetaNum(cuenta((p) => (p.created_at || "").startsWith(mes)), "Entrados este mes")}
      ${tarjetaNum(cuenta((p) => p.estado === "realizado" && (p.updated_at || "").startsWith(mes)), "Terminados este mes", "#16a34a")}
    </div>
    <div class="kpis">${ESTADOS.map((e) => tarjetaNum(cuenta((p) => p.estado === e.id), e.nombre, e.color)).join("")}</div>
    <div class="dato-lista">${Object.entries(porAseg).sort((a, b) => b[1] - a[1]).map(([a, n]) => `<div class="dato"><span>${esc(a)}</span><b>${n}</b></div>`).join("") || '<p class="suave">Aún no hay partes.</p>'}</div>
  </section>

  <form id="fAjustes" class="form">
    <section class="tarjeta">
      <h3>Datos de la empresa (salen en el PDF)</h3>
      <label>Nombre<input name="e_nombre" value="${esc(E.nombre)}"></label>
      <div class="dos"><label>CIF<input name="e_cif" value="${esc(E.cif)}"></label><label>Teléfono<input name="e_telefono" type="tel" value="${esc(E.telefono)}"></label></div>
      <label>Email<input name="e_email" type="email" value="${esc(E.email)}"></label>
      <label>Dirección<input name="e_direccion" value="${esc(E.direccion)}"></label>
    </section>
    <section class="tarjeta">
      <h3>A quién se envían los PDF</h3>
      <div class="dos"><label>Nombre<input name="d_nombre" value="${esc(D.nombre)}"></label><label>WhatsApp<input name="d_telefono" type="tel" value="${esc(D.telefono)}"></label></div>
      <div class="dos"><label>Días que tarda en pagar<input name="dias_cobro" type="number" min="0" step="1" value="${CFG.DIAS_COBRO ?? 60}"></label>
        <label>IVA de la factura mensual (%)<input name="iva_factura" type="number" min="0" step="1" value="${CFG.IVA_FACTURA ?? 21}"></label></div>
    </section>
    <section class="tarjeta">
      <h3>Tarifa de precios</h3>
      <a class="btn ancho" href="#/tarifa">📋 Ver y editar la tarifa (códigos y precios)</a>
      <label>IVA que se suma a las valoraciones (%, 0 = sin IVA)<input name="iva" type="number" step="1" min="0" value="${CFG.IVA ?? 21}"></label>
    </section>
    <section class="tarjeta">
      <h3>Espacio usado</h3>
      <div id="espacio"><p class="suave">Cargando…</p></div>
    </section>
    <section class="tarjeta">
      <h3>Gasto de la IA</h3>
      <div id="usoIA"><p class="suave">Cargando…</p></div>
      <p class="suave">Coste calculado con las tarifas de abajo (Gemini gratuito = 0 $). El saldo que te queda se ve en console.anthropic.com → Settings → Billing. Compara una vez al mes esta cifra con la de console.anthropic.com → Usage: si no coinciden, han cambiado los precios.</p>
      <label>Tarifas de la IA ($ por millón de tokens) — una por línea: <i>modelo: entrada, salida</i>
        <textarea name="precios_ia" rows="3">${esc(Object.entries(CFG.PRECIOS_IA || {}).map(([m, [a, b]]) => `${m}: ${a}, ${b}`).join("\n"))}</textarea></label>
      <p class="suave">Los precios oficiales están en claude.com/pricing (apartado API). Un cambio aquí solo afecta a las lecturas nuevas.</p>
    </section>
    <section class="tarjeta">
      <h3>Copia de seguridad</h3>
      <button type="button" class="btn ancho" id="btnCopia">💾 Descargar copia en Excel</button>
      <p class="suave">Todos los partes (también los de la papelera), las líneas de valoración y el historial. ${CFG.ULTIMA_COPIA || sessionGet("ultimaCopia") ? "Última copia: " + fFecha(CFG.ULTIMA_COPIA || sessionGet("ultimaCopia")) + "." : "Aún no se ha descargado ninguna."} Hazla una vez a la semana: si pasan ${DIAS_COPIA} días, la campana 🔔 te lo recuerda.</p>
      <button type="button" class="btn ancho" id="btnCopiaZip">🗂️ Copia completa (datos y archivos, ZIP)</button>
      <p class="suave">La copia en Excel más todas las fotos, documentos, firmas y PDF, en una carpeta por parte, con un índice que dice si cada archivo se ha descargado bien. Mejor desde el ordenador. ${CFG.ULTIMA_COPIA_ARCHIVOS ? "Última copia completa: " + fFecha(CFG.ULTIMA_COPIA_ARCHIVOS) + "." : "Aún no se ha hecho ninguna."} Si pasan más de ${DIAS_COPIA_ARCHIVOS} días, la campana 🔔 te lo recuerda.</p>
    </section>
    <section class="tarjeta">
      <h3>Zonas</h3>
      <label>Una zona por línea: <i>Nombre: pueblo, pueblo, pueblo…</i><textarea name="zonas" rows="8">${esc((CFG.ZONAS || []).map((z) => z.nombre + ": " + (z.pueblos || []).join(", ")).join("\n"))}</textarea></label>
      <p class="suave">Cada parte se asigna a la zona cuyo pueblo aparece en su población. Los que no encajan salen en "Sin zona".</p>
    </section>
    <section class="tarjeta">
      <h3>Aseguradoras del desplegable</h3>
      <label>Una por línea<textarea name="aseguradoras" rows="7">${esc(CFG.ASEGURADORAS.join("\n"))}</textarea></label>
    </section>
    <section class="tarjeta">
      <h3>Mensaje de WhatsApp al cliente</h3>
      <label>Abrir con (en Android)<select name="wa_app">
        <option value="business" ${CFG.WHATSAPP_APP === "business" ? "selected" : ""}>WhatsApp Business</option>
        <option value="normal" ${CFG.WHATSAPP_APP !== "business" ? "selected" : ""}>WhatsApp normal</option>
      </select></label>
      <label>Texto<textarea name="mensaje" rows="4">${esc(CFG.MENSAJE_CLIENTE)}</textarea></label>
      <p class="suave">Puedes usar: {nombre} {empresa} {aseguradora} {expediente} {averia_corta}</p>
    </section>
    <div class="pie-form"><span></span><button type="submit" class="btn primario">Guardar ajustes</button></div>
  </form>

  <section class="tarjeta">
    <div class="h3-fila"><h3>Usuarios</h3><button class="btn peq" id="nuevoUsuario">+ Añadir</button></div>
    <div id="usuarios"><p class="suave">Cargando…</p></div>
  </section>
  ${pieCopyright()}
  <div style="height:40px"></div>`;

  $("#volver").onclick = () => (location.hash = "/");
  $("#fAjustes").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    const datos = {
      EMPRESA: { nombre: f.e_nombre.trim(), cif: f.e_cif.trim(), telefono: f.e_telefono.trim(), email: f.e_email.trim(), direccion: f.e_direccion.trim() },
      DESTINO_INFORMES: { nombre: f.d_nombre.trim(), telefono: f.d_telefono.replace(/\s/g, "") },
      DIAS_COBRO: Number(f.dias_cobro) || 60,
      IVA_FACTURA: f.iva_factura === "" ? 21 : Number(f.iva_factura),
      ASEGURADORAS: f.aseguradoras.split("\n").map((x) => x.trim()).filter(Boolean),
      MENSAJE_CLIENTE: f.mensaje.trim(),
      IVA: Number(f.iva) || 0,
      WHATSAPP_APP: f.wa_app || "business",
      PRECIOS_IA: Object.fromEntries(f.precios_ia.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
        const [m, r = ""] = l.split(":"); const [a, b] = r.split(",").map((x) => Number(String(x).trim().replace(",", ".")));
        return [m.trim(), [a || 0, b || 0]];
      }).filter(([m]) => m)),
      ZONAS: f.zonas.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => {
        const i = l.indexOf(":");
        return i < 0 ? { nombre: l, pueblos: [l] } : { nombre: l.slice(0, i).trim(), pueblos: l.slice(i + 1).split(",").map((x) => x.trim()).filter(Boolean) };
      }),
    };
    if (!datos.ASEGURADORAS.includes("Otra")) datos.ASEGURADORAS.push("Otra");
    // Solo las claves del formulario (siempre todas, completas): las fechas de las copias no se tocan
    await conCarga("Guardando…", () => api.fusionarAjustes(datos));
    ajustesCargados = false; await cargarAjustes();
    toast("Ajustes guardados", "ok");
  });
  $("#nuevoUsuario").onclick = sheetNuevoUsuario;
  $("#btnCopia").onclick = copiaSeguridad;
  $("#btnCopiaZip").onclick = copiaCompleta;
  pintarUsoIA();
  pintarEspacio();
  pintarUsuarios();
}

async function pintarUsuarios() {
  const cont = $("#usuarios");
  if (!cont) return;
  let lista;
  try {
    lista = (await api.adminUsuarios("listar")).usuarios;
    const ms = await api.miembros().catch(() => []);
    lista = lista.map((u) => { const m = ms.find((x) => x.user_id === u.id); return { ...u, ver_precios: m?.ver_precios ?? u.ver_precios, solo_lectura: !!m?.solo_lectura, miembro: !!m }; });
  }
  catch (e) { cont.innerHTML = `<p class="suave">No se pudieron cargar: ${esc(e.message)}</p>`; return; }
  cont.innerHTML = lista.map((u) => `
    <div class="usuario" data-id="${u.id}">
      <div><b>${esc(u.nombre || "(sin alta en el equipo)")}</b>${u.es_admin ? ' <span class="etq">admin</span>' : ""}${!u.es_admin && u.solo_lectura ? ' <span class="etq">solo lectura</span>' : !u.es_admin && u.ver_precios === false ? ' <span class="etq">sin precios</span>' : ""}<br>
        <small class="suave">${esc(u.email)}${u.ultimo_acceso ? " · último acceso " + fFecha(u.ultimo_acceso) : ""}</small></div>
      <button class="icono oscuro" data-acc="menu" aria-label="Opciones">${I.more}</button>
    </div>`).join("");
  $$(".usuario [data-acc=menu]", cont).forEach((b) => b.addEventListener("click", () => {
    const u = lista.find((x) => x.id === b.closest(".usuario").dataset.id);
    menuUsuarioAdmin(u);
  }));
}

function sheetNuevoUsuario() {
  const s = abrirSheet(`
    <h2>Nuevo usuario</h2>
    <form id="fUsuario" class="form">
      <label>Nombre<input name="nombre" required></label>
      <label>Email<input name="email" type="email" required autocomplete="off"></label>
      <label>Contraseña (mínimo 8)<input name="password" type="text" minlength="8" required autocomplete="new-password"></label>
      <label class="check"><input type="checkbox" name="es_admin"> Administrador (puede ver Ajustes)</label>
      <p class="suave">Apunta la contraseña y dásela a esa persona. Podrá cambiarla desde su menú.</p>
      <div class="pie-form"><button type="button" class="btn" data-cerrar>Cancelar</button><button class="btn primario">Crear</button></div>
    </form>`);
  $("#fUsuario", s).addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const f = Object.fromEntries(new FormData(ev.target));
    await conCarga("Creando…", () => api.adminUsuarios("crear", { nombre: f.nombre.trim(), email: f.email.trim(), password: f.password, es_admin: !!f.es_admin }));
    cerrarSheet(); toast("Usuario creado", "ok");
    S.miembros = await api.miembros().catch(() => S.miembros);
    pintarUsuarios();
  });
}

function menuUsuarioAdmin(u) {
  const soyYo = u.id === S.yo.user_id;
  const s = abrirSheet(`
    <h2>${esc(u.nombre || u.email)}</h2>
    <p class="suave">${esc(u.email)}</p>
    <div class="lista-botones">
      <button class="btn ancho" id="uNombre">Cambiar nombre</button>
      <button class="btn ancho" id="uPw">Poner contraseña nueva</button>
      ${soyYo || u.es_admin || u.solo_lectura ? "" : `<button class="btn ancho" id="uPrecios">${u.ver_precios === false ? "💶 Dejarle ver los precios" : "🙈 Ocultarle los precios"}</button>`}
      ${soyYo || u.es_admin || !u.miembro ? "" : `<button class="btn ancho" id="uLectura">${u.solo_lectura ? "✏️ Quitar solo lectura" : "👁 Solo lectura (ve los partes sin precios; solo añade notas y fotos)"}</button>`}
      ${soyYo ? "" : `<button class="btn ancho" id="uAdmin">${u.es_admin ? "Quitar administrador" : "Hacer administrador"}</button>`}
      ${soyYo ? "" : `<button class="btn ancho peligro" id="uQuitar" ${u.es_admin ? "disabled" : ""}>Quitar del equipo de Partes</button>
      <button class="btn ancho peligro" id="uBorrar" ${u.es_admin || u.datos_otras_apps ? "disabled" : ""}>Borrar la cuenta del todo</button>
      <p class="suave">${u.es_admin ? "Es administrador: para quitarlo o borrarlo, quítale antes el permiso de administrador."
        : u.datos_otras_apps ? `<b>Esta cuenta tiene ${u.datos_otras_apps} datos en otra app del proyecto (Olivas)</b>: borrarla los borraría también, así que solo se puede quitar del equipo de Partes.`
        : "<b>Quitar del equipo</b>: deja de poder entrar en Partes, pero su cuenta sigue existiendo (por si usa otra app del proyecto). <b>Borrar la cuenta</b>: la elimina del todo. En los dos casos sus partes, notas y fotos se conservan."}</p>`}
      <button class="btn texto ancho" data-cerrar>Cerrar</button>
    </div>`);
  const fin = async (msg) => { cerrarSheet(); toast(msg, "ok"); S.miembros = await api.miembros().catch(() => S.miembros); pintarUsuarios(); };
  $("#uNombre", s).onclick = async () => {
    const n = prompt("Nombre", u.nombre || ""); if (!n) return;
    await conCarga("Guardando…", () => api.adminUsuarios("editar", { id: u.id, nombre: n.trim() }));
    fin("Nombre cambiado");
  };
  $("#uPw", s).onclick = async () => {
    const pw = prompt("Contraseña nueva (mínimo 8 caracteres)"); if (!pw) return;
    if (pw.length < 8) return toast("Mínimo 8 caracteres", "error");
    await conCarga("Guardando…", () => api.adminUsuarios("password", { id: u.id, password: pw }));
    fin("Contraseña cambiada");
  };
  $("#uPrecios", s)?.addEventListener("click", async () => {
    await conCarga("Guardando…", () => api.editarMiembro(u.id, { ver_precios: u.ver_precios === false }));
    fin(u.ver_precios === false ? "Ahora ve los precios" : "Precios ocultos para este usuario");
  });
  $("#uLectura", s)?.addEventListener("click", async () => {
    await conCarga("Guardando…", () => api.editarMiembro(u.id, { solo_lectura: !u.solo_lectura }));
    fin(u.solo_lectura ? "Ya no es de solo lectura" : "Ahora es de solo lectura");
  });
  $("#uAdmin", s)?.addEventListener("click", async () => {
    await conCarga("Guardando…", () => api.adminUsuarios("editar", { id: u.id, es_admin: !u.es_admin }));
    fin("Permisos cambiados");
  });
  $("#uQuitar", s)?.addEventListener("click", async () => {
    if (!confirm(`¿Quitar a ${u.nombre || u.email} del equipo de Partes?\nYa no podrá entrar en Partes. Su cuenta sigue existiendo y sus partes se conservan.`)) return;
    try { await conCarga("Quitando…", () => api.adminUsuarios("quitar", { id: u.id })); } catch { return; }
    fin("Quitado del equipo de Partes");
  });
  $("#uBorrar", s)?.addEventListener("click", async () => {
    if (!confirm(`¿Borrar del todo la cuenta de ${u.nombre || u.email}?\nNo se puede deshacer. Sus partes, notas y fotos se conservan.`)) return;
    try { await conCarga("Borrando…", () => api.adminUsuarios("borrar", { id: u.id })); } catch { return; }
    fin("Cuenta borrada");
  });
}

// ------------------------------------------------------------------ Instalar como app
let avisoInstalar = null;
const yaInstalada = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone;
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault(); avisoInstalar = e;
  $("#btnInstalar")?.classList.remove("oculto");
});
window.addEventListener("appinstalled", () => { avisoInstalar = null; toast("App instalada", "ok"); $("#btnInstalar")?.classList.add("oculto"); });
async function instalarApp() {
  if (avisoInstalar) { avisoInstalar.prompt(); await avisoInstalar.userChoice; avisoInstalar = null; $("#btnInstalar")?.classList.add("oculto"); return; }
  abrirSheet(`<h2>Instalar la app</h2>
    <p><b>Android (Chrome):</b> menú ⋮ → <b>Añadir a pantalla de inicio</b> → Instalar.</p>
    <p><b>Windows (Chrome):</b> icono de instalar (📥) a la derecha de la barra de direcciones, o menú ⋮ → <b>Enviar, guardar y compartir → Instalar página como app</b>.</p>
    <p><b>iPhone (Safari):</b> botón Compartir → <b>Añadir a pantalla de inicio</b>.</p>
    <button class="btn texto ancho" data-cerrar>Cerrar</button>`);
}

// Los enlaces "intent://" (WhatsApp Business en Android) se abren en la misma ventana
document.addEventListener("click", (e) => {
  const a = e.target.closest("a[href^='intent:']");
  if (a) { e.preventDefault(); location.href = a.href; }
});

// Al volver a la app (otra pestaña, desbloquear el móvil…) se recargan los partes
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && $("#lista") && S.yo) cargarPartes();
});

// ------------------------------------------------------------------ Botón "Inicio" en todas las pantallas
function irAInicio() {
  if (typeof S.antesDeSalir === "function" && !S.antesDeSalir()) return;
  cerrarSheet();
  S.antesDeSalir = null;
  if (!location.hash || location.hash === "#/" || location.hash === "#") { vistaLista(); window.scrollTo(0, 0); }
  else location.hash = "/";
}
new MutationObserver(() => {
  const barra = $("#app > header.barra");
  if (!barra || barra.querySelector(".btn-inicio") || !$("#volver", barra)) return;
  const b = document.createElement("button");
  b.className = "icono btn-inicio"; b.setAttribute("aria-label", "Ir al inicio"); b.title = "Inicio";
  b.innerHTML = I.home;
  b.onclick = irAInicio;
  const ultimo = barra.lastElementChild;
  if (ultimo && ultimo.tagName === "SPAN" && !ultimo.textContent.trim()) ultimo.replaceWith(b);
  else barra.insertBefore(b, ultimo);
}).observe($("#app"), { childList: true });

// ------------------------------------------------------------------ Arranque
$("#inCamara").addEventListener("change", (e) => { procesarArchivo(e.target.files[0]); e.target.value = ""; });
$("#inArchivo").addEventListener("change", (e) => { procesarArchivo(e.target.files[0]); e.target.value = ""; });
(() => {
  const inp = document.createElement("input");
  inp.type = "file"; inp.id = "inLote"; inp.multiple = true; inp.hidden = true; inp.accept = "application/pdf,image/*";
  document.body.appendChild(inp);
  inp.addEventListener("change", (e) => { const f = [...e.target.files]; e.target.value = ""; if (f.length) iniciarLote(f); });
})();
api.onAuth(async (ses, evento) => {
  if (evento === "PASSWORD_RECOVERY") {
    const pw = prompt("Escribe tu nueva contraseña (mínimo 8 caracteres)");
    if (pw && pw.length >= 8) { await conCarga("Guardando…", () => api.cambiarPassword(pw)); toast("Contraseña cambiada", "ok"); }
    return;
  }
  if (!ses && S.yo) { S.yo = null; router(); }
});

if ("serviceWorker" in navigator && location.protocol === "https:") {
  const swc = navigator.serviceWorker;
  swc.register("sw.js").catch(() => {});
  // La app abre desde la copia guardada; si por detrás llega una versión nueva, se avisa para recargar.
  const avisoVersion = () => {
    if (document.getElementById("aviso-version")) return;
    const b = document.createElement("button");
    b.id = "aviso-version"; b.type = "button";
    b.textContent = "Actualización lista · toca para recargar";
    b.style.cssText = "position:fixed;left:50%;bottom:calc(16px + env(safe-area-inset-bottom));transform:translateX(-50%);z-index:99999;"
      + "background:#0017BF;color:#fff;border:0;border-radius:999px;padding:12px 20px;font:600 15px system-ui,sans-serif;box-shadow:0 6px 20px rgba(0,0,0,.25)";
    b.onclick = () => location.reload();
    document.body.appendChild(b);
  };
  swc.addEventListener("message", (ev) => { if (ev.data && ev.data.tipo === "actualizacion") avisoVersion(); });
  let habia = !!swc.controller;
  swc.addEventListener("controllerchange", () => { if (habia) avisoVersion(); habia = true; });
  // Al volver a la app después de un rato, mira si hay versión nueva.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") swc.getRegistration().then((r) => r && r.update()).catch(() => {});
  });
}
router();
