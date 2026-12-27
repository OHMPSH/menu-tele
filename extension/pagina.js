// El tamaño, el puntero, y pausar o salir de un video. El modo app está en foco.js.
// No lee textos, contraseñas ni cookies, y no manda nada fuera de Tele.
const principal = window === top;
let espera = 3000;
let reloj, avisado = 0;

// Una capa transparente sin puntero tapa la página mientras no se usa. Así también se esconden los
// controles del reproductor que se quedaban fijos por tener el puntero encima.
const capa = document.createElement('div');
capa.popover = 'manual'; // queda encima incluso del video a pantalla completa
capa.id = 'tele-capa';

// Las transiciones entre páginas quedan por encima de la capa: ahí lo esconde este atributo
const sinPuntero = si => document.documentElement?.toggleAttribute('data-tele-sin-puntero', si);
if (principal) sinPuntero(true); // hasta que se mueva

const tapada = () => capa.isConnected && capa.matches(':popover-open');

function ocultar() {
  if (!document.documentElement) return;
  sinPuntero(true);
  if (!capa.isConnected) document.documentElement.append(capa);
  if (capa.matches(':popover-open')) capa.hidePopover(); // si algo se abrió después, vuelve a quedar arriba
  capa.showPopover();
}

function mostrar(clic) {
  if (app && !clic) return ocultar(); // con las flechas no se ve; un clic de un ratón de verdad sí lo muestra
  sinPuntero(false);
  if (capa.isConnected && capa.matches(':popover-open')) capa.hidePopover();
  clearTimeout(reloj);
  if (espera) reloj = setTimeout(ocultar, espera);
}

function moverse(e) {
  if (e.type === 'mousemove' && !e.movementX && !e.movementY) return; // no se movió: cambió la página
  if (principal) {
    if (!app || e.type === 'mousedown' || !tapada()) mostrar(true);
    return;
  }
  if (e.timeStamp - avisado < 500) return;
  avisado = e.timeStamp;
  chrome.runtime.sendMessage({ movio: true });
}
addEventListener('mousemove', moverse, { capture: true, passive: true });
addEventListener('mousedown', moverse, { capture: true, passive: true });
if (principal) document.addEventListener('fullscreenchange', () => { if (capa.matches(':popover-open')) ocultar(); });

// Hay reproductores, como el de Apple TV, dentro de componentes: ahí se busca de vez en cuando
let hondos = [], buscados = 0;
function videos() {
  const lista = [...document.querySelectorAll('video')];
  if (app && performance.now() - buscados > 1500) {
    buscados = performance.now();
    hondos = [...raices(document)].filter(r => r !== document).flatMap(r => [...r.querySelectorAll('video')]);
  }
  return lista.concat(hondos.filter(v => v.isConnected));
}

function videoALaVista() {
  if (SITIO.video && !SITIO.video.test(location.pathname)) return undefined; // solo son avances
  return videos().find(v => {
    const r = v.getBoundingClientRect();
    // Mientras carga, al adelantar, sigue siendo el mismo video. Un avance sin sonido detrás de una portada no es un reproductor
    if (v.muted && !document.fullscreenElement && !/\/(watch|play|player|video)\b/.test(location.pathname)) return false;
    return (v.readyState > 1 || v.currentTime > 0 || v.seeking) && r.width * r.height > innerWidth * innerHeight * 0.4;
  });
}

chrome.runtime.onMessage.addListener((m, _, responder) => {
  if (m === 'movio') {
    if (!app || !tapada()) mostrar(true);
  } else if (m === 'mostrar') {
    mostrar();
  } else if (m === 'pausar') {
    const video = videoALaVista();
    if (!video) return;
    if (video.paused) video.play(); else video.pause();
    responder(true);
  } else if (m === 'atrasVideo') {
    if (app && atrasEnVideo()) responder(true);
  } else if (m.modo) {
    ponerModo(m.modo === 'app', m.avisar);
  } else if (m.baja) {
    window.focus();
    if (actual?.localName === 'iframe') mover(m.baja);
  } else if (m === 'dejarCampo') {
    dejarCampo();
  } else if (m === 'atras' && app && dejarCampo()) {
    responder({ completa: true });
  } else if (m === 'atras' && document.querySelector('select:open')) {
    document.querySelector('select:open').blur(); // Return cierra la lista
    responder({ completa: true });
  } else if (m === 'atras' && document.fullscreenElement) {
    document.exitFullscreen();
    responder({ completa: true });
  } else if (m === 'atras' || m === 'donde') {
    responder({ direccion: location.href, carga: performance.timeOrigin, entrada: window.navigation?.currentEntry?.key });
  }
});

function presentarse() {
  chrome.runtime.sendMessage({ pagina: true }).then(r => {
    if (!r) return;
    if (principal) {
      espera = r.puntero * 1000;
      document.documentElement.toggleAttribute('data-tele-grande', r.grande);
      if (espera) ocultar(); else mostrar();
    }
    ponerModo(r.modo === 'app');
  });
}
addEventListener('pageshow', e => { if (e.persisted) presentarse(); });
