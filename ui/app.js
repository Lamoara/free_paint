const $ = (id) => document.getElementById(id);
const tauri = window.__TAURI__;
const mesa = $('mesa'), hoja = $('hoja'), lienzo = $('lienzo'), previa = $('previa');
const ctx = lienzo.getContext('2d', { willReadFrequently: true });
const pctx = previa.getContext('2d');

const MEMORIA_HISTORIAL = 400e6; // bytes
const LADO_MAX = 6000;
const COLORES = ['#000000', '#6b7074', '#ffffff', '#7a4a2b', '#e1323c', '#f58220', '#ffd02e', '#2e9e4f', '#18b3c7', '#2454e6', '#7b3fc4', '#f27ba9'];

let herramienta = 'pincel';
let color = [225, 50, 60];
let escala = 1;
let trazo = null;      // gesto de dibujo en curso
let flotante = null;   // contenido sin colocar (imagen, selección movida o pegado): { x, y, w, h, levantado, texto }
let seleccion = null;  // { path, x, y, w, h } en píxeles del lienzo
let portapapeles = null; // { lienzo, x, y, bytes, fuera }
let pasado = [], futuro = [];
let sinExportar = false;

/* ---------- Avisos ---------- */
let relojAviso;
function avisar(texto) {
  $('aviso').textContent = texto;
  $('aviso').hidden = false;
  clearTimeout(relojAviso);
  relojAviso = setTimeout(() => ($('aviso').hidden = true), 4500);
}

/* ---------- Color ---------- */
const aHex = (c) => '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
const deHex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

