import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseCycleHours, gdeltTimeToIso, toHeadlines, buildCountryEntry,
  isExpired, mergeToday, readPrevious, writeToday,
} from '../pipeline/today.js';

const RUN = '2026-12-17T12:00:00Z';
const hoursBefore = (h) => new Date(Date.parse(RUN) - h * 3600 * 1000).toISOString().replace('.000', '');
const COUNTRIES = [{ code: 'JP' }, { code: 'US' }, { code: 'BR' }];

const articles = [
  { url: 'https://a.jp/1', title: 'Yen slides', domain: 'a.jp', seendate: '20261217T031500Z' },
  { url: 'https://b.jp/2', title: 'Election', domain: 'b.jp', seendate: '20261217T040000Z' },
  { url: 'ftp://c.jp/3', title: 'Bad link', domain: 'c.jp', seendate: '20261217T050000Z' },
];
const digest = {
  keyword: '엔화',
  summary: [
    { text: '하나', refs: [1] },
    { text: '둘', refs: [2] },
    { text: '셋', refs: [1, 2] },
  ],
  titles_ko: [{ n: 2, title: '총선' }, { n: 1, title: '엔화 약세' }],
};
const entry = (updated_at, keyword = '예전') => ({ updated_at, keyword, summary: [], headlines: [] });

test('parseCycleHours: 양의 정수만, 아니면 12', () => {
  assert.equal(parseCycleHours('6'), 6);
  assert.equal(parseCycleHours(undefined), 12);
  assert.equal(parseCycleHours('0'), 12);
  assert.equal(parseCycleHours('1.5'), 12);
  assert.equal(parseCycleHours('abc'), 12);
});

test('gdeltTimeToIso: GDELT 시각을 ISO로, 모양이 다르면 null', () => {
  assert.equal(gdeltTimeToIso('20261217T031500Z'), '2026-12-17T03:15:00Z');
  assert.equal(gdeltTimeToIso('2026-12-17'), null);
  assert.equal(gdeltTimeToIso(undefined), null);
});

test('toHeadlines: 링크·출처·시각은 원본 기사 번호 n에서 코드가 붙인다', () => {
  const h = toHeadlines(digest.titles_ko, articles);
  assert.deepEqual(h, [
    { n: 2, title: '총선', url: 'https://b.jp/2', source: 'b.jp', time: '2026-12-17T04:00:00Z' },
    { n: 1, title: '엔화 약세', url: 'https://a.jp/1', source: 'a.jp', time: '2026-12-17T03:15:00Z' },
  ]);
  // http(s)가 아닌 링크와 없는 번호는 빠진다
  assert.deepEqual(toHeadlines([{ n: 3, title: 'x' }, { n: 9, title: 'y' }], articles), []);
});

test('buildCountryEntry: 성공한 나라의 updated_at은 이번 실행 시각이다 (OV2)', () => {
  const e = buildCountryEntry(digest, articles, RUN);
  assert.equal(e.updated_at, RUN);
  assert.equal(e.keyword, '엔화');
  assert.equal(e.headlines.length, 2);
  assert.deepEqual(e.summary, digest.summary);
});

test('buildCountryEntry: 근거가 링크 없는 기사를 가리키면 그 나라는 실패(null)', () => {
  const bad = { ...digest, summary: [...digest.summary.slice(0, 2), { text: '셋', refs: [3] }], titles_ko: [...digest.titles_ko, { n: 3, title: '나쁜 링크' }] };
  assert.equal(buildCountryEntry(bad, articles, RUN), null);
});

test('isExpired: 주기×3을 넘으면 만료, 딱 맞으면 아직 유지', () => {
  assert.equal(isExpired(hoursBefore(35), RUN, 12), false);
  assert.equal(isExpired(hoursBefore(36), RUN, 12), false);
  assert.equal(isExpired(hoursBefore(37), RUN, 12), true);
  assert.equal(isExpired(hoursBefore(19), RUN, 6), true); // 6시간 주기면 18시간이 기준
  assert.equal(isExpired('이상한 시각', RUN, 12), true);
});

test('mergeToday: 성공은 새 데이터, 실패는 직전 데이터를 원래 시각 그대로 유지', () => {
  const previous = {
    updated_at: hoursBefore(12),
    countries: { JP: entry(hoursBefore(12)), US: entry(hoursBefore(20), '미국 예전') },
  };
  const fresh = { ...entry(RUN, '엔화') };
  const t = mergeToday({ previous, entries: { JP: fresh }, countries: COUNTRIES, runAt: RUN, cycleHours: 12 });
  assert.equal(t.updated_at, RUN);
  assert.equal(t.cycle_hours, 12);
  assert.equal(t.countries.JP.keyword, '엔화');
  assert.equal(t.countries.US.keyword, '미국 예전');
  assert.equal(t.countries.US.updated_at, hoursBefore(20)); // 시각을 새로 고치지 않는다
  assert.ok(!('BR' in t.countries)); // 직전 데이터도 없으면 빠진다 → 화면은 '준비 중'
});

test('mergeToday: 만료된 직전 데이터와 목록에 없는 나라는 버린다', () => {
  const previous = { countries: { US: entry(hoursBefore(40)), XX: entry(hoursBefore(1)) } };
  const t = mergeToday({ previous, entries: {}, countries: COUNTRIES, runAt: RUN, cycleHours: 12 });
  assert.deepEqual(t.countries, {});
});

test('mergeToday: 직전 today.json이 없어도(첫 실행) 돌아간다', () => {
  const t = mergeToday({ previous: null, entries: { BR: entry(RUN) }, countries: COUNTRIES, runAt: RUN, cycleHours: 12 });
  assert.deepEqual(Object.keys(t.countries), ['BR']);
});

test('readPrevious·writeToday: 저장한 것을 다시 읽고, 없거나 깨진 파일은 null', () => {
  const dir = mkdtempSync(join(tmpdir(), 'today-'));
  const file = join(dir, 'data', 'today.json');
  assert.equal(readPrevious(file), null); // 없음
  const today = { updated_at: RUN, cycle_hours: 12, countries: { JP: entry(RUN) } };
  writeToday(file, today);
  assert.deepEqual(readPrevious(file), today);
  assert.equal(existsSync(`${file}.tmp`), false); // 임시 파일은 남지 않는다
  assert.ok(readFileSync(file, 'utf8').endsWith('\n'));
  writeFileSync(file, '{깨진');
  assert.equal(readPrevious(file), null); // 깨짐
});

// ── B: 배포된 today.json 내려받기 ──
import { fetchPrevious } from '../pipeline/today.js';

test('fetchPrevious: 배포된 today.json을 직전 데이터로 쓰고, 실패하면 null(새로 시작)', async () => {
  const good = { updated_at: '2026-12-17T00:00:00Z', countries: { JP: {} } };
  const respond = (body, status = 200) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  assert.deepEqual(await fetchPrevious('https://x/data/today.json', { fetch: respond(good) }), good);
  assert.equal(await fetchPrevious('u', { fetch: respond('Not Found', 404) }), null); // 첫 배포
  assert.equal(await fetchPrevious('u', { fetch: respond('<html>') }), null); // 깨진 JSON
  assert.equal(await fetchPrevious('u', { fetch: respond({ hello: 1 }) }), null); // 모양이 다름
  assert.equal(await fetchPrevious('u', { fetch: async () => { throw new TypeError('fetch failed'); } }), null);
});
