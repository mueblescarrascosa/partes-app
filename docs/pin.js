/* pin.js · Acceso con PIN para las apps de Muebles Carrascosa (partes, facturas, libreta, olivas, lotería, armario).

   Cómo funciona:
   - En cada móvil o tablet se entra UNA vez con correo y contraseña (lo de siempre). Al entrar, la app ofrece
     crear un PIN de 4 cifras. A partir de ahí, al abrir la app (o al volver a ella tras unos minutos) solo pide el PIN.
   - El PIN es el mismo en todas las apps de la web (mueblescarrascosa.github.io) en ese aparato.
   - Se guarda solo en el aparato y como huella (PBKDF2-SHA256 con sal), nunca en claro ni en la nube.
   - Tras 5 PIN mal puestos, o con «He olvidado el PIN», hay que poner la contraseña de la cuenta; con ella se
     desbloquea y se puede crear un PIN nuevo. No se cierra la sesión ni se borra nada del aparato.
   - Es un cerrojo de pantalla. Los datos de la nube los siguen protegiendo la contraseña y las reglas de Supabase.

   Uso (script clásico, se carga al principio del <body>; el mismo archivo en cada repo):
     <script src="pin.js" data-app="partes" data-nombre="Partes" data-sesion="partes-app-auth"
             data-supa="https://xxxx.supabase.co" data-anon="sb_publishable_..."></script>
   data-sesion: clave de localStorage donde la app guarda su sesión (si existe, hay sesión).
   Una app sin sesión en localStorage (armario) llama a PinApp.config({ haySesion, verificar, correo }).
   PinApp.cambiar() abre «crear / cambiar PIN» y PinApp.quitar() lo borra (para los menús de ajustes). */
