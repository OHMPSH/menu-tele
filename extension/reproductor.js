// El video en marcha: pausa, 10 segundos, controles y sus menús, igual en todos los servicios.
// Nunca adelanta escribiendo la posición del video (saltaría anuncios): usa los botones y teclas del propio reproductor.
const PAUSA = /\b(play|pause|pausar?|reproducir|reanudar)\b/i;
const AJENOS = /control-flag|control-nav-back|informar|\breport|denunciar|un problema|compartir|share|copiar|copy|correo|e-?mail|volum|silenci|\bmute|transmitir|\bcast|airplay|chromecast|flotante|picture|miniplayer|mini ?reproductor|\bpip\b|modo cine|theater/i;
const AVANCE = /progres|seek|buscar posici|scrub|línea de tiempo|timeline|avance|control deslizante/i;
const ADELANTAR = /adelant|avanz|forward|\+ ?10/i, RETROCEDER = /retroced|rewind|atr[áa]s|back|replay|- ?10/i;
const ELIGE = '[role=menuitemradio],[role=menuitemcheckbox],[role=option],[role=radio],[aria-checked],[aria-selected],input[type=radio]';
let menuVideo = []; // niveles abiertos: { boton, previos, contenedor }

// El reproductor que queda chico dentro de la página, como el de Crunchyroll, llena la pantalla
function llenar() {
  if (!SITIO.llenar) return;
  const e = SITIO.video.test(location.pathname) && document.querySelector(SITIO.llenar), antes = document.querySelector('[data-tele-llena]');
  if (e === antes || !e && !antes) return;
  antes?.removeAttribute('data-tele-llena');
  e?.setAttribute('data-tele-llena', '');
  dispatchEvent(new Event('resize')); // para que acomode su barra de avance
}

function reproductor() {
  const video = videoALaVista();
  if (!video) return null;
  if (document.fullscreenElement) return document.fullscreenElement;
  const v = video.getBoundingClientRect();
  let zona = video;
  for (let p = padre(video); p && p !== document.body; p = padre(p)) {
    const r = p.getBoundingClientRect();
    if (r.height < 2 || r.width < 2) { zona = p; continue; } // envolturas sin tamaño propio
    if (r.height > v.height * 1.4 || r.width > v.width * 1.9) break; // un video vertical o cuadrado deja franjas a los lados
    zona = p;
    if (p.matches?.(EMERGENTE + ',[data-tele-llena]')) break; // lo de atrás es la página, no el reproductor
  }
  return zona;
}
const enVideo = () => !actual && !!videoALaVista();

// Los reproductores muestran sus controles cuando se mueve el puntero sobre ellos
function despertar(zona) {
  const r = zona.getBoundingClientRect();
  const video = videoALaVista() || zona;
  const datos = { bubbles: true, composed: true, clientX: r.left + r.width / 2 + Math.random() * 9, clientY: r.top + r.height * 0.6, view: window };
  const mover = (e, bubbles) => {
    e.dispatchEvent(new PointerEvent('pointermove', { ...datos, bubbles, pointerType: 'mouse' }));
    e.dispatchEvent(new MouseEvent('mousemove', { ...datos, bubbles }));
  };
  mover(video, true);
  // Algunos, como Apple TV, solo hacen caso si el movimiento es sobre lo que está encima del video
  const arriba = masArriba(datos.clientX, datos.clientY);
  if (arriba && arriba !== video && contiene(zona, arriba)) mover(arriba, true);
  for (let p = padre(video); p && contiene(zona, p); p = padre(p)) mover(p, false);
}

function botonSaltar(zona) {
  for (const raiz of raices(zona)) {
    for (const e of raiz.querySelectorAll('button,[role=button],a[href]')) {
      const visto = e.innerText?.trim().slice(0, 60) || '', texto = `${e.getAttribute('aria-label') || ''} ${visto}`;
      if (!(SALTAR.test(texto) && !NO_ES_SALTAR.test(texto)) && !SEGUIR.test(visto) && !/skip-ad|ad-skip/.test(e.className)) continue;
      const r = caja(e);
      if (r.width > 20 && r.height > 12 && r.bottom > 0 && r.top < innerHeight &&
        e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !e.disabled && e.getAttribute('aria-disabled') !== 'true') return e;
    }
  }
  return null;
}