function ponerColor(c) {
  color = c.map((v) => Math.min(255, Math.max(0, Math.round(v) || 0)));
  ['r', 'g', 'b'].forEach((id, i) => {
    $(id).value = color[i];
    $(id + 'n').value = color[i];
    const con = (v) => `rgb(${color.map((x, j) => (j === i ? v : x))})`;
    $(id).style.setProperty('--pista', `linear-gradient(90deg, ${con(0)}, ${con(255)})`);
  });
  $('hex').value = aHex(color);
  const lineal = color.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const luz = 0.2126 * lineal[0] + 0.7152 * lineal[1] + 0.0722 * lineal[2];
  const raiz = document.documentElement.style;
  raiz.setProperty('--pintura', aHex(color));
  raiz.setProperty('--sobre', luz > 0.179 ? '#000' : '#fff');
}
['r', 'g', 'b'].forEach((id, i) => {
  const cambiar = (e) => ponerColor(color.map((v, j) => (j === i ? +e.target.value : v)));
  $(id).addEventListener('input', cambiar);
  $(id + 'n').addEventListener('change', cambiar);
});
$('hex').addEventListener('change', (e) => {
  let h = e.target.value.trim().replace(/^#?/, '#');
  if (/^#[\da-f]{3}$/i.test(h)) h = h.replace(/[\da-f]/gi, '$&$&');
  if (/^#[\da-f]{6}$/i.test(h)) ponerColor(deHex(h));
  else { ponerColor(color); avisar('Escribe el color como #RRGGBB, por ejemplo #2454e6'); }
});
for (const c of COLORES) {
  const b = document.createElement('button');
  b.style.setProperty('--c', c);
  b.title = c;
  b.setAttribute('aria-label', `Color ${c}`);
  b.onclick = () => ponerColor(deHex(c));
  $('botes').append(b);
}

/* ---------- Lienzo e historial ---------- */
const foto = () => ctx.getImageData(0, 0, lienzo.width, lienzo.height);

function medir(w, h) {
  lienzo.width = previa.width = w;
  lienzo.height = previa.height = h;
  $('medidas').textContent = `${w} × ${h} px`;
  encajar();
}
function encajar() {
  const { clientWidth: W, clientHeight: H } = mesa;
  escala = Math.min(1, Math.max(50, W - 40) / lienzo.width, Math.max(50, H - 40) / lienzo.height);
  const w = lienzo.width * escala, h = lienzo.height * escala;
  Object.assign(hoja.style, {
    width: w + 'px', height: h + 'px',
    left: Math.round((W - w) / 2) + 'px', top: Math.round((H - h) / 2) + 'px',
  });
  pintarFlotante();
  pintarSeleccion();
}
function refrescarHistorial() {
  $('deshacer').disabled = !pasado.length && !flotante;
  $('rehacer').disabled = !futuro.length;
}
/** Guarda el estado actual; hay que llamarla justo antes de modificar el lienzo. */
function recordar() {
  pasado.push(foto());
  futuro = [];
  let bytes = pasado.reduce((s, f) => s + f.data.length, 0);
  while (bytes > MEMORIA_HISTORIAL && pasado.length > 1) bytes -= pasado.shift().data.length;
  sinExportar = true;
  refrescarHistorial();
}
function viajar(de, a) {
  if (trazo) return;
  if (flotante) return descartar();
  const f = de.pop();
  quitarSeleccion();
  if (!f) return;
  a.push(foto());
  if (f.width !== lienzo.width || f.height !== lienzo.height) medir(f.width, f.height);
  ctx.putImageData(f, 0, 0);
  sinExportar = true;
  refrescarHistorial();
}
const deshacer = () => viajar(pasado, futuro);
const rehacer = () => viajar(futuro, pasado);

function lienzoBlanco(w, h) {
  medir(w, h);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, w, h);
}

/* ---------- Dibujo ---------- */
function punto(e) {
  const r = hoja.getBoundingClientRect();
  return { x: (e.clientX - r.left) / escala, y: (e.clientY - r.top) / escala };
}
function preparar(c) {
  const tinta = herramienta === 'goma' ? '#fff' : aHex(color);
  c.strokeStyle = c.fillStyle = tinta;
  c.lineWidth = +$('grosor').value;
  c.lineCap = 'round';
  c.lineJoin = herramienta === 'rect' ? 'miter' : 'round';
}
/** Pincel: curva suave que pasa por los puntos medios entre muestras. */
function avanzarPincel(p) {
  const { ultimo, medio } = trazo;
  const m = { x: (ultimo.x + p.x) / 2, y: (ultimo.y + p.y) / 2 };
  ctx.beginPath();
  ctx.moveTo(medio.x, medio.y);
  ctx.quadraticCurveTo(ultimo.x, ultimo.y, m.x, m.y);
  ctx.stroke();
  trazo.ultimo = p;
  trazo.medio = m;
}
function dibujarForma(c, a, b, exacta) {
  let dx = b.x - a.x, dy = b.y - a.y;
  if (exacta) {
    if (herramienta === 'linea') {
      const paso = Math.PI / 4, largo = Math.hypot(dx, dy);
      const ang = Math.round(Math.atan2(dy, dx) / paso) * paso;
      dx = Math.cos(ang) * largo;
      dy = Math.sin(ang) * largo;
    } else {
      const lado = Math.max(Math.abs(dx), Math.abs(dy));
      dx = dx < 0 ? -lado : lado;
      dy = dy < 0 ? -lado : lado;
    }
  }
  preparar(c);
  c.beginPath();
  if (herramienta === 'linea') {
    c.moveTo(a.x, a.y);
    c.lineTo(a.x + dx, a.y + dy);
    c.stroke();
    return;
  }
  if (herramienta === 'rect') c.rect(a.x, a.y, dx, dy);
  else c.ellipse(a.x + dx / 2, a.y + dy / 2, Math.abs(dx / 2), Math.abs(dy / 2), 0, 0, Math.PI * 2);
  if ($('relleno').checked) c.fill();
  else c.stroke();
}
const aMano = () => herramienta === 'pincel' || herramienta === 'goma';
const esSeleccion = () => herramienta === 'selrect' || herramienta === 'lazo';

function previsualizar() {
  pctx.clearRect(0, 0, previa.width, previa.height);
  dibujarForma(pctx, trazo.inicio, trazo.ultimo, trazo.exacta);
}
function elegir(h) {
  if (trazo) return;
  colocar();
  quitarSeleccion();
  herramienta = h;
  document.querySelectorAll('[data-h]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.h === h));
}

mesa.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || trazo || arrastre || e.target.closest('#acciones')) return;
  // Quita el foco de los campos para que funcionen los atajos.
  document.activeElement?.blur();
  if (flotante) {
    if (e.target.closest('#flotante')) empezarArrastre(e);
    else colocar();
    return;
  }
  const p = punto(e);
  if (seleccion && pctx.isPointInPath(seleccion.path, p.x, p.y)) {
    levantar();
    return empezarArrastre(e);
  }
  quitarSeleccion();
  mesa.setPointerCapture(e.pointerId);
  trazo = { id: e.pointerId, inicio: p, ultimo: p, medio: p, exacta: e.shiftKey, puntos: [p] };
  if (aMano()) {
    recordar();
    preparar(ctx);
    avanzarPincel(p); // un clic deja un punto
  }
});
mesa.addEventListener('pointermove', (e) => {
  if (arrastre?.id === e.pointerId) return arrastrar(e);
  if (!trazo && !arrastre && seleccion) {
    const p = punto(e);
    mesa.style.cursor = pctx.isPointInPath(seleccion.path, p.x, p.y) ? 'move' : '';
  }
  if (trazo?.id !== e.pointerId) return;
  if (esSeleccion()) {
    const muestras = e.getCoalescedEvents?.() ?? [];
    for (const m of muestras.length ? muestras : [e]) trazo.puntos.push(punto(m));
    trazo.ultimo = trazo.puntos.at(-1);
    pintarContorno(trazoDeSeleccion());
  } else if (aMano()) {
    const muestras = e.getCoalescedEvents?.() ?? [];
    for (const m of muestras.length ? muestras : [e]) avanzarPincel(punto(m));
  } else {
    trazo.ultimo = punto(e);
    trazo.exacta = e.shiftKey;
    previsualizar();
  }
});
function soltarPuntero(e) {
  if (arrastre?.id === e.pointerId) { arrastre = null; return; }
  if (trazo?.id !== e.pointerId) return;
  const { inicio, ultimo, exacta } = trazo;
  if (esSeleccion()) {
    const s = e.type === 'pointerup' && cerrarSeleccion();
    trazo = null;
    seleccion = s || null;
    pintarSeleccion();
    mostrarAcciones();
    return;
  }
  if (aMano()) {
    avanzarPincel(ultimo);
  } else {
    pctx.clearRect(0, 0, previa.width, previa.height);
    if (e.type === 'pointerup' && (inicio.x !== ultimo.x || inicio.y !== ultimo.y)) {
      recordar();
      dibujarForma(ctx, inicio, ultimo, exacta);
    }
  }
  trazo = null;
}
mesa.addEventListener('pointerup', soltarPuntero);
mesa.addEventListener('pointercancel', soltarPuntero);

