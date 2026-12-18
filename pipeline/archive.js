// 날짜별 보관 (Next Step 11). 7일 슬라이더가 읽는다.
//
// 파일 모양 (public/data/days/):
//   index.json        { days: ['2026-12-18', '2026-12-17', ...] }  ← 최신이 앞, 최대 7개
//   2026-12-18.json   그날(한국 날짜) 마지막 실행의 today.json 그대로
//
// 규칙:
//  - 날짜는 today.updated_at의 한국 날짜. 하루에 두 번 돌면 뒤 실행이 그날 파일을 덮어쓴다
//  - 7일보다 오래된 날짜는 버린다(로컬은 파일도 지운다)
//  - 저장소에는 커밋하지 않는다. Actions에서는 배포된 사이트에서 내려받아 다시 싣는다(today.json과 같은 방식)
//  - 지난날 파일을 못 받으면 그날만 빠진다. 보관 때문에 실행이 실패하지는 않는다
import { readFileSync, writeFileSync, readdirSync, unlinkSync, mkdirSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { kstDate } from '../src/logic.js';

export const KEEP_DAYS = 7;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (d) => typeof d === 'string' && DATE_RE.test(d);
const isToday = (data) => data && typeof data === 'object' && typeof data.countries === 'object' && data.countries !== null;

// days: { '2026-12-17': today.json, ... } (지난 보관분) + 이번 today → 남길 7일치
export function updateArchive(days, today, keep = KEEP_DAYS) {
  const all = { ...days };
  const day = kstDate(today?.updated_at);
  if (day && isToday(today)) all[day] = today;
  const kept = Object.keys(all).filter((d) => isDay(d) && isToday(all[d])).sort().reverse().slice(0, keep);
  return { index: { days: kept }, files: Object.fromEntries(kept.map((d) => [d, all[d]])) };
}

// 배포된 사이트의 보관분 내려받기. baseUrl은 '.../data/days/'. 실패한 날은 빠진다.
export async function fetchArchive(baseUrl, { fetch = globalThis.fetch, timeoutMs = 20000, log = () => {} } = {}) {
  const get = async (name) => {
    try {
      const res = await fetch(new URL(name, baseUrl), { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  };
  const index = await get('index.json');
  const list = Array.isArray(index?.days) ? index.days.filter(isDay).slice(0, KEEP_DAYS) : [];
  const days = {};
  for (const d of list) {
    const data = await get(`${d}.json`);
    if (isToday(data)) days[d] = data;
    else log(`보관: ${d} 내려받기 실패 → 그날은 빠져요`);
  }
  return days;
}

// 로컬 public/data/days/ 읽기. 폴더가 없거나 깨진 파일은 건너뛴다.
export function readArchive(dir) {
  let names;
  try { names = readdirSync(dir); } catch { return {}; }
  const days = {};
  for (const name of names) {
    const d = name.replace(/\.json$/, '');
    if (!isDay(d) || !name.endsWith('.json')) continue;
    try {
      const data = JSON.parse(readFileSync(join(dir, name), 'utf8'));
      if (isToday(data)) days[d] = data;
    } catch { /* 깨진 파일은 건너뜀 */ }
  }
  return days;
}

// 보관분 쓰기. 남기지 않는 날짜 파일은 지운다. index.json은 마지막에 쓴다(파일이 다 생긴 뒤에 목록에 오르게).
export function writeArchive(dir, { index, files }) {
  mkdirSync(dir, { recursive: true });
  const write = (name, data) => {
    const tmp = join(dir, `${name}.tmp`);
    writeFileSync(tmp, JSON.stringify(data) + '\n');
    renameSync(tmp, join(dir, name));
  };
  for (const [d, data] of Object.entries(files)) write(`${d}.json`, data);
  for (const name of readdirSync(dir)) {
    const d = name.replace(/\.json$/, '');
    if (isDay(d) && name.endsWith('.json') && !files[d]) unlinkSync(join(dir, name));
  }
  write('index.json', index);
}
