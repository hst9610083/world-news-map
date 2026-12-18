// 화면에서 쓰는 계산. DOM을 건드리지 않아서 node:test로 시험한다(R15).
// 시각은 모두 ISO 문자열(UTC). now는 Date — 테스트에서 고정 시각을 넣을 수 있게 인자로 받는다.

const HOUR_MS = 3600 * 1000;
export const DEFAULT_CYCLE_HOURS = 12;
const cycleOf = (today) =>
  Number.isInteger(today?.cycle_hours) && today.cycle_hours > 0 ? today.cycle_hours : DEFAULT_CYCLE_HOURS;

// 주소 모양: '#JP'(오늘의 일본), '#2026-12-17'(그날 지도), '#2026-12-17/JP'(그날의 일본)
// '#JP' → 'JP'. 소문자도 받는다('#jp' → 'JP'). 목록에 없거나 비면 null(선택 전 화면).
export function parseHash(hash, codes) {
  const parts = String(hash ?? '').replace(/^#/, '').trim().split('/');
  const code = (DATE_RE.test(parts[0]) ? parts[1] ?? '' : parts[0]).toUpperCase();
  return codes.includes(code) ? code : null;
}

// '#2026-12-17/JP' → '2026-12-17'. 날짜가 없으면 null(오늘).
export function parseDay(hash) {
  const first = String(hash ?? '').replace(/^#/, '').trim().split('/')[0];
  return DATE_RE.test(first) && isRealDate(first) ? first : null;
}

// (day, code) → 주소의 # 부분. 둘 다 없으면 ''.
export function hashFor(day, code) {
  if (day) return `#${day}${code ? `/${code}` : ''}`;
  return code ? `#${code}` : '';
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const isRealDate = (d) => new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d;

// ISO 시각 → 한국 날짜 'YYYY-MM-DD'. 날짜별 보관의 기준(파이프라인과 화면이 같이 쓴다).
export function kstDate(iso) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return new Date(t + 9 * HOUR_MS).toISOString().slice(0, 10);
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
// '2026-12-17' → '12월 17일 (목)'
export function formatDay(day) {
  const d = new Date(`${day}T00:00:00Z`);
  return `${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일 (${WEEKDAYS[d.getUTCDay()]})`;
}

// 나라 데이터가 '이전 수집분'인지: 나라 시각 < 전체 시각 (OV2: 이번에 성공한 나라는 둘이 같다)
export function isStale(entry, today) {
  if (!entry?.updated_at || !today?.updated_at) return false;
  return Date.parse(entry.updated_at) < Date.parse(today.updated_at);
}

// 나라 데이터가 화면에서도 만료됐는지: 지금 - 나라 시각 > 주기×3 (R19, 파이프라인과 같은 기준)
export function isExpired(entry, today, now) {
  const t = Date.parse(entry?.updated_at);
  if (Number.isNaN(t)) return true;
  return now.getTime() - t > cycleOf(today) * 3 * HOUR_MS;
}

// 상단 "오래된 정보" 배너: 지금 - 전체 시각 > 주기×2
export function isOutdated(today, now) {
  const t = Date.parse(today?.updated_at);
  if (Number.isNaN(t)) return false;
  return now.getTime() - t > cycleOf(today) * 2 * HOUR_MS;
}

// 나라 하나의 상태: 'fresh'(최신) | 'stale'(이전 수집분) | 'pending'(준비 중: 없음 또는 만료)
export function countryState(code, today, now) {
  const entry = today?.countries?.[code];
  if (!entry || isExpired(entry, today, now)) return 'pending';
  return isStale(entry, today) ? 'stale' : 'fresh';
}

// 헤더 "20개국 중 N개 최신"의 N
export function freshCount(countries, today, now) {
  return countries.filter((c) => countryState(c.code, today, now) === 'fresh').length;
}

// 겹칠 때 남길 순서(D17): 선택된 나라 > 최신 나라 > priority 작은 순 > 코드 순(항상 같은 결과)
export function labelOrder(countries, today, selected, now) {
  const rank = (c) => (c.code === selected ? 0 : countryState(c.code, today, now) === 'fresh' ? 1 : 2);
  return [...countries]
    .sort((a, b) => rank(a) - rank(b) || a.priority - b.priority || a.code.localeCompare(b.code))
    .map((c) => c.code);
}

// "12월 16일 15:00 KST · 3시간 전" (D11). 사용자의 시간대와 상관없이 항상 한국 시각으로 쓴다.
const kst = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function formatTime(iso, now) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '';
  const p = Object.fromEntries(kst.formatToParts(new Date(t)).map(({ type, value }) => [type, value]));
  const absolute = `${p.month}월 ${p.day}일 ${p.hour}:${p.minute} KST`;

  const minutes = Math.floor((now.getTime() - t) / 60000);
  let relative;
  if (minutes < 1) relative = '방금';
  else if (minutes < 60) relative = `${minutes}분 전`;
  else if (minutes < 24 * 60) relative = `${Math.floor(minutes / 60)}시간 전`;
  else relative = `${Math.floor(minutes / (24 * 60))}일 전`;
  return `${absolute} · ${relative}`;
}

// 겹치는 라벨 고르기(D17): order 순서대로 하나씩 놓고, 이미 놓인 라벨과 겹치면 숨긴다.
// boxes: { 코드: {left, top, right, bottom} } (화면 좌표). 반환: 숨길 코드의 Set.
export function hiddenLabels(order, boxes, pad = 2) {
  const kept = [];
  const hidden = new Set();
  const overlaps = (a, b) =>
    a.left < b.right + pad && b.left < a.right + pad && a.top < b.bottom + pad && b.top < a.bottom + pad;
  for (const code of order) {
    const box = boxes[code];
    if (!box) continue;
    if (kept.some((k) => overlaps(box, k))) hidden.add(code);
    else kept.push(box);
  }
  return hidden;
}

// 서→동 순서(D15 Tab 순서, D16 등장 순서): 라벨 경도 순, 같으면 코드 순
export function westToEast(countries) {
  return [...countries]
    .sort((a, b) => a.label[0] - b.label[0] || a.code.localeCompare(b.code))
    .map((c) => c.code);
}
