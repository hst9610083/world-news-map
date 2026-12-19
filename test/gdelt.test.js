import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGdeltClient, parseRetryAfter, GAP_MS, RETRY_WAITS_MS, PAUSE_AFTER_FAILURES, REST_MS, MAX_RUN_MS } from '../pipeline/gdelt.js';

// 가짜 시계: sleep하면 시간이 그만큼 흐른 것으로 친다. 실제로 기다리지 않는다.
function fakeClock() {
  let t = 0;
  const sleeps = [];
  return {
    now: () => t,
    sleep: async (ms) => { sleeps.push(ms); t += ms; },
    advance: (ms) => { t += ms; },
    sleeps,
  };
}

// 미리 정한 응답을 차례로 돌려주는 가짜 fetch.
function fakeFetch(bodies) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    const b = bodies.shift();
    if (b instanceof Error) throw b;
    const { status = 200, body = '', headers = {} } = typeof b === 'string' ? { body: b } : b;
    return { ok: status < 400, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, text: async () => body };
  };
  fn.calls = calls;
  return fn;
}

const quiet = () => {};
const RATE_TEXT = 'Please limit requests to one every 5 seconds';

test('첫 응답이 JSON이면 그대로 돌려준다', async () => {
  const clock = fakeClock();
  const fetch = fakeFetch(['{"articles":[{"title":"a"}]}']);
  const client = createGdeltClient({ fetch, ...clock, log: quiet });
  const r = await client.getJson('u1', 'JP');
  assert.deepEqual(r, { ok: true, json: { articles: [{ title: 'a' }] }, attempts: 1 });
  assert.deepEqual(clock.sleeps, []);
});

test('안내문이 오면 15초 기다려 다시 요청하고, 두 번째에 성공한다', async () => {
  const clock = fakeClock();
  const fetch = fakeFetch([RATE_TEXT, '{"articles":[]}']);
  const client = createGdeltClient({ fetch, ...clock, log: quiet });
  const r = await client.getJson('u1', 'JP');
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 2);
  assert.equal(fetch.calls.length, 2);
  assert.deepEqual(clock.sleeps, [RETRY_WAITS_MS[0]]); // 15초가 이미 6초 간격보다 길다
});

test('세 번 모두 안내문이면 rate-limited로 실패하고 로그를 남긴다', async () => {
  const clock = fakeClock();
  const fetch = fakeFetch([RATE_TEXT, RATE_TEXT, RATE_TEXT]);
  const logs = [];
  const client = createGdeltClient({ fetch, ...clock, log: (m) => logs.push(m) });
  const r = await client.getJson('u1', 'JP');
  assert.deepEqual(r, { ok: false, reason: 'rate-limited', attempts: 3 });
  assert.equal(fetch.calls.length, 3); // 처음 1번 + 재시도 2번, 그 이상은 안 한다
  assert.deepEqual(clock.sleeps, RETRY_WAITS_MS); // 15초 → 45초로 점점 길게
  assert.ok(logs.at(-1).includes('요청 제한'));
});

test('연결 실패와 5xx도 같은 재시도를 탄다', async () => {
  const clock = fakeClock();
  const fetch = fakeFetch([new Error('ECONNRESET'), { status: 503, body: 'busy' }, '{"ok":1}']);
  const client = createGdeltClient({ fetch, ...clock, log: quiet });
  const r = await client.getJson('u1');
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 3);
});

test('나라와 나라 사이 요청은 최소 6초 간격을 둔다', async () => {
  const clock = fakeClock();
  const fetch = fakeFetch(['{}', '{}', '{}']);
  const client = createGdeltClient({ fetch, ...clock, log: quiet });
  await client.getJson('jp');
  await client.getJson('us');      // 바로 이어서 → 6초 기다림
  clock.advance(GAP_MS + 1);       // 이미 6초 넘게 지남 → 기다리지 않음
  await client.getJson('br');
  assert.deepEqual(clock.sleeps, [GAP_MS]);
});

test('응답이 없으면 시간 제한으로 끊고 재시도한다', async () => {
  const clock = fakeClock();
  let n = 0;
  // 첫 요청은 signal이 끊을 때까지 영원히 기다린다. 두 번째는 바로 성공.
  const fetch = (url, { signal }) => {
    n++;
    if (n === 1) return new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
    return Promise.resolve({ ok: true, status: 200, text: async () => '{"ok":1}' });
  };
  const logs = [];
  const client = createGdeltClient({ fetch, ...clock, log: (m) => logs.push(m), timeoutMs: 20 });
  // AbortSignal.timeout의 타이머는 Node를 깨워 두지 않는다(실제 요청은 소켓이 깨워 둔다).
  // 가짜 fetch에는 소켓이 없어서, Node 22가 기다리는 도중에 끝나지 않게 타이머를 하나 켜 둔다
  const keepAlive = setInterval(() => {}, 1000);
  const r = await client.getJson('u1', 'JP').finally(() => clearInterval(keepAlive));
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 2);
  assert.ok(logs.some((m) => m.includes('안에 응답 없음')));
});

