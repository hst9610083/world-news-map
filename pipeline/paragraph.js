// 상위 기사 3건의 본문 첫 문단 가져오기(Premise 3, R7, 원문 가져오기 규칙).
// 첫 문단은 AI 요약의 재료로만 쓰고 저장하지 않는다. 실패하면 그 기사는 헤드라인만 쓴다.
//  - robots.txt가 막은 주소는 가져오지 않는다
//  - 자기를 밝히는 User-Agent, 요청마다 8초, 같은 언론사 도메인은 실행당 1건
//  - 401·402·403(구독·로그인 벽)은 우회하지 않는다
//  - 응답 헤더나 meta charset대로 읽고(TextDecoder), 80자 미만·깨진 글자·동의 문구면 버린다
import { JSDOM, VirtualConsole } from 'jsdom';
import { Readability } from '@mozilla/readability';
import robotsParser from 'robots-parser';

// 저장소 주소는 Actions에서 REPO_URL로 채운다(로컬은 비어 있음)
export const USER_AGENT = `world-news-map-study/0.1 (+${process.env.REPO_URL || 'local run'}; learning project, summaries only)`;
export const UA_TOKEN = 'world-news-map-study';
export const TIMEOUT_MS = 8000;
export const MAX_ARTICLES = 3;
export const MIN_CHARS = 80;
export const MAX_CHARS = 600;
const MAX_BYTES = 3 * 1024 * 1024;
const BROKEN_RATIO = 0.01;
// 쿠키·동의·구독·로그인 화면을 본문으로 착각하지 않게(영·한·일)
const CONSENT = /cookie|consent|subscribe|subscription|sign in|log in|enable javascript|ad ?block|쿠키|개인정보 수집|구독|로그인|광고 차단|クッキー|購読|ログイン|会員登録/i;

// ── 인코딩 ──
export function charsetOf(contentType, head) {
  const fromHeader = /charset=["']?([\w-]+)/i.exec(contentType ?? '')?.[1];
  if (fromHeader) return fromHeader.toLowerCase();
  const sniff = new TextDecoder('latin1').decode(head.subarray(0, 4096));
  const fromMeta = /<meta[^>]+charset=["']?([\w-]+)/i.exec(sniff)?.[1];
  return (fromMeta ?? 'utf-8').toLowerCase();
}

export function decodeHtml(bytes, contentType) {
  const charset = charsetOf(contentType, bytes);
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes); // 모르는 이름이면 utf-8로
  }
}

// ── 본문에서 첫 문단 ──
const clean = (s) => s.replace(/\s+/g, ' ').trim();

export function checkParagraph(text) {
  if (!text || text.length < MIN_CHARS) return 'too-short';
  const broken = (text.match(/�/g) ?? []).length;
  if (broken / text.length > BROKEN_RATIO) return 'broken-text';
  if (CONSENT.test(text)) return 'consent-or-paywall';
  return null;
}

export function extractFirstParagraph(html, url) {
  const virtualConsole = new VirtualConsole(); // 사이트 CSS·스크립트 오류는 조용히
  const dom = new JSDOM(html, { url, virtualConsole }); // 스크립트는 실행하지 않는다(jsdom 기본)
  const article = new Readability(dom.window.document).parse();
  if (!article?.content) return { ok: false, reason: 'no-article' };
  const body = new JSDOM(article.content, { virtualConsole }).window.document;
  // 앞쪽 문단 중 처음으로 충분히 긴 것(날짜·사진 설명 같은 짧은 줄은 건너뜀)
  const paragraphs = [...body.querySelectorAll('p')].slice(0, 6).map((p) => clean(p.textContent));
  const text = paragraphs.find((t) => t.length >= MIN_CHARS) ?? paragraphs[0] ?? '';
  const problem = checkParagraph(text);
  if (problem) return { ok: false, reason: problem };
  return { ok: true, text: text.length > MAX_CHARS ? `${text.slice(0, MAX_CHARS)}…` : text };
}

// ── 가져오기 ──
export function createPageFetcher({ fetch = globalThis.fetch, timeoutMs = TIMEOUT_MS } = {}) {
  const robotsCache = new Map(); // 실행 동안 언론사마다 robots.txt 한 번
  const headers = { 'User-Agent': USER_AGENT, Accept: 'text/html,application/xhtml+xml' };
  const get = (url) => fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });

  async function allowed(url) {
    const { origin } = new URL(url);
    if (!robotsCache.has(origin)) {
      robotsCache.set(origin, (async () => {
        const robotsUrl = `${origin}/robots.txt`;
        try {
          const res = await get(robotsUrl);
          if (res.status >= 400 && res.status < 500) return () => true; // robots.txt 없음 = 허용
          if (!res.ok) return () => false; // 서버 오류면 조심해서 안 가져옴
          const robots = robotsParser(robotsUrl, await res.text());
          return (u) => robots.isAllowed(u, UA_TOKEN) !== false;
        } catch {
          return () => false; // 확인 못 하면 안 가져옴
        }
      })());
    }
    return (await robotsCache.get(origin))(url);
  }

  async function firstParagraph(url) {
    if (!/^https?:/.test(url)) return { ok: false, reason: 'bad-url' };
    if (!(await allowed(url))) return { ok: false, reason: 'robots' };
    let res;
    try {
      res = await get(url);
    } catch (err) {
      return { ok: false, reason: err.name === 'TimeoutError' ? 'timeout' : 'network' };
    }
    if ([401, 402, 403].includes(res.status)) return { ok: false, reason: 'paywall-or-blocked' };
    if (!res.ok) return { ok: false, reason: `http-${res.status}` };
    const type = res.headers.get('content-type') ?? '';
    if (!/html/i.test(type)) return { ok: false, reason: 'not-html' };
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > MAX_BYTES) return { ok: false, reason: 'too-large' };
    try {
      return extractFirstParagraph(decodeHtml(bytes, type), res.url || url);
    } catch {
      return { ok: false, reason: 'parse-error' };
    }
  }

  return { firstParagraph };
}

// 상위 3건에 firstParagraph를 붙인 새 배열을 돌려준다. usedDomains는 실행 전체가 함께 쓴다(도메인당 1건).
export async function addFirstParagraphs(articles, { pages, usedDomains = new Set(), max = MAX_ARTICLES, log = () => {} }) {
  const out = articles.map((a) => ({ ...a }));
  const results = [];
  for (const a of out.slice(0, max)) {
    const domain = a.domain || new URL(a.url).hostname;
    if (usedDomains.has(domain)) {
      results.push('same-domain');
      continue;
    }
    usedDomains.add(domain);
    let r;
    try {
      r = await pages.firstParagraph(a.url);
    } catch {
      r = { ok: false, reason: 'error' }; // 첫 문단이 안 돼도 그 기사는 헤드라인으로 간다
    }
    if (r.ok) a.firstParagraph = r.text;
    results.push(r.ok ? 'ok' : r.reason);
  }
  const got = results.filter((r) => r === 'ok').length;
  log(`첫 문단 ${got}/${results.length}${got < results.length ? ` (${results.filter((r) => r !== 'ok').join(', ')})` : ''}`);
  return out;
}
