'use strict';
const $ = id => document.getElementById(id);
const PAGE = 120;
let catalog = [];
let shown = [];
let painted = 0;

// Selección del visitante: se guarda en este navegador.
const SELECTION = 'hwc-selection';
let selection = new Set();
try { selection = new Set(JSON.parse(localStorage.getItem(SELECTION)) || []); } catch { /* sin almacenamiento */ }
let onlySelected = false;

const titles = x => [x.title1, x.title2, x.title3].filter(Boolean);
const CATEGORIES = ['Dorama', 'Serie', 'Animado', 'Anime', 'Donghua', 'Película'];
// Los catálogos anteriores no traen tipo propio.
const kind = x => x.category || (x.type === 'tv' ? 'Serie' : 'Película');
// Filtro de edades: de 0 (icono del bebé) a 18+ (icono del elfo). El rango completo muestra todo, también lo sin clasificar.
const AGE_MAX = 18;
const ages = [0, AGE_MAX];
const ageName = v => v === AGE_MAX ? '18+' : String(v);
const inAges = ({ age }) => (ages[0] === 0 && ages[1] === AGE_MAX)
  || (age >= 0 && Math.min(age, AGE_MAX) >= ages[0] && Math.min(age, AGE_MAX) <= ages[1]);

const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Lee un archivo de dentro de un ZIP, todo en memoria.
async function unzip(buffer, name) {
  const view = new DataView(buffer);
  let end = buffer.byteLength - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('ZIP no válido');
  let at = view.getUint32(end + 16, true);
  for (let i = 0; i < view.getUint16(end + 10, true); i++) {
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLen = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const entry = new TextDecoder().decode(new Uint8Array(buffer, at + 46, nameLen));
    if (entry === name) {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      let data = new Blob([new Uint8Array(buffer, start, size)]);
      if (method === 8) data = data.stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Response(data).text();
    }
    at += 46 + nameLen + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  throw new Error('El ZIP no contiene ' + name);
}

const timeLeft = s => s < 1 ? 'menos de 1 s' : s < 60 ? `~${Math.ceil(s)} s`
  : `~${Math.floor(s / 60)} min ${Math.ceil(s % 60)} s`;

const size = n => n < 1048576 ? `${Math.round(n / 1024)} KB`
  : `${(n / 1048576).toFixed(1).replace('.', ',')} MB`;

// Bajo la barra: porcentaje, descargado / total y tiempo restante.
function loadInfo(...texts) {
  [...$('loadinfo').children].forEach((span, i) => { span.textContent = texts[i] || ''; });
  $('loadinfo').hidden = !texts.length;
}

// Descarga con barra de porcentaje y estimación del tiempo que falta.
async function download(res) {
  // Si el servidor comprime al vuelo, el tamaño anunciado no sirve para calcular el porcentaje.
  const total = res.headers.get('content-encoding') ? 0 : Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const chunks = [];
  const start = performance.now();
  let done = 0;
  for (;;) {
    const { value, done: end } = await reader.read();
    if (end) break;
    chunks.push(value);
    done += value.length;
    if (!total) {
      loadInfo('', size(done));
      continue;
    }
    const percent = Math.min(100, Math.floor(done * 100 / total));
    const seconds = (performance.now() - start) / 1000;
    $('loading').value = percent;
    loadInfo(`${percent} %`, `${size(done)} / ${size(total)}`,
      seconds > 0.5 && percent < 100 ? `faltan ${timeLeft((total - done) * seconds / done)}` : '');
  }
  return new Blob(chunks).arrayBuffer();
}

async function load() {
  $('status').textContent = 'Cargando catálogo…';
  $('loading').removeAttribute('value');  // sin porcentaje hasta que responda el servidor
  $('loading').hidden = false;
  loadInfo();
  try {
    const res = await fetch('database/catalog.zip', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    catalog = JSON.parse(await unzip(await download(res), 'catalog.json'));
    for (const x of catalog) {
      x.search = fold([x.title1, x.title2, x.title3, x.year, x.release_date, x.status, kind(x), ...(x.countries || []),
        ...(x.genres || []), ...(x.cast || []), ...(x.directors || []), ...(x.created_by || [])].join('\n'));
    }
    fillTypes();
    fillSelect($('genre'), 'genres', 'Todos los géneros');
    fillSelect($('country'), 'countries', 'Todos los países');
    updateSelection();
    apply();
  } catch (e) {
    $('status').textContent = 'No se pudo cargar el catálogo (' + e.message + '). Revisa la conexión y pulsa «Refrescar».';
  }
  $('loading').hidden = true;
  loadInfo();
}

// Solo se ofrecen los tipos que tienen algún título en el catálogo.
function fillTypes() {
  const select = $('type');
  const previous = select.value;
  const values = CATEGORIES.filter(c => catalog.some(x => kind(x) === c));
  select.replaceChildren(new Option('Todos los tipos', ''), ...values.map(v => new Option(v, v)));
  select.value = values.includes(previous) ? previous : '';
}

function fillSelect(select, field, all) {
  const previous = select.value;
  const values = [...new Set(catalog.flatMap(x => x[field] || []))].sort((a, b) => a.localeCompare(b, 'es'));
  select.replaceChildren(new Option(all, ''), ...values.map(v => new Option(v, v)));
  select.value = values.includes(previous) ? previous : '';
}

function apply() {
  const words = fold($('q').value).split(' ').filter(Boolean);
  const type = $('type').value;
  const genre = $('genre').value;
  const country = $('country').value;
  const sort = $('sort').value;
  shown = catalog.filter(x =>
    (!onlySelected || selection.has(x.key)) &&
    (!type || kind(x) === type) &&
    inAges(x) &&
    (!genre || (x.genres || []).includes(genre)) &&
    (!country || (x.countries || []).includes(country)) &&
    words.every(w => x.search.includes(w)));
  const desc = field => (a, b) => String(b[field]).localeCompare(String(a[field]));
  shown.sort(sort === 'year' ? desc('release_date') : sort === 'added' ? desc('added')
    : (a, b) => a.title1.localeCompare(b.title1, 'es', { numeric: true, sensitivity: 'base' }));
  showCount();
  $('results').replaceChildren();
  painted = 0;
  paint();
}

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter(c => c != null));
  return node;
}

