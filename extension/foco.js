// Modo app: las flechas saltan al botón o miniatura más cercano y OK lo abre, como en una tele.
// Solo mira posiciones y tamaños en pantalla; no lee ni guarda lo que se escribe.
const FLECHA = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
const PULSABLE = 'a[href],button,input,textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],' +
  '[role=menuitemradio],[role=menuitemcheckbox],[role=option],[role=checkbox],[role=switch],[role=radio],' +
  '[tabindex]:not([tabindex="-1"]),[contenteditable=true]';
const PROPIO = PULSABLE.split(',[tabindex]')[0] + ',iframe,[contenteditable=true]';
const EMERGENTE = 'dialog:modal,[aria-modal=true],tp-yt-iron-dropdown';
let app = false;            // si este modo está activo aquí
let actual = null;          // elemento elegido
let lugar = null;           // dónde estaba, por si la página lo quita
let usado = 0;              // última tecla
let direccion = location.href;
let tocado = false;         // si ya se usó una tecla en esta página
const dejado = new Map();   // página: enlace que se abrió, para regresar a él
let buscando = 0;           // desde cuándo se busca el primer elemento de una página nueva; 0 = ya no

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
    if (!/fixed|sticky/.test(getComputedStyle(p).position)) {
      if (!p.matches('nav,aside,[role=navigation]')) continue;
      const q = p.getBoundingClientRect(); // un menú lateral a todo lo alto, aunque no esté fijo
      if (q.height > innerHeight * 0.8 && q.width < innerWidth * 0.35 && q.left < 8) return p;
      continue;
    }
    const r = p.getBoundingClientRect();
    if (r.width * r.height < innerWidth * innerHeight * 0.45) return p;
  }
  return null;
}

