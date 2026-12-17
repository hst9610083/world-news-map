// 나라 하나의 오늘 기사 고르기 (Next Step 2의 [직접] 몫).
// 설계 문서 구조 줄: GDELT `sort=hybridrel&maxrecords=75` 1회 → 도메인당 2건·같은 제목 제거
// → 최대 15건(3건 미만이면 실패). 첫 문단 추출은 Next Step 9에서 붙인다.
//
// 요청과 재시도는 gdelt.js가 맡는다:
//   import { createGdeltClient } from './gdelt.js';
//   const r = await client.getJson(url, country.code);   // r.ok가 false면 그 나라는 실패
//
// 순서: 일본 한 나라로 먼저 성공시키고 → 20개국으로 넓힌다.

const GDELT_DOC_API = 'https://api.gdeltproject.org/api/v2/doc/doc';

// country.fips로 그 나라 언론사의 최근 24시간 기사 목록 주소를 만든다.
// 정렬은 hybridrel(관련도+최신), 75건(D12. The Assignment 결과로 정렬값만 바꿀 수 있다).
// URLSearchParams가 ':' 같은 글자를 알아서 주소에 맞게 바꿔 준다.
export function buildUrl(country, { sort = 'hybridrel', maxrecords = 75, timespan = '24h' } = {}) {
  if (!/^[A-Z]{2}$/.test(country?.fips ?? '')) {
    throw new Error(`fips 코드가 이상해요: ${country?.fips}`);
  }
  const params = new URLSearchParams({
    query: `sourcecountry:${country.fips}`,
    mode: 'artlist',
    maxrecords: String(maxrecords),
    timespan,
    format: 'json',
    sort,
  });
  return `${GDELT_DOC_API}?${params}`;
}

export const PER_DOMAIN = 2;
export const MAX_ARTICLES = 15;
export const MIN_ARTICLES = 3;

// 같은 제목인지 비교할 때 쓰는 열쇠: 앞뒤 공백, 공백 여러 개, 대소문자 차이를 없앤다.
function titleKey(title) {
  return title.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

// 언론사 이름: GDELT의 domain 값, 없으면 주소에서 뽑는다. www.는 떼고 비교한다.
function domainOf(article) {
  let d = article.domain;
  if (!d) {
    try { d = new URL(article.url).hostname; } catch { return ''; }
  }
  return d.toLowerCase().replace(/^www\./, '');
}

// 링크는 http:// 또는 https://로 시작하는 GDELT 원본 주소만 쓴다(데이터 규칙).
function isWebUrl(url) {
  try { return ['http:', 'https:'].includes(new URL(url).protocol); } catch { return false; }
}

// GDELT 기사 배열에서 원래 순서를 지키며 고른다:
//  1) 제목이 비었거나 링크가 http(s)가 아니면 버린다
//  2) 같은 제목은 처음 것만 남긴다
//  3) 한 언론사(domain)는 2건까지만 남긴다
//  4) 15건이 차면 멈춘다
// 3건 미만이면 { ok: false }. 그 나라는 이번 실행에서 실패다(직전 데이터 유지).
export function pickArticles(articles) {
  if (!Array.isArray(articles)) return { ok: false, reason: 'no-articles', articles: [] };

  const picked = [];
  const seenTitles = new Set();
  const perDomain = new Map();

  for (const a of articles) {
    if (picked.length >= MAX_ARTICLES) break;
    const title = typeof a?.title === 'string' ? a.title.trim() : '';
    if (!title || !isWebUrl(a.url)) continue;

    const key = titleKey(title);
    if (seenTitles.has(key)) continue;

    const domain = domainOf(a);
    const count = perDomain.get(domain) ?? 0;
    if (count >= PER_DOMAIN) continue;

    seenTitles.add(key);
    perDomain.set(domain, count + 1);
    picked.push(a);
  }

  if (picked.length < MIN_ARTICLES) {
    return { ok: false, reason: 'too-few-articles', articles: picked };
  }
  return { ok: true, articles: picked };
}
