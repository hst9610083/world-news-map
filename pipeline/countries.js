// 나라 목록은 countries.json 한 곳에만 둔다(R13).
// 파이프라인은 import 대신 readFileSync로 읽는다. Node 20.6에서도 돌게 하려고(OV12).
// 화면(src/)은 Vite가 같은 JSON을 import해서 번들에 넣는다.
import { readFileSync } from 'node:fs';

const file = new URL('./countries.json', import.meta.url);

export function loadCountries() {
  return JSON.parse(readFileSync(file, 'utf8'));
}

// 목록이 약속을 지키는지 확인한다. 문제를 문장 배열로 돌려준다(비면 통과).
export function checkCountries(list) {
  const problems = [];
  if (!Array.isArray(list) || list.length === 0) return ['나라 목록이 비었어요'];
  if (list.length > 20) problems.push(`나라는 최대 20개예요 (지금 ${list.length}개)`);

  const seen = { code: new Set(), fips: new Set(), mapId: new Set(), priority: new Set() };
  for (const c of list) {
    const who = c?.code ?? '(code 없음)';
    if (!/^[A-Z]{2}$/.test(c?.code ?? '')) problems.push(`${who}: code는 ISO 두 글자 대문자예요 (예: JP)`);
    if (!/^[A-Z]{2}$/.test(c?.fips ?? '')) problems.push(`${who}: fips는 GDELT 두 글자 코드예요 (예: JA)`);
    if (!/^\d{3}$/.test(c?.mapId ?? '')) problems.push(`${who}: mapId는 world-atlas의 세 자리 숫자 문자열이에요 (예: "392")`);
    if (typeof c?.name !== 'string' || c.name.length < 1 || c.name.length > 6) problems.push(`${who}: name은 한국어 1~6자예요`);
    const [lon, lat] = Array.isArray(c?.label) ? c.label : [];
    if (!(lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90)) problems.push(`${who}: label은 [경도, 위도]예요`);
    if (!Number.isInteger(c?.priority)) problems.push(`${who}: priority는 정수예요`);
    for (const key of Object.keys(seen)) {
      if (c?.[key] === undefined) continue;
      if (seen[key].has(c[key])) problems.push(`${who}: ${key} ${c[key]}가 겹쳐요`);
      seen[key].add(c[key]);
    }
  }
  return problems;
}