// Un menú lateral largo se desplaza por dentro
function ruedaDeBarra(e, b) {
  const p = desplazable(e, 'Y');
  return p !== document.scrollingElement && contiene(b, p) ? p : null;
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

// Lo que está más arriba en ese punto, aunque sea parte de un componente
function masArriba(x, y) {
  let arriba = document.elementsFromPoint(x, y).find(n => n !== capa && n !== marco && n !== aviso);
  for (let raiz; arriba && (raiz = arriba.localName.includes('-') ? chrome.dom.openOrClosedShadowRoot(arriba) : arriba.shadowRoot);) {
    const dentro = raiz.elementFromPoint(x, y);
    if (!dentro || dentro === arriba) break;
    arriba = dentro;
  }
  return arriba;
}

function tapado(e, r) {
  if (r.left < 0 || r.right > innerWidth || r.top < 0 || r.bottom > innerHeight) return false; // se verá al desplazar
  const x = (Math.max(0, r.left) + Math.min(innerWidth, r.right)) / 2, y = (Math.max(0, r.top) + Math.min(innerHeight, r.bottom)) / 2;
  const arriba = masArriba(x, y);
  if (!arriba || contiene(e, arriba) || contiene(arriba, e)) return false;
  if (!barra(e) && barra(arriba)) return false; // lo cubre una barra: basta con desplazar
  // Páginas que se desplazan por dentro: un reproductor o aviso encimado, que no es ventana, también se esquiva desplazando
  const pagina = desplazable(e, 'Y');
  if (pagina !== document.scrollingElement && !contiene(pagina, arriba)) {
    let encima = arriba;
    for (let p = padre(encima); p && !contiene(p, pagina); p = padre(p)) encima = p;
    const q = encima.getBoundingClientRect();
    if (q.width * q.height < innerWidth * innerHeight * 0.45) return false;
  }
  // Una capa propia de la misma tarjeta (vista previa, sombra) no estorba
  const tarjeta = padre(padre(e) || e);
  return !(tarjeta && contiene(tarjeta, arriba) && tarjeta.getBoundingClientRect().height < r.height * 3);
}

const parecidos = (a, b) => Math.abs(a.width - b.width) < b.width * 0.2 && Math.abs(a.height - b.height) < b.height * 0.25;
const grande = r => r.width > innerWidth * 0.1 && r.height > innerHeight * 0.14;

// Algunas portadas llevan encima un enlace transparente que solo se pinta al pasar el puntero: cuenta si la portada se ve
function seVe(e, r) {
  const todo = { visibilityProperty: true, opacityProperty: true };
  if (e.checkVisibility(todo)) return true;
  if (!e.matches('a[href]') || !grande(r) || !e.checkVisibility({ visibilityProperty: true })) return false;
  for (let p = padre(e), i = 0; p?.checkVisibility && i < 3; p = padre(p), i++) {
    const q = p.getBoundingClientRect();
    if (q.width > r.width * 1.2 || q.height > r.height * 1.6) return false;
    if (p.checkVisibility(todo)) return [...p.querySelectorAll('img')].some(i => i.checkVisibility(todo) && parecidos(i.getBoundingClientRect(), r));
  }
  return false;
}

function candidatos(dentro) {
  const lista = [], vistos = new Set();
  const limite = dentro || [...document.querySelectorAll(EMERGENTE)].filter(e => e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && caja(e).height > 20).pop() || document;
  for (const raiz of raices(limite)) {
    for (const e of raiz.querySelectorAll(PULSABLE + (principal ? ',iframe' : '') + (FILAS && ',' + FILAS))) {
      if (vistos.has(e) || e.disabled || e.getAttribute('aria-disabled') === 'true' || e.getAttribute('role') === 'slider' || e.type === 'range') continue;
      vistos.add(e);
      if (FILAS && !e.matches(FILAS) && e.closest(FILAS)) continue; // el renglón completo es la parada
      if (!e.matches(PROPIO) && !(FILAS && e.matches(FILAS)) && e.querySelector(PULSABLE)) continue; // un contenedor, no un botón
      const r = caja(e);
      if (r.width < 12 || r.height < 12 || r.bottom < -innerHeight * 3 || r.top > innerHeight * 4) continue;
      if (r.width > innerWidth * 0.95 && r.height > innerHeight * 0.8 && e.localName !== 'iframe') continue; // fondos
      if (e.localName === 'iframe' && !(grande(r) && mismoSitio(e.src))) continue;
      if (!seVe(e, r) || !recorte(e, r)) continue;
      const b = barra(e), q = b && ruedaDeBarra(e, b)?.getBoundingClientRect();
      const porRodar = q && (r.bottom > q.bottom + 2 || r.top < q.top - 2); // en un menú que se desplaza, más abajo o más arriba
      if (!porRodar && tapado(e, r)) continue;
      if (b && !porRodar && (r.top < 0 && r.bottom < r.height * 0.8 || r.top > innerHeight - 8 || r.right < 8 || r.left > innerWidth - 8)) continue; // escondido afuera de su barra
      lista.push({ e, r, barra: b });
    }
  }
  const juntas = juntar(lista);
  return dentro ? juntas : utiles(juntas);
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
      if (lista.some(o => o !== c && parecidos(o.r, c.r) && contiene(p, o.e) && !contiene(o.e, c.e) && !contiene(c.e, o.e))) break; // otra tarjeta igual, como los perfiles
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
let regreso = null;              // de dónde se vino al subir o bajar, para volver ahí con la flecha contraria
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
  const b = barra(e), menu = b && ruedaDeBarra(e, b);
  if (menu) {
    const r = caja(e), q = menu.getBoundingClientRect();
    if (r.top < q.top + 6) menu.scrollBy({ top: r.top - q.top - q.height * 0.4, behavior: 'instant' });
    else if (r.bottom > q.bottom - 6) menu.scrollBy({ top: r.bottom - q.top - q.height * 0.6, behavior: 'instant' });
  }
  if (b) return;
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
  if (e.getRootNode() !== document) e.style.setProperty('outline', 'none', 'important'); // dentro de un componente no llega pagina.css
  const r = caja(e);
  if (grande(r) && !barra(e) && r.height < innerHeight * 0.75) e.setAttribute('data-tele-foco', 'crece'); else e.setAttribute('data-tele-foco', '');
  let radio = 0;
  for (let n = e, i = 0; n && i < 4 && !radio; n = n.firstElementChild, i++) radio = parseFloat(getComputedStyle(n).borderTopLeftRadius) || 0;
  marco.style.setProperty('border-radius', `${Math.min(radio || 8, r.height / 2) + 3}px`, 'important');
}
function soltarFoco() {
  if (!actual) return;
  actual.removeAttribute('data-tele-foco');
  actual.style.removeProperty('outline');
}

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
  if (!lugar || location.href !== direccion) return;
  if (!tocado && dejado.has(location.href) && Date.now() - buscando < 3000) return; // se está cerrando una ficha: va a la tarjeta de donde se abrió
  const x = (lugar.left + lugar.right) / 2, y = (lugar.top + lugar.bottom) / 2;
  const zona = reproductor();
  const c = (zona ? botonesDeVideo(zona) : candidatos()).find(c => c.r.left <= x && c.r.right >= x && c.r.top <= y && c.r.bottom >= y);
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
    if (!actual && !lugar) {
      primero();
      if (!actual || !grande(caja(actual)) && !enGrupo({ r: caja(actual) }, candidatos())) return;
    }
    if (actual) lugar = caja(actual);
    const antes = actual;
    const vuelta = paso[1] && regreso?.a === actual && regreso.dy === -paso[1] && regreso.de.isConnected &&
      candidatos().some(c => c.e === regreso.de) ? regreso.de : null;
    const e = vuelta || await (actual && barra(actual) ? desdeBarra(paso) : paso[0] ? enFila(paso) : entreFilas(paso));
    // En una lista de canciones, a la derecha están los controles de lo que suena, sin bajar por toda la lista
    if (!e && paso[0] > 0 && FILAS && actual?.matches(FILAS) && !barra(actual)) {
      const suena = candidatos().find(c => c.barra && /^\W*(pausar?|pause|reproducir|play)\W*$/i.test(nombreDe(c.e)));
      if (suena) return elegir(suena.e);
    }
    regreso = paso[1] && e && antes ? { de: antes, a: e, dy: paso[1] } : null;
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
  const visible = r => Math.min(r.right, innerWidth) - Math.max(r.left, 0) > r.width * 0.9;
  if (c && visible(c.r)) return c.e;
  const nueva = await avanzarCarrusel(paso, lista, visible);
  if (nueva) return nueva;
  if (c) return c.e;
  // Ya no hay más: el menú lateral, si está de ese lado
  const lateral = mejor(candidatos().filter(c => c.barra && !esAncha(c.barra)), lugar, paso)?.e;
  // En una lista o un menú que no comparte renglón con lo de al lado: lo más cercano a la vista
  return lateral || (fila || !enLista(lista) ? null : mejor(lista.filter(c => !flechaDeCarrusel(c.e)), lugar, paso, true)?.e);
}

