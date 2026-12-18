import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHash, parseDay, hashFor, kstDate, formatDay, isStale, isExpired, isOutdated, countryState, freshCount, labelOrder, formatTime,
} from '../src/logic.js';
import { createSelection } from '../src/history.js';

const CODES = ['JP', 'US', 'BR'];
const COUNTRIES = [
  { code: 'JP', priority: 2 },
  { code: 'US', priority: 1 },
  { code: 'BR', priority: 2 },
];
const RUN = '2026-12-17T12:00:00Z';
const at = (iso) => new Date(iso);
const hoursAfter = (h) => new Date(Date.parse(RUN) + h * 3600 * 1000);
const today = {
  updated_at: RUN,
  cycle_hours: 12,
  countries: {
    JP: { updated_at: RUN },                    // 최신
    US: { updated_at: '2026-12-17T00:00:00Z' }, // 이전 수집분
    // BR 없음 → 준비 중
  },
};

test('parseHash: 목록에 있는 코드만 열고, 소문자도 받는다', () => {
  assert.equal(parseHash('#JP', CODES), 'JP');
  assert.equal(parseHash('#jp', CODES), 'JP');
  assert.equal(parseHash('#XX', CODES), null);
  assert.equal(parseHash('#', CODES), null);
  assert.equal(parseHash('', CODES), null);
  assert.equal(parseHash(undefined, CODES), null);
});

test('isStale: 나라 시각이 전체보다 이전일 때만 이전 수집분', () => {
  assert.equal(isStale(today.countries.JP, today), false); // 같은 시각은 최신
  assert.equal(isStale(today.countries.US, today), true);
  assert.equal(isStale(undefined, today), false);
});

test('isExpired: 지금 - 나라 시각이 주기×3을 넘으면 만료 (R19)', () => {
  const jp = today.countries.JP;
  assert.equal(isExpired(jp, today, hoursAfter(36)), false); // 딱 3배는 유지
  assert.equal(isExpired(jp, today, hoursAfter(36.01)), true);
  assert.equal(isExpired(jp, { ...today, cycle_hours: 6 }, hoursAfter(19)), true);
  assert.equal(isExpired({ updated_at: '이상함' }, today, hoursAfter(0)), true);
});

test('isOutdated: 지금 - 전체 시각이 주기×2를 넘으면 배너', () => {
  assert.equal(isOutdated(today, hoursAfter(24)), false);
  assert.equal(isOutdated(today, hoursAfter(25)), true);
  assert.equal(isOutdated({ ...today, cycle_hours: undefined }, hoursAfter(25)), true); // 기본 12시간
});

test('countryState·freshCount: 최신/이전 수집분/준비 중', () => {
  const now = hoursAfter(1);
  assert.equal(countryState('JP', today, now), 'fresh');
  assert.equal(countryState('US', today, now), 'stale');
  assert.equal(countryState('BR', today, now), 'pending');
  assert.equal(freshCount(COUNTRIES, today, now), 1);
  // 크론이 멈춰 모두 만료되면 0개 최신, 모두 준비 중
  assert.equal(countryState('JP', today, hoursAfter(40)), 'pending');
  assert.equal(freshCount(COUNTRIES, today, hoursAfter(40)), 0);
});

test('labelOrder: 선택 > 최신 > priority > 코드 순, 항상 같은 결과', () => {
  const now = hoursAfter(1);
  assert.deepEqual(labelOrder(COUNTRIES, today, null, now), ['JP', 'US', 'BR']);
  assert.deepEqual(labelOrder(COUNTRIES, today, 'BR', now), ['BR', 'JP', 'US']);
  // priority가 같으면 코드 순 (BR, JP 모두 2)
  const allPending = { updated_at: RUN, countries: {} };
  assert.deepEqual(labelOrder(COUNTRIES, allPending, null, now), ['US', 'BR', 'JP']);
});

test('formatTime: KST로 쓰고, 상대 시각 경계를 지킨다', () => {
  // UTC 15:00 → 다음날 00:00 KST
  assert.equal(formatTime('2026-12-16T15:00:00Z', at('2026-12-16T15:00:30Z')), '12월 17일 00:00 KST · 방금');
  const base = '2026-12-16T06:00:00Z'; // 12월 16일 15:00 KST
  const after = (m) => new Date(Date.parse(base) + m * 60000);
  assert.equal(formatTime(base, after(59)), '12월 16일 15:00 KST · 59분 전');
  assert.equal(formatTime(base, after(60)), '12월 16일 15:00 KST · 1시간 전');
  assert.equal(formatTime(base, after(23 * 60 + 59)), '12월 16일 15:00 KST · 23시간 전');
  assert.equal(formatTime(base, after(25 * 60)), '12월 16일 15:00 KST · 1일 전');
  assert.equal(formatTime('이상함', after(0)), '');
});

