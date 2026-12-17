import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  charsetOf, decodeHtml, checkParagraph, extractFirstParagraph, createPageFetcher, addFirstParagraphs, USER_AGENT,
} from '../pipeline/paragraph.js';

const LONG = 'The central bank held its benchmark rate steady on Wednesday, citing persistent inflation and a weakening currency that has pushed import costs sharply higher this quarter.';
const page = (body, head = '') => `<!DOCTYPE html><html><head><title>t</title>${head}</head><body><nav>Home News Sports</nav><article><h1>Rates held</h1>${body}</article><footer>© news</footer></body></html>`;
const ARTICLE = page(`<p>Dec 17, 2026</p><p>${LONG}</p><p>${LONG} Second.</p><p>${LONG} Third.</p>`);
const utf8 = (s) => new TextEncoder().encode(s);

// 주소별로 정해 둔 응답을 돌려주는 가짜 fetch. 받은 요청도 기록한다.
function fakeFetch(routes) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push({ url, ua: opts?.headers?.['User-Agent'] });
    const r = routes[url];
    if (r instanceof Error) throw r;
    if (!r) return new Response('nope', { status: 404 });
    const { status = 200, type = 'text/html; charset=utf-8', body = '' } = r;
    return new Response(body, { status, headers: { 'content-type': type } });
  };
  fn.calls = calls;
  return fn;
}

test('charsetOf: 헤더 우선, 없으면 meta, 없으면 utf-8', () => {
  assert.equal(charsetOf('text/html; charset=EUC-KR', utf8('')), 'euc-kr');
  assert.equal(charsetOf('text/html', utf8('<meta charset="shift_jis">')), 'shift_jis');
  assert.equal(charsetOf('', utf8('<html>')), 'utf-8');
});

test('decodeHtml: Shift_JIS 페이지를 meta charset대로 읽는다', () => {
  const bytes = readFileSync(new URL('./fixtures/sjis-article.html', import.meta.url));
  const html = decodeHtml(new Uint8Array(bytes), 'text/html');
  assert.match(html, /日本銀行は十七日/);
  const r = extractFirstParagraph(html, 'https://example.jp/a');
  assert.equal(r.ok, true);
  assert.match(r.text, /^日本銀行は十七日/); // 짧은 날짜 줄은 건너뛴다
});

test('decodeHtml: 모르는 charset 이름이면 utf-8로', () => {
  assert.equal(decodeHtml(utf8('한국어'), 'text/html; charset=x-unknown'), '한국어');
});

test('checkParagraph: 짧음·깨짐·동의 문구는 버린다', () => {
  assert.equal(checkParagraph('짧다'), 'too-short');
  assert.equal(checkParagraph(LONG.slice(0, 70) + '�'.repeat(10)), 'broken-text');
  assert.equal(checkParagraph('We use cookies to improve your experience. ' + LONG), 'consent-or-paywall');
  assert.equal(checkParagraph('기사 전문을 보려면 로그인이 필요합니다. ' + LONG), 'consent-or-paywall');
  assert.equal(checkParagraph(LONG), null);
});

test('extractFirstParagraph: 메뉴·꼬리말이 아니라 본문 첫 문단, 600자에서 자른다', () => {
  const r = extractFirstParagraph(ARTICLE, 'https://news.example/a');
  assert.deepEqual(r, { ok: true, text: LONG });
  const huge = extractFirstParagraph(page(`<p>${'가나다라 '.repeat(300)}</p><p>${LONG}</p>`), 'https://x.example/');
  assert.equal(huge.text.length, 601);
});

test('extractFirstParagraph: 동의 화면은 실패', () => {
  const consent = page(`<p>We value your privacy. We and our partners use cookies to store and access information on your device. Click accept to consent.</p>`);
  assert.equal(extractFirstParagraph(consent, 'https://x.example/').ok, false);
});

test('firstParagraph: 자기를 밝히는 User-Agent로 robots.txt를 먼저 보고 본문을 가져온다', async () => {
  const fetch = fakeFetch({ 'https://news.example/a': { body: ARTICLE } });
  const r = await createPageFetcher({ fetch }).firstParagraph('https://news.example/a');
  assert.equal(r.ok, true);
  assert.deepEqual(fetch.calls.map((c) => c.url), ['https://news.example/robots.txt', 'https://news.example/a']);
  assert.ok(fetch.calls.every((c) => c.ua === USER_AGENT));
});

test('firstParagraph: robots.txt가 막으면 가져오지 않는다', async () => {
  const fetch = fakeFetch({
    'https://news.example/robots.txt': { type: 'text/plain', body: 'User-agent: *\nDisallow: /article/' },
    'https://news.example/article/1': { body: ARTICLE },
  });
  const pages = createPageFetcher({ fetch });
  assert.deepEqual(await pages.firstParagraph('https://news.example/article/1'), { ok: false, reason: 'robots' });
  assert.equal(fetch.calls.length, 1); // 본문은 요청조차 안 함
});

test('firstParagraph: robots.txt 서버 오류·연결 실패면 조심해서 안 가져온다', async () => {
  const down = fakeFetch({ 'https://a.example/robots.txt': { status: 503 } });
  assert.equal((await createPageFetcher({ fetch: down }).firstParagraph('https://a.example/x')).reason, 'robots');
  const err = fakeFetch({ 'https://b.example/robots.txt': new TypeError('fetch failed') });
  assert.equal((await createPageFetcher({ fetch: err }).firstParagraph('https://b.example/x')).reason, 'robots');
});

test('firstParagraph: 구독·로그인 벽(401·402·403), HTML 아님, 타임아웃', async () => {
  const fetch = fakeFetch({
    'https://p.example/1': { status: 402, body: 'pay' },
    'https://p.example/2': { type: 'application/pdf', body: '%PDF' },
    'https://p.example/3': Object.assign(new Error('t'), { name: 'TimeoutError' }),
  });
  const pages = createPageFetcher({ fetch });
  assert.equal((await pages.firstParagraph('https://p.example/1')).reason, 'paywall-or-blocked');
  assert.equal((await pages.firstParagraph('https://p.example/2')).reason, 'not-html');
  assert.equal((await pages.firstParagraph('https://p.example/3')).reason, 'timeout');
  assert.equal(fetch.calls.filter((c) => c.url.endsWith('robots.txt')).length, 1); // robots.txt는 한 번만
});

test('addFirstParagraphs: 상위 3건만, 같은 도메인은 실행당 1건, 실패해도 기사는 그대로', async () => {
  const asked = [];
  const pages = {
    firstParagraph: async (url) => {
      asked.push(url);
      return url.includes('bad') ? { ok: false, reason: 'robots' } : { ok: true, text: `문단 ${url}` };
    },
  };
  const arts = [
    { url: 'https://a.example/1', domain: 'a.example' },
    { url: 'https://bad.example/2', domain: 'bad.example' },
    { url: 'https://a.example/3', domain: 'a.example' },
    { url: 'https://c.example/4', domain: 'c.example' },
  ];
  const used = new Set(['c.example']);
  const lines = [];
  const out = await addFirstParagraphs(arts, { pages, usedDomains: used, log: (l) => lines.push(l) });
  assert.deepEqual(asked, ['https://a.example/1', 'https://bad.example/2']); // 3번째는 같은 도메인, 4번째는 범위 밖
  assert.equal(out[0].firstParagraph, '문단 https://a.example/1');
  assert.equal(out[1].firstParagraph, undefined);
  assert.equal(arts[0].firstParagraph, undefined); // 원본은 건드리지 않는다
  assert.deepEqual(lines, ['첫 문단 1/3 (robots, same-domain)']);
});