// En la orilla de un carrusel: lo mueve como lo haría su propio botón y toma la primera tarjeta nueva
async function avanzarCarrusel(paso, lista, visible) {
  const previa = actual?.isConnected ? actual : null, antes = lugar;
  let boton = previa && flechaDeFila(previa, paso);
  if (previa && !boton) { // algunas páginas crean sus flechas al pasar el puntero
    const fila = filas(previa)[0];
    if (!fila) return null;
    const r = caja(previa), datos = { bubbles: true, composed: true, view: window, clientX: (r.left + r.right) / 2, clientY: (r.top + r.bottom) / 2 };
    fila.dispatchEvent(new PointerEvent('pointerover', { ...datos, pointerType: 'mouse' }));
    fila.dispatchEvent(new MouseEvent('mouseover', datos));
    await pausa(200);
    boton = previa.isConnected && flechaDeFila(previa, paso);
  }
  boton ||= mejor(lista.filter(c => flechaDeCarrusel(c.e)), lugar, paso)?.e;
  const zonas = previa ? filas(previa) : [];
  const enBanda = r => Math.min(r.bottom, antes.bottom) - Math.max(r.top, antes.top) > Math.min(r.height, antes.bottom - antes.top) * 0.5;
  const tarjetas = () => candidatos().filter(o => !o.barra && !flechaDeCarrusel(o.e) && o.e !== boton && enBanda(o.r) && parecidos(o.r, { width: antes.right - antes.left, height: antes.bottom - antes.top }));
  const muestra = tarjetas().map(c => c.e);
  const posicion = () => muestra.map(e => e.isConnected ? caja(e).left : 1e5);
  const igual = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 4);
  const quieto = posicion();
  if (boton) boton.click();
  else {
    // Sin botón: la fila puede moverse por código aunque no tenga barra de desplazamiento
    const fila = zonas.find(p => getComputedStyle(p).overflowX === 'hidden' && p.scrollWidth > p.clientWidth + 4);
    if (!fila) return null;
    fila.scrollBy({ left: paso[0] * fila.clientWidth * 0.8, behavior: 'instant' });
  }
  // Espera a que empiece y a que termine de moverse
  let anterior = quieto, iguales = 0;
  for (let i = 0; i < 25; i++) {
    await pausa(100);
    const ahora = posicion();
    iguales = igual(ahora, anterior) ? iguales + 1 : 0;
    anterior = ahora;
    if (igual(ahora, quieto) ? i >= 8 : iguales >= 2) break;
  }
  if (igual(anterior, quieto)) return null; // no se movió: es el final
  const nuevas = tarjetas().filter(o => visible(o.r) && o.e !== previa);
  // La que sigue de donde estaba o, si esa ya no existe, la primera de la nueva parte
  if (previa?.isConnected && caja(previa).width) {
    const sigue = mejor(nuevas, caja(previa), paso);
    if (sigue) return sigue.e;
    if (visible(caja(previa))) return null; // era la última y sigue a la vista
  }
  return nuevas.sort((a, b) => (a.r.left - b.r.left) * paso[0])[0]?.e;
}