const rotulo = e => `${nombreDe(e)} ${e.title || ''} ${e.dataset.uia || ''} ${e.dataset.testid || ''} ${e.className?.baseVal ?? e.className}`;
const visible = e => { const r = caja(e); return r.width > 8 && r.height > 4 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight && e.checkVisibility({ visibilityProperty: true, opacityProperty: true }); };

// Todo lo que se puede oprimir y está a la vista, también dentro de componentes
function pulsables(nodo) {
  const lista = [];
  for (const raiz of raices(nodo)) for (const e of raiz.querySelectorAll(PULSABLE + ',label')) {
    if (e.disabled || e.getAttribute('aria-disabled') === 'true' || e.localName === 'label' && !e.querySelector('input') || !visible(e)) continue;
    lista.push(e);
  }
  // Lo que junta a varios es un contenedor, no un botón
  for (let i = lista.length - 1; i >= 0; i--) if (lista.filter(o => o !== lista[i] && contiene(lista[i], o)).length > 1) lista.splice(i, 1);
  // De dos encimados, como un renglón con su botón, queda el de afuera
  return lista.filter(e => !lista.some(o => o !== e && contiene(o, e) && caja(o).height < caja(e).height * 2 && caja(o).width < innerWidth * 0.6));
}
const conCaja = lista => lista.map(e => ({ e, r: caja(e), barra: null }));
const esDeslizador = e => e.getAttribute('role') === 'slider' || e.type === 'range';

function botonesDeVideo(zona) {
  const lista = pulsables(zona).filter(e => !AJENOS.test(rotulo(e)) && !anuncio(e) &&
    !(seAsciende(zona, '[data-tele-llena]') && /fullscreen|pantalla completa/i.test(rotulo(e))) && !(esDeslizador(e) && !AVANCE.test(rotulo(e))) &&
    (nombreDe(e) || e.dataset.uia || e.dataset.testid || esDeslizador(e)) && caja(e).height < innerHeight * 0.4 && !contiene(e, videoALaVista()) &&
    !/^\d+ (hora|minuto|segundo|hour|minute|second)/i.test(nombreDe(e)) && // el tiempo del video
    !(e.localName === 'a' && DESTINO_NUNCA.test(e.href)));
  const deslizador = lista.find(esDeslizador);
  return conCaja(lista.filter(e => !esDeslizador(e) || e === deslizador));
}

const opciones = nivel => pulsables(nivel.contenedor).filter(e => !nivel.previos.has(e) && caja(e).width < innerWidth * 0.7 && !AJENOS.test(nombreDe(e)));
const menuVisible = () => { while (menuVideo.length && !opciones(menuVideo.at(-1)).length) menuVideo.pop(); return menuVideo.at(-1); };

function comun(lista) {
  let p = padre(lista[0]);
  while (p && !lista.every(e => contiene(p, e))) p = padre(p);
  return p || document.body;
}

// Una lista del sistema (<select>), como el audio de Apple TV, no se puede abrir desde aquí ni cerrar con Return:
// se muestra una igual, que solo cambia el valor cuando se oprime OK
let lista = null;
function quitarLista() { lista?.remove(); lista = null; }
function abrirLista(select) {
  quitarLista();
  const r = caja(select), zona = reproductor() || document.body;
  lista = document.createElement('div');
  lista.setAttribute('role', 'menu');
  const estilo = (e, datos) => { for (const [k, v] of Object.entries(datos)) e.style.setProperty(k, v, 'important'); };
  estilo(lista, { position: 'fixed', 'z-index': '2147483000', right: `${Math.max(16, innerWidth - r.right)}px`, bottom: `${Math.max(16, innerHeight - r.top + 8)}px`, 'max-height': '60vh',
    'overflow-y': 'auto', 'min-width': '190px', padding: '6px', background: 'rgba(38,38,42,.97)', 'border-radius': '10px', 'box-sizing': 'border-box' });
  for (const o of select.options) {
    if (o.disabled || o.hidden) continue;
    const b = document.createElement('button');
    b.setAttribute('role', 'menuitemradio');
    b.setAttribute('aria-checked', o.selected);
    b.textContent = `${o.selected ? '✓' : '\u2003'} ${o.label}`;
    b.setAttribute('aria-label', o.label);
    estilo(b, { display: 'block', width: '100%', padding: '8px 12px', border: '0', background: 'transparent', color: '#f5f5f7', font: '500 14px system-ui,sans-serif', 'text-align': 'left', 'border-radius': '6px' });
    b.onclick = () => {
      if (!o.selected) { select.value = o.value; for (const t of ['input', 'change']) select.dispatchEvent(new Event(t, { bubbles: true, composed: true })); }
      quitarLista();
    };
    lista.append(b);
  }
  for (const t of ['click', 'pointerdown', 'mousedown', 'pointerup', 'mouseup']) lista.addEventListener(t, e => e.stopPropagation());
  zona.append(lista);
}

