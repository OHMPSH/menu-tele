// Abre y cierra los servicios. En las páginas solo interviene pagina.js.
let puerto;
let turno = Promise.resolve(); // un cierre a la vez

async function menus() {
  const vistas = await chrome.runtime.getContexts({ contextTypes: ['TAB'] });
  return vistas.map(v => v.tabId);
}

// Los botones flotantes solo se ven fuera del menú
async function actualizar() {
  const delMenu = await menus();
  const activas = await chrome.tabs.query({ active: true });
  const servicio = activas.find(t => !delMenu.includes(t.id));
  puerto?.postMessage({ ver: !!servicio, modo: servicio && await modoDe(servicio) });
}

// Deja solo el menú. Las sesiones viven en el perfil, así que no se pierden.
const cerrar = quedarse => { turno = turno.then(() => dejarMenu(quedarse)).catch(console.warn); };

async function dejarMenu(quedarse) {
  const delMenu = await menus();
  let id = quedarse ?? delMenu[0];
  if (id === undefined) id = (await chrome.tabs.create({ url: 'menu.html' })).id;
  const menu = await chrome.tabs.update(id, { active: true });
  await chrome.windows.update(menu.windowId, { focused: true });
  const otras = (await chrome.tabs.query({})).filter(t => t.id !== id);
  for (const t of otras) {
    // Descartarla primero evita que un «¿Salir del sitio?» detenga el cierre
    const descartada = await chrome.tabs.discard(t.id).catch(() => null);
    await chrome.tabs.remove(descartada?.id ?? t.id).catch(console.warn);
  }
  actualizar();
}

// En la tele las páginas se ven más grandes (tamano.txt); en la pantalla táctil, normales
const tamanos = new Map();
const datos = fetch('datos.json').then(r => r.json());

// Modo app o puntero: se recuerda por servicio. Fuera de los sitios de servicios.txt siempre es puntero.
const sitio = url => { try { return new URL(url).hostname.split('.').slice(-2).join('.'); } catch { return ''; } };
const abiertos = new Map(); // pestaña: dirección del servicio

async function modoDe(pestana, url = pestana.url || pestana.pendingUrl) {
  const { servicios } = await datos;
  const servicio = abiertos.get(pestana.id) || servicios.find(s => sitio(s.url) === sitio(url))?.url;
  if (!servicio || sitio(url) && sitio(url) !== sitio(servicio)) return 'puntero';
  const { width } = await chrome.windows.get(pestana.windowId);
  if (width < 1280) return 'puntero'; // la pantalla táctil no usa control
  return (await chrome.storage.local.get(servicio))[servicio] || 'app';
}

async function cambiarModo() {
  const [activa] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const servicio = activa && abiertos.get(activa.id);
  if (!servicio) return;
  const modo = await modoDe(activa) === 'app' ? 'puntero' : 'app';
  await chrome.storage.local.set({ [servicio]: modo });
  chrome.tabs.sendMessage(activa.id, { modo: await modoDe(activa), avisar: true }).catch(() => {});
  if (modo === 'puntero') chrome.tabs.sendMessage(activa.id, 'mostrar', { frameId: 0 }).catch(() => {});
  actualizar();
}

async function abrir(url, zoom) {
  const pestana = await chrome.tabs.create({ url });
  tamanos.set(pestana.id, zoom || 1);
  abiertos.set(pestana.id, url);
  actualizar();
  ajustar(pestana);
}

async function ajustar(pestana) {
  const { puntero } = await datos;
  const { width } = await chrome.windows.get(pestana.windowId);
  const grande = width >= 1280;
  const zoom = grande && tamanos.get(pestana.id) || 1;
  if (Math.abs(await chrome.tabs.getZoom(pestana.id) - zoom) > 0.01) await chrome.tabs.setZoom(pestana.id, zoom);
  return { puntero, grande };
}

// OK con el puntero escondido: pausa o sigue el video; si no hay, solo muestra el puntero
async function pausar() {
  const [activa] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!activa || (await menus()).includes(activa.id)) return;
  const hecho = await chrome.tabs.sendMessage(activa.id, 'pausar').catch(() => false);
  if (hecho) return;
  await chrome.tabs.sendMessage(activa.id, 'mostrar', { frameId: 0 }).catch(() => {});
  puerto?.postMessage({ puntero: true });
}

// Un paso atrás: sale de la pantalla completa del video, o regresa a la página anterior, o vuelve al menú
let volviendo = false;

