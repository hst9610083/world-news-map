// 선택 상태의 유일한 주인(R14). select(code|null) 하나가 #주소·지도·패널을 함께 바꾼다.
// map.js와 panel.js는 그리기만 하고, 누르면 onSelect로 요청만 한다.
import './style.css';
import countries from '../pipeline/countries.json';
import { freshCount, isOutdated } from './logic.js';
import { createSelection } from './history.js';
import { createMap } from './map.js';
import { createPanel } from './panel.js';

const DATA_URL = `${import.meta.env.BASE_URL}data/today.json`; // Pages 하위 경로에서도 맞게(OV4)
const openedAt = new Date(); // 상대 시각은 페이지를 연 시점 기준(D11)

let today = null;
let status = 'loading'; // loading | ready | error
let shownCode = null; // 지금 패널에 열린 나라. 닫힐 때 그 라벨로 포커스를 돌려준다

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const app = document.querySelector('#app');
const title = el('h1', { textContent: '오늘의 세계 지도' });
const fresh = el('p', { className: 'fresh-count' });
const banner = el('div', { className: 'banner' });
banner.setAttribute('aria-live', 'polite'); // aria-live는 배너에만(R21)
const mapBox = el('div', { className: 'map' });
mapBox.setAttribute('role', 'region');
mapBox.setAttribute('aria-label', '세계 지도');
const panelBox = el('section', { className: 'panel' });
app.append(el('header', { className: 'header' }, title, fresh), banner, el('main', { className: 'layout' }, mapBox, panelBox));

const selection = createSelection({
  codes: countries.map((c) => c.code),
  history: window.history,
  location: window.location,
  onChange: render,
});
const onSelect = (code) => selection.select(code);
const map = createMap({ container: mapBox, countries, onSelect });
const panel = createPanel({ container: panelBox, countries, onSelect, onRetry: load });

function renderBanner() {
  banner.replaceChildren();
  banner.className = 'banner';
  if (status === 'error') {
    const retry = el('button', { type: 'button', className: 'link-button', textContent: '다시 시도' });
    retry.addEventListener('click', load);
    banner.classList.add('error');
    banner.append('오늘의 뉴스를 불러오지 못했어요 · ', retry);
  } else if (today && isOutdated(today, openedAt)) {
    banner.append('오래된 정보예요. 최근 수집이 늦어지고 있어요.');
  }
}

function render(code) {
  fresh.textContent = today ? `${countries.length}개국 중 ${freshCount(countries, today, openedAt)}개 최신` : '';
  renderBanner();
  map.render({ today, selected: code, now: openedAt });
  panel.render({ status, today, selected: code, now: openedAt });
  if (code) panel.focusTitle(); // 열리면(다시 그려도) 포커스는 패널 제목에(D15)
  if (!code && shownCode) map.focusLabel(shownCode); // 닫으면 그 나라 라벨로, 없으면 지도로(D7, R17)
  shownCode = code;
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && selection.current) selection.select(null);
});
window.addEventListener('popstate', () => selection.onPopState());

async function load() {
  status = 'loading';
  render(selection.current);
  try {
    const res = await fetch(DATA_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    today = await res.json();
    if (!today || typeof today.countries !== 'object') throw new Error('형식이 이상해요');
    status = 'ready';
  } catch {
    today = null;
    status = 'error';
  }
  render(selection.current);
}

selection.start(); // #JP로 열렸으면 여기서 그 나라가 선택된다
map.load().catch(() => mapBox.classList.add('no-map'));
load();