// Oprime algo y dice qué apareció: así se reconoce un menú sin depender del sitio
async function oprimir(e) {
  const previos = new Set(pulsables(document));
  if (e.localName === 'select') {
    abrirLista(e);
    await pausa(50);
    return { previos, nuevos: lista ? [...lista.children] : [] };
  }
  e.click();
  await pausa(350);
  let nuevos = pulsables(document).filter(n => !previos.has(n));
  if (!nuevos.length && e.isConnected && e.getAttribute('aria-haspopup') && e.getAttribute('aria-expanded') === 'false') {
    for (const t of ['pointerdown', 'pointerup']) e.dispatchEvent(new PointerEvent(t, { bubbles: true, composed: true, pointerType: 'mouse', button: 0 }));
    await pausa(350);
    nuevos = pulsables(document).filter(n => !previos.has(n));
  }
  return { previos, nuevos };
}

function entrar(nivel) {
  const lista = opciones(nivel);
  // La activa puede estar más abajo, sin verse todavía
  const activa = [...raices(nivel.contenedor)].flatMap(r => [...r.querySelectorAll('[aria-checked=true],[aria-selected=true],[aria-current=true],input:checked,[data-uia^=selected]')])
    .find(e => !nivel.previos.has(e) && caja(e).height > 4 && !e.matches('[role=menuitemcheckbox],[role=switch]'));
  const marcada = activa && (lista.find(e => contiene(e, activa)) || activa);
  elegir(marcada || lista.find(e => caja(e).height > 20 && !/^\W*(atr[áa]s|back|volver|cerrar|close)/i.test(nombreDe(e))) || lista[0]);
}

async function activar(e) {
  const nivel = menuVisible(), opcion = nivel && e.matches(ELIGE);
  if (!nivel) await cerrarMenus();
  const nombre = nombreDe(e), { previos, nuevos } = await oprimir(e);
  if (opcion) return terminarMenu();
  // Aparecieron varias cosas juntas: es un menú. Un botón que solo cambió (pausa por reproducir) no lo es
  const donde = e.isConnected ? caja(e) : lugar;
  const menu = nuevos.filter(n => { const r = caja(n); return !(Math.abs(r.left - donde.left) < 6 && Math.abs(r.top - donde.top) < 6) && !botonSaltarEs(n); });
  if (menu.length && (nivel || menu.length > 1 || e.getAttribute('aria-haspopup') || e.getAttribute('aria-expanded') === 'true')) {
    menuVideo.push({ boton: e, nombre, previos, contenedor: comun(menu) });
    return entrar(menuVideo.at(-1));
  }
  if (nivel) return terminarMenu();
  if (!actual?.isConnected) perder();
}
const botonSaltarEs = e => SALTAR.test(nombreDe(e)) || SEGUIR.test(nombreDe(e));

// Se eligió algo: se cierra todo y el recuadro queda en el botón que abrió el menú
async function terminarMenu() {
  const boton = menuVideo[0]?.boton;
  await cerrarMenus();
  if (boton?.isConnected && visible(boton)) elegir(boton, false); else esconder();
}

