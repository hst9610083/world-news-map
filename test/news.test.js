import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildUrl, pickArticles } from '../pipeline/news.js';

test('buildUrl: 일본(JA)이면 sourcecountry:JA가 주소에 들어간다', () => {
  const url = new URL(buildUrl({ code: 'JP', fips: 'JA' }));
  assert.equal(url.origin + url.pathname, 'https://api.gdeltproject.org/api/v2/doc/doc');
  assert.equal(url.searchParams.get('query'), 'sourcecountry:JA'); // ISO JP가 아니라 FIPS JA
  assert.equal(url.searchParams.get('mode'), 'artlist');
  assert.equal(url.searchParams.get('maxrecords'), '75');
  assert.equal(url.searchParams.get('timespan'), '24h');
  assert.equal(url.searchParams.get('format'), 'json');
  assert.equal(url.searchParams.get('sort'), 'hybridrel');
});

test('buildUrl: 정렬을 바꿀 수 있다(The Assignment 비교용)', () => {
  const url = new URL(buildUrl({ fips: 'US' }, { sort: 'datedesc' }));
  assert.equal(url.searchParams.get('sort'), 'datedesc');
});

test('buildUrl: fips가 없거나 이상하면 바로 알려 준다', () => {
  assert.throws(() => buildUrl({ code: 'JP' }), /fips/);
  assert.throws(() => buildUrl({ fips: 'JA OR x' }), /fips/);
});

// GDELT artlist 기사처럼 생긴 가짜 기사
const art = (n, domain = `site${n}.com`, title = `기사 ${n}`) => ({
  url: `https://${domain}/news/${n}`, title, domain, seendate: '20261217T000000Z',
});

test('pickArticles: 한 언론사(domain) 기사는 2건까지만 남는다', () => {
  const list = [art(1, 'a.jp'), art(2, 'a.jp'), art(3, 'a.jp'), art(4, 'www.a.jp'), art(5, 'b.jp')];
  const r = pickArticles(list);
  assert.equal(r.ok, true);
  assert.deepEqual(r.articles.map((a) => a.url), [list[0].url, list[1].url, list[4].url]);
});

test('pickArticles: 제목이 같은 기사는 하나만 남는다', () => {
  const list = [art(1, 'a.jp', '엔화 급락'), art(2, 'b.jp', '  엔화   급락 '), art(3, 'c.jp'), art(4, 'd.jp')];
  const r = pickArticles(list);
  assert.deepEqual(r.articles.map((a) => a.url), [list[0].url, list[2].url, list[3].url]);
});

test('pickArticles: 최대 15건, 원래 순서 유지', () => {
  const list = Array.from({ length: 40 }, (_, i) => art(i));
  const r = pickArticles(list);
  assert.equal(r.articles.length, 15);
  assert.deepEqual(r.articles, list.slice(0, 15));
});

test('pickArticles: 남은 기사가 3건 미만이면 실패로 알린다', () => {
  const r = pickArticles([art(1, 'a.jp'), art(2, 'a.jp'), art(3, 'a.jp')]);
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'too-few-articles');
  assert.equal(r.articles.length, 2);
  assert.equal(pickArticles(undefined).ok, false); // GDELT가 articles 없이 {} 를 줄 때
});

test('pickArticles: 제목이 없거나 http(s)가 아닌 링크는 버린다', () => {
  const list = [{ ...art(1), title: '' }, { ...art(2), url: 'javascript:alert(1)' }, art(3), art(4), art(5)];
  const r = pickArticles(list);
  assert.deepEqual(r.articles.map((a) => a.url), [list[2].url, list[3].url, list[4].url]);
});
