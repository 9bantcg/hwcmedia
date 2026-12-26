'use strict';
const $ = id => document.getElementById(id);
const PAGE = 120;
let catalog = [];
let shown = [];
let painted = 0;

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

async function load() {
  $('status').textContent = 'Cargando catálogo…';
  try {
    const res = await fetch('database/catalog.zip', { cache: 'no-cache' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    catalog = JSON.parse(await unzip(await res.arrayBuffer(), 'catalog.json'));
    for (const x of catalog) {
      x.search = fold([x.title1, x.title2, x.year, x.release_date, x.status, ...(x.countries || []),
        ...(x.genres || []), ...(x.cast || []), ...(x.directors || []), ...(x.created_by || [])].join('\n'));
    }
    fillSelect($('genre'), 'genres', 'Todos los géneros');
    fillSelect($('country'), 'countries', 'Todos los países');
    apply();
  } catch (e) {
    $('status').textContent = 'No se pudo cargar el catálogo (' + e.message + '). Revisa la conexión y pulsa «Refrescar».';
  }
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
    (!type || x.type === type) &&
    (!genre || (x.genres || []).includes(genre)) &&
    (!country || (x.countries || []).includes(country)) &&
    words.every(w => x.search.includes(w)));
  const desc = field => (a, b) => String(b[field]).localeCompare(String(a[field]));
  shown.sort(sort === 'year' ? desc('release_date') : sort === 'added' ? desc('added')
    : (a, b) => a.title1.localeCompare(b.title1, 'es', { numeric: true, sensitivity: 'base' }));
  $('status').textContent = `${shown.length} de ${catalog.length} títulos`;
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

function card(x) {
  const poster = x.poster ? el('img', { src: image('posters_small', x.poster), alt: '', loading: 'lazy' })
    : el('div', { className: 'noimg' });
  const node = el('button', { type: 'button', className: 'card', title: [x.title1, x.title2].filter(Boolean).join('\n') }, poster,
    el('div', { className: 'text' },
      el('span', { className: 'orig', textContent: x.title1 }),
      el('span', { textContent: x.title2 || '\u00a0' }),
      el('span', { className: 'year', textContent: x.year })));
  node.onclick = () => openDetail(x);
  return node;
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
  render(entry, data, own !== null ? own.replace(/^\ufeff/, '') : data?.overview,
    data ? '' : 'No se pudieron cargar los detalles. Pulsa «Refrescar» o revisa la conexión.');
}

// Búsqueda nueva con el nombre de una persona: se quitan los demás filtros.
function searchName(name) {
  $('detail').close();
  for (const id of ['type', 'genre', 'country']) $(id).value = '';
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

function showFull(src, alt) {
  const viewer = $('viewer');
  const close = el('button', { type: 'button', className: 'close', textContent: 'Cerrar' });
  viewer.replaceChildren(el('img', { src, alt }), close);
  viewer.onclick = () => viewer.close();
  viewer.showModal();
}

function render(x, item, overview, note) {
  const dialog = $('detail');
  const close = el('button', { type: 'button', className: 'close', textContent: 'Cerrar' });
  close.onclick = () => dialog.close();
  const hero = el('div', { className: 'hero' });
  const views = el('div', { className: 'views' });
  const viewButton = (label, dir, stem) => {
    const button = el('button', { type: 'button', textContent: label });
    button.onclick = () => showFull(image(dir, stem), `${label}: ${x.title1}`);
    views.append(button);
  };
  if (x.poster) {
    hero.append(el('img', { src: image('posters', x.poster), alt: 'Póster de ' + x.title1 }));
    viewButton('Ver portada', 'posters', x.poster);
  }
  if (x.backdrop) {
    hero.style.backgroundImage = `url("${image('backdrops', x.backdrop)}")`;
    viewButton('Ver fondo', 'backdrops', x.backdrop);
  }
  hero.append(views, close);

  const list = el('dl');
  const row = (name, value) => {
    const text = Array.isArray(value) ? value.join(', ') : value;
    if (text) list.append(el('dt', { textContent: name }), el('dd', { textContent: text }));
  };
  const people = (name, names) => {
    if (names?.length) list.append(el('dt', { textContent: name }),
      el('dd', {}, ...names.flatMap((n, i) => [i ? ', ' : null, nameLink(n)])));
  };
  row('Tipo', x.type === 'tv' ? 'Serie' : 'Película');
  row('Año', x.year);
  row('País', x.countries);
  row('Géneros', x.genres);
  if (x.type !== 'tv') row('Duración', x.runtime);
  row('Estado', x.status);
  people('Creada por', x.created_by);
  people('Dirección', x.directors);
  if (item?.vote_average) row('Puntuación TMDB', Number(item.vote_average).toFixed(1));

  const cast = item?.cast_people || (x.cast || []).map(name => ({ name }));
  const body = el('div', { className: 'body' },
    el('h2', { textContent: x.title1 }),
    x.title2 ? el('p', { className: 'sub', textContent: x.title2 }) : null,
    item?.tagline ? el('p', { className: 'tagline', textContent: item.tagline }) : null,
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
$('mode').onclick = () => {
  const grid = $('results').classList.toggle('grid');
  $('results').classList.toggle('list', !grid);
  $('mode').textContent = grid ? 'Ver lista' : 'Ver galería';
};
$('reload').onclick = load;
load();