(function () {
  'use strict';
  if (window.PinApp) return;
  const yo = document.currentScript || {};
  const d = yo.dataset || {};
  const APP = d.app || 'app', NOMBRE = d.nombre || 'la app';
  const CLAVE = 'mc-pin-v1', CLAVE_NO = 'mc-pin-no', CLAVE_OK = 'mc-pin-ok-' + APP;
  const FALLOS_MAX = 5, ITER = 150000, MINUTOS = Number(d.minutos) || 5, REPREGUNTAR_DIAS = 7;
  // data-sesion: una o varias claves de localStorage separadas por «|» (basta con que haya una)
  const CLAVES_SES = (d.sesion || '').split('|').map(x => x.trim()).filter(Boolean);
  const cfg = {
    haySesion: CLAVES_SES.length ? () => { try { return CLAVES_SES.some(k => !!localStorage.getItem(k)); } catch (e) { return false; } } : null,
    verificar: null,
    correo: () => { try { const s = JSON.parse(localStorage.getItem(CLAVES_SES[0]) || 'null'); return (s && (s.user && s.user.email || s.correo || s.email)) || ''; } catch (e) { return ''; } }
  };

  const ls = {
    get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* sin hueco */ } }
  };
  const ss = {
    get(k) { try { return Number(sessionStorage.getItem(k)) || 0; } catch (e) { return 0; } },
    set(k, v) { try { v ? sessionStorage.setItem(k, String(v)) : sessionStorage.removeItem(k); } catch (e) { /* nada */ } }
  };
  const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  async function huella(pin, sal, iter) {
    const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
    const salb = new Uint8Array(sal.match(/../g).map(h => parseInt(h, 16)));
    return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: salb, iterations: iter }, k, 256));
  }
  const iguales = (a, b) => { if (a.length !== b.length) return false; let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
  const pinGuardado = () => { const p = ls.get(CLAVE); return p && p.h && p.s ? p : null; };
  async function sesionAbierta() { try { return cfg.haySesion ? !!(await cfg.haySesion()) : false; } catch (e) { return false; } }

  // Comprobar la contraseña de la cuenta contra Supabase (sin tocar la sesión de la app)
  // Si la cuenta tiene el código en el móvil (2FA), devuelve lo necesario para pedirlo; si no, true.
  const BASE = (d.supa || '').replace(/\/+$/, '');
  async function verificarSupabase(correo, clave) {
    if (!d.supa || !d.anon) throw new Error('Esta app no sabe comprobar la contraseña.');
    let r;
    try {
      r = await fetch(BASE + '/auth/v1/token?grant_type=password', {
        method: 'POST', headers: { apikey: d.anon, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: correo, password: clave })
      });
    } catch (e) { throw new Error('Sin conexión. Para comprobar la contraseña hace falta internet.'); }
    if (r.status === 429) throw new Error('Demasiados intentos. Espera unos minutos.');
    if (!r.ok) throw new Error('Correo o contraseña incorrectos.');
    const j = await r.json().catch(() => ({}));
    const f = ((j.user && j.user.factors) || []).find(x => x.status === 'verified' && x.factor_type === 'totp');
    return f ? { token: j.access_token, factor: f.id } : true;
  }
  async function verificarCodigo(p, codigo) {
    const h = { apikey: d.anon, 'Content-Type': 'application/json', Authorization: 'Bearer ' + p.token };
    try {
      const c = await fetch(BASE + '/auth/v1/factors/' + p.factor + '/challenge', { method: 'POST', headers: h, body: '{}' });
      const cj = await c.json().catch(() => ({}));
      if (!c.ok || !cj.id) throw new Error('No se ha podido pedir el código. Inténtalo otra vez.');
      const v = await fetch(BASE + '/auth/v1/factors/' + p.factor + '/verify', { method: 'POST', headers: h, body: JSON.stringify({ challenge_id: cj.id, code: codigo }) });
      if (!v.ok) throw new Error('Código incorrecto o caducado. Espera al siguiente y prueba otra vez.');
    } catch (e) { if (e instanceof TypeError) throw new Error('Sin conexión.'); throw e; }
    return true;
  }

  /* ---------- pantalla ---------- */
  const CSS = `
html.mc-pin-on body>*:not(#mc-pin){visibility:hidden!important}
#mc-pin{position:fixed;inset:0;z-index:2147483646;display:flex;align-items:center;justify-content:center;background:#16232f;color:#fff;
  font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;padding:20px;padding-top:max(20px,env(safe-area-inset-top));visibility:visible!important;overflow:auto}
#mc-pin *{box-sizing:border-box}
#mc-pin .c{width:100%;max-width:340px;display:flex;flex-direction:column;align-items:center;gap:16px;text-align:center}
#mc-pin .ic{font-size:40px;line-height:1}
#mc-pin h2{margin:0;font-size:20px;font-weight:700}
#mc-pin p{margin:0;color:#b8c7d4;font-size:15px}
#mc-pin .pt{display:flex;gap:16px;margin:6px 0}
#mc-pin .pt i{width:16px;height:16px;border-radius:50%;border:2px solid #5d7a92;display:block}
#mc-pin .pt i.on{background:#3fb37f;border-color:#3fb37f}
#mc-pin .pt.mal i{background:#e5484d;border-color:#e5484d}
#mc-pin .tc{display:grid;grid-template-columns:repeat(3,76px);gap:12px}
#mc-pin .tc button{height:64px;border-radius:14px;border:1px solid #2e4558;background:#21354a;color:#fff;font:600 26px/1 system-ui,sans-serif;cursor:pointer;touch-action:manipulation}
#mc-pin .tc button:active{background:#3fb37f}
#mc-pin .tc .bx{font-size:18px;color:#b8c7d4}
#mc-pin .er{min-height:20px;color:#ff8a8d;font-size:14px}
#mc-pin .ln{background:none;border:0;color:#9cc3e6;font:inherit;font-size:15px;text-decoration:underline;cursor:pointer;padding:8px}
#mc-pin input{width:100%;padding:13px;border-radius:12px;border:1px solid #3a5470;background:#0f1a24;color:#fff;font:inherit}
#mc-pin .bt{width:100%;padding:14px;border-radius:12px;border:0;background:#3fb37f;color:#fff;font:700 16px/1 system-ui,sans-serif;cursor:pointer}
#mc-pin .bt.sec{background:#2e4558}
#mc-pin form{width:100%;display:flex;flex-direction:column;gap:10px}`;
  function ponerCss() {
    if (document.getElementById('mc-pin-css')) return;
    const s = document.createElement('style'); s.id = 'mc-pin-css'; s.textContent = CSS;
    (document.head || document.documentElement).appendChild(s);
  }
  let capa = null, modo = null;
  function capaLista() {
    ponerCss();
    if (!capa) { capa = document.createElement('div'); capa.id = 'mc-pin'; capa.setAttribute('role', 'dialog'); capa.setAttribute('aria-modal', 'true'); }
    if (!capa.isConnected) (document.body || document.documentElement).appendChild(capa);
    document.documentElement.classList.add('mc-pin-on');
    return capa;
  }
  function cerrarCapa() { modo = null; if (capa) capa.remove(); document.documentElement.classList.remove('mc-pin-on'); }
  const esc = t => String(t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Teclado numérico. alCompletar(pin) devuelve una promesa con true (vale) o un texto de error.
  function teclado({ icono, titulo, texto, abajo }, alCompletar) {
    const c = capaLista();
    c.innerHTML = `<div class="c"><div class="ic">${icono}</div><h2>${esc(titulo)}</h2>${texto ? `<p>${esc(texto)}</p>` : ''}
      <div class="pt">${'<i></i>'.repeat(4)}</div><div class="er" aria-live="polite"></div>
      <div class="tc">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-n="${n}">${n}</button>`).join('')}
      <span></span><button type="button" data-n="0">0</button><button type="button" class="bx" data-b aria-label="Borrar">⌫</button></div>
      <div class="ab"></div></div>`;
    const pts = c.querySelectorAll('.pt i'), er = c.querySelector('.er'), pt = c.querySelector('.pt');
    let v = '', ocupado = false;
    const pinta = () => pts.forEach((p, i) => p.classList.toggle('on', i < v.length));
    async function tecla(n) {
      if (ocupado) return;
      if (n === 'b') { v = v.slice(0, -1); er.textContent = ''; pt.classList.remove('mal'); pinta(); return; }
      if (v.length >= 4) return;
      v += n; pinta();
      if (v.length < 4) return;
      ocupado = true;
      const r = await alCompletar(v);
      if (r !== true && capa && capa.isConnected) {
        pt.classList.add('mal'); er.textContent = r || '';
        setTimeout(() => { v = ''; pt.classList.remove('mal'); pinta(); ocupado = false; }, 500);
      } else ocupado = false;
    }
    c.querySelector('.tc').onclick = e => { const b = e.target.closest('button'); if (b) tecla(b.dataset.b !== undefined ? 'b' : b.dataset.n); };
    c.onkeydown = null;
    modo = { tecla };
    if (abajo) abajo(c.querySelector('.ab'));
    return { er };
  }
  document.addEventListener('keydown', e => {
    if (!modo || !modo.tecla || !capa || !capa.isConnected || e.target.tagName === 'INPUT') return;
    if (/^[0-9]$/.test(e.key)) { e.preventDefault(); modo.tecla(e.key); }
    else if (e.key === 'Backspace') { e.preventDefault(); modo.tecla('b'); }
  }, true);

  /* ---------- desbloquear ---------- */
  let bloqueada = false;
  function bloquear() {
    const p = pinGuardado(); if (!p) { if (!(capa && capa.isConnected)) cerrarCapa(); return; }
    bloqueada = true;
    if ((p.f || 0) >= FALLOS_MAX) { pedirClave('Has puesto mal el PIN demasiadas veces. Entra con la contraseña de tu cuenta.'); return; }
    teclado({ icono: '🔒', titulo: NOMBRE, texto: 'Pon tu PIN', abajo: ab => {
      ab.innerHTML = '<button type="button" class="ln">He olvidado el PIN</button>';
      ab.firstChild.onclick = () => pedirClave('Pon la contraseña de tu cuenta para entrar y crear un PIN nuevo.');
    } }, async pin => {
      const q = pinGuardado(); if (!q) { desbloqueada(); return true; }
      if (iguales(await huella(pin, q.s, q.i || ITER), q.h)) { q.f = 0; ls.set(CLAVE, q); desbloqueada(); return true; }
      q.f = (q.f || 0) + 1; ls.set(CLAVE, q);
      if (q.f >= FALLOS_MAX) { setTimeout(() => pedirClave('Has puesto mal el PIN demasiadas veces. Entra con la contraseña de tu cuenta.'), 600); return 'PIN incorrecto'; }
      const quedan = FALLOS_MAX - q.f;
      return `PIN incorrecto. ${quedan === 1 ? 'Queda 1 intento' : 'Quedan ' + quedan + ' intentos'}`;
    });
  }
  function desbloqueada() { bloqueada = false; ss.set(CLAVE_OK, Date.now()); cerrarCapa(); }

  function pedirClave(texto) {
    const c = capaLista(); modo = null; bloqueada = true;
    const correo = (cfg.correo && cfg.correo()) || (pinGuardado() || {}).c || '';
    const conCorreo = !cfg.verificar;
    c.innerHTML = `<div class="c"><div class="ic">🔑</div><h2>${esc(NOMBRE)}</h2><p>${esc(texto)}</p>
      <form novalidate>${conCorreo ? `<input type="email" name="u" autocomplete="username" placeholder="Correo" value="${esc(correo)}">` : `<input type="text" name="u" autocomplete="username" value="${esc(correo)}" hidden>`}
      <input type="password" name="p" autocomplete="current-password" placeholder="Contraseña" required>
      <input type="text" name="k" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="Código de 6 cifras de tu app de autenticación" hidden>
      <div class="er" aria-live="polite"></div><button class="bt" type="submit">Entrar</button></form>
      ${(pinGuardado() || {}).f >= FALLOS_MAX ? '' : '<button type="button" class="ln" data-v>Volver al PIN</button>'}</div>`;
    const f = c.querySelector('form'), er = c.querySelector('.er');
    const v = c.querySelector('[data-v]'); if (v) v.onclick = bloquear;
    setTimeout(() => { const i = f.querySelector(conCorreo && !correo ? '[name=u]' : '[name=p]'); if (i) i.focus(); }, 50);
    let falta2fa = null;   // tras la contraseña, si la cuenta tiene el código en el móvil
    f.onsubmit = async e => {
      e.preventDefault(); er.textContent = 'Comprobando…';
      const u = f.u.value.trim(), p = f.p.value;
      if (!p || (conCorreo && !u)) { er.textContent = 'Escribe ' + (conCorreo ? 'el correo y ' : '') + 'la contraseña.'; return; }
      try {
        if (falta2fa) await verificarCodigo(falta2fa, f.k.value.replace(/\D/g, ''));
        else if (cfg.verificar) { if (!(await cfg.verificar(p))) throw new Error('Esa no es la contraseña.'); }
        else {
          const r = await verificarSupabase(u, p);
          if (r !== true) { falta2fa = r; f.k.hidden = false; f.p.readOnly = true; f.k.focus(); er.textContent = 'Ahora el código de 6 cifras de tu app de autenticación.'; return; }
        }
      } catch (x) { er.textContent = (x && x.message) || String(x); return; }
      ls.set(CLAVE, null);             // el PIN viejo deja de valer
      desbloqueada();
      crearPin({ texto: 'Contraseña correcta. Crea un PIN nuevo de 4 cifras.', correo: u, sinSaltar: false });
    };
  }

  /* ---------- crear / cambiar ---------- */
  function crearPin({ texto, correo, sinSaltar } = {}) {
    let primero = '';
    const paso1 = () => teclado({ icono: '🔐', titulo: 'Crea tu PIN', texto: texto || 'Con él abrirás ' + NOMBRE + ' (y las demás apps de Muebles Carrascosa) en este aparato sin poner la contraseña.',
      abajo: sinSaltar ? null : ab => { ab.innerHTML = '<button type="button" class="ln">Ahora no</button>'; ab.firstChild.onclick = () => { ls.set(CLAVE_NO, Date.now()); cerrarCapa(); }; }
    }, async pin => {
      if (/^(\d)\1{3}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)) return 'Demasiado fácil (1111, 1234…). Pon otro.';
      primero = pin; setTimeout(paso2, 150); return true;
    });
    const paso2 = () => teclado({ icono: '🔐', titulo: 'Repite el PIN', texto: 'Para comprobar que es el que quieres.', abajo: ab => {
      ab.innerHTML = '<button type="button" class="ln">Empezar otra vez</button>'; ab.firstChild.onclick = paso1;
    } }, async pin => {
      if (pin !== primero) { setTimeout(() => { paso1(); const e = capa && capa.querySelector('.er'); if (e) e.textContent = 'No coinciden. Vuelve a empezar.'; }, 550); return 'No coinciden'; }
      const s = hex(crypto.getRandomValues(new Uint8Array(16)));
      ls.set(CLAVE, { h: await huella(pin, s, ITER), s, i: ITER, f: 0, c: correo || (cfg.correo && cfg.correo()) || '', t: Date.now() });
      ls.set(CLAVE_NO, null);
      ss.set(CLAVE_OK, Date.now());
      const c = capaLista();
      c.innerHTML = '<div class="c"><div class="ic">✅</div><h2>PIN guardado</h2><p>La próxima vez que abras la app te pedirá solo el PIN.</p><button class="bt" type="button">Seguir</button></div>';
      c.querySelector('button').onclick = cerrarCapa;
      return true;
    });
    paso1();
  }

  /* ---------- vigilancia ---------- */
  let habiaSesion = null;
  async function revisar() {
    const ses = await sesionAbierta(), p = pinGuardado();
    if (!ses) { habiaSesion = false; if (bloqueada || (capa && capa.isConnected)) { bloqueada = false; cerrarCapa(); } return; }
    if (capa && capa.isConnected && modo === null && bloqueada) return;   // pidiendo la contraseña
    if (p) {
      const ok = ss.get(CLAVE_OK);
      // Recién entrado con la contraseña: ya está desbloqueada. Al abrir la app con sesión de antes: PIN.
      if (habiaSesion === false) ss.set(CLAVE_OK, Date.now());
      else if (habiaSesion === null && !bloqueada && (!ok || Date.now() - ok > MINUTOS * 60e3)) bloquear();
    } else if (habiaSesion === false || habiaSesion === null) {
      const no = ls.get(CLAVE_NO);
      if (!(capa && capa.isConnected) && (!no || Date.now() - no > REPREGUNTAR_DIAS * 864e5)) setTimeout(() => crearPin(), habiaSesion === false ? 600 : 0);
    }
    habiaSesion = true;
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { if (!bloqueada && ss.get(CLAVE_OK)) ss.set(CLAVE_OK, Date.now()); return; }
    const p = pinGuardado(), ok = ss.get(CLAVE_OK);
    if (p && !bloqueada && (!ok || Date.now() - ok > MINUTOS * 60e3)) sesionAbierta().then(s => { if (s) bloquear(); });
  });
  // Mientras se usa la app, «último uso» = ahora (así no se bloquea en mitad del trabajo)
  ['pointerdown', 'keydown'].forEach(t => document.addEventListener(t, () => { if (!bloqueada && ss.get(CLAVE_OK)) ss.set(CLAVE_OK, Date.now()); }, { passive: true, capture: true }));

  // El PIN que Facturas guardaba antes (en claro, 'mc_pin_v1') pasa al formato nuevo y se borra el viejo
  const VIEJO = (() => { try { const v = localStorage.getItem('mc_pin_v1'); return /^\d{4}$/.test(v || '') ? v : null; } catch (e) { return null; } })();
  const migrado = (async () => {
    if (!VIEJO) return;
    try {
      if (!pinGuardado()) { const s = hex(crypto.getRandomValues(new Uint8Array(16))); ls.set(CLAVE, { h: await huella(VIEJO, s, ITER), s, i: ITER, f: 0, c: '', t: Date.now() }); }
      localStorage.removeItem('mc_pin_v1');
    } catch (e) { /* se queda como estaba */ }
  })();

  // Tapar la app al momento si va a hacer falta el PIN (antes de que se vea nada)
  (function tapar() {
    const p = pinGuardado() || VIEJO, ok = ss.get(CLAVE_OK);
    if (p && (!ok || Date.now() - ok > MINUTOS * 60e3)) { let s = false; try { s = cfg.haySesion ? !!cfg.haySesion() : !!d.tapar; } catch (e) { /* nada */ } if (s === true) { ponerCss(); document.documentElement.classList.add('mc-pin-on'); } }
  })();
  let arrancado = false;
  async function arrancar() {
    if (arrancado) return; arrancado = true;
    await migrado;
    if (document.documentElement.classList.contains('mc-pin-on')) bloquear();
    revisar(); setInterval(revisar, 2000);
  }

  window.PinApp = {
    config(o) { Object.assign(cfg, o || {}); if (o && o.haySesion && !arrancado) setTimeout(arrancar, 0); },
    cambiar() { const p = pinGuardado(); if (p) { teclado({ icono: '🔒', titulo: 'Cambiar PIN', texto: 'Pon el PIN de ahora', abajo: ab => { ab.innerHTML = '<button type="button" class="ln">Cancelar</button>'; ab.firstChild.onclick = cerrarCapa; } }, async pin => { if (iguales(await huella(pin, p.s, p.i || ITER), p.h)) { setTimeout(() => crearPin({ texto: 'Ahora el PIN nuevo.' }), 150); return true; } return 'PIN incorrecto'; }); } else crearPin({ sinSaltar: false }); },
    quitar() { ls.set(CLAVE, null); ls.set(CLAVE_NO, Date.now()); },
    tienePin: () => !!pinGuardado(),
    bloquear
  };
  if (cfg.haySesion) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', arrancar); else arrancar(); }
})();
