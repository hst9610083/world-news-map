import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadCountries, checkCountries } from '../pipeline/countries.js';

test('countries.json이 약속을 지킨다', () => {
  assert.deepEqual(checkCountries(loadCountries()), []);
});

test('잘못된 목록은 잡아낸다', () => {
  const bad = [
    { code: 'JA', fips: 'JA', mapId: '392', name: '일본', label: [138, 36.5], priority: 1 },
    { code: 'JA', fips: 'J', mapId: '392', name: '', label: [200, 0], priority: 1.5 },
  ];
  const problems = checkCountries(bad);
  assert.ok(problems.some((p) => p.includes('code JA가 겹쳐요')));
  assert.ok(problems.some((p) => p.includes('fips는')));
  assert.ok(problems.some((p) => p.includes('label은')));
  assert.ok(problems.some((p) => p.includes('priority는 정수')));
  assert.deepEqual(checkCountries([]), ['나라 목록이 비었어요']);
});
