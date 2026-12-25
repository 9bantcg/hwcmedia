'use strict';
const $ = id => document.getElementById(id);
const PAGE = 120;
let catalog = [];
let shown = [];
let painted = 0;

const fold = s => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Lee catalog.json de dentro del ZIP, todo en memoria.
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
      x.search = fold([x.original_title, x.title, x.year, x.release_date, x.status, ...(x.countries || []),
        ...(x.genres || []), ...(x.cast || []), ...(x.directors || []), ...(x.created_by || [])].join('\n'));
    }
    fillSelect($('genre'), 'genres', 'Todos los géneros');
    fillSelect($('country'), 'countries', 'Todos los países');
    apply();
  } catch (e) {
    $('status').textContent = 'No se pudo cargar el catálogo (' + e.message + '). Revisa la conexión y pulsa «Actualizar catálogo».';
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
  const genre = $('genre').value;
  const country = $('country').value;
  const sort = $('sort').value;
  shown = catalog.filter(x =>
    (!genre || (x.genres || []).includes(genre)) &&
    (!country || (x.countries || []).includes(country)) &&
    words.every(w => x.search.includes(w)));
  const desc = field => (a, b) => String(b[field]).localeCompare(String(a[field]));
  shown.sort(sort === 'year' ? desc('release_date') : sort === 'added' ? desc('added')
    : (a, b) => a.title.localeCompare(b.title, 'es', { numeric: true, sensitivity: 'base' }));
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

const smallPoster = x => 'database/posters_small/' + encodeURIComponent(x.poster.replace(/\.[^.]*$/, '')) + '.webp';

function card(x) {
  const image = x.poster ? el('img', { src: smallPoster(x), alt: '', loading: 'lazy' }) : el('div', { className: 'noimg' });
  const node = el('button', { type: 'button', className: 'card', title: `${x.original_title}\n${x.title}` }, image,
    el('div', { className: 'text' },
      el('span', { className: 'orig', textContent: x.original_title }),
      el('span', { textContent: x.title }),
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

async function fetchOptional(url, type) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return type === 'json' ? res.json() : res.text();
}

async function openDetail(entry) {
  const dialog = $('detail');
  const key = encodeURIComponent(entry.key);
  dialog.dataset.key = entry.key;
  render(entry, null, null, 'Cargando detalles…');
  dialog.showModal();
  const [item, custom] = await Promise.allSettled([
    fetchOptional(`database/items/${key}.json`, 'json'),
    fetchOptional(`database/overview/${key}.txt`, 'text')]);
  if (!dialog.open || dialog.dataset.key !== entry.key) return;
  const data = item.status === 'fulfilled' ? item.value : null;
  const text = custom.status === 'fulfilled' && custom.value !== null ? custom.value.replace(/^\ufeff/, '') : data?.overview;
  render(data?.hwc || entry, data, text, data ? '' : 'No se pudieron cargar los detalles. Conéctate a internet para obtener más información.');
}

function render(x, item, overview, note) {
  const dialog = $('detail');
  const close = el('button', { type: 'button', className: 'close', textContent: 'Cerrar' });
  close.onclick = () => dialog.close();
  const hero = el('div', { className: 'hero' },
    x.poster ? el('img', { src: 'database/posters/' + encodeURIComponent(x.poster), alt: 'Póster de ' + x.title }) : null, close);
  const backdrop = item?.backdrop_path?.split('/').pop();
  if (backdrop) hero.style.backgroundImage = `url("database/backdrops/${encodeURIComponent(backdrop)}")`;

  const list = el('dl');
  const row = (name, value) => {
    const text = Array.isArray(value) ? value.join(', ') : value;
    if (text) list.append(el('dt', { textContent: name }), el('dd', { textContent: text }));
  };
  row('Tipo', x.type === 'tv' ? 'Serie' : 'Película');
  row('Año', x.year);
  row('País', x.countries);
  row('Géneros', x.genres);
  row('Duración', x.runtime);
  row('Estado', x.status);
  row('Creada por', x.created_by);
  row('Dirección', x.directors);
  row('Reparto', x.cast);
  if (item?.vote_average) row('Puntuación TMDB', Number(item.vote_average).toFixed(1));

  const body = el('div', { className: 'body' },
    el('h2', { textContent: x.original_title }),
    el('p', { className: 'sub', textContent: x.title }),
    note ? el('p', { className: 'note', textContent: note }) : null,
    list,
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
}

$('q').oninput = apply;
for (const id of ['sort', 'genre', 'country']) $(id).onchange = apply;
$('mode').onclick = () => {
  const grid = $('results').classList.toggle('grid');
  $('results').classList.toggle('list', !grid);
  $('mode').textContent = grid ? 'Ver lista' : 'Ver galería';
};
$('reload').onclick = load;
load();