const image = (dir, stem) => `database/${dir}/${encodeURIComponent(stem)}.webp`;
const folder = x => x.type === 'tv' ? 'tv' : 'movies';
// El número de versión va en el nombre: un título cambiado es un archivo nuevo.
const versioned = (base, x, ext) => `database/${base}/${folder(x)}/${x.id}_${x.v}.${ext}`;

// Marca o desmarca un título, desde la lista o desde su ficha.
function toggleSelected(x) {
  if (!selection.delete(x.key)) selection.add(x.key);
  saveSelection();
  for (const node of $('results').children) if (node.entry === x) node.mark();
}

// Viendo solo la selección, quita de la lista lo desmarcado.
function pruneSelected() {
  for (const node of [...$('results').children]) {
    if (selection.has(node.entry.key)) continue;
    shown.splice(shown.indexOf(node.entry), 1);
    painted--;
    node.remove();
  }
  showCount();
}

function card(x) {
  const poster = x.poster ? el('img', { src: image('posters_small', x.poster), alt: '', loading: 'lazy' })
    : el('div', { className: 'noimg' });
  const node = el('button', { type: 'button', className: 'card', title: titles(x).join('\n') }, poster,
    el('div', { className: 'text' }, ...titles(x).map((t, i) => el('span', { className: i ? '' : 'orig', textContent: t }))),
    el('div', { className: 'meta' },
      el('span', { textContent: x.year }),
      el('span', { className: 'kind', textContent: kind(x) })));
  node.onclick = () => openDetail(x);
  const pick = el('button', { type: 'button', className: 'pick' });
  const wrap = el('div', { className: 'item' });
  const mark = () => {
    const on = selection.has(x.key);
    pick.textContent = on ? '✓' : '+';
    pick.title = on ? 'Quitar de la selección' : 'Agregar a la selección';
    pick.setAttribute('aria-label', `${pick.title}: ${x.title1}`);
    pick.setAttribute('aria-pressed', String(on));
    wrap.classList.toggle('sel', on);
  };
  pick.onclick = () => {
    toggleSelected(x);
    if (onlySelected) pruneSelected();
  };
  wrap.entry = x;
  wrap.mark = mark;
  mark();
  wrap.append(node, pick);  // la hoja de estilos lo pone antes (lista) o debajo (galería)
  return wrap;
}

