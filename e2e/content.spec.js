// 패널 내용, 이전 수집분, 안전한 표시, 불러오기 실패(D5, D8, D9, D11, D18)
import { test, expect } from '@playwright/test';
import { openSite, label, panelTitle, FIXTURE } from './helpers.js';

test('요약 3줄·근거 번호·인용 기사 먼저, 나머지는 더 보기', async ({ page }) => {
  await openSite(page, { hash: '#JP' });
  await expect(page.locator('.p-time')).toHaveText('12월 17일 12:00 KST · 1시간 전 기준');
  await expect(page.locator('.summary > li')).toHaveCount(3);
  await expect(page.locator('.articles > ol > .article')).toHaveCount(4);
  const more = page.locator('details summary');
  await expect(more).toHaveText('다른 기사 1개 더 보기');
  await more.click();
  await expect(page.locator('.article[data-n="5"]')).toBeVisible();
  const link = page.locator('.article[data-n="1"] a');
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toHaveAttribute('href', 'https://example.com/1');
});

test('근거 번호를 누르면 그 기사가 강조된다', async ({ page }) => {
  await openSite(page, { hash: '#JP' });
  await page.getByRole('button', { name: '근거 기사 3' }).click();
  await expect(page.locator('.article[data-n="3"]')).toHaveClass(/flash/);
  await expect(page.locator('.article[data-n="3"]')).not.toHaveClass(/flash/, { timeout: 3000 });
});

test('이전 수집분: 라벨 글자 회색(불투명), 패널 배지, 헤더 N개 최신, 데이터 없는 나라는 준비 중', async ({ page }) => {
  await openSite(page);
  await expect(page.locator('.fresh-count')).toHaveText('20개국 중 1개 최신');
  await expect(label(page, 'US')).toHaveClass(/stale/);
  await expect(label(page, 'US')).toHaveCSS('opacity', '1'); // 흐리게 하면 글자 대비가 기준 미달
  await expect(label(page, 'US').locator('.kw')).toHaveCSS('color', 'rgb(90, 100, 112)');
  await expect(label(page, 'BR')).toContainText('준비 중');
  await label(page, 'US').click();
  await expect(page.locator('.badge')).toHaveText('이전 수집분');
  await label(page, 'BR').click();
  await expect(page.locator('.panel .intro')).toHaveText('이 나라는 아직 준비 중이에요');
});

test('AI 글과 기사 제목 속 HTML은 실행되지 않고 글자로 보인다', async ({ page }) => {
  await openSite(page, { hash: '#US' });
  await expect(page.locator('.summary')).toContainText('<img src=x onerror=');
  await expect(page.locator('.article[data-n="2"] .a-title')).toHaveText('<b>Flights</b> cancelled');
  await expect(page.locator('.panel img, .panel b')).toHaveCount(0);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
});

test('today.json 404면 회색 지도와 배너, 다시 시도로 회복한다', async ({ page }) => {
  await openSite(page, { status: 404 });
  await expect(page.locator('.banner')).toContainText('오늘의 뉴스를 불러오지 못했어요');
  await expect(page.locator('.map')).toHaveClass(/no-data/);
  await expect(label(page, 'JP')).toContainText('준비 중');
  await page.unroute('**/data/today.json');
  await page.route('**/data/today.json', (route) => route.fulfill({ json: FIXTURE }));
  await page.locator('.banner button').click();
  await expect(page.locator('.banner')).toBeHidden();
  await expect(label(page, 'JP')).toContainText('엔화 급락');
});

test('깨진 JSON도 같은 배너', async ({ page }) => {
  await page.route('**/data/today.json', (route) => route.fulfill({ contentType: 'application/json', body: '{ 깨짐' }));
  await openSite(page, { status: 500 });
  await expect(page.locator('.banner')).toContainText('다시 시도');
});

test('주기×2가 지나면 오래된 정보 배너, ×3이 지난 나라는 준비 중', async ({ page }) => {
  await openSite(page, { at: new Date('2026-12-18T16:00:00Z') }); // 전체 시각 + 37시간
  await expect(page.locator('.banner')).toContainText('오래된 정보');
  await expect(label(page, 'JP')).toContainText('준비 중');
  await expect(page.locator('.fresh-count')).toHaveText('20개국 중 0개 최신');
});

test('핸드폰 폭에서는 패널이 아래 시트로 열린다', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openSite(page);
  await expect(label(page, 'JP').locator('.nm')).toBeHidden(); // 라벨은 키워드만
  await page.locator('.country-item', { hasText: '일본' }).click();
  await expect(page.locator('.panel')).toHaveCSS('position', 'fixed');
  await expect(panelTitle(page)).toBeFocused();
});

test('무료 시험 모드로 만든 나라는 요약 없이 기사 목록을 바로 보여 준다', async ({ page }) => {
  const today = structuredClone(FIXTURE);
  today.countries.BR = {
    updated_at: today.updated_at, keyword: '기사 2건', summary: [], ai: false,
    headlines: [
      { n: 1, title: 'Governo anuncia pacote', url: 'https://example.com/br1', source: 'example.com', time: '2026-12-17T01:00:00Z' },
      { n: 2, title: 'Chuvas no Sul', url: 'https://example.com/br2', source: 'example.org', time: '2026-12-17T02:00:00Z' },
    ],
  };
  await openSite(page, { hash: '#BR', today });
  await expect(page.locator('.notice')).toContainText('무료 시험 모드');
  await expect(page.locator('.article')).toHaveCount(2);
  await expect(page.locator('.article').first()).toContainText('Governo anuncia pacote');
  await expect(page.locator('.summary, details')).toHaveCount(0);
  await expect(label(page, 'BR')).toContainText('기사 2건');
});
