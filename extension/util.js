// Qué vale la pena elegir con las flechas y dónde empieza el recuadro en cada pantalla.
// Aquí se corrige todo lo que dependa de palabras o de un sitio. Los textos se miran en el momento: no se guardan ni se envían.

// Ver algo ya
const VER = /^\W*(reproducir|continuar|reanudar|ver ahora|ver (el )?(episodio|película|serie)|(empezar|comenzar|volver) a (ver|reproducir)|ver de nuevo|play|resume|watch now|watch (the )?(episode|movie)|start watching|watch again|continue|escuchar)\b/i;
// Botones útiles además de las tarjetas
const UTIL = /mi lista|my list|watchlist|más tarde|watch later|temporada|season|episodi|episode|tr[áa]iler|avance|buscar|search|categor|género|genre|perfil|profile|cerrar|close|atr[áa]s|back|volver|omitir|saltar|skip|siguiente|next|información|details|detalles|more info|aceptar|accept|rechazar|reject|permitir|allow|ajustes|settings|inicio|home|iniciar sesión|sign in|log in|mostrar más|ver todo|show more|see all|view all|añadir|agregar|add to|aleatorio|shuffle/i;
// Lo que no interesa, aunque esté en una barra
const NUNCA = /agregar a la fila|add to queue|ver m[aá]s tarde|watch later|^\W*(más|more)\W*$|^\W*(abrir|open) (en|in)\b|\bsonido\b|unmute|silenciar|centro de anuncios|ad cent(er|re)|más (acciones|opciones)|more (actions|options)|menú de acci|action menu|compartir|\bshare\b|me gusta|\b(dis)?likes?\b|denunciar|\breport\b|coment|comment|notificaci|notification|\bcrear\b|\bcreate\b|súper gracias|\bthanks\b|recortar|\bclip\b|descargar|download/i;
const DESTINO_NUNCA = /^(mailto|tel):|\/(@|channel\/|c\/|user\/|hashtag\/|artists?\/|person\/|people\/|name\/|privacy|terms|legal|help|ayuda|about|careers|press)|\b(facebook|instagram|twitter|tiktok|linkedin|pinterest|threads)\.(com|net)|\/\/x\.com/i;
const PIE = 'footer,[role=contentinfo]';
const MENU = 'nav,header,[role=navigation],[role=banner],[role=tablist],[role=search],[role=menu],[role=listbox]';
const OPCION = '[role=tab],[role=menuitem],[role=menuitemradio],[role=menuitemcheckbox],[role=option],[role=checkbox],[role=switch],[role=radio],select';
// Lo que cobra, borra o cierra la sesión: el recuadro nunca empieza ahí
const CUIDADO = /comprar|alquil|rentar|\b(buy|rent|purchase|order|pay)\b|pagar|suscri|subscri|prueba (premium )?grat|per[ií]odo de prueba|free trial|únete|\bjoin\b|contratar|eliminar|borrar|quitar|delete|remove|cerrar sesión|cancelar (el |la |tu )?(plan|membres)|(sign|log) ?out/i;
const SALIDA = /^\W*(cancelar|cerrar|ahora no|no,? gracias|no|más tarde|volver|atrás|cancel|close|not now|no,? thanks|later|dismiss|back|skip|omitir)\W*$/i;
const ACEPTAR = /^\W*(aceptar|continuar|sí|ok|okay|entendido|listo|seguir viendo|accept|continue|yes|got it|done|keep watching)\b/i;
// «Omitir» que aparece solo un momento: anuncio, intro, resumen o el episodio que sigue
const SALTAR = /\b(saltar|omitir|skip)\b/i;
const NO_ES_SALTAR = /\d+\s*(s\b|seg|sec)|adelante|atrás|forward|backward|navega|naviga|contenido|content/i;
const SEGUIR = /^\W*(siguiente episodio|next episode|ver siguiente)/i;

const FICHA = /\/(title|titles|detail|details|movies?|peliculas?|series?|shows?|episodes?|entity|entity-[\w-]+|album|playlist|watch\/[a-z])\b/i;
const BUSCAR = /\/(search|buscar|results|s)\b/i;

