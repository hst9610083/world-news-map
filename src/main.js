// 선택 상태의 유일한 주인(R14). select(code|null) 하나가 #주소·목록·패널을 함께 바꾼다.
// 패널(panel.js, Next Step 7)이 오기 전까지는 임시 패널로 그린다.
// AI가 만든 글과 기사 제목은 모두 textContent로 넣는다(innerHTML 안 씀).
import './style.css';
import countries from '../pipeline/countries.json';
import { countryState, freshCount, formatTime, isOutdated } from './logic.js';
import { createSelection } from './history.js';
import { createMap } from './map.js';

const DATA_URL = `${import.meta.env.BASE_URL}data/today.json`; // Pages 하위 경로에서도 맞게(OV4)
const byCode = Object.fromEntries(countries.map((c) => [c.code, c]));
const openedAt = new Date(); // 상대 시각은 페이지를 연 시점 기준(D11)

let today = null;
let shownCode = null; // 지금 패널에 열린 나라. 닫힐 때 그 라벨로 포커스를 돌려준다

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const app = document.querySelector('#app');
const header = el('header', { className: 'header' });
const banner = el('div', { className: 'banner', role: 'status' });
banner.setAttribute('aria-live', 'polite'); // aria-live는 불러오기 실패·오래된 정보 배너에만(R21)
const mapBox = el('div', { className: 'map' });
mapBox.setAttribute('role', 'region');
mapBox.setAttribute('aria-label', '세계 지도');
const panel = el('section', { className: 'panel', role: 'region' });
panel.setAttribute('aria-label', '나라 요약');
app.append(header, banner, el('main', { className: 'layout' }, mapBox, panel));

const map = createMap({
  container: mapBox,
  countries,
  onSelect: (code) => selection.select(code),
});

const selection = createSelection({
  codes: countries.map((c) => c.code),
  history: window.history,
  location: window.location,
  onChange: render,
});

function renderHeader() {
  header.replaceChildren(el('h1', { textContent: '오늘의 세계 지도' }));
  if (today) {
    header.append(el('p', { className: 'muted', textContent: `${countries.length}개국 중 ${freshCount(countries, today, openedAt)}개 최신` }));
  }
}

function renderBanner(error) {
  banner.replaceChildren();
  if (error) {
    const retry = el('button', { type: 'button', textContent: '다시 시도' });
    retry.addEventListener('click', load);
    banner.append('오늘의 뉴스를 불러오지 못했어요 · ', retry);
  } else if (today && isOutdated(today, openedAt)) {
    banner.append('오래된 정보예요. 최근 수집이 늦어지고 있어요.');
  }
}

function countryList() {
  // 선택 전 패널의 20개국 "나라 · 키워드" 목록(D3). 지도에서 숨은 나라도 여기서 찾는다.
  return el('ul', { className: 'country-list' }, ...countries.map((c) => {
    const state = today ? countryState(c.code, today, openedAt) : 'pending';
    const keyword = state === 'pending' ? '준비 중' : today.countries[c.code].keyword;
    const btn = el('button', { type: 'button', className: `country ${state}`, textContent: `${c.name} · ${keyword}` });
    btn.addEventListener('click', () => selection.select(c.code));
    return el('li', {}, btn);
  }));
}

function renderPanel(code) {
  if (!code) {
    panel.replaceChildren(el('p', { textContent: '나라를 눌러 오늘의 요약을 보세요' }), countryList());
    return;
  }
  const c = byCode[code];
  const close = el('button', { type: 'button', className: 'close', textContent: '✕' });
  close.setAttribute('aria-label', '닫기');
  close.addEventListener('click', () => selection.select(null));
  const title = el('h2', { tabIndex: -1, textContent: c.name });

  const state = today ? countryState(code, today, openedAt) : 'pending';
  const body = [];
  if (state === 'pending') {
    body.push(el('p', { textContent: '이 나라는 아직 준비 중이에요' }));
  } else {
    const entry = today.countries[code];
    const when = formatTime(entry.updated_at, openedAt) + (state === 'stale' ? ' · 이전 수집분' : '');
    body.push(
      el('p', { className: 'muted', textContent: when }),
      el('p', { className: 'keyword', textContent: entry.keyword }),
      el('ol', {}, ...entry.summary.map((line) => el('li', { textContent: `${line.text} [${line.refs.join(', ')}]` }))),
      el('ul', { className: 'headlines' }, ...entry.headlines.map((h) => {
        const link = el('a', { href: h.url, target: '_blank', rel: 'noopener noreferrer', textContent: '원문 보기 ↗' });
        return el('li', {}, `${h.n}. ${h.title} (${h.source}) `, link);
      })),
    );
  }
  body.push(el('p', { className: 'muted', textContent: 'AI 요약이에요. 사실 확인은 원문으로 해 주세요.' }));
  panel.replaceChildren(el('div', { className: 'panel-head' }, title, close), ...body);
  title.focus(); // 열리면 포커스를 패널 제목으로(D15)
}

function render(code) {
  renderHeader();
  map.render({ today, selected: code, now: openedAt });
  renderPanel(code);
  if (!code && shownCode) map.focusLabel(shownCode); // 닫으면 그 나라 라벨로, 없으면 지도 영역으로(D7, R17)
  shownCode = code;
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && selection.current) selection.select(null);
});
window.addEventListener('popstate', () => selection.onPopState());

async function load() {
  panel.replaceChildren(el('p', { textContent: '오늘의 세계를 불러오는 중…' }));
  try {
    const res = await fetch(DATA_URL, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    today = await res.json();
    renderBanner(null);
  } catch {
    today = null;
    renderBanner(true);
  }
  render(selection.current);
}

selection.start(); // #JP로 열렸으면 여기서 그 나라가 선택된다
map.load().catch(() => mapBox.classList.add('no-map'));
load();
