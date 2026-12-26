// Modo app: las flechas saltan al botón o miniatura más cercano y OK lo abre, como en una tele.
// Solo mira posiciones y tamaños en pantalla; no lee ni guarda lo que se escribe.
const FLECHA = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const PULSABLE = 'a[href],button,input,textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],' +
  '[role=menuitemradio],[role=menuitemcheckbox],[role=option],[role=checkbox],[role=switch],[role=radio],' +
  '[tabindex]:not([tabindex="-1"]),[contenteditable=true]';
const PROPIO = PULSABLE.split(',[tabindex]')[0] + ',iframe,[contenteditable=true]';
const EMERGENTE = 'dialog:modal,[aria-modal=true],tp-yt-iron-dropdown';
const SALTAR = /\b(saltar|omitir|skip)\b/i;
let app = false;            // si este modo está activo aquí
let actual = null;          // elemento elegido
let lugar = null;           // dónde estaba, por si la página lo quita
let usado = 0;              // última tecla
let direccion = location.href;
let tocado = false;         // si ya se usó una tecla en esta página
const dejado = new Map();   // página: enlace que se abrió, para regresar a él
let buscando = 0;           // hasta cuándo se busca el primer elemento de una página nueva

const marco = document.createElement('div');
marco.popover = 'manual';
marco.id = 'tele-marco';
const aviso = document.createElement('div');
aviso.popover = 'manual';
aviso.id = 'tele-aviso';

function encima(e) {
  if (!e.isConnected) document.documentElement.append(e);
  if (e.matches(':popover-open')) e.hidePopover();
  e.showPopover();
}
const quitar = e => { if (e.isConnected && e.matches(':popover-open')) e.hidePopover(); };

function decir(texto) {
  aviso.textContent = texto;
  encima(aviso);
  clearTimeout(decir.reloj);
  decir.reloj = setTimeout(() => quitar(aviso), 2500);
}

// ---- Qué hay en la página ----
function* raices(nodo) {
  yield nodo;
  for (const e of nodo.querySelectorAll('*')) {
    const raiz = e.localName.includes('-') ? chrome.dom.openOrClosedShadowRoot(e) : e.shadowRoot;
    if (raiz) yield* raices(raiz);
  }
}
function padre(e) { return e.assignedSlot || e.parentElement || e.getRootNode().host || null; }
function contiene(a, b) { for (; b; b = padre(b)) if (a === b) return true; return false; }
function enfocado() {
  let e = document.activeElement;
  for (let r; e && (r = e.localName.includes('-') ? chrome.dom.openOrClosedShadowRoot(e) : e.shadowRoot) && r.activeElement;) e = r.activeElement;
  return e;
}
const esCampo = e => !!e && (e.isContentEditable || e.localName === 'textarea' ||
  e.localName === 'input' && !/^(button|submit|reset|checkbox|radio|range|image|file|color)$/.test(e.type));

function caja(e) {
  let r = e.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) { // enlaces cuyo contenido se sale de su caja
    const hijo = e.firstElementChild?.getBoundingClientRect();
    if (hijo) r = hijo;
  }
  return r;
}

// Si los contenedores dejan ver el elemento. Lo que se alcanza desplazando una fila o la página sí cuenta.
function recorte(e, r) {
  let { left, top, right, bottom } = r;
  for (let p = padre(e); p && p !== document.body && p !== document.documentElement; p = padre(p)) {
    const s = getComputedStyle(p);
    if (s.position === 'fixed') break;
    if (s.overflowX === 'visible' && s.overflowY === 'visible') continue;
    const q = p.getBoundingClientRect();
    if (seDesplaza(p, s, 'X')) { left = q.left; right = q.right; } else if (s.overflowX !== 'visible') { left = Math.max(left, q.left); right = Math.min(right, q.right); }
    if (seDesplaza(p, s, 'Y')) { top = q.top; bottom = q.bottom; } else if (s.overflowY !== 'visible') { top = Math.max(top, q.top); bottom = Math.min(bottom, q.bottom); }
  }
  return right - left > Math.min(r.width, innerWidth) * 0.6 && bottom - top > Math.min(r.height, innerHeight) * 0.5;
}

const seDesplaza = (p, s, eje) => /auto|scroll/.test(s[`overflow${eje}`]) &&
  (eje === 'X' ? p.scrollWidth > p.clientWidth + 4 : p.scrollHeight > p.clientHeight + 4);