// Ajustes por sitio. ficha: dirección de una película o serie; no: lo que nunca se elige; si: lo que siempre se puede elegir;
// video: dónde está el reproductor de verdad; llenar: el reproductor que se deja del tamaño de la pantalla;
// filas: renglones que son una sola parada, con lo que se oprime adentro
const SITIOS = {
  'youtube.com': {
    ficha: /^$/, // al abrir un video empieza solo
    reproductor: '#movie_player', teclas10: 'jl',
    no: 'ytd-channel-name a,#avatar-link,#owner,#description,ytd-text-inline-expander,ytd-comments,ytd-menu-renderer,ytd-notification-topbar-button-renderer,ytd-metadata-row-container-renderer,ytd-reel-player-overlay-renderer #metapanel',
    si: 'yt-chip-cloud-chip-renderer button,chip-shape button',
  },
  // Los avances de Netflix en el inicio y en la ficha a veces traen sonido, pero el reproductor solo está en /watch
  'netflix.com': { ficha: /\/title\/|[?&]jbv=/, video: /^\/watch\//, no: '[data-uia=thumbs-rate-button],[data-uia^=audio-toggle],.previewModal--tags a,.about-wrapper a,.member-footer a' },
  'primevideo.com': { ficha: /\/detail\// },
  'amazon.com': { ficha: /\/(detail|dp)\// },
  'disneyplus.com': { ficha: /\/(browse\/entity|movies|series)[-/]/ },
  'crunchyroll.com': { ficha: /\/(series|watch\/musicvideo)\//, no: '[data-t=footer],[data-t=star-rating-button],[data-t=share-btn]',
    video: /\/watch\//, llenar: '.video-player-wrapper' },
  'tv.apple.com': { ficha: /\/(movie|show|episode|sporting-event)\//, no: 'a[href*="/person/"]' },
  'music.apple.com': { ficha: /\/(album|playlist|station)\//, no: 'a[href*="/artist/"]:not(.product-lockup__link),amp-lcd',
    filas: { '.songs-list-row': '.play-button', '.library-pin': '.library-pin__action' } },
};
const SITIO = Object.entries(SITIOS).find(([s]) => location.hostname === s || location.hostname.endsWith('.' + s))?.[1] || {};

const FILAS = Object.keys(SITIO.filas || {}).join();
const loQueSeOprime = e => { for (const [fila, boton] of Object.entries(SITIO.filas || {})) if (e.matches(fila)) return e.querySelector(boton) || e; return e; };

const esFicha = () => (SITIO.ficha || FICHA).test(location.pathname + location.search);
const esBusqueda = () => BUSCAR.test(location.pathname);

const nombreDe = e => (e.getAttribute('aria-label') || e.innerText || e.title || e.value || '').trim().slice(0, 80);
const seAsciende = (e, selector) => { for (; e; e = padre(e)) if (e.matches?.(selector)) return true; return false; };
const esVer = e => VER.test(nombreDe(e)) && !CUIDADO.test(nombreDe(e)) && !/tr[áa]iler|avance/i.test(nombreDe(e));

// Deja solo lo útil. En una pantalla sin contenido (cuenta, inicio de sesión, pago, avisos) deja todo
function utiles(lista) {
  const tarjetas = lista.filter(c => grande(c.r) && c.e.localName !== 'iframe' && !c.barra);
  // El título o el autor debajo de una portada que ya se puede elegir, y el encabezado de una fila
  const lleva = tarjetas.filter(t => t.e.matches('a[href]'));
  lista = lista.filter(({ e, r, barra: b }) => b || e === actual || !e.matches('a[href]') || r.height >= 36 || esVer(e) || !lleva.length ||
    !e.closest('h1,h2,h3') && !lleva.some(t => t.e.href === e.href ||
      r.top - t.r.bottom > -6 && r.top - t.r.bottom < 60 && r.left > t.r.left - 12 && r.right < t.r.right + 12));
  const formulario = lista.some(c => c.e.matches('input[type=password],input[type=email],input[type=tel]'));
  if (formulario || !esFicha() && tarjetas.length < 3 && !lista.some(c => esVer(c.e)) && !videoALaVista()) return lista;
  const zona = reproductor();
  const grupos = new Map(); // elementos de la misma altura en el mismo renglón
  for (const c of lista) {
    const clave = `${Math.round(c.r.top / 6)} ${Math.round(c.r.height / 6)}`;
    grupos.set(clave, (grupos.get(clave) || 0) + 1);
  }
  const queda = lista.filter(c => {
    const { e, r } = c;
    if (c.e === actual && !c.r) return true;
    if (e.localName === 'iframe' || esCampo(e) || zona && contiene(zona, e) || flechaDeCarrusel(e)) return true;
    if (FILAS && e.matches(FILAS)) return true;
    if (SITIO.no && seAsciende(e, SITIO.no)) return false;
    if (SITIO.si && e.matches(SITIO.si)) return true;
    if (seAsciende(e, PIE)) return false;
    const tarjeta = grande(r);
    if (!tarjeta && e.href && DESTINO_NUNCA.test(e.href)) return false;
    if (tarjeta) return true;
    const nombre = nombreDe(e);
    if (enGrupo(c, lista)) return true;
    if (NUNCA.test(nombre)) return false;
    // Botones encimados en una portada chica: la portada ya lleva ahí
    if (r.width < 26 && r.height < 26 && grupos.get(`${Math.round(r.top / 6)} ${Math.round(r.height / 6)}`) > 3) return false; // puntitos de un carrusel
    const x = (r.left + r.right) / 2, y = (r.top + r.bottom) / 2;
    if (tarjetas.some(t => t.r.width < innerWidth * 0.45 && x > t.r.left && x < t.r.right && y > t.r.top && y < t.r.bottom)) return false;
    if (esVer(e)) return true;
    if (e.href && tarjetas.some(t => t.e.href === e.href)) return false; // el título de una tarjeta que ya se puede elegir
    if (c.barra || e.matches(OPCION) || seAsciende(e, MENU)) return true;
    if (UTIL.test(nombre) || CUIDADO.test(nombre) && e.matches('button,[role=button],a[href]') && r.height > 24) return true;
    if (r.width > innerWidth * 0.3 && r.height > innerHeight * 0.05 && lista.filter(o => parecidos(o.r, r) && Math.abs(o.r.left - r.left) < 8).length > 2) return true; // episodios o canciones en lista
    return !e.href && !!nombre && grupos.get(`${Math.round(r.top / 6)} ${Math.round(r.height / 6)}`) > 2; // fila de categorías
  });
  return queda.length ? queda : lista;
}

// Dónde empieza el recuadro. Devuelve [elemento, si ya es seguro o conviene esperar a que cargue algo mejor]
function masUsual(lista) {
  const seguras = lista.filter(c => !anuncio(c.e) && !CUIDADO.test(nombreDe(c.e)) && !seAsciende(c.e, PIE) && !(c.e.href && DESTINO_NUNCA.test(c.e.href)));
  const aLaVista = seguras.filter(c => c.r.top >= -4 && c.r.top < innerHeight * 0.95 && c.r.left >= -4 && c.r.left < innerWidth);
  const orden = (a, b) => a.r.top - b.r.top || a.r.left - b.r.left;
  const emergente = ventana();
  if (emergente && !(esFicha() && seguras.some(c => esVer(c.e)))) return [deVentana(emergente, lista), true];
  const ver = seguras.filter(c => esVer(c.e) && !c.barra).sort(orden)[0];
  if (esFicha()) {
    if (ver) return [ver.e, true];
    const otra = aLaVista.filter(c => !c.barra).sort(orden);
    return [(otra.find(c => /tr[áa]iler|mi lista|watchlist/i.test(nombreDe(c.e))) || otra.find(c => grande(c.r)) || otra[0])?.e, false];
  }
  const fuera = aLaVista.filter(c => !c.barra);
  const perfil = fuera.filter(c => !grande(c.r) && enGrupo(c, lista)).sort(orden)[0];
  const portadas = l => l.filter(c => !c.barra && grande(c.r) && c.e.localName !== 'iframe').sort(orden)[0];
  // Si la primera pantalla es solo un anuncio grande, la portada que sigue más abajo
  const tarjeta = portadas(fuera) || !perfil && !ver && portadas(seguras.filter(c => c.r.top >= 0 && c.r.top < innerHeight * 2 && c.r.left >= -4));
  if (esBusqueda() && !tarjeta) {
    const campo = seguras.find(c => esCampo(c.e));
    if (campo) return [campo.e, false];
  }
  if (tarjeta) return [tarjeta.e, true];
  if (perfil) return [perfil.e, true];
  if (ver) return [ver.e, false];
  if (!fuera.length && Date.now() - buscando < 12000) return [null, false]; // solo hay barras: el contenido sigue cargando
  const resto = fuera.length ? fuera : aLaVista;
  return [(resto.find(c => c.e.localName === 'iframe') || resto.sort((a, b) => b.r.width * b.r.height - a.r.width * a.r.height)[0])?.e, false];
}

// La ventana emergente que está al frente
function ventana() {
  const video = videoALaVista(); // la que contiene el video no es un aviso: es el reproductor, como en Apple TV
  return [...document.querySelectorAll(EMERGENTE + ',[role=alertdialog]')].filter(e => !(video && contiene(e, video)) &&
    e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && caja(e).height > 20).pop() || null;
}

// En una ventana: ver, o su opción principal. Si cobra, borra o cierra sesión, la que cancela
function deVentana(emergente, lista) {
  const suyas = lista.filter(c => contiene(emergente, c.e));
  const ver = suyas.find(c => esVer(c.e) && !ACEPTAR.test(nombreDe(c.e)));
  if (ver) return ver.e;
  const sale = suyas.find(c => SALIDA.test(nombreDe(c.e))) || suyas.find(c => /cerrar|close|dismiss/i.test(nombreDe(c.e)) && !CUIDADO.test(nombreDe(c.e)));
  const delicada = CUIDADO.test((emergente.innerText || '').slice(0, 3000)) || suyas.some(c => CUIDADO.test(nombreDe(c.e)));
  const segura = suyas.filter(c => !CUIDADO.test(nombreDe(c.e)));
  if (delicada) return (sale || segura.find(c => !ACEPTAR.test(nombreDe(c.e))))?.e;
  return (segura.find(c => ACEPTAR.test(nombreDe(c.e))) || segura.find(c => c.e !== sale?.e && c.e.matches('button,[role=button],a[href]')) || segura[0] || sale)?.e;
}
