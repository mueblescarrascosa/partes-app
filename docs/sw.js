// Service worker: permite instalar la app y abrirla sin conexión (la última versión cargada).
const CACHE = "partes-v60";
const COMPARTIDO = "partes-compartido";
const BASE = ["./", "index.html", "styles.css", "js/app.js", "js/api.js", "js/util.js", "js/pdf.js", "js/boceto.js", "js/config.js",
"manifest.webmanifest", "icons/icon-192.png", "pin.js"];

self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(BASE)).then(() => self.skipWaiting())); });
// Solo se borran las cachés propias (partes-*): en la misma web (mueblescarrascosa.github.io) hay otras apps con las suyas
self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("partes-") && k !== CACHE && k !== COMPARTIDO).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Caché primero (abre al instante) y por detrás se trae la versión nueva; ver más abajo.
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  // Archivos compartidos desde otras apps (WhatsApp, Galería, Gmail...) con "Compartir > Partes"
  if (e.request.method === "POST" && url.pathname.endsWith("/compartir")) {
    e.respondWith((async () => {
      const diag = { hora: new Date().toISOString(), tipo: e.request.headers.get("content-type") || "", campos: [], error: "" };
      const c = await caches.open(COMPARTIDO);
      try {
        for (const k of await c.keys()) await c.delete(k);
        const fd = await e.request.formData();
        let i = 0;
        // Se aceptan archivos llegados con cualquier nombre de campo (no solo "archivos")
        for (const [campo, v] of fd.entries()) {
          const esArchivo = v && typeof v !== "string";
          diag.campos.push(esArchivo ? `${campo}: ${v.name || "?"} (${v.type || "sin tipo"}, ${v.size} bytes)` : `${campo}: texto (${String(v).slice(0, 60)})`);
          if (!esArchivo || !v.size) continue;
          await c.put(`compartido/${Date.now()}_${i}`, new Response(v, {
            headers: { "content-type": v.type || "application/octet-stream", "x-nombre": encodeURIComponent(v.name || `archivo_${i}`) },
          }));
          i++;
        }
      } catch (err) { diag.error = String(err && err.message || err); }
      try { await c.put("diagnostico", new Response(JSON.stringify(diag), { headers: { "content-type": "application/json" } })); } catch (_) { /* nada */ }
      return Response.redirect(new URL("./#/compartido", self.registration.scope).href, 303);
    })());
    return;
  }
  const cdn = url.hostname === "cdn.jsdelivr.net";
  if (e.request.method !== "GET" || (url.origin !== location.origin && !cdn)) return;
  // Caché primero: la app abre al instante aunque la cobertura vaya mal (en la tablet del taller tardaba
  // varios segundos preguntando archivo por archivo). Por detrás se pregunta igualmente al servidor: si algo
  // ha cambiado se guarda la versión nueva y se avisa a la app («Actualización lista»), que la carga al recargar.
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const nav = e.request.mode === "navigate";
    const guardada = await c.match(e.request, { ignoreSearch: nav });
    const red = fetch(cdn ? e.request : e.request.url, cdn ? undefined : { cache: "no-cache", credentials: "same-origin" }).then(async (r) => {
      if (r.ok) {
        await c.put(e.request, r.clone());
        if (guardada && distinta(guardada, r)) await avisarVersion();
      }
      return r;
    });
    if (guardada) { e.waitUntil(red.catch(() => {})); return guardada; }
    return red.catch(() => caches.match(e.request, { ignoreSearch: true }));
  }));
});

// ¿El archivo del servidor es otro que el guardado? (GitHub Pages manda ETag y Last-Modified)
function distinta(vieja, nueva) {
  const a = vieja.headers.get("etag"), b = nueva.headers.get("etag");
  if (a && b) return a !== b;
  const c = vieja.headers.get("last-modified"), d = nueva.headers.get("last-modified");
  return !!(c && d && c !== d);
}

async function avisarVersion() {
  for (const cl of await self.clients.matchAll({ type: "window" })) cl.postMessage({ tipo: "actualizacion" });
}