function showCount() {
  $('status').textContent = `${shown.length} de ${catalog.length} títulos`
    + (onlySelected ? ' · viendo tu selección' : '');
}

const selectedItems = () => catalog.filter(x => selection.has(x.key));

function updateSelection() {
  const count = selectedItems().length;
  $('selected').textContent = onlySelected ? 'Ver todo el catálogo' : `Selección (${count})`;
  $('selected').setAttribute('aria-pressed', String(onlySelected));
  $('export').disabled = $('empty').disabled = !count;
}

function saveSelection() {
  try { localStorage.setItem(SELECTION, JSON.stringify([...selection])); } catch { /* sin almacenamiento */ }
  updateSelection();
}

// Orden del TXT: por tipo (en el orden de la lista de tipos); dentro, por país y luego por nombre.
function exportText() {
  const compare = (a, b) => a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' });
  const country = x => (x.countries || [])[0] || '';
  return selectedItems().sort((a, b) =>
    CATEGORIES.indexOf(kind(a)) - CATEGORIES.indexOf(kind(b))
    || !country(a) - !country(b)
    || compare(country(a), country(b))
    || compare(a.title1, b.title1))
    .map(x => `(${kind(x)}) ${titles(x).join(' / ')}${x.year ? ` [${x.year}]` : ''}\r\n`).join('');
}

// Se pinta por tandas para que un catálogo grande no bloquee la página.
function paint() {
  $('results').append(...shown.slice(painted, painted + PAGE).map(card));
  painted = Math.min(shown.length, painted + PAGE);
}
new IntersectionObserver(entries => {
  if (entries[0].isIntersecting && painted < shown.length) paint();
}, { rootMargin: '600px' }).observe($('more'));

async function fetchFile(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res;
}

async function fetchItem(x) {
  const res = await fetchFile(versioned('items', x, 'zip'));
  return JSON.parse(await unzip(await res.arrayBuffer(), `${x.id}.json`));
}

// Sinopsis en cualquier variante del español (México, España, las demás); si no hay, la inglesa.
function bestOverview(item) {
  const list = item?.translations?.translations || [];
  const pick = (lang, rank) => list
    .filter(t => t.iso_639_1 === lang && t.data?.overview)
    .sort((a, b) => rank(b) - rank(a))[0]?.data.overview;
  return pick('es', t => ({ MX: 2, ES: 1 })[t.iso_3166_1] || 0)
    || item?.overview || pick('en', t => Number(t.iso_3166_1 === 'US'));
}

async function openDetail(entry) {
  const dialog = $('detail');
  dialog.dataset.key = entry.key;
  render(entry, null, null, 'Cargando detalles…');
  dialog.showModal();
  const [item, custom] = await Promise.allSettled([
    fetchItem(entry),
    entry.ov ? fetchFile(versioned('overview', entry, 'txt')).then(r => r.text()) : Promise.resolve(null)]);
  if (!dialog.open || dialog.dataset.key !== entry.key) return;
  const data = item.status === 'fulfilled' ? item.value : null;
  const own = custom.status === 'fulfilled' ? custom.value : null;
  render(entry, data, own !== null ? own.replace(/^\ufeff/, '') : bestOverview(data),
    data ? '' : 'No se pudieron cargar los detalles. Pulsa «Refrescar» o revisa la conexión.');
}

// Quita el texto y los filtros, y sale de la vista de selección (el orden se conserva).
function resetFilters() {
  for (const id of ['q', 'type', 'genre', 'country']) $(id).value = '';
  setAges(0, AGE_MAX);
  onlySelected = false;
  updateSelection();
}

// Búsqueda nueva con el nombre de una persona: se quitan los demás filtros.
function searchName(name) {
  $('detail').close();
  resetFilters();
  $('q').value = name;
  apply();
  window.scrollTo(0, 0);
}

function nameLink(name) {
  const link = el('button', { type: 'button', className: 'name', textContent: name });
  link.onclick = () => searchName(name);
  return link;
}