// Los contenedores de una tarjeta que miden como un solo renglón
function filas(e) {
  const alto = caja(e).height, lista = [];
  for (let p = padre(e); p && p !== document.body; p = padre(p)) {
    const r = p.getBoundingClientRect();
    if (r.height > alto * 2.2) break;
    if (r.width > caja(e).width * 1.8) lista.push(p);
  }
  return lista;
}

// El botón que mueve esa fila hacia ese lado, aunque la página lo esconda mientras no haya puntero
function flechaDeFila(e, [dx]) {
  const r = caja(e);
  for (const fila of filas(e)) {
    const f = fila.getBoundingClientRect();
    for (const raiz of raices(fila)) {
      for (const b of raiz.querySelectorAll('button,[role=button],[class*=handle i],[class*=arrow i],[class*=paddle i]')) {
        if (b.disabled || b.getAttribute('aria-disabled') === 'true' || b.closest('a[href]') || b.querySelector('a[href],img,video') || b.textContent.trim().length > 2) continue;
        const q = b.getBoundingClientRect(), nombre = `${b.className} ${b.dataset.testid || ''} ${b.dataset.uia || ''} ${b.dataset.automationId || ''} ${b.getAttribute('aria-label') || ''}`;
        if (q.width > innerWidth * 0.12) continue;
        const siguiente = /next|right|siguiente|derecha/i.test(nombre), previo = /prev|left|anterior|izquierda/i.test(nombre);
        const centro = (q.left + q.right) / 2;
        // Sin nombre claro: un botón en la orilla de la fila, a la altura de las tarjetas
        const orilla = q.height > r.height * 0.4 && q.bottom > r.top && q.top < r.bottom &&
          (dx > 0 ? centro > Math.min(f.right, innerWidth) - innerWidth * 0.1 : centro < Math.max(f.left, 0) + innerWidth * 0.1);
        if (siguiente !== previo ? siguiente === dx > 0 : orilla) return b;
      }
    }
  }
  return null;
}