// Cierra con los medios del reproductor: su propio botón, Escape o un toque afuera
async function cerrarMenus() {
  quitarLista();
  const base = menuVideo[0], zona = reproductor();
  if (base) {
    const sigue = () => opciones(base).length || menuVideo.slice(1).some(n => opciones(n).length);
    const intentos = [
      () => base.boton.isConnected && base.boton.click(),
      // En un reproductor encimado, como el de Apple TV, Escape cerraría el video
      () => !zona?.matches(EMERGENTE) && (opciones(base)[0] || base.contenedor).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, composed: true })),
      () => { for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) document.body.dispatchEvent(new (t[0] === 'p' ? PointerEvent : MouseEvent)(t, { bubbles: true, composed: true })); },
    ];
    for (const intento of intentos) {
      if (!sigue()) break;
      if (intento() === false) continue;
      for (let i = 0; i < 8 && sigue(); i++) await pausa(100); // algunos se cierran con una animación
    }
    menuVideo = [];
  }
  if (!zona) return;
  // Los que se quedaron abiertos de antes, como el de compartir
  for (const raiz of raices(zona)) for (const b of raiz.querySelectorAll('button[aria-expanded=true][aria-haspopup],[role=button][aria-expanded=true][aria-haspopup]')) if (visible(b)) b.click();
}

// Vuelve al menú anterior; en el primero, false
async function menuAnterior() {
  if (menuVideo.length < 2) return false;
  const nivel = menuVideo.pop(), antes = menuVideo.at(-1);
  quitarLista();
  if (!opciones(antes).includes(nivel.boton)) {
    // Puede haber quedado fuera de la vista al bajar por la lista
    const atras = [...raices(nivel.contenedor)].flatMap(r => [...r.querySelectorAll(PULSABLE)]).find(e => caja(e).height > 4 && ( /^\W*(atr[áa]s|back|volver|regresar|anterior)/i.test(nombreDe(e)) || /back-button/.test(e.className)));
    if (atras) atras.click();
    await pausa(350);
  }
  if (!opciones(antes).length && !pulsables(antes.contenedor).length) { await terminarMenu(); return true; }
  const igual = nivel.boton.isConnected && visible(nivel.boton) ? nivel.boton : opciones(antes).find(e => nombreDe(e) === nivel.nombre); // muchos vuelven a dibujar el menú
  if (igual) elegir(igual); else entrar(antes);
  return true;
}

// Deja el video limpio
function esconder() {
  const zona = reproductor();
  soltarFoco();
  actual?.blur();
  actual = null;
  quitar(marco);
  if (!zona) return;
  const r = zona.getBoundingClientRect();
  let p = masArriba(r.left + r.width / 2, r.top + r.height * 0.6);
  if (!p || !contiene(zona, p)) p = zona;
  for (; p; p = p === zona ? null : padre(p)) { // cada quien lo escucha en un nivel distinto
    p.dispatchEvent(new PointerEvent('pointerleave', { pointerType: 'mouse' }));
    p.dispatchEvent(new MouseEvent('mouseleave'));
  }
}

// Return: cierra el menú, luego los controles. Dice si había algo que cerrar
function atrasEnVideo() {
  const zona = reproductor();
  if (!zona) return false;
  usado = Date.now();
  if (menuVisible()) {
    ocupar(async () => { if (!await menuAnterior()) await terminarMenu(); });
    return true;
  }
  if (!actual || !contiene(zona, actual) || actual === saltando?.boton) return salirDelVideo(zona);
  esconder();
  return true;
}

// Un video que se abrió encima de la página no tiene página anterior: se cierra con su propio botón
function salirDelVideo(zona) {
  if (document.fullscreenElement || !zona.matches(EMERGENTE)) return false;
  for (const raiz of raices(zona)) for (const b of raiz.querySelectorAll('button,[role=button]')) {
    if (/^\W*(cerrar|close|salir|exit|listo|done)\W*$/i.test(nombreDe(b)) && !b.disabled) { b.click(); return true; }
  }
  return false;
}

async function ocupar(tarea) {
  if (ocupado) return;
  ocupado = true;
  try { await tarea(); } finally { ocupado = false; }
}

