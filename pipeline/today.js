// 이번 실행 결과와 직전 today.json을 합쳐 새 today.json을 만든다 (Next Step 4).
//
// today.json 모양:
//   { updated_at, cycle_hours, countries: { JP: { updated_at, keyword, summary, headlines }, ... } }
//   headlines: [{ n, title, url, source, time }]  ← 번역된 기사만(최대 10), n은 AI가 본 원래 번호
//   ai: false  ← 무료 시험 모드로 만든 나라(요약 없음, 제목은 원래 언어). 보통은 이 필드가 없다
//
// 규칙(설계 데이터 규칙, R3, OV2):
//  - 링크·출처·시각은 AI가 아니라 코드가 GDELT 원본 기록에서 붙인다 (http(s) 링크만)
//  - 이번에 성공한 나라: updated_at = 이번 실행 시각(전체 updated_at과 같은 값)
//  - 이번에 실패한 나라: 직전 데이터를 원래 updated_at 그대로 유지
//  - 나라 데이터 나이가 CYCLE_HOURS×3을 넘으면 버린다 → 화면은 '준비 중'
//  - countries.json에 없는 나라는 버린다
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const DEFAULT_CYCLE_HOURS = 12;
export const EXPIRE_FACTOR = 3;
const HOUR_MS = 3600 * 1000;

// CYCLE_HOURS 환경변수 → 양의 정수. 이상하면 기본 12.
export function parseCycleHours(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_CYCLE_HOURS;
}

// GDELT seendate "20261217T031500Z" → "2026-12-17T03:15:00Z". 모양이 다르면 null.
export function gdeltTimeToIso(seendate) {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(seendate ?? '');
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}

const isWebUrl = (url) => {
  try { return ['http:', 'https:'].includes(new URL(url).protocol); } catch { return false; }
};

// 번역 제목(titles_ko)과 프롬프트에 보낸 기사(articles, n = 위치+1)를 이어 붙인다.
// 링크가 http(s)가 아닌 기사는 빠진다.
export function toHeadlines(titles_ko, articles) {
  const out = [];
  for (const { n, title } of titles_ko) {
    const a = articles[n - 1];
    if (!a || !isWebUrl(a.url)) continue;
    out.push({
      n,
      title,
      url: a.url,
      source: a.domain ?? new URL(a.url).hostname,
      time: gdeltTimeToIso(a.seendate),
    });
  }
  return out;
}

// 성공한 나라 하나의 today.json 항목. digest는 validateDigest 결과(ok: true).
// 근거 번호가 링크 없는 기사를 가리키게 되면(toHeadlines에서 빠짐) 그 줄은 쓸 수 없으니 실패로 본다.
export function buildCountryEntry(digest, articles, runAt) {
  const headlines = toHeadlines(digest.titles_ko, articles);
  const linked = new Set(headlines.map((h) => h.n));
  if (!digest.summary.every((line) => line.refs.every((n) => linked.has(n)))) return null;
  return { updated_at: runAt, keyword: digest.keyword, summary: digest.summary, headlines };
}

// 무료 시험 모드(NO_AI=1): AI 없이 고른 기사를 원래 제목 그대로 싣는다.
// 요약은 비우고 ai: false를 붙여 화면이 "요약 없음"으로 보여 주게 한다.
export function buildHeadlinesOnlyEntry(articles, runAt) {
  const titles = articles.map((a, i) => ({ n: i + 1, title: a.title }));
  const headlines = toHeadlines(titles, articles);
  if (headlines.length === 0) return null;
  return { updated_at: runAt, keyword: `기사 ${headlines.length}건`, summary: [], headlines, ai: false };
}

// 나라 데이터가 만료됐는지: 나이 > cycleHours × 3. 시각을 못 읽으면 만료로 본다.
export function isExpired(updatedAt, runAt, cycleHours) {
  const age = Date.parse(runAt) - Date.parse(updatedAt);
  if (Number.isNaN(age)) return true;
  return age > cycleHours * EXPIRE_FACTOR * HOUR_MS;
}

// previous: 직전 today.json(없으면 null)
// entries: 이번에 성공한 나라들 { JP: entry, ... } (buildCountryEntry 결과)
// countries: countries.json 목록
export function mergeToday({ previous, entries, countries, runAt, cycleHours }) {
  const out = {};
  const prevCountries = previous?.countries ?? {};
  for (const { code } of countries) {
    if (entries[code]) {
      out[code] = entries[code];
      continue;
    }
    const prev = prevCountries[code];
    if (prev && !isExpired(prev.updated_at, runAt, cycleHours)) out[code] = prev;
  }
  return { updated_at: runAt, cycle_hours: cycleHours, countries: out };
}

// 직전 today.json 읽기. 파일이 없거나 깨졌으면 null(직전 데이터 없음으로 진행).
export function readPrevious(file) {
  try {
    const data = JSON.parse(readFileSync(file, 'utf8'));
    return data && typeof data.countries === 'object' ? data : null;
  } catch {
    return null;
  }
}

// B(GitHub Actions): 배포된 사이트의 today.json을 직전 데이터로 내려받는다.
// 실패하면(첫 배포, 404, 네트워크, 깨진 JSON) 직전 데이터가 없는 것으로 보고 진행한다.
export async function fetchPrevious(url, { fetch = globalThis.fetch, timeoutMs = 20000 } = {}) {
  try {
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const data = await res.json();
    return data && typeof data.countries === 'object' ? data : null;
  } catch {
    return null;
  }
}

// 임시 파일에 다 쓴 뒤 이름을 바꾼다. 쓰다가 멈춰도 반쯤 쓴 today.json이 남지 않는다.
export function writeToday(file, today) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, JSON.stringify(today, null, 2) + '\n');
  renameSync(tmp, file);
}