// La fila que se desplaza de lado, o la página que se desplaza hacia abajo
function desplazable(e, eje) {
  for (let p = padre(e); p && p !== document.body && p !== document.documentElement; p = padre(p)) {
    const s = getComputedStyle(p);
    if (seDesplaza(p, s, eje)) return p;
    if (s.position === 'fixed') break;
  }
  return eje === 'X' ? null : document.scrollingElement;
}

// Barras que no se mueven con la página (encabezado, menú lateral, avisos): son una zona aparte
function barra(e) {
  for (let p = e; p && p !== document.body && p !== document.documentElement; p = padre(p)) {
    if (!/fixed|sticky/.test(getComputedStyle(p).position)) continue;
    const r = p.getBoundingClientRect();
    if (r.width * r.height < innerWidth * innerHeight * 0.45) return p;
  }
  return null;
}

// Lo que queda libre entre la barra de arriba y la de abajo
function libre(lista) {
  let arriba = 0, abajo = innerHeight;
  for (const b of new Set(lista.map(c => c.barra).filter(Boolean))) {
    const r = b.getBoundingClientRect();
    if (r.width < innerWidth * 0.6 || r.height > innerHeight * 0.4) continue;
    if (r.top <= 4) arriba = Math.max(arriba, r.bottom); else if (r.bottom >= innerHeight - 4) abajo = Math.min(abajo, r.top);
  }
  return { arriba, abajo };
}