/* ---------- Selección ---------- */
/** Contorno del gesto en curso: rectángulo o lazo. */
function trazoDeSeleccion() {
  const path = new Path2D();
  if (herramienta === 'selrect') {
    const { inicio: a, ultimo: b } = trazo;
    path.rect(a.x, a.y, b.x - a.x, b.y - a.y);
  } else {
    trazo.puntos.forEach((p, i) => (i ? path.lineTo(p.x, p.y) : path.moveTo(p.x, p.y)));
    path.closePath();
  }
  return path;
}
/** Convierte el gesto terminado en selección; null si es demasiado pequeño. */
function cerrarSeleccion() {
  const W = lienzo.width, H = lienzo.height;
  const xs = trazo.puntos.map((p) => p.x).concat(trazo.ultimo.x);
  const ys = trazo.puntos.map((p) => p.y).concat(trazo.ultimo.y);
  const x = Math.max(0, Math.floor(Math.min(...xs))), y = Math.max(0, Math.floor(Math.min(...ys)));
  const w = Math.min(W, Math.ceil(Math.max(...xs))) - x, h = Math.min(H, Math.ceil(Math.max(...ys))) - y;
  if (w < 2 || h < 2) return null;
  if (herramienta === 'selrect') {
    const path = new Path2D();
    path.rect(x, y, w, h);
    return { path, x, y, w, h };
  }
  // Un lazo casi recto no encierra nada: se descarta si su grosor medio
  // (área del polígono entre su diagonal) no llega a 2 px.
  const pts = trazo.puntos;
  const area = Math.abs(pts.reduce((s, p, i) => {
    const q = pts[(i + 1) % pts.length];
    return s + p.x * q.y - q.x * p.y;
  }, 0)) / 2;
  if (pts.length < 3 || area < 2 * Math.hypot(w, h)) return null;
  return { path: trazoDeSeleccion(), x, y, w, h };
}
function pintarContorno(path) {
  pctx.clearRect(0, 0, previa.width, previa.height);
  pctx.save();
  const k = 1 / escala;
  pctx.lineWidth = 1.5 * k;
  pctx.setLineDash([5 * k, 5 * k]);
  pctx.strokeStyle = '#fff';
  pctx.stroke(path);
  pctx.lineDashOffset = 5 * k;
  pctx.strokeStyle = '#1d2123';
  pctx.stroke(path);
  pctx.restore();
}
function pintarSeleccion() {
  if (seleccion) pintarContorno(seleccion.path);
  else if (!trazo) pctx.clearRect(0, 0, previa.width, previa.height);
}
function quitarSeleccion() {
  if (!seleccion) return;
  seleccion = null;
  mesa.style.cursor = '';
  pintarSeleccion();
  mostrarAcciones();
}
function seleccionarTodo() {
  colocar();
  if (!esSeleccion()) elegir('selrect');
  const path = new Path2D();
  path.rect(0, 0, lienzo.width, lienzo.height);
  seleccion = { path, x: 0, y: 0, w: lienzo.width, h: lienzo.height };
  pintarSeleccion();
  mostrarAcciones();
}
/*
 * WebKitGTK aplaza los dibujos: un drawImage entre lienzos puede ejecutarse más tarde y copiar
 * el origen ya modificado. Leer un píxel del destino obliga a hacer la copia en ese momento.
 */
