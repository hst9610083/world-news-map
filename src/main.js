// 선택 상태의 유일한 주인(R14). select(code|null) 하나가 #주소·지도·패널을 함께 바꾼다.
// map.js와 panel.js는 그리기만 하고, 누르면 onSelect로 요청만 한다.
import './style.css';
import countries from '../pipeline/countries.json';
import { freshCount, isOutdated, kstDate, formatDay } from './logic.js';
import { createSelection } from './history.js';
import { createMap } from './map.js';
import { createPanel } from './panel.js';

const DATA_URL = `${import.meta.env.BASE_URL}data/today.json`; // Pages 하위 경로에서도 맞게(OV4)
const DAYS_URL = `${import.meta.env.BASE_URL}data/days/`; // 날짜별 보관(7일 슬라이더)
const openedAt = new Date(); // 상대 시각은 페이지를 연 시점 기준(D11)

let today = null;
let status = 'loading'; // loading | ready | error
let shownCode = null; // 지금 패널에 열린 나라. 닫힐 때 그 라벨로 포커스를 돌려준다
let pastDays = null; // 슬라이더의 지난 날짜(오래된 것부터). null = 아직 모름, [] = 없음(슬라이더 숨김)
const dayData = new Map(); // 날짜 → { status: loading|ready|error, today }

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
// 7일 슬라이더: 왼쪽이 오래된 날, 오른쪽 끝이 오늘. 지난날이 하나도 없으면 숨긴다
const dayRange = el('input', { type: 'range', id: 'day-range', min: 0, step: 1 });
const dayOutput = el('output', { className: 'day-output' });
dayOutput.htmlFor = 'day-range';
const days = el('div', { className: 'days', hidden: true },
  el('label', { htmlFor: 'day-range', textContent: '날짜' }), dayRange, dayOutput);
app.append(el('header', { className: 'header' }, title, fresh, days), banner, el('main', { className: 'layout' }, mapBox, panelBox));

const selection = createSelection({
  codes: countries.map((c) => c.code),
  history: window.history,
  location: window.location,
  onChange: (code) => { ensureDay(); render(code); },
});
const onSelect = (code) => selection.select(code);
const map = createMap({ container: mapBox, countries, onSelect });
const panel = createPanel({ container: panelBox, countries, onSelect, onRetry: load });

const positions = () => [...(pastDays ?? []), null]; // 슬라이더 칸 → 날짜(null = 오늘)

// 지금 화면에 보일 것: 오늘 또는 고른 날의 기록
function view() {
  const day = selection.day;
  if (!day) return { day, status, data: today, now: openedAt };
  const d = dayData.get(day);
  const data = d?.today ?? null;
  return { day, status: d?.status ?? 'loading', data, now: data ? new Date(data.updated_at) : openedAt };
}

function renderDays() {
  const list = positions();
  days.hidden = list.length < 2;
  if (days.hidden) return;
  const i = Math.max(0, list.indexOf(selection.day));
  dayRange.max = list.length - 1;
  dayRange.value = i;
  const text = list[i] ? formatDay(list[i]) : '오늘';
  dayOutput.textContent = text;
  dayRange.setAttribute('aria-valuetext', text);
}

function renderBanner(v) {
  banner.replaceChildren();
  banner.className = 'banner';
  const button = (text, onClick) => {
    const b = el('button', { type: 'button', className: 'link-button', textContent: text });
    b.addEventListener('click', onClick);
    return b;
  };
  if (v.day) {
    const back = button('오늘로 돌아가기', () => selection.selectDay(null));
    if (v.status === 'error') {
      banner.classList.add('error');
      banner.append(`${formatDay(v.day)} 기록을 불러오지 못했어요 · `, button('다시 시도', () => loadDay(v.day, true)), ' · ', back);
    } else {
      banner.classList.add('past');
      banner.append(`${formatDay(v.day)} 기록을 보고 있어요 · `, back);
    }
  } else if (status === 'error') {
    banner.classList.add('error');
    banner.append('오늘의 뉴스를 불러오지 못했어요 · ', button('다시 시도', load));
  } else if (today && isOutdated(today, openedAt)) {
    banner.append('오래된 정보예요. 최근 수집이 늦어지고 있어요.');
  }
}

function render(code) {
  const v = view();
  if (v.day) fresh.textContent = `${formatDay(v.day)} 기록`;
  else fresh.textContent = today ? `${countries.length}개국 중 ${freshCount(countries, today, openedAt)}개 최신` : '';
  renderDays();
  renderBanner(v);
  map.render({ today: v.data, selected: code, now: v.now });
  panel.render({ status: v.status, today: v.data, selected: code, now: v.now, clock: openedAt, dayText: v.day && formatDay(v.day) });
  if (code) panel.focusTitle(); // 열리면(다시 그려도) 포커스는 패널 제목에(D15)
  if (!code && shownCode) map.focusLabel(shownCode); // 닫으면 그 나라 라벨로, 없으면 지도로(D7, R17)
  shownCode = code;
}

dayRange.addEventListener('input', () => selection.selectDay(positions()[Number(dayRange.value)]));

// 고른 날짜의 기록이 필요하면 내려받는다. 목록에 없는 날짜(#2020-01-01)면 오늘로 돌린다
function ensureDay() {
  const day = selection.day;
  if (!day || pastDays === null) return; // 목록을 아직 모르면 loadDays가 끝난 뒤 다시 본다
  if (!pastDays.includes(day)) { queueMicrotask(() => selection.selectDay(null)); return; }
  if (!dayData.has(day)) loadDay(day);
}

async function loadDay(day, retry = false) {
  if (dayData.get(day)?.status === 'loading') return;
  if (dayData.get(day)?.status === 'ready' && !retry) return;
  dayData.set(day, { status: 'loading', today: null });
  if (retry) render(selection.current);
  let entry;
  try {
    const res = await fetch(`${DAYS_URL}${day}.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (!data || typeof data.countries !== 'object') throw new Error('형식이 이상해요');
    entry = { status: 'ready', today: data };
  } catch {
    entry = { status: 'error', today: null };
  }
  dayData.set(day, entry);
  if (selection.day === day) render(selection.current);
}

// 보관 목록. 없거나 깨졌으면 슬라이더 없이 오늘만 보여 준다
async function loadDays() {
  let list = [];
  try {
    const res = await fetch(`${DAYS_URL}index.json`, { cache: 'no-store' });
    const index = res.ok ? await res.json() : null;
    const todayDay = kstDate(today?.updated_at);
    if (Array.isArray(index?.days)) {
      list = index.days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d !== todayDay).sort().slice(-6);
    }
  } catch { /* 슬라이더 없이 */ }
  pastDays = list;
  ensureDay();
  render(selection.current);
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
  if (status === 'ready' && pastDays === null) loadDays();
}

selection.start(); // #JP로 열렸으면 여기서 그 나라가 선택된다
map.load().catch(() => mapBox.classList.add('no-map'));
load();
