import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requestOrder, runPipeline } from '../pipeline/run.js';

const COUNTRIES = [
  { code: 'JP', fips: 'JA', name: '일본' },
  { code: 'US', fips: 'US', name: '미국' },
];
const NOW = () => new Date('2026-12-17T12:00:00.000Z');
const RUN = '2026-12-17T12:00:00Z';
const quiet = () => {};

const gdeltArticles = (fips) => Array.from({ length: 5 }, (_, i) => ({
  url: `https://site${i}.${fips.toLowerCase()}/${i}`, title: `${fips} 기사 ${i + 1}`,
  domain: `site${i}.${fips.toLowerCase()}`, seendate: '20261217T030000Z',
}));

// 주소에 들어간 sourcecountry로 나라를 알아보는 가짜 GDELT
const fakeGdelt = (fail = []) => ({
  getJson: async (url) => {
    const fips = new URL(url).searchParams.get('query').split(':')[1];
    if (fail.includes(fips)) return { ok: false, reason: 'rate-limited' };
    return { ok: true, json: { articles: gdeltArticles(fips) } };
  },
});

const goodRaw = (kw) => ({
  keyword: kw,
  summary: [{ text: '하나', refs: [1] }, { text: '둘', refs: [2] }, { text: '셋', refs: [3] }],
  titles_ko: [{ n: 1, title: '제목1' }, { n: 2, title: '제목2' }, { n: 3, title: '제목3' }],
});
const fakeDigest = (byCode) => async (country) => byCode[country.code] ?? { ok: true, raw: goodRaw(`${country.name}뉴스`) };

test('runPipeline: 모든 나라가 성공하면 today.json에 다 들어가고 시각은 실행 시각', async () => {
  const r = await runPipeline({ countries: COUNTRIES, gdelt: fakeGdelt(), digest: fakeDigest({}), previous: null, cycleHours: 12, now: NOW, log: quiet });
  assert.deepEqual(r.succeeded, ['JP', 'US']);
  assert.equal(r.today.updated_at, RUN);
  assert.equal(r.today.countries.JP.updated_at, RUN);
  assert.equal(r.today.countries.JP.keyword, '일본뉴스');
  assert.equal(r.today.countries.JP.headlines[0].url, 'https://site0.ja/0'); // 링크는 원본 기사에서
  assert.equal(r.aiCalls, 2);
});

test('runPipeline: GDELT 실패 나라는 직전 데이터를 유지하고, AI를 부르지 않는다', async () => {
  const prevUS = { updated_at: '2026-12-17T00:00:00Z', keyword: '예전', summary: [], headlines: [] };
  const r = await runPipeline({
    countries: COUNTRIES, gdelt: fakeGdelt(['US']), digest: fakeDigest({}),
    previous: { countries: { US: prevUS } }, cycleHours: 12, now: NOW, log: quiet,
  });
  assert.deepEqual(r.succeeded, ['JP']);
  assert.equal(r.failures[0].step, 'gdelt');
  assert.deepEqual(r.today.countries.US, prevUS);
  assert.equal(r.aiCalls, 1);
});

test('runPipeline: AI 실패·검증 실패·예상 못 한 오류도 그 나라만 실패한다', async () => {
  const badKeyword = { ok: true, raw: { ...goodRaw('x'), keyword: '엔' } };
  const steps = {};
  for (const [label, digest] of [
    ['digest', fakeDigest({ JP: { ok: false, reason: 'refusal' } })],
    ['validate', fakeDigest({ JP: badKeyword })],
    ['crash', async (c) => { if (c.code === 'JP') throw new Error('boom'); return { ok: true, raw: goodRaw('미국뉴스') }; }],
  ]) {
    const r = await runPipeline({ countries: COUNTRIES, gdelt: fakeGdelt(), digest, previous: null, cycleHours: 12, now: NOW, log: quiet });
    steps[label] = r.failures.map((f) => `${f.code}:${f.step}`);
    assert.deepEqual(r.succeeded, ['US'], label);
    assert.ok(!('JP' in r.today.countries), label);
  }
  assert.deepEqual(steps, { digest: ['JP:digest'], validate: ['JP:validate'], crash: ['JP:crash'] });
});

test('runPipeline: AI 호출 수 상한을 넘으면 나머지 나라는 AI를 부르지 않는다 (R8 대비)', async () => {
  let calls = 0;
  const digest = async (c) => { calls++; return { ok: true, raw: goodRaw(`${c.name}뉴스`) }; };
  const r = await runPipeline({ countries: COUNTRIES, gdelt: fakeGdelt(), digest, previous: null, cycleHours: 12, now: NOW, maxAiCalls: 1, log: quiet });
  assert.equal(calls, 1);
  assert.equal(r.succeeded.length, 1); // 어느 나라가 먼저인지는 requestOrder가 정한다
  assert.equal(r.failures.length, 1);
  assert.equal(r.failures[0].reason, 'ai-call-limit');
});

test('runPipeline: 기사가 3건 미만이면 news 단계에서 실패', async () => {
  const gdelt = { getJson: async () => ({ ok: true, json: { articles: gdeltArticles('JA').slice(0, 2) } }) };
  const r = await runPipeline({ countries: COUNTRIES.slice(0, 1), gdelt, digest: fakeDigest({}), previous: null, cycleHours: 12, now: NOW, log: quiet });
  assert.equal(r.failures[0].step, 'news');
  assert.equal(r.aiCalls, 0);
});

