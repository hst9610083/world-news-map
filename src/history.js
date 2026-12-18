// 열린 나라·날짜와 주소(#JP, #2026-12-17/JP)를 맞추는 규칙(R14, OV3). main.js만 이것을 쓴다.
//  - popstate만 듣는다(hashchange는 안 씀)
//  - 같은 코드로 select하면 아무것도 안 한다
//  - 닫힘 → 열기: pushState  /  나라 → 나라: replaceState  → 뒤로 가기 한 번이면 닫힌다
//  - 화면에서 닫을 때: 이번 열기가 push였으면 history.back(), 아니면 replaceState
//  - #JP로 처음 열면: # 없는 기록을 replaceState로 만든 뒤 pushState(#JP) → 뒤로 가기로 닫힌다
//  - 날짜 바꾸기(슬라이더)는 늘 replaceState. 슬라이더를 움직여도 기록이 쌓이지 않는다
//    닫힌 상태의 기록에도 날짜가 남아서, 나라를 닫으면 보던 날짜 지도로 돌아간다
// history·location을 바꿔 끼울 수 있어서 브라우저 없이 시험한다.
import { parseHash, parseDay, hashFor } from './logic.js';

export function createSelection({ codes, history, location, onChange }) {
  let current = null;
  let day = null; // null = 오늘(today.json)
  let openedByPush = false;
  let closingByBack = false; // 화면에서 닫느라 history.back()을 불렀고, 그 popstate를 기다리는 중
  const urlFor = (d, code) => hashFor(d, code) || location.pathname + location.search;

  function set(code, d = day) {
    current = code;
    day = d;
    onChange(code);
  }

  // 페이지를 처음 열 때 한 번
  function start() {
    const code = parseHash(location.hash, codes);
    const d = parseDay(location.hash);
    if (code) {
      history.replaceState({ code: null }, '', urlFor(d, null));
      history.pushState({ code }, '', urlFor(d, code));
      openedByPush = true;
    } else if (location.hash !== hashFor(d, null)) {
      history.replaceState({ code: null }, '', urlFor(d, null)); // #XX 같은 없는 코드는 주소에서 지운다
    }
    set(code, d);
  }

  // 화면(라벨·목록·✕·Esc·바다)이 부르는 유일한 입구
  function select(code) {
    const next = code && codes.includes(code) ? code : null;
    if (next === current) return;
    if (next === null) {
      if (openedByPush) { history.back(); closingByBack = true; } // 뒤따르는 popstate는 날짜만 맞춘다
      else history.replaceState({ code: null }, '', urlFor(day, null));
      openedByPush = false;
    } else if (current === null) {
      history.pushState({ code: next }, '', urlFor(day, next));
      openedByPush = true;
    } else {
      history.replaceState({ code: next }, '', urlFor(day, next));
    }
    set(next);
  }

  // 슬라이더가 부르는 입구. d = 'YYYY-MM-DD' 또는 null(오늘)
  function selectDay(d) {
    const next = d ?? null;
    if (next === day) return;
    history.replaceState({ code: current }, '', urlFor(next, current));
    set(current, next);
  }

  // 브라우저 뒤로/앞으로 가기
  //  - 닫기(나라 → 없음)일 때는 날짜를 그대로 둔다. 나라를 연 뒤 슬라이더로 날짜를 바꿨다면
  //    아래 기록에는 옛 날짜가 남아 있어서, 그대로 따르면 닫으면서 날짜까지 바뀐다
  function onPopState() {
    const code = parseHash(location.hash, codes);
    let d = parseDay(location.hash);
    const closing = code === null && (current !== null || closingByBack);
    closingByBack = false;
    if (closing && d !== day) {
      history.replaceState({ code: null }, '', urlFor(day, null));
      d = day;
    }
    if (code === current && d === day) return;
    openedByPush = code !== null; // 앞으로 가기로 다시 열린 경우, 닫을 때 뒤로 가면 된다
    set(code, d);
  }

  return { start, select, selectDay, onPopState, get current() { return current; }, get day() { return day; } };
}
