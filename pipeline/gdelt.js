// GDELT 요청 + 재시도 (Next Step 2의 [AI] 몫, 설계 R1).
// 규칙:
//  - 요청과 요청 사이는 최소 6초 (GDELT는 약 5초에 한 번을 권한다)
//  - 응답이 JSON이 아니면(보통 '천천히 요청하라'는 안내문) 10초 기다린 뒤 다시 요청, 최대 2번
//  - 30초 안에 응답이 없거나 네트워크·HTTP 오류여도 같은 재시도를 탄다
//  - 그래도 JSON이 아니면 { ok: false, reason: 'rate-limited' }를 돌려준다
//    → 호출한 쪽이 그 나라를 이번 실행에서 실패로 처리한다(직전 데이터 유지)
// fetch·sleep·now·log를 바꿔 끼울 수 있어서 테스트가 실제로 기다리거나 인터넷에 나가지 않는다.

export const GAP_MS = 6000;
export const RETRY_WAIT_MS = 10000;
export const MAX_RETRIES = 2;
export const TIMEOUT_MS = 30000; // 응답이 없으면 30초에 끊는다. 없으면 크론이 끝없이 멈출 수 있다

const realSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function createGdeltClient({
  fetch = globalThis.fetch,
  sleep = realSleep,
  now = () => Date.now(),
  log = console.log,
  timeoutMs = TIMEOUT_MS,
} = {}) {
  let lastRequestAt = -Infinity;

  // 마지막 요청에서 GAP_MS가 지나지 않았으면 남은 만큼 기다린다.
  async function waitForGap() {
    const wait = lastRequestAt + GAP_MS - now();
    if (wait > 0) await sleep(wait);
    lastRequestAt = now();
  }

  // 한 번 요청해서 { json } 또는 { error }를 돌려준다. 던지지 않는다.
  async function requestOnce(url) {
    await waitForGap();
    let text;
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
      text = await res.text();
      if (!res.ok) return { error: `HTTP ${res.status}` };
    } catch (err) {
      const why = err.name === 'TimeoutError' ? `timeout ${timeoutMs / 1000}초` : err.message;
      return { error: `network: ${why}` };
    }
    try {
      return { json: JSON.parse(text) };
    } catch {
      return { error: 'not-json', preview: text.slice(0, 80) };
    }
  }

  // label은 로그용 이름(예: 'JP').
  async function getJson(url, label = url) {
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      if (attempt > 0) {
        log(`[gdelt] ${label}: ${RETRY_WAIT_MS / 1000}초 뒤 다시 요청 (${attempt}/${MAX_RETRIES})`);
        await sleep(RETRY_WAIT_MS);
      }
      const result = await requestOnce(url);
      if (result.json !== undefined) return { ok: true, json: result.json, attempts: attempt + 1 };
      log(`[gdelt] ${label}: ${result.error}${result.preview ? ` "${result.preview}"` : ''}`);
    }
    log(`[gdelt] ${label}: rate-limited (재시도 ${MAX_RETRIES}번 모두 실패)`);
    return { ok: false, reason: 'rate-limited', attempts: MAX_RETRIES + 1 };
  }

  return { getJson };
}