const fijar = (c) => void c.getContext('2d').getImageData(0, 0, 1, 1);

/** Copia lo seleccionado a un lienzo aparte; fuera del lazo queda transparente. */
function recortar({ path, x, y, w, h }) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const k = c.getContext('2d');
  k.translate(-x, -y);
  k.clip(path);
  k.drawImage(lienzo, 0, 0);
  fijar(c);
  return c;
}
function rellenarBlanco(path) {
  ctx.save();
  ctx.fillStyle = '#fff';
  ctx.fill(path);
  ctx.restore();
}
/** Separa la selección del lienzo para moverla; su hueco queda en blanco. */
function levantar() {
  const s = seleccion;
  const c = recortar(s);
  recordar();
  rellenarBlanco(s.path);
  crearFlotante(c, s.x, s.y, s.w, s.h, { levantado: true, texto: 'Mueve la selección o estira una esquina' });
}

function copiar() {
  let c, x, y;
  if (flotante) {
    c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(flotante.w));
    c.height = Math.max(1, Math.round(flotante.h));
    c.getContext('2d').drawImage(fuente, 0, 0, c.width, c.height);
    fijar(c);
    ({ x, y } = flotante);
  } else if (seleccion) {
    c = recortar(seleccion);
    ({ x, y } = seleccion);
  } else {
    return avisar('Selecciona algo con Selección o Lazo para copiarlo');
  }
  portapapeles = { lienzo: c, x, y, bytes: -1, fuera: false };
  $('pegar').disabled = false;
  avisar('Copiado. Pégalo con Ctrl+V');
  // Si el sistema lo permite, también queda disponible para otros programas.
  const copia = portapapeles;
  c.toBlob(async (blob) => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      copia.bytes = blob.size;
    } catch {}
  }, 'image/png');
}
function borrar() {
  if (flotante) return quitarFlotante();
  if (!seleccion) return avisar('Selecciona algo con Selección o Lazo para borrarlo');
  recordar();
  rellenarBlanco(seleccion.path);
  quitarSeleccion();
}
function cortar() {
  if (!flotante && !seleccion) return avisar('Selecciona algo con Selección o Lazo para cortarlo');
  copiar();
  borrar();
}
function pegar() {
  if (trazo) return;
  if (!portapapeles) return avisar('Copia algo primero');
  const { lienzo: c } = portapapeles;
  // Se pega donde estaba el original, siempre dentro del lienzo.
  const x = Math.max(0, Math.min(portapapeles.x, lienzo.width - c.width));
  const y = Math.max(0, Math.min(portapapeles.y, lienzo.height - c.height));
  crearFlotante(c, x, y, c.width, c.height, { texto: 'Mueve lo pegado o estira una esquina' });
}