// ── 기록(뒤로 가기) 규칙: 가짜 브라우저 기록 ──
function fakeBrowser(startHash = '') {
  const entries = [{ url: `/world/${startHash}` }];
  let index = 0;
  const location = {
    pathname: '/world/', search: '',
    get hash() { const u = entries[index].url; const i = u.indexOf('#'); return i < 0 ? '' : u.slice(i); },
  };
  const resolve = (url) => (url.startsWith('#') ? `/world/${url}` : url);
  const history = {
    pushState(_s, _t, url) { entries.splice(index + 1); entries.push({ url: resolve(url) }); index++; },
    replaceState(_s, _t, url) { entries[index] = { url: resolve(url) }; },
    back() { if (index > 0) index--; else history.leftSite = true; },
    forward() { if (index < entries.length - 1) index++; },
    leftSite: false,
  };
  return { history, location, entries, get index() { return index; } };
}

function setup(startHash) {
  const b = fakeBrowser(startHash);
  const seen = [];
  const sel = createSelection({ codes: CODES, history: b.history, location: b.location, onChange: (c) => seen.push(c) });
  sel.start();
  return { b, sel, seen };
}

test('기록: 열기는 push, 나라→나라는 replace라서 뒤로 가기 한 번에 닫힌다', () => {
  const { b, sel } = setup('');
  sel.select('JP');
  sel.select('US');
  assert.equal(b.location.hash, '#US');
  assert.equal(b.entries.length, 2); // 나라를 바꿔도 기록이 늘지 않는다
  b.history.back();
  sel.onPopState();
  assert.equal(sel.current, null);
  assert.equal(b.location.hash, '');
});

test('기록: 화면에서 닫으면 back()으로 열기 기록을 되돌린다', () => {
  const { b, sel, seen } = setup('');
  sel.select('JP');
  sel.select(null); // ✕·Esc·바다
  assert.equal(sel.current, null);
  assert.equal(b.index, 0);
  sel.onPopState(); // 브라우저가 뒤늦게 보내는 popstate — 아무 일 없어야 한다
  assert.deepEqual(seen, [null, 'JP', null]);
});

test('기록: #JP 공유 링크로 열어도 뒤로 가기 한 번에 닫히고 사이트를 떠나지 않는다', () => {
  const { b, sel } = setup('#JP');
  assert.equal(sel.current, 'JP');
  assert.deepEqual(b.entries.map((e) => e.url), ['/world/', '/world/#JP']);
  b.history.back();
  sel.onPopState();
  assert.equal(sel.current, null);
  assert.equal(b.history.leftSite, false);
});

test('기록: 같은 코드는 아무것도 안 하고, 없는 코드는 닫힘으로 친다', () => {
  const { b, sel, seen } = setup('#XX');
  assert.equal(b.location.hash, ''); // 없는 코드는 주소에서 지운다
  sel.select('JP');
  sel.select('JP');
  assert.deepEqual(seen, [null, 'JP']);
  assert.equal(b.entries.length, 2);
  sel.select('ZZ');
  assert.equal(sel.current, null);
});

test('기록: 앞으로 가기로 다시 열면, 닫을 때 다시 뒤로 간다', () => {
  const { b, sel } = setup('');
  sel.select('JP');
  b.history.back(); sel.onPopState();
  b.history.forward(); sel.onPopState();
  assert.equal(sel.current, 'JP');
  sel.select(null);
  assert.equal(b.index, 0);
});

// ── 라벨 겹침·순서 ──
import { hiddenLabels, westToEast } from '../src/logic.js';
const box = (left, top, w = 40, h = 20) => ({ left, top, right: left + w, bottom: top + h });

test('hiddenLabels: 앞 순서 라벨을 남기고, 겹치는 뒤 라벨만 숨긴다', () => {
  const boxes = { JP: box(0, 0), US: box(30, 10), BR: box(200, 0) };
  assert.deepEqual([...hiddenLabels(['JP', 'US', 'BR'], boxes)], ['US']);
  assert.deepEqual([...hiddenLabels(['US', 'JP', 'BR'], boxes)], ['JP']); // 순서가 바뀌면 숨는 쪽도 바뀐다
});

