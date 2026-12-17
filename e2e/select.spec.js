// 열기·닫기·주소·뒤로 가기(R14, OV3, D7, D10, D15, R17, R22)
import { test, expect } from '@playwright/test';
import { openSite, label, panelTitle } from './helpers.js';

test('라벨을 누르면 패널이 열리고, 주소가 #JP가 되고, 포커스가 패널 제목으로 간다', async ({ page }) => {
  await openSite(page);
  await label(page, 'JP').click();
  await expect(page).toHaveURL(/#JP$/);
  await expect(panelTitle(page)).toHaveText('일본');
  await expect(panelTitle(page)).toBeFocused();
  await expect(label(page, 'JP')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.land.selected')).toHaveCount(1);
});

test('선택 전 패널의 목록으로도 연다', async ({ page }) => {
  await openSite(page);
  await expect(page.locator('.panel .intro')).toHaveText('나라를 눌러 오늘의 요약을 보세요');
  await page.locator('.country-item', { hasText: '미국' }).click();
  await expect(panelTitle(page)).toHaveText('미국');
});

for (const [how, close] of [
  ['✕ 버튼', (page) => page.locator('.close').click()],
  ['Esc', (page) => page.keyboard.press('Escape')],
  ['빈 바다 클릭', (page) => page.locator('.sea').click({ position: { x: 10, y: 10 } })],
  ['같은 라벨 다시 누르기', (page) => label(page, 'JP').click()],
]) {
  test(`${how}로 닫으면 선택 전 패널로 가고, 포커스는 그 라벨로 돌아온다`, async ({ page }) => {
    await openSite(page);
    await label(page, 'JP').click();
    await expect(panelTitle(page)).toBeVisible();
    await close(page);
    await expect(page.locator('.panel .intro')).toHaveText('나라를 눌러 오늘의 요약을 보세요');
    await expect(page).not.toHaveURL(/#/);
    await expect(label(page, 'JP')).toBeFocused();
  });
}

test('#JP로 열면 바로 그 나라가 뜨고, 뒤로 가기 한 번에 닫힌다(사이트를 떠나지 않음)', async ({ page }) => {
  await openSite(page, { hash: '#JP' });
  await expect(panelTitle(page)).toHaveText('일본');
  await page.goBack();
  await expect(page.locator('.panel .intro')).toBeVisible();
  await expect(page).toHaveURL(/localhost:\d+\/$/);
});

test('나라→나라로 바꿔도 뒤로 가기 한 번이면 닫힌다', async ({ page }) => {
  await openSite(page);
  await label(page, 'JP').click();
  await label(page, 'US').click();
  await expect(page).toHaveURL(/#US$/);
  await page.goBack();
  await expect(page.locator('.panel .intro')).toBeVisible();
  await expect(page).not.toHaveURL(/#/);
});

test('#XX(없는 코드)와 #jp(소문자)', async ({ page }) => {
  await openSite(page, { hash: '#XX' });
  await expect(page.locator('.panel .intro')).toHaveText('나라를 눌러 오늘의 요약을 보세요');
  await expect(page).not.toHaveURL(/#/);
  await openSite(page, { hash: '#jp' });
  await expect(panelTitle(page)).toHaveText('일본');
});