async function volver() {
  if (volviendo) return;
  volviendo = true;
  try {
    const [activa] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!activa || (await menus()).includes(activa.id)) return;
    const preguntar = m => chrome.tabs.sendMessage(activa.id, m, { frameId: 0 }).catch(() => null);
    if (await chrome.tabs.sendMessage(activa.id, 'atrasVideo').catch(() => false)) return; // cerró un menú o los controles
    const antes = await preguntar('atras');
    if (antes?.completa) return;
    await chrome.tabs.goBack(activa.id);
    if (antes) vigilarCiclo(activa.id, antes, preguntar);
  } catch {
    // Sin página anterior: si era una pestaña aparte (un enlace o anuncio) se cierra solo esa
    const delMenu = await menus();
    const [activa, ...resto] = (await chrome.tabs.query({})).filter(t => !delMenu.includes(t.id)).sort((a, b) => b.active - a.active);
    if (resto.length) {
      const descartada = await chrome.tabs.discard(activa.id).catch(() => null);
      await chrome.tabs.update(resto.find(t => t.id === activa.openerTabId)?.id ?? resto[0].id, { active: true });
      chrome.tabs.remove(descartada?.id ?? activa.id).catch(console.warn);
    } else cerrar();
  } finally {
    volviendo = false;
  }
}

// Si la página anterior reenvía a la misma (inicios de sesión), regresar no lleva a ningún lado: al menú
async function vigilarCiclo(id, antes, preguntar) {
  for (let i = 0; i < 8; i++) {
    await new Promise(r => setTimeout(r, 700));
    const pestana = await chrome.tabs.get(id).catch(() => null);
    if (!pestana?.active) return;
    if (i > 1 && pestana.status === 'complete') break;
  }
  const ahora = await preguntar('donde');
  const otraEntrada = ahora?.carga === antes.carga && ahora?.entrada !== antes.entrada;
  if (ahora?.direccion === antes.direccion && !otraEntrada) cerrar();
}

// Cierra Tele por completo, para que Chromium guarde todo antes de terminar
async function salir() {
  cerrar();
  await turno;
  chrome.tabs.remove((await chrome.tabs.query({})).map(t => t.id));
}

// El teclado en pantalla queda debajo de la pantalla completa: se sale de ella mientras se usa
async function hacerEspacio(conTeclado) {
  const [activa] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (activa && !conTeclado) chrome.tabs.sendMessage(activa.id, 'dejarCampo').catch(() => {});
  if (activa) chrome.windows.update(activa.windowId, { state: conTeclado ? 'maximized' : 'fullscreen' });
}

function conectar() {
  puerto = chrome.runtime.connectNative('tele.cerrar');
  puerto.onMessage.addListener(m => {
    if (m.cerrar) cerrar();
    if (m.salir) salir();
    if (m.volver) volver();
    if (m.modo) cambiarModo();
    if (m.pausar) pausar();
    if ('teclado' in m) hacerEspacio(m.teclado);
  });
  puerto.onDisconnect.addListener(() => {
    puerto = undefined;
    setTimeout(conectar, 2000);
  });
  actualizar();
}

chrome.commands.onCommand.addListener(c => { if (c === 'cerrar') cerrar(); });
chrome.tabs.onActivated.addListener(actualizar);
chrome.tabs.onRemoved.addListener(actualizar);
chrome.windows.onFocusChanged.addListener(actualizar);
chrome.runtime.onMessage.addListener((m, origen, responder) => {
  if (m.abrir) abrir(m.abrir, m.zoom);
  if (m.pagina) {
    Promise.all([ajustar(origen.tab), modoDe(origen.tab, origen.url)]).then(([r, modo]) => responder({ ...r, modo }));
    if (!origen.frameId) actualizar();
    return true;
  }
  if (m.movio) chrome.tabs.sendMessage(origen.tab.id, 'movio', { frameId: 0 }).catch(() => {});
  if (m.sube) chrome.tabs.sendMessage(origen.tab.id, { baja: m.sube }, { frameId: 0 }).catch(() => {});
  if (m.campo) puerto?.postMessage({ teclado: true });
  if (m.menu) cerrar(origen.tab.id);
  if (m.salir) salir();
});
conectar();
// Al arrancar, Chromium pide el menú antes de tener lista la extensión: aquí se abre
menus().then(m => { if (!m.length) cerrar(); });
