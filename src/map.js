// 세계 지도와 키워드 라벨. 상태는 갖지 않는다: main.js가 render(state)로 그릴 것을 주고,
// 사용자가 누르면 onSelect(code|null)로 요청만 한다(R14).
// 라벨은 SVG 위에 얹은 HTML <button>이다(D15). 글은 모두 textContent로 넣는다.
import { geoNaturalEarth1, geoPath } from 'd3-geo';
import { select } from 'd3-selection';
import { zoom, zoomIdentity } from 'd3-zoom';
import { feature } from 'topojson-client';
import { countryState, hiddenLabels, labelOrder, westToEast } from './logic.js';

const MOBILE = '(max-width: 767px)';
const ZOOM_STEP = 1.6;
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

export function createMap({ container, countries, onSelect }) {
  const byMapId = Object.fromEntries(countries.map((c) => [c.mapId, c]));
  const order = westToEast(countries); // DOM 순서 = Tab 순서(서→동)
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ── 뼈대 ──
  const loading = el('p', { className: 'map-loading', textContent: '오늘의 세계를 불러오는 중…' });
  const svg = select(container).append('svg').attr('class', 'map-svg').attr('aria-hidden', 'true');
  const sea = svg.append('rect').attr('class', 'sea');
  const world = svg.append('g');
  const labels = el('div', { className: 'labels' });
  labels.setAttribute('role', 'group');
  labels.setAttribute('aria-label', '나라 라벨 (서쪽에서 동쪽 순서)');
  const tooltip = el('div', { className: 'map-tooltip', hidden: true });
  const zoomIn = el('button', { type: 'button', textContent: '+' });
  const zoomOut = el('button', { type: 'button', textContent: '−' });
  const reset = el('button', { type: 'button', textContent: '처음으로' });
  zoomIn.setAttribute('aria-label', '지도 확대');
  zoomOut.setAttribute('aria-label', '지도 축소');
  const controls = el('div', { className: 'map-controls' }, zoomIn, zoomOut, reset);
  container.tabIndex = -1; // 포커스를 돌려줄 라벨이 없을 때 지도 영역으로(R17)
  container.append(loading, labels, tooltip, controls);

  const buttons = {};
  for (const code of order) {
    const c = countries.find((x) => x.code === code);
    const btn = el('button', { type: 'button', className: 'label pending' });
    btn.dataset.code = code;
    btn.append(el('span', { className: 'kw' }), el('span', { className: 'nm', textContent: c.name }));
    btn.addEventListener('click', () => onSelect(code === state.selected ? null : code)); // R22
    labels.append(btn);
    buttons[code] = btn;
  }

  let state = { today: null, selected: null, now: new Date() };
  let projection = null;
  let transform = zoomIdentity;
  let paths = null;
  let width = 0;
  let height = 0;
  let appeared = false;

  // ── 확대/이동(D19, R18) ──
  const zoomer = zoom()
    .scaleExtent([1, 8])
    .filter((event) => {
      if (event.type === 'dblclick') return false;
      if (matchMedia(MOBILE).matches) {
        if (event.type === 'wheel' || event.touches?.length > 1) return false; // 핸드폰: 확대는 버튼으로만
        if (transform.k === 1) return false; // 1배에선 끌어도 페이지가 스크롤된다
      }
      return !event.button;
    })
    .on('zoom', (event) => {
      transform = event.transform;
      world.attr('transform', transform);
      world.selectAll('path').attr('stroke-width', 0.5 / transform.k);
      placeLabels();
    })
    .on('end', () => updateOverlaps()); // 겹침 검사는 확대가 끝났을 때만

  svg.call(zoomer);
  zoomIn.addEventListener('click', () => svg.transition().duration(200).call(zoomer.scaleBy, ZOOM_STEP));
  zoomOut.addEventListener('click', () => svg.transition().duration(200).call(zoomer.scaleBy, 1 / ZOOM_STEP));
  reset.addEventListener('click', () => svg.transition().duration(300).call(zoomer.transform, zoomIdentity));

  // 빈 바다를 누르면 닫기(D7). d3-zoom이 끌기 뒤의 클릭은 막아 준다.
  sea.on('click', () => onSelect(null));

  function layout() {
    const rect = container.getBoundingClientRect();
    width = rect.width;
    height = rect.height;
    svg.attr('viewBox', `0 0 ${width} ${height}`);
    sea.attr('width', width).attr('height', height);
    zoomer.extent([[0, 0], [width, height]]).translateExtent([[0, 0], [width, height]]); // 지도 밖으로 못 끈다
    if (!paths) return;
    projection = geoNaturalEarth1().fitExtent([[8, 8], [width - 8, height - 8]], { type: 'FeatureCollection', features: paths });
    world.selectAll('path').attr('d', geoPath(projection));
    placeLabels();
    updateOverlaps();
  }

  function placeLabels() {
    if (!projection) return;
    for (const c of countries) {
      const [x, y] = transform.apply(projection(c.label));
      buttons[c.code].style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    }
  }

  function updateOverlaps() {
    if (!projection) return;
    const boxes = {};
    const view = container.getBoundingClientRect();
    for (const c of countries) {
      const r = buttons[c.code].getBoundingClientRect();
      const inside = r.right > view.left && r.left < view.right && r.bottom > view.top && r.top < view.bottom;
      if (inside) boxes[c.code] = r;
    }
    const hidden = hiddenLabels(labelOrder(countries, state.today, state.selected, state.now), boxes);
    for (const c of countries) buttons[c.code].classList.toggle('overlap', hidden.has(c.code));
  }

  // 숨은 라벨의 나라 위에 마우스를 올리면 툴팁(R17: 키보드는 라벨 포커스로 보인다)
  function showTooltip(event, c) {
    if (!buttons[c.code].classList.contains('overlap')) return;
    const kw = buttons[c.code].querySelector('.kw').textContent;
    tooltip.textContent = `${c.name} · ${kw}`;
    const box = container.getBoundingClientRect();
    tooltip.style.transform = `translate(${event.clientX - box.left + 12}px, ${event.clientY - box.top + 12}px)`;
    tooltip.hidden = false;
  }

  function appear() {
    if (appeared) return;
    appeared = true;
    if (reduceMotion) return;
    order.forEach((code, i) => {
      buttons[code].animate([{ opacity: 0 }, { opacity: getComputedStyle(buttons[code]).opacity }], {
        duration: 200, delay: i * 40, fill: 'backwards', easing: 'ease-out',
      });
    });
  }

  // ── 바깥에서 부르는 것 ──
  async function load() {
    const { default: topo } = await import('world-atlas/countries-110m.json');
    paths = feature(topo, topo.objects.countries).features.filter((f) => f.id !== '010'); // 남극 제외
    world.selectAll('path').data(paths).join('path')
      .attr('class', (f) => (byMapId[f.id] ? 'land covered' : 'land'))
      .on('click', (event, f) => byMapId[f.id] && onSelect(byMapId[f.id].code === state.selected ? null : byMapId[f.id].code))
      .on('mousemove', (event, f) => byMapId[f.id] && showTooltip(event, byMapId[f.id]))
      .on('mouseleave', () => { tooltip.hidden = true; });
    loading.remove();
    layout();
    new ResizeObserver(layout).observe(container);
    document.fonts?.ready.then(updateOverlaps); // 글꼴이 늦게 와서 라벨 폭이 바뀌면 다시
  }

  function render(next) {
    state = { ...state, ...next };
    const { today, selected, now } = state;
    container.classList.toggle('no-data', !today);
    for (const c of countries) {
      const btn = buttons[c.code];
      const st = today ? countryState(c.code, today, now) : 'pending';
      const nameOnly = st === 'pending' || today.countries[c.code].ai === false; // 핸드폰에서 키워드 대신 이름
      btn.className = `label ${st}${nameOnly ? ' name-only' : ''}${btn.classList.contains('overlap') ? ' overlap' : ''}`;
      btn.querySelector('.kw').textContent = st === 'pending' ? '준비 중' : today.countries[c.code].keyword;
      btn.setAttribute('aria-pressed', String(c.code === selected));
      btn.setAttribute('aria-label', `${c.name} · ${btn.querySelector('.kw').textContent}`);
    }
    world.selectAll('path').classed('selected', (f) => byMapId[f.id]?.code === selected);
    updateOverlaps();
    if (today) appear();
  }

  function focusLabel(code) {
    (buttons[code] ?? container).focus();
  }

  return { load, render, focusLabel };
}