test('runPipeline: 첫 문단은 상위 기사에 붙어 AI로 가지만 today.json에는 들어가지 않는다', async () => {
  const seen = [];
  const digest = async (c, articles) => { seen.push(articles); return { ok: true, raw: goodRaw(`${c.name}뉴스`) }; };
  const asked = [];
  const pages = { firstParagraph: async (url) => { asked.push(url); return { ok: true, text: `첫 문단 ${url}` }; } };
  const r = await runPipeline({ countries: COUNTRIES, gdelt: fakeGdelt(), digest, pages, previous: null, cycleHours: 12, now: NOW, log: quiet });
  assert.equal(seen.length, 2);
  for (const articles of seen) {
    assert.equal(articles[0].firstParagraph, `첫 문단 ${articles[0].url}`);
    assert.equal(articles.filter((a) => a.firstParagraph).length, 3); // 상위 3건만
  }
  assert.equal(asked.length, 6); // 두 나라 × 3건(도메인이 모두 다름)
  assert.ok(!JSON.stringify(r.today).includes('첫 문단'));
});

test('runPipeline: 첫 문단 가져오기가 터져도 헤드라인만으로 성공, pages 없으면 헤드라인만', async () => {
  const pages = { firstParagraph: async () => { throw new Error('boom'); } };
  const r = await runPipeline({ countries: COUNTRIES.slice(0, 1), gdelt: fakeGdelt(), digest: fakeDigest({}), pages, previous: null, cycleHours: 12, now: NOW, log: quiet });
  assert.deepEqual(r.succeeded, ['JP']);
  let got;
  await runPipeline({ countries: COUNTRIES.slice(0, 1), gdelt: fakeGdelt(), digest: async (c, a) => { got = a; return { ok: true, raw: goodRaw('뉴스') }; }, previous: null, cycleHours: 12, now: NOW, log: quiet });
  assert.ok(got.every((a) => !a.firstParagraph));
});

test('runPipeline: 무료 시험 모드(digest 없음)는 AI 없이 기사 목록만 싣는다', async () => {
  const r = await runPipeline({ countries: COUNTRIES, gdelt: fakeGdelt(['US']), digest: null, previous: null, cycleHours: 12, now: NOW, log: quiet });
  assert.deepEqual(r.succeeded, ['JP']);
  assert.equal(r.aiCalls, 0);
  const jp = r.today.countries.JP;
  assert.equal(jp.ai, false);
  assert.deepEqual(jp.summary, []);
  assert.equal(jp.keyword, '기사 5건');
  assert.equal(jp.headlines[0].title, 'JA 기사 1'); // 원래 제목 그대로
  assert.equal(jp.headlines[0].url, 'https://site0.ja/0');
});

const at = (cycle) => new Date(cycle * 12 * 3600 * 1000).toISOString(); // 12시간 주기의 cycle번째 실행
const list = (n) => Array.from({ length: n }, (_, i) => ({ code: `C${i}` }));
const codes = (order) => order.map((c) => c.code);

test('requestOrder: 없거나 만료된 나라 → 오래된 나라 → 최근 나라', () => {
  const cs = ['NEW', 'OLD', 'GONE', 'NONE'].map((code) => ({ code }));
  const previous = { countries: {
    NEW: { updated_at: '2026-12-17T00:00:00Z' },
    OLD: { updated_at: '2026-12-16T12:00:00Z' },
    GONE: { updated_at: '2026-12-15T00:00:00Z' }, // 36시간 넘음 → 만료
  } };
  const got = codes(requestOrder(cs, { previous, runAt: RUN, cycleHours: 12 }));
  assert.deepEqual(got.slice(0, 2).sort(), ['GONE', 'NONE']);
  assert.deepEqual(got.slice(2), ['OLD', 'NEW']);
});

test('requestOrder: 나라 수가 몇이든 빠지거나 겹치지 않는다', () => {
  for (let n = 1; n <= 20; n++) {
    const got = codes(requestOrder(list(n), { previous: null, runAt: at(41000 + n), cycleHours: 12 }));
    assert.deepEqual([...got].sort(), codes(list(n)).sort());
  }
});

test('requestOrder: 매번 앞의 3개국에서 막혀도 7번 안에 20개국을 모두 한 번은 시도한다', () => {
  const tried = new Set();
  for (let run = 0; run < 7; run++) {
    codes(requestOrder(list(20), { previous: null, runAt: at(41000 + run), cycleHours: 12 })).slice(0, 3).forEach((c) => tried.add(c));
  }
  assert.equal(tried.size, 20);
});

test('runPipeline: 직전 데이터가 있는 나라보다 빈 나라를 먼저 요청한다', async () => {
  const asked = [];
  const base = fakeGdelt();
  const gdelt = { getJson: (url, label) => { asked.push(label); return base.getJson(url); } };
  const previous = { countries: { JP: { updated_at: '2026-12-17T00:00:00Z' } } };
  await runPipeline({ countries: COUNTRIES, gdelt, digest: null, previous, cycleHours: 12, now: NOW, log: quiet });
  assert.deepEqual(asked, ['US', 'JP']);
});