test('연결 실패·시간 초과·5xx만 계속되면 unreachable(응답 없음)으로 실패한다', async () => {
  const clock = fakeClock();
  const fetch = fakeFetch([new Error('fetch failed'), { status: 502 }, new Error('fetch failed')]);
  const logs = [];
  const client = createGdeltClient({ fetch, ...clock, log: (m) => logs.push(m) });
  const r = await client.getJson('u1', 'US');
  assert.deepEqual(r, { ok: false, reason: 'unreachable', attempts: 3 });
  assert.ok(logs.at(-1).includes('응답 없음'));
  assert.ok(!logs.some((m) => m.includes('요청 제한')));
});

test('429와 연결 실패가 섞이면 마지막 이유를 돌려준다', async () => {
  const clock = fakeClock();
  const fetch = fakeFetch([{ status: 429 }, { status: 429 }, new Error('fetch failed')]);
  const client = createGdeltClient({ fetch, ...clock, log: quiet });
  const r = await client.getJson('u1', 'JP');
  assert.equal(r.reason, 'unreachable');
});

test('그 밖의 4xx는 재시도하지 않고 http-error로 바로 멈춘다', async () => {
  const clock = fakeClock();
  const fetch = fakeFetch([{ status: 400, body: 'bad query' }]);
  const client = createGdeltClient({ fetch, ...clock, log: quiet });
  const r = await client.getJson('u1', 'JP');
  assert.deepEqual(r, { ok: false, reason: 'http-error', attempts: 1 });
  assert.equal(fetch.calls.length, 1);
  assert.deepEqual(clock.sleeps, []);
});

test('Retry-After가 오면 그만큼 기다리고, 90초를 넘으면 90초로 자른다', async () => {
  const clock = fakeClock();
  const fetch = fakeFetch([{ status: 429, headers: { 'retry-after': '20' } }, { status: 429, headers: { 'retry-after': '600' } }, '{"ok":1}']);
  const client = createGdeltClient({ fetch, ...clock, log: quiet });
  const r = await client.getJson('u1', 'JP');
  assert.equal(r.ok, true);
  assert.deepEqual(clock.sleeps, [20000, 90000]);
  assert.equal(parseRetryAfter('abc'), null);
  assert.equal(parseRetryAfter(null), null);
});

test('3개국이 연달아 실패하면 5분 쉬었다가 다음 나라를 이어서 요청한다', async () => {
  const clock = fakeClock();
  const fails = Array.from({ length: PAUSE_AFTER_FAILURES * 3 }, () => new Error('fetch failed'));
  const fetch = fakeFetch([...fails, '{"ok":1}', '{"ok":2}']);
  const client = createGdeltClient({ fetch, ...clock, log: quiet });
  for (let i = 0; i < PAUSE_AFTER_FAILURES; i++) assert.equal((await client.getJson(`u${i}`)).reason, 'unreachable');
  assert.ok(!clock.sleeps.includes(REST_MS)); // 다음 나라가 있을 때만 쉰다
  assert.equal((await client.getJson('next', 'NG')).ok, true);
  assert.equal((await client.getJson('next2', 'ZA')).ok, true);
  assert.equal(clock.sleeps.filter((ms) => ms === REST_MS).length, 1);
});

test('GDELT가 끝까지 막혀도 수집은 40분 안에 멈추고, 남은 나라는 요청하지 않는다', async () => {
  const clock = fakeClock();
  let calls = 0;
  const fetch = async () => { calls++; clock.advance(30000); throw new Error('fetch failed'); }; // 매번 30초를 다 쓴다
  const client = createGdeltClient({ fetch, ...clock, log: quiet });
  const reasons = [];
  for (let i = 0; i < 20; i++) reasons.push((await client.getJson(`u${i}`)).reason);
  assert.ok(clock.now() <= MAX_RUN_MS + 3 * 60000); // 마감 직전에 시작한 나라 하나만큼만 넘을 수 있다
  const tried = reasons.filter((r) => r === 'unreachable').length;
  assert.ok(tried > PAUSE_AFTER_FAILURES && tried < 20);
  assert.equal(calls, tried * 3);
  assert.ok(reasons.slice(tried).every((r) => r === 'gdelt-paused')); // 멈춘 뒤에는 다시 시작하지 않는다
});

test('마감이 지나면 앞 나라가 성공했어도 더 요청하지 않는다', async () => {
  const clock = fakeClock();
  const fetch = fakeFetch(['{"ok":1}']);
  const client = createGdeltClient({ fetch, ...clock, log: quiet });
  assert.equal((await client.getJson('u1')).ok, true);
  clock.advance(MAX_RUN_MS);
  assert.equal((await client.getJson('u2')).reason, 'gdelt-paused');
  assert.equal(fetch.calls.length, 1);
});

test('중간에 한 나라라도 성공하면 연속 실패 수는 0으로 돌아간다', async () => {
  const clock = fakeClock();
  const f = () => [new Error('x'), new Error('x'), new Error('x')];
  const fetch = fakeFetch([...f(), ...f(), '{"ok":1}', ...f(), ...f(), '{"ok":2}']);
  const client = createGdeltClient({ fetch, ...clock, log: quiet });
  const reasons = [];
  for (let i = 0; i < 6; i++) { const r = await client.getJson(`u${i}`); reasons.push(r.ok ? 'ok' : r.reason); }
  assert.deepEqual(reasons, ['unreachable', 'unreachable', 'ok', 'unreachable', 'unreachable', 'ok']);
});
