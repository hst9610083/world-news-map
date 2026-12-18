import { readFileSync } from 'node:fs';

export const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/today.json', import.meta.url), 'utf8'));
// fixture의 전체 시각 + 1시간에 페이지를 연 것으로 친다(상대 시각이 매번 같게)
export const OPENED_AT = new Date('2026-12-17T04:00:00Z');

// today.json을 fixture(또는 원하는 응답)로 바꾸고, 외부 글꼴은 막아 테스트가 바깥에 기대지 않게 한다.
// days: { '2026-12-16': today.json 모양, ... } → 날짜별 보관(7일 슬라이더). 없으면 보관 목록은 404.
export async function openSite(page, { hash = '', today = FIXTURE, status = 200, at = OPENED_AT, days = null } = {}) {
  await page.clock.setFixedTime(at);
  await page.route('https://cdn.jsdelivr.net/**', (route) => route.abort());
  await page.route('**/data/today.json', (route) =>
    status === 200
      ? route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(today) })
      : route.fulfill({ status, body: 'not found' }));
  await page.route('**/data/days/*.json', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop().replace(/\.json$/, '');
    if (days && name === 'index') {
      const list = [...Object.keys(days), today?.updated_at?.slice(0, 10)].filter(Boolean).sort().reverse();
      return route.fulfill({ contentType: 'application/json', body: JSON.stringify({ days: list }) });
    }
    if (days?.[name]) return route.fulfill({ contentType: 'application/json', body: JSON.stringify(days[name]) });
    return route.fulfill({ status: 404, body: 'not found' });
  });
  await page.goto(`/${hash}`);
  await page.locator('.label').first().waitFor();
}

export const label = (page, code) => page.locator(`.label[data-code="${code}"]`);
export const panelTitle = (page) => page.locator('.panel h2');