async function controles() {
  const zona = reproductor();
  despertar(zona);
  await pausa(250);
  const saltar = botonSaltar(zona);
  if (saltar) return elegir(saltar, false);
  await cerrarMenus();
  const lista = botonesDeVideo(zona);
  const c = lista.find(c => PAUSA.test(rotulo(c.e)) && !esDeslizador(c.e)) || lista.filter(c => !esDeslizador(c.e)).sort((a, b) => b.r.bottom - a.r.bottom)[0];
  if (c) elegir(c.e, false);
}

// 10 segundos con el botón del reproductor. Sin botón: false, y la flecha le llega al reproductor
function saltar10(dx) {
  const zona = reproductor(), sentido = dx > 0 ? ADELANTAR : RETROCEDER;
  for (const raiz of raices(zona)) for (const b of raiz.querySelectorAll('button,[role=button]')) {
    if (/\b(10|diez|ten)\b|10/.test(rotulo(b)) && sentido.test(rotulo(b)) && !b.disabled) { b.click(); despertar(zona); return true; }
  }
  const tecla = SITIO.teclas10?.[dx > 0 ? 1 : 0];
  if (!tecla) return false;
  document.querySelector(SITIO.reproductor).dispatchEvent(new KeyboardEvent('keydown', { key: tecla, code: `Key${tecla.toUpperCase()}`, keyCode: tecla.toUpperCase().charCodeAt(0) }));
  despertar(zona);
  return true;
}

// Una tecla con el video a la vista. false: no era para el reproductor
function teclaEnVideo(e, flecha, tomar) {
  const zona = reproductor();
  if (!zona || actual && !contiene(zona, actual) && !menuVideo.length) return false;
  const nivel = menuVisible();
  if (nivel) {
    tomar();
    ocupar(async () => {
      if (!flecha) return e.repeat ? null : activar(actual);
      // Dos columnas en el mismo menú, como audio y subtítulos en Netflix
      const alLado = flecha[0] && mejor(conCaja(opciones(nivel)), caja(actual), flecha);
      if (alLado) return elegir(alLado.e);
      if (flecha[0] > 0) return actual.matches('[aria-haspopup]:not([aria-haspopup=false])') ? activar(actual) : null;
      if (flecha[0] < 0) return menuAnterior();
      const c = mejor(conCaja(opciones(nivel)), caja(actual), flecha);
      if (c) elegir(c.e);
    });
    return true;
  }
  if (!actual) {
    if (!flecha) {
      tomar();
      if (e.repeat) return true;
      const v = videoALaVista();
      if (v.paused) v.play(); else v.pause();
      despertar(zona);
    } else if (flecha[0]) {
      if (saltar10(flecha[0])) tomar();
      else {
        if (!contiene(zona, enfocado()) && SITIO.reproductor) document.querySelector(SITIO.reproductor)?.focus({ preventScroll: true });
        despertar(zona); // lo hace el propio reproductor
      }
    } else {
      tomar();
      ocupar(controles);
    }
    return true;
  }
  despertar(zona);
  if (!flecha) {
    tomar();
    if (!e.repeat && !esDeslizador(actual)) ocupar(() => activar(actual));
    return true;
  }
  if (esDeslizador(actual) && flecha[0]) {
    if (saltar10(flecha[0])) tomar();
    return true;
  }
  const lista = botonesDeVideo(zona), desde = caja(actual);
  const c = mejor(lista, desde, flecha) || flecha[0] && mejor(lista, desde, flecha, true);
  if (!c) {
    const r = zona.getBoundingClientRect();
    if (flecha[1] && !document.fullscreenElement && r.height < innerHeight * 0.98) return false; // la página sigue debajo o arriba del video
    tomar();
    return true;
  }
  tomar();
  elegir(c.e, false);
  return true;
}

// Cada 0.4 s. Sin teclas en 5 segundos todo se quita; en pausa los controles esperan más, sin menús
function cuidarVideo(zona) {
  const quieto = Date.now() - usado;
  if (!actual && !menuVideo.length || actual && actual === saltando?.boton) return;
  if (actual && !contiene(zona, actual) && !menuVideo.length) return;
  if (quieto <= 5000) return despertar(zona);
  if (menuVisible()) return ocupar(terminarMenu);
  if (!videoALaVista()?.paused || quieto > 20000) esconder();
}