function tapado(e, r) {
  if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) return false; // se verá al desplazar
  const x = (Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2, y = (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2;
  let arriba = document.elementsFromPoint(x, y).find(n => n !== capa && n !== marco && n !== aviso);
  for (let raiz; arriba && (raiz = arriba.localName.includes('-') ? chrome.dom.openOrClosedShadowRoot(arriba) : arriba.shadowRoot);) {
    const dentro = raiz.elementFromPoint(x, y);
    if (!dentro || dentro === arriba) break;
    arriba = dentro;
  }
  if (!arriba || contiene(e, arriba) || contiene(arriba, e)) return false;
  if (!barra(e) && barra(arriba)) return false; // lo cubre una barra: basta con desplazar
  // Una capa propia de la misma tarjeta (vista previa, sombra) no estorba
  const tarjeta = padre(padre(e) || e);
  return !(tarjeta && contiene(tarjeta, arriba) && tarjeta.getBoundingClientRect().height < r.height * 3);
}

const grande = r => r.width > innerWidth * 0.1 && r.height > innerHeight * 0.14;

function candidatos(dentro) {
  const lista = [], vistos = new Set();
  const limite = dentro || [...document.querySelectorAll(EMERGENTE)].filter(e => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && caja(e).height > 20).pop() || document;
  for (const raiz of raices(limite)) {
    for (const e of raiz.querySelectorAll(PULSABLE + (principal ? ',iframe' : ''))) {
      if (vistos.has(e) || e.disabled || e.getAttribute('aria-disabled') === 'true' || e.getAttribute('role') === 'slider' || e.type === 'range') continue;
      vistos.add(e);
      if (!e.matches(PROPIO) && e.querySelector(PULSABLE)) continue; // un contenedor, no un botón
      const r = caja(e);
      if (r.width < 12 || r.height < 12 || r.bottom < -innerHeight * 3 || r.top > innerHeight * 4) continue;
      if (r.width > innerWidth * 0.95 && r.height > innerHeight * 0.8 && e.localName !== 'iframe') continue; // fondos
      if (e.localName === 'iframe' && !(grande(r) && mismoSitio(e.src))) continue;
      if (!e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || !recorte(e, r) || tapado(e, r)) continue;
      const b = barra(e);
      if (b && (r.top < 0 && r.bottom < r.height * 0.8 || r.top > innerHeight - 8 || r.right < 8 || r.left > innerWidth - 8)) continue; // escondido afuera de su barra
      lista.push({ e, r, barra: b });
    }
  }
  return juntar(lista);
}

function mismoSitio(url) {
  try {
    const sitio = h => h.split('.').slice(-2).join('.');
    return sitio(new URL(url, location.href).hostname) === sitio(location.hostname);
  } catch { return false; }
}

// Una tarjeta es una sola parada: se queda la miniatura y no su título, canal y botones sueltos
function juntar(lista) {
  const enlaces = lista.filter(c => grande(c.r) && c.e.localName !== 'iframe' && !lista.some(o => o !== c && contiene(c.e, o.e) && grande(o.r)));
  const fuera = new Set();
  for (const c of enlaces) {
    if (fuera.has(c)) continue;
    let tarjeta = c.e;
    for (let p = padre(tarjeta); p && p !== document.body; p = padre(p)) {
      const r = p.getBoundingClientRect();
      if (r.width * r.height > c.r.width * c.r.height * 5 || r.height > innerHeight * 1.2) break;
      if (enlaces.some(o => o !== c && !fuera.has(o) && contiene(p, o.e) && o.e.href !== c.e.href)) break;
      tarjeta = p;
    }
    if (tarjeta === c.e) continue;
    for (const o of lista) if (o !== c && !contiene(o.e, c.e) && contiene(tarjeta, o.e)) fuera.add(o);
  }
  // Un pulsable dentro de otro del mismo tamaño es el mismo
  for (const c of lista) {
    if (!fuera.has(c) && lista.some(o => o !== c && !fuera.has(o) && contiene(o.e, c.e) && o.e.matches('a[href],button') &&
      o.r.width < c.r.width * 1.5 && o.r.height < c.r.height * 1.5)) fuera.add(c);
  }
  return lista.filter(c => !fuera.has(c));
}

// ---- Moverse ----
let zona = null;                 // lo que dejan libre las barras: el marco no las pisa
let ultimo = null;               // última tarjeta elegida fuera de las barras
const recordado = new WeakMap(); // fila: última tarjeta elegida en ella

function mejor(lista, desde, [dx, dy], cualquierFila = false) {
  let elegido = null, menor = Infinity;
  for (const c of lista) {
    if (c.e === actual) continue;
    const r = c.r;
    const cx = (r.left + r.right) / 2 - (desde.left + desde.right) / 2, cy = (r.top + r.bottom) / 2 - (desde.top + desde.bottom) / 2;
    const avance = dx ? cx * dx : cy * dy;
    if (avance < 4 || dy && (r.right < 8 || r.left > innerWidth - 8)) continue; // arriba y abajo, solo lo que está a la vista de ancho
    const hueco = Math.max(0, dx > 0 ? r.left - desde.right : dx ? desde.left - r.right : dy > 0 ? r.top - desde.bottom : desde.top - r.bottom);
    const lado = dx ? 0 : Math.max(0, r.left - desde.right, desde.left - r.right);
    const comun = Math.min(r.bottom, desde.bottom) - Math.max(r.top, desde.top), bajo = Math.min(r.height, desde.bottom - desde.top);
    if (dx ? !cualquierFila && comun < bajo * 0.25 : comun > bajo * 0.5) continue; // a los lados, solo la misma fila; arriba y abajo, solo otra
    if (cualquierFila && (hueco === 0 || r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth)) continue;
    const puntos = hueco + lado * 2 + (dx ? Math.abs(cy) : Math.abs(cx)) * (cualquierFila ? 1 : 0.25) + (hueco ? 0 : avance * 0.3);
    if (puntos < menor) { menor = puntos; elegido = c; }
  }
  return elegido;
}

function elegir(e, mover = true) {
  soltarFoco();
  actual = e;
  if (e.localName === 'iframe') {
    quitar(marco);
    e.focus();
    return;
  }
  if (!barra(e)) {
    ultimo = e;
    const fila = desplazable(e, 'X');
    if (fila) recordado.set(fila, e);
  }
  // Un campo de texto solo se activa con OK, para que las flechas no se queden adentro
  if (!esCampo(e)) e.focus({ preventScroll: true });
  if (mover) acercar(e);
  zona = barra(e) || document.fullscreenElement ? { arriba: 0, abajo: innerHeight } : libre(barras());
  resaltarFoco(e);
  encima(marco);
  dibujar();
  const fin = performance.now() + 350; // sigue el crecimiento y el desplazamiento
  const seguir = () => { if (actual === e) { dibujar(); if (performance.now() < fin) requestAnimationFrame(seguir); } };
  requestAnimationFrame(seguir);
}

// Desplaza lo justo para que se vea completo entre las barras
function acercar(e) {
  if (barra(e)) return;
  const fila = desplazable(e, 'X');
  if (fila) {
    const r = caja(e), q = fila.getBoundingClientRect(), izquierda = Math.max(0, q.left), derecha = Math.min(innerWidth, q.right);
    if (r.left < izquierda || r.right > derecha) e.scrollIntoView({ block: 'nearest', inline: r.width > (derecha - izquierda) * 0.8 ? 'center' : r.left < izquierda ? 'end' : 'start', behavior: 'instant' });
  }
  const r = caja(e), { arriba, abajo } = libre(barras());
  if (r.top >= arriba + 14 && r.bottom <= abajo - 14) return;
  const alto = abajo - arriba;
  const meta = r.height > alto - 28 ? arriba + 14 : arriba + (alto - r.height) / 2;
  desplazable(e, 'Y').scrollBy({ top: r.top - meta, behavior: 'instant' });
}

// Barras a la vista en las orillas de arriba y de abajo
function barras() {
  return [[0.5, 3], [0.1, 3], [0.9, 3], [0.5, innerHeight - 3], [0.1, innerHeight - 3]].map(([x, y]) => {
    const e = document.elementsFromPoint(innerWidth * x, y).find(n => n !== capa && n !== marco && n !== aviso);
    return { barra: e && barra(e) };
  });
}

// La tarjeta crece un poco si hay lugar; el marco es una línea fina
function resaltarFoco(e) {
  const r = caja(e);
  if (grande(r) && !barra(e) && r.height < innerHeight * 0.75) e.setAttribute('data-tele-foco', 'crece'); else e.setAttribute('data-tele-foco', '');
  let radio = 0;
  for (let n = e, i = 0; n && i < 4 && !radio; n = n.firstElementChild, i++) radio = parseFloat(getComputedStyle(n).borderTopLeftRadius) || 0;
  marco.style.setProperty('border-radius', `${Math.min(radio || 8, r.height / 2) + 3}px`, 'important');
}
function soltarFoco() { actual?.removeAttribute('data-tele-foco'); }

function dibujar() {
  if (!actual) return;
  const r = caja(actual);
  if (!actual.isConnected || !r.width || !actual.checkVisibility({ visibilityProperty: true })) return perder();
  lugar = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  const m = 3;
  const x = Math.max(1, r.left - m), y = Math.max(zona.arriba + 1, r.top - m);
  const poner = (nombre, valor) => marco.style.setProperty(nombre, `${valor}px`, 'important');
  poner('left', x);
  poner('top', y);
  poner('width', Math.min(innerWidth - 1, r.right + m) - x);
  poner('height', Math.max(0, Math.min(zona.abajo - 1, r.bottom + m) - y));
}

// La página cambió lo elegido: se toma lo que quedó en su lugar
function perder() {
  soltarFoco();
  actual = null;
  quitar(marco);
  if (enVideo() || !lugar || location.href !== direccion) return;
  const x = (lugar.left + lugar.right) / 2, y = (lugar.top + lugar.bottom) / 2;
  const c = candidatos().find(c => c.r.left <= x && c.r.right >= x && c.r.top <= y && c.r.bottom >= y);
  if (c && c.e.localName !== 'iframe') elegir(c.e, false);
}

let ocupado = false;
const pausa = ms => new Promise(r => setTimeout(r, ms));

async function mover(tecla) {
  if (ocupado) return;
  ocupado = true;
  try {
    const paso = FLECHA[tecla];
    if (actual && !actual.isConnected) perder();
    if (document.fullscreenElement) { // solo los controles del video
      const c = lugar && mejor(candidatos(document.fullscreenElement), actual ? caja(actual) : lugar, paso);
      if (c) elegir(c.e, false);
      return;
    }
    if (!actual && !lugar) return primero();
    if (actual) lugar = caja(actual);
    const e = await (actual && barra(actual) ? desdeBarra(paso) : paso[0] ? enFila(paso) : entreFilas(paso));
    if (e) elegir(e);
    else if (!principal) chrome.runtime.sendMessage({ sube: tecla });
  } finally {
    ocupado = false;
  }
}

// Arriba y abajo: la fila más cercana de la página, aunque no se vea. Las barras, solo cuando ya no hay filas
async function entreFilas(paso) {
  const pagina = actual?.isConnected ? desplazable(actual, 'Y') : document.scrollingElement;
  let lista, quieta = 0;
  for (let vuelta = 0; vuelta < 10 && quieta < 2; vuelta++) {
    lista = candidatos();
    const c = mejor(lista.filter(c => !c.barra), lugar, paso);
    if (c) return enSuFila(c.e, lista);
    const antes = pagina.scrollTop;
    pagina.scrollBy({ top: paso[1] * innerHeight * 0.7, behavior: 'instant' });
    if (vuelta === 0 && pagina.scrollTop === antes) break; // ya estaba en la orilla
    await pausa(300); // la página puede cargar o volver a crear filas
    const corrido = pagina.scrollTop - antes;
    quieta = Math.abs(corrido) < 2 ? quieta + 1 : 0;
    lugar = actual?.isConnected ? caja(actual) : { left: lugar.left, right: lugar.right, top: lugar.top - corrido, bottom: lugar.bottom - corrido };
  }
  if (paso[1] < 0 && pagina.scrollTop > 2) return null; // la barra de arriba, solo desde el principio de la página
  return mejor(lista.filter(c => c.barra && esAncha(c.barra)), lugar, paso)?.e;
}

const esAncha = b => { const r = b.getBoundingClientRect(); return r.width > r.height; };

// Al entrar a una fila que se desplaza, regresa a la tarjeta donde se quedó
function enSuFila(e, lista) {
  const fila = desplazable(e, 'X'), antes = fila && recordado.get(fila);
  if (!antes?.isConnected || contiene(fila, actual) || !contiene(fila, antes) || !lista.some(c => c.e === antes)) return e;
  const r = caja(antes);
  return r.left >= -4 && r.right <= innerWidth + 4 ? antes : e;
}

// A los lados: la siguiente de la fila; si no está cargada o a la vista, se mueve el carrusel
async function enFila(paso) {
  const fila = actual?.isConnected ? desplazable(actual, 'X') : null;
  let lista = candidatos().filter(c => !c.barra);
  if (fila) {
    const propias = l => l.filter(c => contiene(fila, c.e));
    let c = mejor(propias(lista), lugar, paso);
    if (c) return c.e;
    const antes = fila.scrollLeft;
    fila.scrollBy({ left: paso[0] * fila.clientWidth * 0.8, behavior: 'instant' });
    await pausa(450);
    if (Math.abs(fila.scrollLeft - antes) > 2) {
      if (actual?.isConnected) lugar = caja(actual);
      c = mejor(propias(candidatos()), lugar, paso);
      if (c) return c.e;
    }
  }
  const c = mejor(lista.filter(c => !flechaDeCarrusel(c.e) && (!fila || !contiene(fila, c.e))), lugar, paso);
  const flecha = mejor(lista.filter(c => flechaDeCarrusel(c.e)), lugar, paso);
  const visible = r => Math.min(r.right, innerWidth) - Math.max(r.left, 0) > r.width * 0.9;
  if (c && (!flecha || visible(c.r))) return c.e;
  if (flecha) {
    const antes = lugar, previa = actual;
    flecha.e.click();
    await pausa(900);
    lista = candidatos().filter(o => !o.barra && !flechaDeCarrusel(o.e) && visible(o.r) &&
      Math.min(o.r.bottom, antes.bottom) - Math.max(o.r.top, antes.top) > Math.min(o.r.height, antes.bottom - antes.top) * 0.5);
    // La que sigue de donde estaba o, si esa ya no existe, la primera de la nueva parte
    if (previa?.isConnected && caja(previa).width) {
      const sigue = mejor(lista, caja(previa), paso);
      if (sigue) return sigue.e;
    }
    const orden = lista.filter(o => o.e !== previa).sort((a, b) => (a.r.left - b.r.left) * paso[0]);
    if (orden[0]) return orden[0].e;
  }
  if (c) return c.e;
  // Ya no hay más: el menú lateral, si está de ese lado
  const lateral = mejor(candidatos().filter(c => c.barra && !esAncha(c.barra)), lugar, paso)?.e;
  // En una lista o un menú que no comparte renglón con lo de al lado: lo más cercano a la vista
  return lateral || (fila ? null : mejor(lista.filter(c => !flechaDeCarrusel(c.e)), lugar, paso, true)?.e);
}

// En una barra: primero lo suyo; al salir, la tarjeta donde estaba
function desdeBarra(paso) {
  const propia = barra(actual), lista = candidatos();
  const dentro = mejor(lista.filter(c => c.barra === propia), lugar, paso);
  if (dentro) return dentro.e;
  if (paso[0] && esAncha(propia)) return null;
  const { arriba, abajo } = libre(lista);
  const otras = lista.filter(c => c.barra !== propia && (c.barra ? esAncha(c.barra) === !!paso[1] : c.r.bottom > arriba + 8 && c.r.top < abajo - 8));
  const c = mejor(otras, paso[1] ? lugar : { ...lugar, top: 0, bottom: innerHeight }, paso);
  if (c?.barra) return c.e;
  if (ultimo?.isConnected && lista.some(o => o.e === ultimo)) {
    const r = caja(ultimo);
    if (paso[0] ? (r.left - lugar.left) * paso[0] > 0 : paso[1] > 0 === lugar.top < innerHeight / 2) return ultimo;
  }
  return c?.e;
}

function flechaDeCarrusel(e) {
  // Solo botones sin texto y angostos: nunca un anuncio ni un enlace
  if (e.matches('a[href]') || !e.matches('button,[role=button]') || e.textContent.trim().length > 2 || caja(e).width > innerWidth * 0.12) return false;
  const nombre = `${e.className} ${e.getAttribute('aria-label') || ''} ${e.dataset.testid || ''} ${e.dataset.automationId || ''}`;
  return /next|prev|siguiente|anterior|handle|paddle/i.test(nombre) && !reproductor()?.contains(e);
}

const anuncio = e => /aclk|doubleclick|googleadservices/.test(e.href || '') || !!e.closest('ytd-ad-slot-renderer,ytd-in-feed-ad-layout-renderer,#masthead-ad');

function primero(lista = candidatos(), soloGrande = false) {
  // Un anuncio nunca queda elegido de entrada
  const visibles = lista.filter(c => c.r.top >= 0 && c.r.top < innerHeight * 0.9 && c.r.left >= 0 && !anuncio(c.e));
  const anterior = !tocado && dejado.get(location.href);
  let c = anterior && lista.find(c => c.e.href === anterior) || visibles.filter(c => grande(c.r) && c.e.localName !== 'iframe').sort((a, b) => a.r.top - b.r.top || a.r.left - b.r.left)[0] ||
    visibles.find(c => c.e.localName === 'iframe');
  if (!c && !soloGrande) c = visibles.sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0];
  if (c) elegir(c.e, false);
  return !!c;
}