/* ---------- Contenido flotante ---------- */
let arrastre = null;
const fuente = $('flotanteImg');

function crearFlotante(origen, x, y, w, h, extra) {
  colocar();
  quitarSeleccion();
  fuente.width = origen.naturalWidth || origen.width;
  fuente.height = origen.naturalHeight || origen.height;
  fuente.getContext('2d').drawImage(origen, 0, 0);
  fijar(fuente);
  flotante = { x, y, w, h, levantado: false, ...extra };
  $('flotante').hidden = false;
  pintarFlotante();
  mostrarAcciones();
  refrescarHistorial();
}
/** La barra inferior muestra solo las acciones que sirven en cada momento. */
function mostrarAcciones() {
  const modo = flotante ? 'flotante' : seleccion ? 'seleccion' : null;
  $('acciones').hidden = !modo;
  if (!modo) return;
  $('acciones').querySelectorAll('[data-en]').forEach((b) => (b.hidden = !b.dataset.en.split(' ').includes(modo)));
  $('accionesTxt').textContent = flotante ? flotante.texto : 'Arrastra la selección para moverla';
  $('descartar').textContent = flotante?.levantado ? 'Devolver a su sitio' : 'Descartar';
}

async function insertar(blob, donde) {
  if (trazo) return;
  const url = URL.createObjectURL(blob);
  const nueva = new Image();
  nueva.src = url;
  try {
    await nueva.decode();
  } catch {
    URL.revokeObjectURL(url);
    return avisar('No se puede abrir esa imagen. Prueba con PNG, JPG, WebP, GIF o BMP.');
  }
  const k = Math.min(1, lienzo.width / nueva.naturalWidth, lienzo.height / nueva.naturalHeight);
  const w = nueva.naturalWidth * k, h = nueva.naturalHeight * k;
  const c = donde ?? { x: lienzo.width / 2, y: lienzo.height / 2 };
  const dentro = (v, max) => Math.min(Math.max(0, v), max);
  crearFlotante(nueva, dentro(c.x - w / 2, lienzo.width - w), dentro(c.y - h / 2, lienzo.height - h), w, h,
    { texto: 'Mueve la imagen o estira una esquina' });
  URL.revokeObjectURL(url);
}
function pintarFlotante() {
  if (!flotante) return;
  const { x, y, w, h } = flotante;
  Object.assign($('flotante').style, {
    left: x * escala + 'px', top: y * escala + 'px', width: w * escala + 'px', height: h * escala + 'px',
  });
}
/** Quita el contenido flotante sin pintarlo. Si era una selección movida, su hueco se queda. */
function quitarFlotante() {
  if (!flotante) return;
  flotante = arrastre = null;
  fuente.width = fuente.height = 0; // libera memoria
  $('flotante').hidden = true;
  mostrarAcciones();
  refrescarHistorial();
}
function colocar() {
  if (!flotante) return;
  // Una selección movida ya guardó el estado al levantarse: colocarla es el mismo paso.
  if (flotante.levantado) sinExportar = true;
  else recordar();
  const { x, y, w, h } = flotante;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(fuente, x, y, w, h);
  fijar(lienzo);
  quitarFlotante();
}
/** Cancela: una imagen o lo pegado desaparece; una selección movida vuelve a su sitio. */
function descartar() {
  if (!flotante) return;
  const { levantado } = flotante;
  quitarFlotante();
  if (levantado) {
    ctx.putImageData(pasado.pop(), 0, 0);
    refrescarHistorial();
  }
}
function empezarArrastre(e) {
  mesa.setPointerCapture(e.pointerId);
  arrastre = { id: e.pointerId, asa: e.target.dataset.asa, p: punto(e), f: { ...flotante } };
}
function arrastrar(e) {
  const { asa, p, f } = arrastre;
  const q = punto(e);
  const dx = q.x - p.x, dy = q.y - p.y;
  if (!asa) {
    flotante.x = f.x + dx;
    flotante.y = f.y + dy;
  } else {
    // Se conserva la proporción; la esquina opuesta queda fija.
    const izq = asa[1] === 'w', arr = asa[0] === 'n';
    const kx = (f.w + (izq ? -dx : dx)) / f.w, ky = (f.h + (arr ? -dy : dy)) / f.h;
    const k = Math.max(kx, ky, 8 / Math.min(f.w, f.h));
    flotante.w = f.w * k;
    flotante.h = f.h * k;
    flotante.x = izq ? f.x + f.w - flotante.w : f.x;
    flotante.y = arr ? f.y + f.h - flotante.h : f.y;
  }
  pintarFlotante();
}
$('colocar').onclick = colocar;
$('descartar').onclick = descartar;
$('copiar').onclick = copiar;
$('cortar').onclick = cortar;
$('borrar').onclick = borrar;
$('quitarSel').onclick = quitarSeleccion;
$('pegar').onclick = pegar;
$('insertar').onclick = () => $('archivo').click();
$('archivo').onchange = (e) => {
  const [f] = e.target.files;
  if (f) insertar(f);
  e.target.value = '';
};
/*
 * Ctrl+V pega lo último que se copió. Lo copiado aquí se pega en su posición original;
 * una imagen copiada en otro programa después se inserta centrada.
 */