// Si lo elegido es un renglón de una lista vertical, como un menú. Una fila de perfiles o un botón suelto no lo es
function enLista(lista) {
  // Con otra igual a su lado es una fila, aunque haya más filas debajo
  if (lista.some(({ e, r }) => e !== actual && Math.min(r.bottom, lugar.bottom) - Math.max(r.top, lugar.top) > r.height * 0.7 &&
    parecidos(r, { width: lugar.right - lugar.left, height: lugar.bottom - lugar.top }))) return false;
  return lista.some(({ e, r }) => e !== actual && Math.abs(r.left - lugar.left) < 8 &&
    Math.abs(r.height - (lugar.bottom - lugar.top)) < r.height * 0.5 &&
    Math.max(r.top - lugar.bottom, lugar.top - r.bottom) < r.height * 2.5);
}

// En una barra: primero lo suyo; al salir, la tarjeta donde estaba
function desdeBarra(paso) {
  const propia = barra(actual), lista = candidatos();
  const suyas = lista.filter(c => c.barra === propia), menu = ruedaDeBarra(actual, propia);
  const dentro = menu && mejor(suyas.filter(c => contiene(menu, c.e)), lugar, paso) || mejor(suyas, lugar, paso);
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

// Fila de tres o más iguales, como los perfiles, aunque sean chicos
const enGrupo = (c, lista) => c.r.height > innerHeight * 0.1 && lista.filter(o => parecidos(o.r, c.r) && Math.abs(o.r.top - c.r.top) < c.r.height * 0.3).length > 2;

let provisional = false; // lo elegido al abrir puede cambiar por algo mejor que tarde en cargar

// Al abrir una pantalla: la tarjeta de donde se vino, o lo más usual ahí
const lejos = (a, b) => Math.abs(a.left - b.left) + Math.abs(a.top - b.top);
function primero(lista = candidatos(), soloSeguro = false) {
  const vino = !tocado && dejado.get(location.href);
  const vuelta = vino && (lista.find(c => c.e === vino.e) ||
    lista.filter(c => vino.href && c.e.href === vino.href).sort((a, b) => lejos(a.r, vino.r) - lejos(b.r, vino.r))[0]); // puede estar repetida en otra fila
  if (vino && !vuelta && Date.now() - buscando < 2500) return false; // la página todavía se está acomodando
  const [e, seguro] = vuelta ? [vuelta.e, true] : masUsual(lista);
  if (!e || soloSeguro && !seguro) return false;
  provisional = !seguro;
  if (e !== actual) elegir(e, !!vuelta || caja(e).top > innerHeight * 0.95);
  return true;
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
  const tomar = () => { e.preventDefault(); e.stopImmediatePropagation(); };
  if (teclaEnVideo(e, flecha, tomar)) return;
  if (flecha) { oprimido = null; tomar(); mover(e.key); return; }
  if (e.repeat) return tomar();
  if (!actual?.isConnected) { tomar(); primero(); return; }
  if (esCampo(actual)) {
    tomar();
    actual.focus();
    quitar(marco);
    chrome.runtime.sendMessage({ campo: true });
    return;
  }
  dejado.set(location.href, { e: actual, href: actual.href, r: caja(actual) });
  oprimido = { e: actual, cuando: Date.now() };
  // Un botón o enlace enfocado ya responde a Enter por su cuenta
  if (foco === actual && actual.matches('a[href],button,summary')) { e.stopImmediatePropagation(); return; }
  tomar();
  if (actual.localName === 'select') { // su lista la maneja Chromium: flechas y OK
    actual.focus({ preventScroll: true });
    try { actual.showPicker(); } catch { /* sin opciones */ }
    return;
  }
  loQueSeOprime(actual).click();
}
addEventListener('keydown', tecla, true);

// ---- Cambios de página ----
function empezar() {
  tocado = false;
  soltarFoco();
  ultimo = null;
  regreso = null;
  saltando = null;
  abierta = null;
  provisional = false;
  oprimido = null;
  habiaVideo = false;
  menuVideo = [];
  actual = null;
  lugar = null;
  quitar(marco);
  buscando = Date.now();
}

function dejarCampo() {
  const foco = enfocado();
  if (!esCampo(foco)) return false;
  foco.blur();
  if (app && !enVideo()) elegir(foco, false);
  return true;
}

let oprimido = null;    // lo último que se eligió con OK, mientras no se use otra flecha
let habiaVideo = false; // para notar cuándo empieza y cuándo se cierra un video en la misma dirección
let saltando = null; // { boton, antes }: el «Omitir» que está a la vista y lo que estaba elegido
let abierta = null;  // { ventana, antes }: la ventana emergente y lo que estaba elegido

// Al terminar un anuncio o cerrarse una ventana, el recuadro regresa a donde estaba
function regresar(antes) {
  if (antes?.isConnected && caja(antes).width) return elegir(antes, false);
  soltarFoco();
  actual = null;
  quitar(marco);
}

function atender(zona) {
  const boton = zona && botonSaltar(zona);
  if (boton && boton !== saltando?.boton) { // apareció: una sola vez, aunque ya se haya usado el control
    saltando = { boton, antes: saltando ? saltando.antes : actual };
    elegir(boton, false);
    return true;
  }
  if (saltando && !boton) {
    const { boton: viejo, antes } = saltando;
    saltando = null;
    if (!actual || actual === viejo) { regresar(antes); return true; }
  }
  const cerrando = !tocado && dejado.has(location.href) && Date.now() - buscando < 1500; // al regresar, la ficha tarda en irse
  const v = !menuVideo.length && !ocupado && !cerrando && ventana();
  if (v && v !== abierta?.ventana) {
    const e = masUsual(candidatos())[0];
    if (!e) return false; // aún se está dibujando
    abierta = { ventana: v, antes: abierta ? abierta.antes : actual, cuando: Date.now() };
    if (!contiene(v, actual)) elegir(e, false);
    return true;
  }
  if (v && usado < abierta.cuando && Date.now() - abierta.cuando < 10000 && actual && !esVer(actual)) {
    const e = masUsual(candidatos())[0]; // la ficha terminó de cargar y ya tiene su «Reproducir»
    if (e && e !== actual && esVer(e)) { elegir(e, false); return true; }
  }
  if (abierta && !v) {
    const { ventana: vieja, antes } = abierta;
    abierta = null;
    if (!actual?.isConnected || contiene(vieja, actual) || !caja(actual).width) { regresar(antes); if (!actual) lugar = null; return true; }
  }
  return false;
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
  if (principal) llenar();
  if (actual) dibujar();
  const zona = reproductor();
  if (zona && !habiaVideo) {
    // Empezó un video encima de la página, sin cambiar de dirección, como en Apple TV
    if (actual && !contiene(zona, actual)) { soltarFoco(); actual = null; quitar(marco); }
    oprimido = null;
    abierta = null; // la ventana que se abrió era el propio reproductor, antes de cargar
  } else if (!zona && habiaVideo && !actual) {
    tocado = false; // se cerró: el recuadro regresa a la tarjeta de donde se abrió
    buscando = Date.now();
  } else if (oprimido && !zona && !actual && Date.now() - oprimido.cuando < 15000 && (!oprimido.e.isConnected || !caja(oprimido.e).width)) {
    empezar(); // con OK cambió toda la pantalla sin cambiar de dirección, como al elegir perfil en Netflix
  }
  habiaVideo = !!zona;
  if (principal && !esCampo(enfocado()) && atender(zona)) return;
  if (zona && !ventana()) {
    if (actual && !tocado && !contiene(zona, actual)) { soltarFoco(); actual = null; quitar(marco); } // empezó el video de la página recién abierta
    cuidarVideo(zona);
    if (!actual) buscando = 0;
    return;
  }
  // Página recién abierta: se espera un poco lo más usual, y si llega tarde se cambia mientras no se use el control
  const pasado = Date.now() - buscando;
  // Lo elegido antes de que la página tomara forma puede haber quedado en un botón cualquiera
  const flojo = provisional || actual && !abierta && !esVer(actual) && caja(actual).height < innerHeight * 0.1;
  if (principal && !tocado && pasado < 30000 && (!actual || flojo) && !esCampo(enfocado()) && document.readyState !== 'loading' &&
    !(pasado < 8000 && !dejado.has(location.href) && [...document.querySelectorAll('video')].some(v => grande(v.getBoundingClientRect())) && !esFicha())) {
    primero(undefined, pasado < 4000 || !!actual);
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