test('hiddenLabels: 숨은 라벨은 다른 라벨을 가리지 않고, 화면 밖(상자 없음)은 건너뛴다', () => {
  // JP와 US가 겹쳐 US가 숨음 → US와만 겹치는 BR은 남는다
  const boxes = { JP: box(0, 0), US: box(35, 0), BR: box(70, 0) };
  assert.deepEqual([...hiddenLabels(['JP', 'US', 'BR'], boxes)], ['US']);
  assert.equal(hiddenLabels(['JP', 'US'], { JP: box(0, 0) }).size, 0);
});

test('hiddenLabels: 딱 붙은 라벨도 여백(2px) 안이면 겹침으로 본다', () => {
  assert.equal(hiddenLabels(['JP', 'US'], { JP: box(0, 0), US: box(41, 0) }).size, 1);
  assert.equal(hiddenLabels(['JP', 'US'], { JP: box(0, 0), US: box(43, 0) }).size, 0);
});

test('westToEast: 라벨 경도 순(서→동)', () => {
  const list = [
    { code: 'JP', label: [138, 36] }, { code: 'US', label: [-98, 39] }, { code: 'BR', label: [-52, -10] },
  ];
  assert.deepEqual(westToEast(list), ['US', 'BR', 'JP']);
});

test('주소: #날짜/나라 모양을 읽고 만든다', () => {
  assert.equal(parseHash('#2026-12-17/jp', CODES), 'JP');
  assert.equal(parseHash('#2026-12-17', CODES), null);
  assert.equal(parseHash('#2026-12-17/XX', CODES), null);
  assert.equal(parseDay('#2026-12-17/JP'), '2026-12-17');
  assert.equal(parseDay('#JP'), null);
  assert.equal(parseDay('#2026-02-30'), null); // 없는 날짜
  assert.equal(hashFor('2026-12-17', 'JP'), '#2026-12-17/JP');
  assert.equal(hashFor('2026-12-17', null), '#2026-12-17');
  assert.equal(hashFor(null, 'JP'), '#JP');
  assert.equal(hashFor(null, null), '');
});

test('날짜: 한국 날짜와 요일 표시', () => {
  assert.equal(kstDate('2026-12-17T14:59:00Z'), '2026-12-17');
  assert.equal(kstDate('2026-12-17T15:00:00Z'), '2026-12-18');
  assert.equal(kstDate('oops'), null);
  assert.equal(formatDay('2026-12-17'), '12월 17일 (목)');
});

test('기록: 날짜 바꾸기는 replace라 기록이 늘지 않고, 열린 나라는 그대로다', () => {
  const { b, sel } = setup('');
  sel.select('JP');
  sel.selectDay('2026-12-16');
  assert.equal(b.location.hash, '#2026-12-16/JP');
  sel.selectDay('2026-12-15');
  assert.equal(b.entries.length, 2);
  assert.equal(sel.current, 'JP');
  sel.selectDay(null);
  assert.equal(b.location.hash, '#JP');
});

test('기록: 지난날 지도에서 나라를 열고 닫으면 그날 지도로 돌아간다', () => {
  const { b, sel } = setup('#2026-12-16');
  assert.equal(sel.day, '2026-12-16');
  sel.select('US');
  assert.equal(b.location.hash, '#2026-12-16/US');
  b.history.back();
  sel.onPopState();
  assert.equal(sel.current, null);
  assert.equal(sel.day, '2026-12-16');
  assert.equal(b.location.hash, '#2026-12-16');
});

test('기록: #날짜/나라 링크로 열어도 뒤로 가기 한 번에 그날 지도로 닫힌다', () => {
  const { b, sel } = setup('#2026-12-16/JP');
  assert.equal(sel.current, 'JP');
  assert.equal(sel.day, '2026-12-16');
  assert.deepEqual(b.entries.map((e) => e.url), ['/world/#2026-12-16', '/world/#2026-12-16/JP']);
});

test('기록: 나라를 연 뒤 날짜를 바꾸고 뒤로 가기로 닫아도, 보던 날짜는 그대로다', () => {
  const { b, sel } = setup('');
  sel.select('JP');
  sel.selectDay('2026-12-16');
  b.history.back(); // 아래 기록은 날짜 없는 '/world/'
  sel.onPopState();
  assert.equal(sel.current, null);
  assert.equal(sel.day, '2026-12-16');
  assert.equal(b.location.hash, '#2026-12-16');
});

test('기록: 날짜를 바꾼 뒤 화면에서 닫아도(✕·Esc) 보던 날짜는 그대로다', () => {
  const { b, sel } = setup('');
  sel.select('JP');
  sel.selectDay('2026-12-16');
  sel.select(null); // back()을 부른다
  sel.onPopState(); // 브라우저가 뒤늦게 보내는 popstate
  assert.equal(sel.day, '2026-12-16');
  assert.equal(b.location.hash, '#2026-12-16');
});