let pegadoPendiente;
addEventListener('blur', () => portapapeles && (portapapeles.fuera = true));
addEventListener('paste', (e) => {
  if (e.target.matches?.('input:not([type=range]):not([type=checkbox])')) return;
  clearTimeout(pegadoPendiente);
  const f = [...(e.clipboardData?.files ?? [])].find((f) => f.type.startsWith('image/'));
  e.preventDefault();
  if (portapapeles && (!f || !portapapeles.fuera || f.size === portapapeles.bytes)) pegar();
  else if (f) insertar(f);
  else avisar('No hay ninguna imagen para pegar');
});

/** Las rutas llegan de Tauri: el WebView no entrega los archivos soltados. */
async function soltarArchivos({ paths, position }) {
  if (!paths.length) return avisar('Arrastra un archivo de imagen desde tu gestor de archivos');
  // En Linux la posición ya viene en píxeles lógicos aunque se declare física.
  const dpr = navigator.userAgent.includes('Linux') ? 1 : devicePixelRatio;
  const p = punto({ clientX: position.x / dpr, clientY: position.y / dpr });
  if (paths.length > 1) avisar('Las imágenes se insertan de una en una: se ha usado la primera');
  try {
    const datos = await tauri.core.invoke('leer_imagen', { ruta: paths[0] });
    await insertar(new Blob([datos]), p);
  } catch (err) {
    avisar(String(err));
  }
}

/* ---------- Exportar ---------- */
let exportando = false;
async function exportar() {
  if (exportando || trazo) return;
  colocar();
  exportando = $('exportar').disabled = true;
  const f = foto();
  const version = pasado.at(-1);
  try {
    const ruta = await tauri.core.invoke('exportar', new Uint8Array(f.data.buffer), {
      headers: { 'x-ancho': String(f.width), 'x-alto': String(f.height), 'x-formato': $('formato').value },
    });
    if (ruta) {
      if (pasado.at(-1) === version) sinExportar = false;
      avisar(`Exportado en ${ruta}`);
    }
  } catch (err) {
    avisar(`No se pudo exportar: ${err}`);
  } finally {
    exportando = $('exportar').disabled = false;
  }
}

