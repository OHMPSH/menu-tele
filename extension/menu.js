const nav = document.querySelector('nav');
const mensaje = document.getElementById('mensaje');
const botonOrdenar = document.getElementById('ordenar');
let ordenando = false;
let tomado = null;

// Todos los logos ocupan la misma área, sean anchos o altos, para que ninguno pese más
const AREA = .3;
const ANCHO_MAXIMO = .7;

function crearLogo(s) {
  if (!s.logo) {
    const inicial = document.createElement('span');
    inicial.className = 'inicial';
    inicial.textContent = [...s.nombre][0].toUpperCase();
    return inicial;
  }
  const logo = new Image();
  logo.alt = '';
  logo.draggable = false;
  logo.onload = () => {
    const ancho = Math.min(AREA * Math.sqrt(logo.naturalWidth / logo.naturalHeight), ANCHO_MAXIMO);
    logo.style.width = `${ancho * 100}%`;
  };
  logo.src = s.logo;
  return logo;
}

function crearBoton(s) {
  const boton = document.createElement('button');
  const mosaico = document.createElement('span');
  const nombre = document.createElement('span');
  boton.dataset.url = s.url;
  boton.dataset.nombre = s.nombre;
  boton.dataset.zoom = s.zoom;
  boton.setAttribute('aria-label', s.nombre);
  mosaico.className = 'mosaico';
  if (s.fondo) mosaico.style.setProperty('--fondo', s.fondo);
  mosaico.append(crearLogo(s));
  nombre.className = 'nombre';
  nombre.textContent = s.nombre;
  boton.append(mosaico, nombre);
  boton.addEventListener('click', () => tocar(boton));
  return boton;
}

function parrafo(texto) {
  const p = document.createElement('p');
  p.textContent = texto;
  return p;
}

function pintar() {
  nav.classList.toggle('ordenando', ordenando);
  nav.classList.toggle('moviendo', !!tomado);
  botonOrdenar.classList.toggle('activo', ordenando);
  botonOrdenar.querySelector('span').textContent = ordenando ? 'Listo' : 'Ordenar';
  mensaje.textContent = !ordenando ? ''
    : tomado ? `Elige el nuevo lugar de ${tomado.dataset.nombre}` : 'Elige la app que quieres mover';
}

function tomar(boton) {
  tomado?.classList.remove('tomado');
  tomado = boton;
  tomado?.classList.add('tomado');
  pintar();
}

async function mover(destino) {
  const lista = [...nav.children];
  const movido = tomado;
  if (lista.indexOf(movido) < lista.indexOf(destino)) destino.after(movido); else destino.before(movido);
  movido.focus();
  const urls = [...nav.children].map(b => b.dataset.url);
  let r;
  try { r = await chrome.runtime.sendNativeMessage('tele.cerrar', { ordenar: urls }); } catch { /* se avisa abajo */ }
  if (!r?.guardado) mensaje.textContent = 'No se pudo guardar el orden. Revisa que servicios.txt se pueda escribir.';
}

function tocar(boton) {
  if (!ordenando) {
    boton.classList.add('elegido');
    nav.classList.add('abriendo');
    chrome.runtime.sendMessage({ abrir: boton.dataset.url, zoom: Number(boton.dataset.zoom) });
  } else if (!tomado) {
    tomar(boton);
  } else {
    if (tomado !== boton) mover(boton);
    tomar(null);
  }
}

function cambiarModo() {
  ordenando = !ordenando;
  tomar(null);
}

function ponerHora() {
  const ahora = new Date();
  document.getElementById('hora').textContent = `${ahora.getHours()}:${String(ahora.getMinutes()).padStart(2, '0')}`;
  setTimeout(ponerHora, 60000 - ahora % 60000);
}

const flechas = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
const centro = b => { const r = b.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2]; };

function vecino(actual, d, opciones) {
  const [x, y] = centro(actual);
  let mejor, menor = Infinity;
  for (const b of opciones) {
    const [bx, by] = centro(b), dx = bx - x, dy = by - y;
    const avance = dx * d[0] + dy * d[1];
    const desvio = Math.abs(dx * d[1]) + Math.abs(dy * d[0]);
    // A los lados solo se mueve en la misma fila
    if (avance < 1 || (d[0] && desvio > 1)) continue;
    if (avance + desvio * 2 < menor) { menor = avance + desvio * 2; mejor = b; }
  }
  return mejor;
}

addEventListener('keydown', e => {
  if (e.key === 'Escape' && ordenando) return tomado ? tomar(null) : cambiarModo();
  const d = flechas[e.key];
  if (!d || e.altKey || e.ctrlKey) return;
  e.preventDefault();
  if (tomado) {
    const destino = vecino(tomado, d, nav.querySelectorAll('button'));
    if (destino) mover(destino);
    return;
  }
  const todos = [...document.querySelectorAll('button')];
  const actual = document.activeElement;
  (todos.includes(actual) ? vecino(actual, d, todos) : nav.querySelector('button') ?? todos[0])?.focus();
});

const sinRaton = () => document.documentElement.classList.remove('raton');
addEventListener('keydown', sinRaton, true);

// El ratón mueve el mismo enfoque que las flechas
let quieto;
addEventListener('pointermove', e => {
  if (!e.movementX && !e.movementY) return;
  document.documentElement.classList.add('raton');
  clearTimeout(quieto);
  quieto = setTimeout(sinRaton, 3000);
  if (e.pointerType === 'mouse' && !tomado) e.target.closest('button')?.focus({ preventScroll: true });
});

// Al volver de un servicio, el menú queda listo y con el último servicio marcado
document.addEventListener('visibilitychange', () => {
  sinRaton();
  if (document.hidden) return;
  nav.classList.remove('abriendo');
  nav.querySelector('.elegido')?.classList.remove('elegido');
});

botonOrdenar.addEventListener('click', cambiarModo);
const botonSalir = document.getElementById('salir');
botonSalir.addEventListener('click', () => chrome.runtime.sendMessage({ salir: true }));
// Al enfocar «Salir» se ve qué versión está instalada
botonSalir.addEventListener('focus', () => { if (!ordenando) mensaje.textContent = `Versión ${chrome.runtime.getManifest().version_name}`; });
botonSalir.addEventListener('blur', () => { if (!ordenando) pintar(); });

const { servicios, avisos, marca } = await (await fetch('datos.json')).json();
if (marca?.logo) {
  const logo = new Image();
  logo.alt = '';
  logo.draggable = false;
  logo.src = 'marca.png';
  document.querySelector('.marca').append(logo);
}
document.querySelector('.marca').append(marca?.texto || '');
nav.append(...servicios.map(crearBoton));
if (!servicios.length) nav.append(parrafo('No hay servicios. Agrega uno en servicios.txt y vuelve a abrir Tele.'));
document.getElementById('avisos').append(...avisos.map(parrafo));
ponerHora();
nav.querySelector('button')?.focus();
chrome.runtime.sendMessage({ menu: true });
