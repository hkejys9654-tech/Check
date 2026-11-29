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