/* ---------- Botones, atajos y ventana ---------- */
$('exportar').onclick = exportar;
$('deshacer').onclick = deshacer;
$('rehacer').onclick = rehacer;
document.querySelectorAll('[data-h]').forEach((b) => (b.onclick = () => elegir(b.dataset.h)));

const mostrarGrosor = () => ($('grosorTxt').textContent = `${$('grosor').value} px`);
$('grosor').oninput = mostrarGrosor;

$('nuevo').onclick = () => {
  $('nAncho').value = lienzo.width;
  $('nAlto').value = lienzo.height;
  $('dlgNuevo').returnValue = '';
  $('dlgNuevo').showModal();
};
$('dlgNuevo').onclose = () => {
  if ($('dlgNuevo').returnValue !== 'ok') return;
  const lado = (id) => Math.min(LADO_MAX, Math.max(1, Math.round(+$(id).value)));
  descartar();
  quitarSeleccion();
  recordar();
  lienzoBlanco(lado('nAncho'), lado('nAlto'));
};
// Intro en un campo debe crear el lienzo, no activar «Cancelar» (primer botón del formulario).
$('dlgNuevo').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches('input')) {
    e.preventDefault();
    $('dlgNuevo').querySelector('[value=ok]').click();
  }
});

const TECLAS = { b: 'pincel', e: 'goma', l: 'linea', r: 'rect', c: 'elipse', s: 'selrect', a: 'lazo' };
addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]')) return;
  const k = e.key.toLowerCase();
  const escribiendo = e.target.matches('input:not([type=range]):not([type=checkbox])');
  if (e.ctrlKey || e.metaKey) {
    if (k === 's') { e.preventDefault(); exportar(); }
    else if (k === 'o') { e.preventDefault(); $('archivo').click(); }
    else if (escribiendo) return;
    else if (k === 'z') { e.preventDefault(); e.shiftKey ? rehacer() : deshacer(); }
    else if (k === 'y') { e.preventDefault(); rehacer(); }
    else if (k === 'c') { e.preventDefault(); copiar(); }
    else if (k === 'x') { e.preventDefault(); cortar(); }
    else if (k === 'a') { e.preventDefault(); seleccionarTodo(); }
    // Sin preventDefault: si el sistema entrega el evento «paste», él decide; si no, se pega lo copiado aquí.
    else if (k === 'v') { clearTimeout(pegadoPendiente); pegadoPendiente = setTimeout(pegar, 80); }
    return;
  }
  if (escribiendo) return;
  if (flotante && k === 'enter' && !e.target.matches('button')) colocar();
  else if (flotante && k === 'escape') descartar();
  else if (seleccion && k === 'escape') quitarSeleccion();
  else if ((flotante || seleccion) && (k === 'delete' || k === 'backspace')) { e.preventDefault(); borrar(); }
  else if (TECLAS[k] && !e.altKey) elegir(TECLAS[k]);
});
// Pulsar o soltar Mayús actualiza la forma sin mover el ratón.
for (const tipo of ['keydown', 'keyup']) {
  addEventListener(tipo, (e) => {
    if (e.key !== 'Shift' || !trazo || aMano()) return;
    trazo.exacta = tipo === 'keydown';
    previsualizar();
  });
}
addEventListener('contextmenu', (e) => { if (!e.target.matches('input')) e.preventDefault(); });

new ResizeObserver(encajar).observe(mesa);
ponerColor(color);
mostrarGrosor();
elegir('pincel');
lienzoBlanco(1280, 720);
refrescarHistorial();

if (tauri) {
  tauri.webview.getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (payload.type === 'enter') $('soltar').hidden = false;
    if (payload.type === 'leave' || payload.type === 'drop') $('soltar').hidden = true;
    if (payload.type === 'drop') soltarArchivos(payload);
  });
  const ventana = tauri.window.getCurrentWindow();
  ventana.onCloseRequested((e) => {
    if (!sinExportar && !flotante) return;
    e.preventDefault();
    const d = $('dlgCerrar');
    if (d.open) return;
    document.querySelector('dialog[open]')?.close('');
    d.returnValue = '';
    d.onclose = () => d.returnValue === 'cerrar' && ventana.destroy();
    d.showModal();
  });
}
