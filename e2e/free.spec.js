// 무료 모드(AI 없음) 화면: 안내 문구와 핸드폰 라벨
import { test, expect } from '@playwright/test';
import { openSite, label, FIXTURE } from './helpers.js';

// fixture의 모든 나라를 무료 모드 모양(ai: false, 키워드 "기사 N건")으로 바꾼다
const free = structuredClone(FIXTURE);
for (const e of Object.values(free.countries)) Object.assign(e, { ai: false, keyword: `기사 ${e.headlines.length}건`, summary: [] });

test('요약이 하나도 없으면 안내 문구가 "기사를 보세요"', async ({ page }) => {
  await openSite(page, { today: free });
  await expect(page.locator('.panel .intro')).toHaveText('나라를 눌러 오늘의 기사를 보세요');
});

test('핸드폰에서 AI 키워드가 없으면 라벨에 나라 이름, 있으면 키워드', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openSite(page, { today: free });
  await expect(label(page, 'JP').locator('.nm')).toBeVisible();
  await expect(label(page, 'JP').locator('.kw')).toBeHidden();
  await expect(label(page, 'BR').locator('.nm')).toBeVisible(); // 준비 중인 나라도 이름
});

test('핸드폰에서 AI 키워드가 있으면 키워드만', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openSite(page);
  await expect(label(page, 'JP').locator('.kw')).toBeVisible();
  await expect(label(page, 'JP').locator('.nm')).toBeHidden();
});

test('핸드폰 지도 높이는 화면 폭에 맞춘다(50vh보다 작게)', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await openSite(page);
  const box = await page.locator('.map').boundingBox();
  expect(Math.round(box.height)).toBe(281); // 75vw
});
