import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { updateArchive, fetchArchive, readArchive, writeArchive, KEEP_DAYS } from '../pipeline/archive.js';

const snap = (iso) => ({ updated_at: iso, cycle_hours: 12, countries: { JP: { updated_at: iso } } });

test('보관: 오늘 기록이 한국 날짜로 들어가고, 최신 날짜가 앞에 온다', () => {
  const a = updateArchive({ '2026-12-16': snap('2026-12-16T03:00:00Z') }, snap('2026-12-17T03:00:00Z'));
  assert.deepEqual(a.index.days, ['2026-12-17', '2026-12-16']);
});

test('보관: UTC로는 전날이어도 한국 날짜(UTC+9) 기준으로 나눈다', () => {
  const a = updateArchive({}, snap('2026-12-17T15:30:00Z')); // 한국 12월 18일 00:30
  assert.deepEqual(a.index.days, ['2026-12-18']);
});

test('보관: 같은 날 두 번 돌면 뒤 실행이 그날을 덮어쓴다', () => {
  const morning = updateArchive({}, snap('2026-12-17T00:17:00Z'));
  const evening = updateArchive(morning.files, snap('2026-12-17T12:17:00Z'));
  assert.deepEqual(evening.index.days, ['2026-12-17']);
  assert.equal(evening.files['2026-12-17'].updated_at, '2026-12-17T12:17:00Z');
});

test('보관: 7일보다 오래된 날과 이상한 항목은 버린다', () => {
  const past = {};
  for (let d = 1; d <= 9; d++) past[`2026-12-0${d}`] = snap(`2026-12-0${d}T03:00:00Z`);
  past['not-a-day'] = snap('2026-12-01T03:00:00Z');
  past['2026-12-10'] = { nope: true };
  const a = updateArchive(past, snap('2026-12-11T03:00:00Z'));
  assert.equal(a.index.days.length, KEEP_DAYS);
  assert.equal(a.index.days[0], '2026-12-11');
  assert.equal(a.index.days.at(-1), '2026-12-04'); // 12-10은 깨져서 빠지고 11, 9…4가 남는다
  assert.ok(!a.index.days.includes('2026-12-10'));
});

test('보관: 쓰고 다시 읽으면 같고, 남기지 않는 날 파일은 지운다', () => {
  const dir = mkdtempSync(join(tmpdir(), 'days-'));
  writeFileSync(join(dir, '2026-11-01.json'), JSON.stringify(snap('2026-11-01T03:00:00Z')));
  writeFileSync(join(dir, '2026-11-02.json'), '{깨진 파일');
  const read = readArchive(dir);
  assert.deepEqual(Object.keys(read), ['2026-11-01']); // 깨진 파일은 건너뜀
  writeArchive(dir, updateArchive({}, snap('2026-12-17T03:00:00Z')));
  // 깨진 2026-11-02.json도 남기지 않는 날짜라 지운다
  assert.deepEqual(readdirSync(dir).sort(), ['2026-12-17.json', 'index.json']);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'index.json'), 'utf8')), { days: ['2026-12-17'] });
  assert.deepEqual(readArchive(dir)['2026-12-17'], snap('2026-12-17T03:00:00Z'));
});

test('보관: 폴더가 없으면 빈 보관분', () => {
  assert.deepEqual(readArchive(join(tmpdir(), 'no-such-dir-xyz')), {});
});

test('보관: 배포된 사이트에서 목록과 날짜 파일을 받고, 못 받은 날은 뺀다', async () => {
  const files = {
    'index.json': { days: ['2026-12-17', '2026-12-16', '../evil'] },
    '2026-12-17.json': snap('2026-12-17T03:00:00Z'),
  };
  const asked = [];
  const fetch = async (url) => {
    const name = String(url).split('/days/')[1];
    asked.push(name);
    return name in files ? { ok: true, json: async () => files[name] } : { ok: false, status: 404 };
  };
  const days = await fetchArchive('https://x.github.io/repo/data/days/', { fetch });
  assert.deepEqual(Object.keys(days), ['2026-12-17']);
  assert.deepEqual(asked, ['index.json', '2026-12-17.json', '2026-12-16.json']); // 날짜 모양이 아닌 이름은 요청도 안 함
});

test('보관: 첫 배포라 목록이 없거나 네트워크가 안 되면 빈 보관분', async () => {
  assert.deepEqual(await fetchArchive('https://x/data/days/', { fetch: async () => ({ ok: false, status: 404 }) }), {});
  assert.deepEqual(await fetchArchive('https://x/data/days/', { fetch: async () => { throw new Error('down'); } }), {});
});