function person(p) {
  const photo = p.photo
    ? el('img', { src: `${image('profiles', String(p.id))}?v=${p.photo}`, alt: '', loading: 'lazy' })
    : el('div', { className: 'noimg' });
  const node = el('button', { type: 'button', className: 'person', title: 'Buscar ' + p.name }, photo,
    el('span', { textContent: p.name }));
  node.onclick = () => searchName(p.name);
  return node;
}

// Imagen a pantalla completa: dos dedos (o la rueda) para acercar, arrastrar para moverse.
function showFull(src, alt, small) {
  const viewer = $('viewer');
  const close = el('button', { type: 'button', className: 'close', textContent: 'Cerrar' });
  // Mientras baja la imagen grande se muestra la miniatura, si la hay.
  const full = new Image();
  full.src = src;
  const img = el('img', { src: small && !full.complete ? small : src, alt, draggable: false });
  if (small && !full.complete) full.onload = () => { img.src = src; };
  const fingers = new Map();
  let zoom = 1, x = 0, y = 0, moved = false;

  const place = () => {
    if (!img.naturalWidth) return;
    const w = viewer.clientWidth, h = viewer.clientHeight;
    const fit = Math.min(w / img.naturalWidth, h / img.naturalHeight) || 0;
    const maxX = Math.max(0, (img.naturalWidth * fit * zoom - w) / 2);
    const maxY = Math.max(0, (img.naturalHeight * fit * zoom - h) / 2);
    x = Math.max(-maxX, Math.min(maxX, x));
    y = Math.max(-maxY, Math.min(maxY, y));
    img.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
  };
  img.onload = place;
  // El punto (cx, cy) de la pantalla se queda en su sitio al cambiar el zoom.
  const zoomAt = (factor, cx, cy) => {
    const next = Math.max(1, Math.min(5, zoom * factor));
    const px = cx - viewer.clientWidth / 2, py = cy - viewer.clientHeight / 2;
    x = px - (px - x) * next / zoom;
    y = py - (py - y) * next / zoom;
    zoom = next;
  };
  // Centro de los dedos y separación entre los dos primeros.
  const state = () => {
    const all = [...fingers.values()];
    return {
      x: all.reduce((n, p) => n + p.x, 0) / all.length,
      y: all.reduce((n, p) => n + p.y, 0) / all.length,
      gap: all.length > 1 ? Math.hypot(all[0].x - all[1].x, all[0].y - all[1].y) : 0
    };
  };

  viewer.onpointerdown = e => {
    if (e.target === close) return;
    if (e.isPrimary) {
      fingers.clear();
      moved = false;
    }
    fingers.set(e.pointerId, { x: e.clientX, y: e.clientY, startX: e.clientX, startY: e.clientY });
    if (fingers.size > 1) moved = true;
    viewer.setPointerCapture(e.pointerId);
  };
  viewer.onpointermove = e => {
    const finger = fingers.get(e.pointerId);
    if (!finger) return;
    const before = state();
    finger.x = e.clientX;
    finger.y = e.clientY;
    const after = state();
    if (Math.hypot(finger.x - finger.startX, finger.y - finger.startY) > 8) moved = true;
    if (!moved) return;
    if (before.gap && after.gap) zoomAt(after.gap / before.gap, before.x, before.y);
    x += after.x - before.x;
    y += after.y - before.y;
    place();
  };
  viewer.onpointerup = viewer.onpointercancel = e => fingers.delete(e.pointerId);
  viewer.onwheel = e => {
    e.preventDefault();
    zoomAt(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.clientX, e.clientY);
    place();
  };
  viewer.onclick = e => {
    if (e.target === close || !moved) viewer.close();
  };

  viewer.replaceChildren(img, close);
  viewer.showModal();
}

