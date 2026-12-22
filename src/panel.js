// 오른쪽(핸드폰은 아래) 패널. 상태는 갖지 않는다: main.js가 render(state)로 그릴 것을 주고,
// 사용자가 누르면 onSelect(code|null)·onRetry()로 요청만 한다(R14).
// AI가 만든 글과 기사 제목은 모두 textContent로 넣는다(innerHTML 안 씀).
import { countryState, formatTime, westToEast } from './logic.js';

const HIGHLIGHT_MS = 1500;
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const attr = (node, name, value) => (node.setAttribute(name, value), node);

export function createPanel({ container, countries, onSelect, onRetry }) {
  const byCode = Object.fromEntries(countries.map((c) => [c.code, c]));
  const listOrder = westToEast(countries);
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  attr(container, 'role', 'region');
  attr(container, 'aria-label', '나라 요약');
  let title = null;

  const disclaimer = () => el('p', { className: 'disclaimer', textContent: 'AI 요약이에요. 사실 확인은 원문으로 해 주세요.' });

  // 선택 전(D3): 안내 한 줄 + "나라 · 키워드" 목록
  function renderIntro(today, now, dayText) {
    const items = listOrder.map((code) => {
      const c = byCode[code];
      const state = today ? countryState(code, today, now) : 'pending';
      const btn = el('button', { type: 'button', className: `country-item ${state}` },
        el('span', { className: 'ci-name', textContent: c.name }),
        el('span', { className: 'ci-kw', textContent: state === 'pending' ? '준비 중' : today.countries[code].keyword }));
      btn.addEventListener('click', () => onSelect(code));
      return el('li', {}, btn);
    });
    // 무료 모드처럼 요약이 하나도 없으면 '요약' 대신 '기사'라고 쓴다
    const hasSummary = !today || Object.values(today.countries ?? {}).some((e) => e.ai !== false);
    return [el('p', { className: 'intro', textContent: `나라를 눌러 ${dayText ?? '오늘'}의 ${hasSummary ? '요약을' : '기사를'} 보세요` }), el('ul', { className: 'country-items' }, ...items)];
  }

  function renderError() {
    const retry = el('button', { type: 'button', className: 'link-button', textContent: '다시 시도' });
    retry.addEventListener('click', onRetry);
    return [el('p', { className: 'intro' }, '오늘의 뉴스를 불러오지 못했어요 · ', retry)];
  }

  // 근거 번호(D8): 누르면 아래 기사 목록의 그 항목으로 이동하고 1.5초 배경 강조
  function refChip(n, list) {
    const chip = attr(el('button', { type: 'button', className: 'ref', textContent: String(n) }), 'aria-label', `근거 기사 ${n}`);
    chip.addEventListener('click', () => {
      const item = list.querySelector(`[data-n="${n}"]`);
      if (!item) return;
      item.closest('details')?.setAttribute('open', '');
      item.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'nearest' });
      item.classList.remove('flash');
      void item.offsetWidth; // 같은 번호를 연달아 눌러도 다시 강조
      item.classList.add('flash');
      setTimeout(() => item.classList.remove('flash'), HIGHLIGHT_MS);
    });
    return chip;
  }

  function headline(h, now) {
    const link = el('a', { href: h.url, target: '_blank', rel: 'noopener noreferrer', className: 'source-link', textContent: '원문 보기 ↗' });
    const meta = [h.source, h.time ? formatTime(h.time, now).split(' · ')[0] : ''].filter(Boolean).join(' · ');
    const li = el('li', { className: 'article' },
      el('span', { className: 'a-n', textContent: String(h.n) }),
      el('div', { className: 'a-body' },
        el('p', { className: 'a-title', textContent: h.title }),
        el('p', { className: 'a-meta' }, meta, ' · ', link)));
    li.dataset.n = h.n;
    return li;
  }

  function renderCountry(code, today, now, clock = now) {
    const c = byCode[code];
    const close = attr(el('button', { type: 'button', className: 'close', textContent: '✕' }), 'aria-label', '닫기');
    close.addEventListener('click', () => onSelect(null));
    title = el('h2', { tabIndex: -1, className: 'p-name', textContent: c.name });
    const head = el('div', { className: 'panel-head' }, title, close);

    const state = today ? countryState(code, today, now) : 'pending';
    if (state === 'pending') {
      return [head, el('p', { className: 'intro', textContent: '이 나라는 아직 준비 중이에요' }), disclaimer()];
    }
    const entry = today.countries[code];
    const when = el('p', { className: 'p-time', textContent: `${formatTime(entry.updated_at, clock)} 기준` });
    if (state === 'stale') when.append(' ', el('span', { className: 'badge', textContent: '이전 수집분' }));

    // 무료 시험 모드로 만든 나라: 요약 없이 기사 목록을 바로 보여 준다
    if (entry.ai === false || entry.summary.length === 0) {
      return [head, when,
        el('p', { className: 'notice', textContent: '무료 시험 모드라 AI 요약이 없어요. 기사 제목은 원래 언어 그대로예요.' }),
        el('div', { className: 'articles' }, el('h3', { textContent: `기사 ${entry.headlines.length}건` }),
          el('ol', {}, ...entry.headlines.map((h) => headline(h, now))))];
    }

    // D18: 요약에 인용된 기사 먼저, 나머지는 접어 둔다
    const cited = new Set(entry.summary.flatMap((line) => line.refs));
    const first = entry.headlines.filter((h) => cited.has(h.n));
    const rest = entry.headlines.filter((h) => !cited.has(h.n));
    const articles = el('div', { className: 'articles' },
      el('h3', { textContent: '근거 기사' }),
      el('ol', {}, ...first.map((h) => headline(h, now))));
    if (rest.length) {
      articles.append(el('details', {},
        el('summary', { textContent: `다른 기사 ${rest.length}개 더 보기` }),
        el('ol', {}, ...rest.map((h) => headline(h, now)))));
    }

    const summary = el('ol', { className: 'summary' }, ...entry.summary.map((line) =>
      el('li', {}, line.text, ' ', ...line.refs.map((n) => refChip(n, articles)))));

    return [head, when, el('p', { className: 'p-keyword', textContent: entry.keyword }), summary, articles, disclaimer()];
  }

  // now: 신선도(최신·이전·준비 중)를 따지는 기준 시각. clock: '3시간 전'을 셀 때 쓰는 실제 시각.
  // 지난날을 볼 때는 now = 그날 기록 시각, clock = 페이지를 연 시각.
  // dayText: 지난날을 볼 때 '12월 16일 (수)'. 없으면 '오늘'.
  function render({ status, today, selected, now, clock = now, dayText = null }) {
    container.classList.toggle('open', Boolean(selected));
    title = null;
    let body;
    if (status === 'loading') body = [el('p', { className: 'intro', textContent: '오늘의 세계를 불러오는 중…' })];
    else if (selected) body = renderCountry(selected, today, now, clock);
    else if (status === 'error') body = renderError();
    else body = renderIntro(today, now, dayText);
    container.replaceChildren(...body);
    container.scrollTop = 0;
  }

  // 열리면 포커스를 패널 제목으로(D15)
  function focusTitle() {
    title?.focus({ preventScroll: true });
  }

  return { render, focusTitle };
}
