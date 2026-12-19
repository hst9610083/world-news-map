// 파이프라인의 유일한 실행 진입점: `npm run pipeline`
// 순서만 담당한다: 직전 today.json 읽기 → 나라마다 news → digest → 마지막에 today 저장.
// 한 나라가 실패해도 멈추지 않는다. 실패한 나라는 today.js가 직전 데이터를 유지한다.
import { fileURLToPath } from 'node:url';
import Anthropic from '@anthropic-ai/sdk';
import { loadCountries, checkCountries } from './countries.js';
import { createGdeltClient, PAUSE_AFTER_FAILURES } from './gdelt.js';
import { buildUrl, pickArticles } from './news.js';
import { requestDigest, validateDigest } from './digest.js';
import { buildCountryEntry, buildHeadlinesOnlyEntry, fetchPrevious, mergeToday, parseCycleHours, readPrevious, writeToday, isExpired } from './today.js';
import { addFirstParagraphs, createPageFetcher } from './paragraph.js';
import { fetchArchive, readArchive, updateArchive, writeArchive } from './archive.js';

export const OUTPUT_FILE = fileURLToPath(new URL('../public/data/today.json', import.meta.url));
export const DAYS_DIR = fileURLToPath(new URL('../public/data/days/', import.meta.url));

// 나라 하나: GDELT → 기사 고르기 → AI 요약 → 검증 → today.json 항목.
// 결과: { ok: true, entry } 또는 { ok: false, step, reason }
// paragraphs(articles): 상위 3건에 첫 문단을 붙인다. 없으면 헤드라인만으로 요약한다.
export async function processCountry(country, { gdelt, digest, runAt, paragraphs }) {
  const res = await gdelt.getJson(buildUrl(country), country.code);
  if (!res.ok) return { ok: false, step: 'gdelt', reason: res.reason };

  const picked = pickArticles(res.json?.articles);
  if (!picked.ok) return { ok: false, step: 'news', reason: `${picked.reason} (${picked.articles.length}건)` };
  // 첫 문단은 메모리로만 digest에 넘기고, today.json에는 들어가지 않는다(buildCountryEntry가 쓰지 않음).
  const articles = paragraphs ? await paragraphs(picked.articles) : picked.articles;

  // 무료 시험 모드: AI를 부르지 않고 기사 목록만
  if (!digest) {
    const entry = buildHeadlinesOnlyEntry(articles, runAt);
    return entry ? { ok: true, entry } : { ok: false, step: 'today', reason: 'no-linked-article' };
  }

  const ai = await digest(country, articles);
  if (!ai.ok) return { ok: false, step: 'digest', reason: ai.reason };

  const checked = validateDigest(ai.raw, articles.length);
  if (!checked.ok) return { ok: false, step: 'validate', reason: checked.reason };

  const entry = buildCountryEntry(checked, articles, runAt);
  if (!entry) return { ok: false, step: 'today', reason: 'ref-without-link' };
  return { ok: true, entry };
}