function render(x, item, overview, note) {
  const dialog = $('detail');
  const close = el('button', { type: 'button', className: 'close', textContent: 'Cerrar' });
  close.onclick = () => dialog.close();
  const hero = el('div', { className: 'hero' });
  // Tocar la portada o el fondo los abre a pantalla completa.
  const show = (label, dir, stem, small) => showFull(image(dir, stem), `${label}: ${x.title1}`, small);
  if (x.poster) {
    // Hasta que cargue el póster grande se muestra la miniatura.
    const full = new Image();
    full.src = image('posters', x.poster);
    const img = el('img', { src: full.complete ? full.src : image('posters_small', x.poster), alt: 'Póster de ' + x.title1 });
    full.onload = () => { img.src = full.src; };
    const cover = el('button', { type: 'button', className: 'cover', title: 'Ver portada' }, img);
    cover.onclick = () => show('Portada', 'posters', x.poster, image('posters_small', x.poster));
    hero.append(cover);
  }
  if (x.backdrop) {
    hero.style.backgroundImage = `url("${image('backdrops', x.backdrop)}")`;
    hero.classList.add('fondo');
    hero.title = 'Ver fondo';
    hero.onclick = e => { if (e.target === hero) show('Fondo', 'backdrops', x.backdrop); };
  }
  hero.append(close);

  const list = el('dl');
  const row = (name, value) => {
    const text = Array.isArray(value) ? value.join(', ') : value;
    if (text) list.append(el('dt', { textContent: name }), el('dd', { textContent: text }));
  };
  const people = (name, names) => {
    if (names?.length) list.append(el('dt', { textContent: name }),
      el('dd', {}, ...names.flatMap((n, i) => [i ? ', ' : null, nameLink(n)])));
  };
  row('Tipo', kind(x));
  row('Clasificación', x.rating ? x.rating + (x.age >= 0 ? ` (${x.age}+)` : '') : 'Sin clasificar');
  row('Año', x.year);
  row('País', x.countries);
  row('Géneros', x.genres);
  if (x.type !== 'tv') row('Duración', x.runtime);
  row('Estado', x.status);
  people('Creada por', x.created_by);
  people('Dirección', x.directors);

  const choose = el('button', { type: 'button', className: 'choose' });
  const markChoose = () => {
    const on = selection.has(x.key);
    choose.textContent = on ? '✓ En la selección · Quitar' : '+ Agregar a la selección';
    choose.setAttribute('aria-pressed', String(on));
  };
  choose.onclick = () => { toggleSelected(x); markChoose(); };
  markChoose();

  const cast = item?.cast_people || (x.cast || []).map(name => ({ name }));
  const body = el('div', { className: 'body' },
    el('h2', { textContent: x.title1 }),
    ...titles(x).slice(1).map(t => el('p', { className: 'sub', textContent: t })),
    item?.tagline ? el('p', { className: 'tagline', textContent: item.tagline }) : null,
    choose,
    note ? el('p', { className: 'note', textContent: note }) : null,
    list,
    cast.length ? el('h3', { textContent: 'Reparto' }) : null,
    cast.length ? el('div', { className: 'cast' }, ...cast.map(person)) : null,
    overview ? el('h3', { textContent: 'Sinopsis' }) : null,
    overview ? el('p', { className: 'overview', textContent: overview }) : null);

  if (x.seasons?.length) {
    body.append(
      el('h3', { textContent: `Temporadas: ${x.number_of_seasons} · Episodios: ${x.number_of_episodes}` }),
      el('table', {}, el('tr', {}, el('th', { textContent: 'Temporada' }), el('th', { textContent: 'Episodios' })),
        ...x.seasons.map(s => el('tr', {},
          el('td', { textContent: s.season_number || 'Especiales' }),
          el('td', { textContent: s.episode_count })))));
  }
  dialog.replaceChildren(hero, body);
  dialog.scrollTop = 0;
}

$('q').oninput = apply;
for (const id of ['type', 'sort', 'genre', 'country']) $(id).onchange = apply;

function setAges(min, max) {
  ages[0] = min;
  ages[1] = max;
  const range = $('age');
  range.querySelectorAll('.tope').forEach((handle, i) => {
    handle.style.left = `${ages[i] / AGE_MAX * 100}%`;
    handle.setAttribute('aria-valuenow', ages[i]);
    handle.setAttribute('aria-valuetext', ageName(ages[i]));
  });
  const fill = range.querySelector('.tramo');
  fill.style.left = `${min / AGE_MAX * 100}%`;
  fill.style.right = `${100 - max / AGE_MAX * 100}%`;
  $('ageText').textContent = `${ageName(min)} – ${ageName(max)}`;
}

// El tope 0 es el mínimo y el 1 el máximo; ninguno pasa del otro.
function moveAge(i, value) {
  const v = Math.max(i ? ages[0] : 0, Math.min(i ? AGE_MAX : ages[1], value));
  if (v === ages[i]) return;
  setAges(i ? ages[0] : v, i ? v : ages[1]);
  apply();
}

