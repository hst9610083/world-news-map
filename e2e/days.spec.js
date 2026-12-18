// 날짜별 보관과 7일 슬라이더 (Next Step 11)
import { test, expect } from '@playwright/test';
import { openSite, label, panelTitle, FIXTURE } from './helpers.js';

// 12월 16일 기록: 일본만 있고 키워드가 다르다
const DEC16 = {
  updated_at: '2026-12-16T03:00:00Z',
  cycle_hours: 12,
  countries: {
    JP: {
      updated_at: '2026-12-16T03:00:00Z',
      keyword: '지진 경보',
      summary: [{ text: '어제의 일본 소식이에요.', refs: [1] }],
      headlines: [{ n: 1, title: '어제 기사', url: 'https://example.com/old', source: 'example.com', time: '2026-12-16T01:00:00Z' }],
    },
  },
};
const DAYS = { '2026-12-16': DEC16 };
const slider = (page) => page.locator('#day-range');

test('보관이 없으면 슬라이더를 숨긴다', async ({ page }) => {
  await openSite(page);
  await expect(page.locator('.days')).toBeHidden();
});

test('슬라이더로 어제를 고르면 그날 지도와 안내가 뜨고, 주소에 날짜가 남는다', async ({ page }) => {
  await openSite(page, { days: DAYS });
  await expect(slider(page)).toBeVisible();
  await expect(page.locator('.day-output')).toHaveText('오늘');
  await slider(page).fill('0');
  await expect(page).toHaveURL(/#2026-12-16$/);
  await expect(page.locator('.day-output')).toHaveText('12월 16일 (수)');
  await expect(page.locator('.banner')).toContainText('12월 16일 (수) 기록을 보고 있어요');
  await expect(label(page, 'JP')).toContainText('지진 경보');
  await expect(label(page, 'JP')).toHaveClass(/fresh/); // 그날 기준으로는 최신
  await expect(label(page, 'US')).toContainText('준비 중'); // 그날 기록에 없는 나라
  await expect(page.locator('.panel .intro')).toHaveText('나라를 눌러 12월 16일 (수)의 요약을 보세요');
});

test('지난날에서 나라를 열면 그날 기사가 나오고, 오늘로 돌아가면 오늘 것이 나온다', async ({ page }) => {
  await openSite(page, { days: DAYS, hash: '#2026-12-16/JP' });
  await expect(panelTitle(page)).toHaveText('일본');
  await expect(page.locator('.panel')).toContainText('어제의 일본 소식이에요.');
  await expect(page.locator('.p-time')).toContainText('12월 16일'); // 기록 시각(상대 시각은 실제 지금 기준)
  await expect(page.locator('.p-time')).toContainText('1일 전');
  await page.getByRole('button', { name: '오늘로 돌아가기' }).click();
  await expect(page).toHaveURL(/#JP$/);
  await expect(page.locator('.panel')).toContainText(FIXTURE.countries.JP.summary[0].text);
  await expect(page.locator('.banner')).toBeEmpty();
});

test('슬라이더를 움직여도 기록이 쌓이지 않는다(뒤로 가기 한 번에 패널이 닫힌다)', async ({ page }) => {
  await openSite(page, { days: DAYS });
  await label(page, 'JP').click();
  await slider(page).fill('0');
  await slider(page).fill('1');
  await slider(page).fill('0');
  await expect(page).toHaveURL(/#2026-12-16\/JP$/);
  await page.goBack();
  await expect(page.locator('.panel h2', { hasText: '일본' })).toHaveCount(0);
  await expect(page).toHaveURL(/#2026-12-16$/);
});

test('목록에 없는 날짜 주소는 오늘로 돌린다', async ({ page }) => {
  await openSite(page, { days: DAYS, hash: '#2020-01-01/JP' });
  await expect(page).toHaveURL(/#JP$/);
  await expect(page.locator('.day-output')).toHaveText('오늘');
});

test('그날 파일을 못 받으면 오류 안내와 오늘로 돌아가기를 보여 준다', async ({ page }) => {
  await openSite(page, { days: { '2026-12-15': null, ...DAYS } });
  await slider(page).fill('0'); // 12월 15일: 목록에는 있지만 파일은 404
  await expect(page.locator('.banner')).toContainText('12월 15일 (화) 기록을 불러오지 못했어요');
  await page.getByRole('button', { name: '오늘로 돌아가기' }).click();
  await expect(page.locator('.day-output')).toHaveText('오늘');
});
