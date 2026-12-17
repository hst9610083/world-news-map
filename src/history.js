// 열린 나라와 주소(#JP)를 맞추는 규칙(R14, OV3). main.js만 이것을 쓴다.
//  - popstate만 듣는다(hashchange는 안 씀)
//  - 같은 코드로 select하면 아무것도 안 한다
//  - 닫힘 → 열기: pushState  /  나라 → 나라: replaceState  → 뒤로 가기 한 번이면 닫힌다
//  - 화면에서 닫을 때: 이번 열기가 push였으면 history.back(), 아니면 replaceState
//  - #JP로 처음 열면: # 없는 기록을 replaceState로 만든 뒤 pushState(#JP) → 뒤로 가기로 닫힌다
// history·location을 바꿔 끼울 수 있어서 브라우저 없이 시험한다.
import { parseHash } from './logic.js';

export function createSelection({ codes, history, location, onChange }) {
  let current = null;
  let openedByPush = false;
  const plainUrl = () => location.pathname + location.search;

  function set(code) {
    current = code;
    onChange(code);
  }

  // 페이지를 처음 열 때 한 번
  function start() {
    const code = parseHash(location.hash, codes);
    if (code) {
      history.replaceState({ code: null }, '', plainUrl());
      history.pushState({ code }, '', `#${code}`);
      openedByPush = true;
    } else if (location.hash) {
      history.replaceState({ code: null }, '', plainUrl()); // #XX 같은 없는 코드는 주소에서 지운다
    }
    set(code);
  }

  // 화면(라벨·목록·✕·Esc·바다)이 부르는 유일한 입구
  function select(code) {
    const next = code && codes.includes(code) ? code : null;
    if (next === current) return;
    if (next === null) {
      if (openedByPush) history.back(); // popstate가 오지만 current가 이미 null이라 아무 일 없음
      else history.replaceState({ code: null }, '', plainUrl());
      openedByPush = false;
    } else if (current === null) {
      history.pushState({ code: next }, '', `#${next}`);
      openedByPush = true;
    } else {
      history.replaceState({ code: next }, '', `#${next}`);
    }
    set(next);
  }

  // 브라우저 뒤로/앞으로 가기
  function onPopState() {
    const code = parseHash(location.hash, codes);
    if (code === current) return;
    openedByPush = code !== null; // 앞으로 가기로 다시 열린 경우, 닫을 때 뒤로 가면 된다
    set(code);
  }

  return { start, select, onPopState, get current() { return current; } };
}