// 요청 순서: 데이터가 없는(또는 만료된) 나라 → 오래된 나라 → 최근 나라.
// GDELT가 막히면 시간이 모자라 뒤쪽 나라는 건너뛰므로(gdelt-paused), 늘 같은 순서면 뒤쪽은 영영 못 받는다.
// 조건이 같은 나라끼리는 실행 주기마다 시작점을 3칸씩 옮긴다. 안 그러면 계속 실패하는
// 나라가 매번 맨 앞에 서서 같은 일이 되풀이된다. 3칸 = 쉬기 전에 시도하는 나라 수.
export function requestOrder(countries, { previous, runAt, cycleHours }) {
  const groups = new Map(); // 직전 데이터 시각(없으면 0) → 나라들(목록 순서)
  for (const c of countries) {
    const at = previous?.countries?.[c.code]?.updated_at;
    const key = !at || isExpired(at, runAt, cycleHours) ? 0 : Date.parse(at);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  const cycle = Math.floor(Date.parse(runAt) / (cycleHours * 3600 * 1000));
  return [...groups.keys()].sort((x, y) => x - y).flatMap((key) => {
    const g = groups.get(key);
    const start = (cycle * PAUSE_AFTER_FAILURES) % g.length;
    return [...g.slice(start), ...g.slice(0, start)];
  });
}

// 전체 실행. 바깥 세계(GDELT, AI, 파일, 시계)를 모두 바꿔 끼울 수 있어서 테스트가 실제로 나가지 않는다.
// maxAiCalls: AI 호출 수 상한. R8(지출 상한) 결정 전까지는 나라 수와 같다.
// digest가 null이면 무료 시험 모드(AI 없이 기사 목록만).
export async function runPipeline({
  countries,
  gdelt,
  digest,
  previous,
  cycleHours,
  now = () => new Date(),
  maxAiCalls = countries.length,
  pages = null, // 첫 문단 가져오기(paragraph.js). null이면 헤드라인만
  log = console.log,
}) {
  const runAt = now().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const entries = {};
  const failures = [];
  let aiCalls = 0;
  const usedDomains = new Set(); // 같은 언론사에는 실행 전체에서 1건만 요청

  const limitedDigest = digest && (async (country, articles) => {
    if (aiCalls >= maxAiCalls) return { ok: false, reason: 'ai-call-limit' };
    aiCalls++;
    return digest(country, articles);
  });

  const order = requestOrder(countries, { previous, runAt, cycleHours });
  log(`요청 순서: ${order.map((c) => c.code).join(' ')}`);
  for (const country of order) {
    let r;
    try {
      const paragraphs = pages
        ? (articles) => addFirstParagraphs(articles, { pages, usedDomains, log: (line) => log(`  ${country.code} ${line}`) })
        : null;
      r = await processCountry(country, { gdelt, digest: limitedDigest, runAt, paragraphs });
    } catch (err) {
      r = { ok: false, step: 'crash', reason: err.message }; // 예상 못 한 오류도 그 나라만 실패
    }
    if (r.ok) {
      entries[country.code] = r.entry;
      log(`✔ ${country.code} ${country.name}: ${r.entry.keyword}`);
    } else {
      failures.push({ code: country.code, ...r });
      const kept = previous?.countries?.[country.code] ? '직전 데이터 유지 시도' : '준비 중';
      log(`✖ ${country.code} ${country.name}: ${r.step} ${r.reason} → ${kept}`);
    }
  }

  const today = mergeToday({ previous, entries, countries, runAt, cycleHours });
  return { today, succeeded: countries.map((c) => c.code).filter((code) => entries[code]), failures, aiCalls };
}

async function main() {
  const countries = loadCountries();
  const problems = checkCountries(countries);
  if (problems.length) {
    console.error('countries.json에 문제가 있어요:\n- ' + problems.join('\n- '));
    process.exit(1);
  }

  // NO_AI=1: 무료 시험 모드. Claude API를 부르지 않고 고른 기사 목록만 싣는다(요약·번역 없음).
  const noAi = process.env.NO_AI === '1';
  let client = null;
  if (!noAi) {
    // 20개국 GDELT를 다 기다린 뒤에 키 문제를 알면 늦다. 시작할 때 무료 API(모델 목록)로 인증을 확인한다.
    client = new Anthropic();
    try {
      await client.models.list({ limit: 1 });
    } catch (err) {
      const hint = err instanceof Anthropic.AuthenticationError
        ? 'API 키가 맞지 않아요.'
        : 'Claude API 인증 정보를 찾지 못했거나 연결하지 못했어요.';
      console.error(`${hint} .env에 ANTHROPIC_API_KEY를 넣거나, 돈 없이 시험하려면 NO_AI=1로 돌려 주세요.\n(${err.message})`);
      process.exit(1);
    }
  }

  const cycleHours = parseCycleHours(process.env.CYCLE_HOURS);
  // 로컬(A)은 지난 실행의 파일을, Actions(B)는 PREVIOUS_URL(배포된 today.json)을 직전 데이터로 쓴다
  const previousUrl = process.env.PREVIOUS_URL;
  const previous = previousUrl ? await fetchPrevious(previousUrl) : readPrevious(OUTPUT_FILE);
  if (previousUrl) console.log(`직전 데이터 내려받기: ${previous ? '성공' : '없음(첫 배포이거나 실패) → 새로 시작'}`);
  // NO_FIRST_PARAGRAPH=1이면 헤드라인만으로(Next Step 9 전 상태로) 돌린다
  const withParagraphs = process.env.NO_FIRST_PARAGRAPH !== '1';
  console.log(`나라 ${countries.length}개, 주기 ${cycleHours}시간, 직전 데이터 ${previous ? '있음' : '없음'}, 첫 문단 ${withParagraphs ? '가져옴' : '안 가져옴'}${noAi ? ', 무료 시험 모드(AI 없음)' : ''}`);

  const { today, succeeded, failures, aiCalls } = await runPipeline({
    countries,
    gdelt: createGdeltClient(),
    digest: noAi ? null : (country, articles) => requestDigest(country, articles, { client }),
    previous,
    cycleHours,
    pages: withParagraphs ? createPageFetcher() : null,
  });

  writeToday(OUTPUT_FILE, today);

  // 날짜별 보관(7일 슬라이더용). Actions는 배포된 보관분을, 로컬은 지난 파일을 이어받는다
  try {
    const pastDays = previousUrl
      ? await fetchArchive(new URL('days/', previousUrl), { log: console.log })
      : readArchive(DAYS_DIR);
    const archive = updateArchive(pastDays, today);
    writeArchive(DAYS_DIR, archive);
    console.log(`보관: ${archive.index.days.length}일치 (${archive.index.days.join(', ')})`);
  } catch (err) {
    console.log(`보관 실패(사이트는 오늘 데이터로 계속 배포해요): ${err.message}`);
  }
  const shown = Object.keys(today.countries).length;
  console.log(`\n저장: ${OUTPUT_FILE}`);
  console.log(`성공 ${succeeded.length} · 실패 ${failures.length} · 지도에 보일 나라 ${shown} · AI 호출 ${aiCalls}번`);
  // 하나도 성공하지 못하면 파일은 저장하되(직전 데이터 유지) 실패로 끝낸다. 크론에서 빨간불로 보이게.
  if (succeeded.length === 0) process.exit(1);
}

// `node pipeline/run.js`로 직접 실행할 때만 main을 돈다(테스트에서 import할 때는 안 돈다).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
