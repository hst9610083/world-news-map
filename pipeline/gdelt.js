// GDELT 요청 + 재시도 (Next Step 2의 [AI] 몫, 설계 R1).
// 규칙:
//  - 요청과 요청 사이는 최소 6초 (GDELT는 약 5초에 한 번을 권한다)
//  - 실패하면 점점 길게 기다린 뒤 다시 요청한다: 15초 → 45초 (최대 2번)
//    서버가 Retry-After를 주면 그 값을 따른다(최대 90초)
//  - 30초 안에 응답이 없으면 끊는다. 없으면 크론이 끝없이 멈출 수 있다
//  - 실패 이유를 나눠서 돌려준다
//      rate-limited : 429 또는 JSON이 아닌 안내문("천천히 요청하라") — 요청이 너무 잦음
//      unreachable  : 시간 초과·연결 실패·5xx — GDELT가 응답하지 않음
//      http-error   : 그 밖의 4xx — 주소나 요청 자체가 잘못됨(재시도해도 소용없어서 바로 멈춘다)
//  - 나라 3개가 연달아 실패하면 5분 쉬었다가 다음 나라부터 이어 간다(요청 제한이 풀리기를 기다림)
//  - 수집은 시작한 지 40분까지만. 40분이 지났거나, 쉬고 나면 40분을 넘길 때는 남은 나라를
//    요청하지 않는다(gdelt-paused). Actions 작업 제한(60분)에 걸리면 받은 것까지 날아가기 때문이다.
//    호출한 쪽은 그 나라를 실패로 처리한다(직전 데이터 유지).
// fetch·sleep·now·log를 바꿔 끼울 수 있어서 테스트가 실제로 기다리거나 인터넷에 나가지 않는다.

export const GAP_MS = 6000;
export const RETRY_WAITS_MS = [15000, 45000];
export const MAX_RETRIES = RETRY_WAITS_MS.length;
export const MAX_RETRY_AFTER_MS = 90000;
export const TIMEOUT_MS = 30000;
export const PAUSE_AFTER_FAILURES = 3;
export const REST_MS = 5 * 60 * 1000;
export const MAX_RUN_MS = 40 * 60 * 1000; // pipeline.yml의 timeout-minutes보다 넉넉히 짧아야 한다

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Retry-After 헤더(초 단위 숫자)를 ms로. 없거나 이상하면 null.
export function parseRetryAfter(value) {
  const n = Number(value);
  if (value == null || value === '' || !Number.isFinite(n) || n < 0) return null;
  return Math.min(n * 1000, MAX_RETRY_AFTER_MS);
}

export function createGdeltClient({
  fetch = globalThis.fetch,
  sleep = realSleep,
  now = () => Date.now(),
  log = console.log,
  timeoutMs = TIMEOUT_MS,
} = {}) {
  let lastRequestAt = -Infinity;
  let failuresInRow = 0;
  const startedAt = now();

  // 마지막 요청에서 GAP_MS가 지나지 않았으면 남은 만큼 기다린다.
  async function waitForGap() {
    const wait = lastRequestAt + GAP_MS - now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = now();
  }

  // 한 번 요청해서 { json } 또는 { kind, error, retryAfterMs }를 돌려준다. 던지지 않는다.
  async function requestOnce(url) {
    await waitForGap();
    let res, text;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      text = await res.text();
    } catch (err) {
      const why = err.name === 'TimeoutError' ? `${timeoutMs / 1000}초 안에 응답 없음` : err.message;
      return { kind: 'unreachable', error: `연결 실패: ${why}` };
    }
    if (!res.ok) {
      const retryAfterMs = parseRetryAfter(res.headers?.get?.('retry-after'));
      if (res.status === 429) return { kind: 'rate-limited', error: 'HTTP 429 요청 제한', retryAfterMs };
      if (res.status >= 500) return { kind: 'unreachable', error: `HTTP ${res.status} 서버 오류`, retryAfterMs };
      return { kind: 'http-error', error: `HTTP ${res.status}` };
    }
    try {
      return { json: JSON.parse(text) };
    } catch {
      return { kind: 'rate-limited', error: 'JSON 아닌 안내문', preview: text.slice(0, 80) };
    }
  }

  // label은 로그용 이름(예: 'JP').
  async function getJson(url, label = url) {
    const needsRest = failuresInRow >= PAUSE_AFTER_FAILURES;
    if (now() - startedAt + (needsRest ? REST_MS : 0) >= MAX_RUN_MS) {
      log(`[gdelt] ${label}: 건너뜀 (수집 시간 ${MAX_RUN_MS / 60000}분을 다 써서 다음 실행에서 요청해요)`);
      return { ok: false, reason: 'gdelt-paused', attempts: 0 };
    }
    if (needsRest) {
      log(`[gdelt] ${failuresInRow}개국이 연달아 실패해서 ${REST_MS / 60000}분 쉬고 ${label}부터 이어 가요`);
      await sleep(REST_MS);
      failuresInRow = 0;
    }
    let last;
    let attempt = 0;
    for (; attempt <= MAX_RETRIES; attempt++) {
      if (attempt > 0) {
        const wait = last.retryAfterMs ?? RETRY_WAITS_MS[attempt - 1];
        log(`[gdelt] ${label}: ${Math.round(wait / 1000)}초 뒤 다시 요청 (${attempt}/${MAX_RETRIES})`);
        await sleep(wait);
      }
      const result = await requestOnce(url);
      if (result.json !== undefined) {
        failuresInRow = 0;
        return { ok: true, json: result.json, attempts: attempt + 1 };
      }
      last = result;
      log(`[gdelt] ${label}: ${result.error}${result.preview ? ` "${result.preview}"` : ''}`);
      if (result.kind === 'http-error') { attempt++; break; } // 재시도해도 같은 답
    }
    failuresInRow++;
    const why = { 'rate-limited': '요청 제한', unreachable: '응답 없음', 'http-error': '요청 오류' }[last.kind];
    log(`[gdelt] ${label}: 실패 — ${why} (${last.kind}, ${attempt}번 시도)`);
    return { ok: false, reason: last.kind, attempts: attempt };
  }

  return { getJson };
}
