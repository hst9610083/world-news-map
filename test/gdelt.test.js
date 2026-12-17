import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGdeltClient, GAP_MS, RETRY_WAIT_MS } from '../pipeline/gdelt.js';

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
    const { status = 200, body } = typeof b === 'string' ? { body: b } : b;
    return { ok: status < 400, status, text: async () => body };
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

test('안내문이 오면 10초 기다려 다시 요청하고, 두 번째에 성공한다', async () => {
  const clock = fakeClock();
  const fetch = fakeFetch([RATE_TEXT, '{"articles":[]}']);
  const client = createGdeltClient({ fetch, ...clock, log: quiet });
  const r = await client.getJson('u1', 'JP');
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 2);
  assert.equal(fetch.calls.length, 2);
  assert.deepEqual(clock.sleeps, [RETRY_WAIT_MS]); // 10초가 이미 6초 간격보다 길다
});

test('세 번 모두 안내문이면 rate-limited로 실패하고 로그를 남긴다', async () => {
  const clock = fakeClock();
  const fetch = fakeFetch([RATE_TEXT, RATE_TEXT, RATE_TEXT]);
  const logs = [];
  const client = createGdeltClient({ fetch, ...clock, log: (m) => logs.push(m) });
  const r = await client.getJson('u1', 'JP');
  assert.deepEqual(r, { ok: false, reason: 'rate-limited', attempts: 3 });
  assert.equal(fetch.calls.length, 3); // 처음 1번 + 재시도 2번, 그 이상은 안 한다
  assert.ok(logs.at(-1).includes('rate-limited'));
});

test('네트워크 오류와 HTTP 오류도 같은 재시도를 탄다', async () => {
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
  const r = await client.getJson('u1', 'JP');
  assert.equal(r.ok, true);
  assert.equal(r.attempts, 2);
  assert.ok(logs.some((m) => m.includes('timeout')));
});
