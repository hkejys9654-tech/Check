import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeList, visitKey } from '../js/merge-utils.js';

const v = (이름, 날짜 = '2026-11-01') => ({ 이름, 날짜 });
test('다른 사람이 넣은 이름은 지워지지 않는다', () => {
  const base = [v('가')];
  const mine = [v('가'), v('나')];          // 내가 '나' 추가
  const server = [v('가'), v('다')];        // 그사이 다른 사람이 '다' 추가
  assert.deepEqual(mergeList(base, mine, server, visitKey).map((x) => x.이름), ['가', '다', '나']);
});
test('내가 지운 이름은 빠지고, 고친 이름은 바뀐다', () => {
  const base = [v('가'), v('나')];
  const mine = [v('나라')];                  // '가' 삭제, '나'→'나라'
  const server = [v('가'), v('나'), v('다')];
  assert.deepEqual(mergeList(base, mine, server, visitKey).map((x) => x.이름), ['다', '나라']);
});

test('상황 글을 고치면 내 것으로, 안 고치면 서버 것으로', async () => {
  const { mergeList: m, evangelismKey: k } = await import('../js/merge-utils.js');
  const base = [{ 이름: '가', 인도자: 'a' }, { 이름: '나', 인도자: 'b', 상황: '옛글' }];
  const mine = [{ 이름: '가', 인도자: 'a', 상황: '새글' }, { 이름: '나', 인도자: 'b', 상황: '옛글' }];
  const server = [{ 이름: '가', 인도자: 'a' }, { 이름: '나', 인도자: 'b', 상황: '남이 고침' }];
  const out = m(base, mine, server, k);
  assert.equal(out[0].상황, '새글');
  assert.equal(out[1].상황, '남이 고침');
});
