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

function ocultar() {
  if (!document.documentElement) return;
  if (!capa.isConnected) document.documentElement.append(capa);
  if (capa.matches(':popover-open')) capa.hidePopover(); // si algo se abrió después, vuelve a quedar arriba
  capa.showPopover();
}

function mostrar() {
  if (capa.isConnected && capa.matches(':popover-open')) capa.hidePopover();
  clearTimeout(reloj);
  if (espera) reloj = setTimeout(ocultar, espera);
}

function moverse(e) {
  if (e.type === 'mousemove' && !e.movementX && !e.movementY) return; // no se movió: cambió la página
  if (principal) return mostrar();
  if (e.timeStamp - avisado < 500) return;
  avisado = e.timeStamp;
  chrome.runtime.sendMessage({ movio: true });
}
addEventListener('mousemove', moverse, { capture: true, passive: true });
addEventListener('mousedown', moverse, { capture: true, passive: true });
if (principal) document.addEventListener('fullscreenchange', () => { if (capa.matches(':popover-open')) ocultar(); });

function videoALaVista() {
  return [...document.querySelectorAll('video')].find(v => {
    const r = v.getBoundingClientRect();
    return v.readyState > 1 && r.width * r.height > innerWidth * innerHeight * 0.4;
  });
}

chrome.runtime.onMessage.addListener((m, _, responder) => {
  if (m === 'movio' || m === 'mostrar') {
    mostrar();
  } else if (m === 'pausar') {
    const video = videoALaVista();
    if (!video) return;
    if (video.paused) video.play(); else video.pause();
    responder(true);
  } else if (m.modo) {
    ponerModo(m.modo === 'app', m.avisar);
  } else if (m.baja) {
    window.focus();
    if (actual?.localName === 'iframe') mover(m.baja);
  } else if (m === 'dejarCampo') {
    dejarCampo();
  } else if (m === 'atras' && app && dejarCampo()) {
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