// ---- Reproductor ----
function reproductor() {
  const video = videoALaVista();
  if (!video) return null;
  if (document.fullscreenElement) return document.fullscreenElement;
  const v = video.getBoundingClientRect();
  let zona = video;
  for (let p = padre(video); p && p !== document.body; p = padre(p)) {
    const r = p.getBoundingClientRect();
    if (r.height > v.height * 1.4 || r.width > v.width * 1.9) break; // un video vertical o cuadrado deja franjas a los lados
    zona = p;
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
  for (let p = padre(video); p && contiene(zona, p); p = padre(p)) mover(p, false);
}

function botonSaltar(zona) {
  for (const raiz of raices(zona)) {
    for (const e of raiz.querySelectorAll('button,[role=button],a[href]')) {
      const texto = `${e.getAttribute('aria-label') || ''} ${e.textContent.slice(0, 60)}`;
      if (!SALTAR.test(texto) && !/skip-ad|ad-skip/.test(e.className)) continue;
      const r = caja(e);
      if (r.width > 20 && r.height > 12 && r.bottom > 0 && r.top < innerHeight &&
        e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && !e.disabled) return e;
    }
  }
  return null;
}

async function controles(tecla) {
  const zona = reproductor();
  despertar(zona);
  await new Promise(r => setTimeout(r, 250));
  const saltar = botonSaltar(zona);
  if (saltar) return elegir(saltar, false);
  const z = document.fullscreenElement ? { left: 0, right: innerWidth, top: 0, bottom: innerHeight, height: innerHeight } : zona.getBoundingClientRect();
  const lista = candidatos(document.fullscreenElement ? zona : undefined).filter(c => contiene(zona, c.e));
  const nombre = c => `${c.e.className} ${c.e.getAttribute('aria-label') || ''} ${c.e.title || ''} ${c.e.dataset.uia || ''}`;
  const c = tecla === 'ArrowUp' ? lista.sort((a, b) => a.r.top - b.r.top)[0] :
    !document.fullscreenElement && lista.find(c => /full.?screen|pantalla completa/i.test(nombre(c))) ||
    lista.find(c => /play|pause|pausa|reproducir/i.test(nombre(c)) && c.r.top > z.top + z.height / 2) ||
    lista.sort((a, b) => b.r.bottom - a.r.bottom)[0];
  if (c) return elegir(c.e, false);
  lugar = { left: z.left, right: z.right, top: z.top, bottom: z.bottom };
  if (!document.fullscreenElement) mover(tecla);
}

// ---- Teclas ----
function tecla(e) {
  if (!app || e.ctrlKey || e.altKey || e.metaKey || !e.isTrusted) return;
  const flecha = FLECHA[e.key];
  if (!flecha && e.key !== 'Enter') return;
  const foco = enfocado();
  if (esCampo(foco)) return; // al escribir, todo funciona como siempre
  usado = Date.now();
  tocado = true;
  const video = enVideo();
  const tomar = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (flecha && video) {
    if (flecha[0]) { // adelantar o retroceder: lo hace el propio reproductor
      if (!contiene(reproductor(), foco)) document.querySelector('#movie_player')?.focus({ preventScroll: true });
      despertar(reproductor());
      return;
    }
    tomar();
    controles(e.key);
    return;
  }
  if (flecha) { tomar(); mover(e.key); return; }
  if (e.repeat) return tomar();
  if (video) {
    tomar();
    const v = videoALaVista();
    if (v.paused) v.play(); else v.pause();
    despertar(reproductor());
    return;
  }
  if (!actual?.isConnected) { tomar(); primero(); return; }
  if (esCampo(actual)) {
    tomar();
    actual.focus();
    quitar(marco);
    chrome.runtime.sendMessage({ campo: true });
    return;
  }
  if (actual.href) dejado.set(location.href, actual.href);
  // Un botón o enlace enfocado ya responde a Enter por su cuenta
  if (foco === actual && actual.matches('a[href],button,summary')) { e.stopImmediatePropagation(); return; }
  tomar();
  actual.click();
}
addEventListener('keydown', tecla, true);

// ---- Cambios de página ----
function empezar() {
  tocado = false;
  soltarFoco();
  ultimo = null;
  actual = null;
  lugar = null;
  quitar(marco);
  buscando = Date.now() + 15000;
}

function dejarCampo() {
  const foco = enfocado();
  if (!esCampo(foco)) return false;
  foco.blur();
  if (app && !enVideo()) elegir(foco, false);
  return true;
}

function revisar() {
  if (!app || document.hidden) return;
  if (location.href !== direccion) {
    const otra = location.href.split('#')[0] !== direccion.split('#')[0];
    direccion = location.href;
    if (otra) {
      if (esCampo(enfocado())) enfocado().blur();
      empezar();
    }
  }
  if (actual) dibujar();
  const zona = reproductor();
  if (zona) {
    if (actual && !tocado && !contiene(zona, actual)) { soltarFoco(); actual = null; quitar(marco); } // empezó el video de la página recién abierta
    const saltar = botonSaltar(zona);
    if (saltar && actual !== saltar && Date.now() - usado > 1500) return elegir(saltar, false);
    if (actual && contiene(zona, actual) && actual !== saltar) {
      if (Date.now() - usado > 6000) { soltarFoco(); actual.blur(); actual = null; quitar(marco); } else despertar(zona);
    }
    if (!actual) buscando = 0;
  } else if (!actual && !lugar && Date.now() < buscando && !esCampo(enfocado()) && document.readyState !== 'loading' &&
    !(buscando - Date.now() > 7000 && [...document.querySelectorAll('video')].some(v => grande(v.getBoundingClientRect())))) {
    if (principal && primero(undefined, buscando - Date.now() > 9000)) buscando = 0;
  }
}

function ponerModo(activo, avisar) {
  if (app !== activo) {
    app = activo;
    clearInterval(ponerModo.reloj);
    if (principal) if (app) ocultar(); else mostrar();
    if (app) {
      empezar();
      ponerModo.reloj = setInterval(revisar, 400);
    } else {
      soltarFoco();
      actual = null;
      quitar(marco);
    }
  }
  if (avisar && principal) decir(app ? 'Flechas: salta entre videos y botones' : 'Puntero: las flechas lo mueven');
}
addEventListener('scroll', () => { if (actual) dibujar(); }, { capture: true, passive: true });
if (principal) addEventListener('fullscreenchange', () => { if (actual) encima(marco); }, true);

presentarse();