{
  const range = $('age');
  const handles = [...range.querySelectorAll('.tope')];
  let active = -1;
  const valueAt = e => {
    const box = range.getBoundingClientRect();
    return Math.round(Math.max(0, Math.min(1, (e.clientX - box.left) / box.width)) * AGE_MAX);
  };
  // Con los dos topes juntos, cuál se mueve lo decide la dirección del arrastre.
  const drag = e => {
    const v = valueAt(e);
    if (active < 0 && v !== ages[0]) active = v > ages[0] ? 1 : 0;
    if (active >= 0) moveAge(active, v);
  };
  range.onpointerdown = e => {
    const v = valueAt(e);
    active = ages[0] === ages[1] ? -1 : Math.abs(v - ages[0]) <= Math.abs(v - ages[1]) ? 0 : 1;
    e.preventDefault();  // sin selección de texto, que cortaría el arrastre
    range.setPointerCapture(e.pointerId);
    drag(e);
  };
  range.onpointermove = e => { if (range.hasPointerCapture(e.pointerId)) drag(e); };
  handles.forEach((handle, i) => {
    handle.onkeydown = e => {
      const step = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, Home: -AGE_MAX, End: AGE_MAX }[e.key];
      if (!step) return;
      e.preventDefault();
      moveAge(i, ages[i] + step);
    };
  });
  setAges(0, AGE_MAX);
}
$('mode').onclick = () => {
  const grid = $('results').classList.toggle('grid');
  $('results').classList.toggle('list', !grid);
  $('mode').textContent = grid ? 'Ver lista' : 'Ver galería';
};
$('reload').onclick = load;
$('clear').onclick = () => { resetFilters(); apply(); };
// La lista se ajusta al cerrar la ficha, por si se desmarcó y volvió a marcar.
$('detail').addEventListener('close', () => { if (onlySelected) pruneSelected(); });
$('selected').onclick = () => { onlySelected = !onlySelected; updateSelection(); apply(); };
$('empty').onclick = () => {
  if (!confirm('¿Vaciar la selección?')) return;
  selection.clear();
  onlySelected = false;
  saveSelection();
  apply();
};
$('export').onclick = () => {
  const url = URL.createObjectURL(new Blob(['\ufeff' + exportText()], { type: 'text/plain;charset=utf-8' }));
  const d = new Date(), two = n => String(n).padStart(2, '0');
  const stamp = d.getFullYear() + [d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()].map(two).join('');
  el('a', { href: url, download: `Selección-${stamp}.txt` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
// Buscador y filtros: al bajar por la lista se pliegan al ritmo del dedo; al llegar arriba vuelven.
// hidden: píxeles plegados. spacer: margen que compensa lo plegado al desplazarse, para que la
// lista no avance el doble.
let lastY = 0, hidden = 0, spacer = 0, animation = 0;
const panelHeight = () => $('panel').firstElementChild.offsetHeight;
function placePanel() {
  const panel = $('panel'), full = panelHeight();
  hidden = Math.max(0, Math.min(full, hidden));
  spacer = Math.max(0, Math.min(spacer, hidden));
  const closed = hidden > 0 && hidden >= full;
  panel.style.height = hidden ? `${full - hidden}px` : '';
  panel.style.visibility = closed ? 'hidden' : '';
  panel.classList.toggle('plegando', hidden > 0);
  document.querySelector('header').style.marginBottom = spacer ? `${spacer}px` : '';
  document.documentElement.classList.toggle('cerrado', closed);
  const open = hidden < full / 2, button = $('toggle'), label = open ? 'Ocultar filtros' : 'Mostrar filtros';
  button.textContent = open ? '▲' : '▼';
  button.title = label;
  button.setAttribute('aria-label', label);
  button.setAttribute('aria-expanded', open);
  if (closed && document.activeElement === $('q')) $('q').blur();
}
// Con la flecha (o al terminar un gesto) el panel se desliza solo.
function showPanel(open) {
  cancelAnimationFrame(animation);
  const from = hidden, to = open ? 0 : panelHeight(), start = performance.now();
  const step = now => {
    const t = Math.max(0, Math.min(1, (now - start) / 220));
    hidden = from + (to - from) * (1 - (1 - t) ** 3);
    spacer = Math.min(hidden, scrollY);
    placePanel();
    if (t < 1) animation = requestAnimationFrame(step);
  };
  animation = requestAnimationFrame(step);
}
$('toggle').onclick = () => showPanel(hidden >= panelHeight() / 2);
addEventListener('scroll', () => {
  const y = Math.max(0, scrollY), delta = y - lastY;
  lastY = y;
  if (delta > 0) {
    cancelAnimationFrame(animation);
    const more = Math.min(delta, panelHeight() - hidden);
    hidden += more;
    spacer += more;
  } else if (spacer > y) {
    hidden -= spacer - y;
    spacer = y;
  } else return;
  placePanel();
}, { passive: true });
// Ya arriba del todo, seguir tirando (o girar la rueda) también lo abre.
addEventListener('wheel', e => {
  if (scrollY > 0 || e.deltaY >= 0 || !hidden || e.target.closest('dialog')) return;
  cancelAnimationFrame(animation);
  hidden += e.deltaY;
  placePanel();
}, { passive: true });
let pull = null;
addEventListener('touchstart', e => {
  pull = scrollY <= 0 && hidden && e.touches.length === 1 && !e.target.closest('dialog')
    ? { y: e.touches[0].clientY, hidden } : null;
}, { passive: true });
addEventListener('touchmove', e => {
  if (!pull || scrollY > 0) return;
  const moved = e.touches[0].clientY - pull.y;
  if (moved <= 0) return;
  cancelAnimationFrame(animation);
  hidden = pull.hidden - moved;
  placePanel();
}, { passive: true });
addEventListener('touchend', () => {
  if (pull && hidden && hidden < pull.hidden) showPanel(pull.hidden - hidden > 30);
  pull = null;
}, { passive: true });
addEventListener('resize', () => { if (hidden) placePanel(); });
$('contact').onclick = () => $('contactDialog').showModal();
// Un toque fuera de la ventana también la cierra.
$('contactDialog').onclick = e => { if (e.target === e.currentTarget) e.currentTarget.close(); };
// En Android se ofrece la app: el APK publicado en el sitio, guardado como hwc-vault-[commit].apk.
async function publishedCommit() {
  const res = await fetch('commit_apk.txt', { cache: 'no-store' });
  const commit = res.ok ? (await res.text()).trim() : '';
  if (!/^[0-9a-f]{7,40}$/.test(commit)) throw new Error('sin APK publicado');
  return commit;
}

async function offerApp() {
  if (!/Android/i.test(navigator.userAgent)) return;
  try { await publishedCommit(); } catch { return; }  // si no hay APK, no hay botón
  const button = $('getapp'), text = button.firstElementChild;
  let busy = false, file = null;
  const save = () => {
    const link = el('a', { href: file.url, download: file.name });
    document.body.append(link);
    link.click();
    link.remove();
  };
  button.onclick = async () => {
    if (busy) return;
    if (file) return save();
    busy = true;
    button.classList.add('bajando');
    button.style.setProperty('--done', 0);
    text.textContent = 'Conectando…';
    try {
      const commit = await publishedCommit();
      const res = await fetch('hwc-vault.apk?v=' + commit, { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const total = res.headers.get('content-encoding') ? 0 : Number(res.headers.get('content-length')) || 0;
      const reader = res.body.getReader();
      const chunks = [];
      let done = 0;
      for (;;) {
        const { value, done: end } = await reader.read();
        if (end) break;
        chunks.push(value);
        done += value.length;
        if (total) button.style.setProperty('--done', Math.min(100, done * 100 / total));
        text.textContent = total ? `${size(done)} / ${size(total)}` : size(done);
      }
      if (total && done !== total) throw new Error('descarga incompleta');
      const blob = new Blob(chunks, { type: 'application/vnd.android.package-archive' });
      file = { url: URL.createObjectURL(blob), name: `hwc-vault-${commit}.apk` };
      button.style.setProperty('--done', 100);
      text.textContent = `Descargada · ${size(done)}`;
      save();
    } catch {
      text.textContent = 'Falló la descarga · Reintentar';
    }
    button.classList.toggle('bajando', !!file);
    busy = false;
  };
  button.hidden = false;
}
offerApp();

updateSelection();
load();
