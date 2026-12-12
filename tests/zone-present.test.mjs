import test from 'node:test';
import assert from 'node:assert/strict';
import { buildZonePresent, livePresent, pickPresentMonth, prefillZonePresent, secondSaturday, planLines } from '../js/zone-present.js';
import { buildHistory, recordFromReport, reportWithLiveCounts, tableMonthKeys } from '../js/zone-ppt.js';

test('둘째 토요일', () => {
  assert.equal(secondSaturday('2026-12'), '2026-12-12');
  assert.equal(secondSaturday('2026-08'), '2026-08-08');
});

test('발표 달은 이번 달', () => {
  assert.equal(pickPresentMonth(new Date(2026, 11, 7)), '2026-12');
  assert.equal(pickPresentMonth(new Date(2026, 11, 28)), '2026-12');
  assert.equal(pickPresentMonth(new Date(2027, 0, 2)), '2027-01');
});

test('제출 내용 만들기', () => {
  const x = buildZonePresent({
    district: '25구역',
    presentMonth: '2026-12',
    author: '강지승',
    values: { meet: ' 교회당 ', small: '', ev: '홍길동', vi: '', etc: '', pmeet: '교회당', psmall: '', plan: '- 심방\n\n전도 ' },
  });
  assert.equal(x.활동월, '2026-12');
  assert.equal(x.구역모임장소, '교회당');
  assert.deepEqual(x.계획, ['심방', '전도']);
  assert.throws(() => buildZonePresent({ district: '25구역', presentMonth: '2026-12', values: { meet: '', pmeet: 'a', plan: '' } }), /12월 구역모임/);
  assert.throws(() => buildZonePresent({ district: '25구역', presentMonth: '2026-12', values: { meet: 'a', pmeet: 'a', plan: '1\n2\n3\n4' } }), /3줄/);
  assert.deepEqual(planLines('· 가\n• 나'), ['가', '나']);
});

test('처음 열면 지난 계획 장소를 채움', () => {
  const v = prefillZonePresent({ saved: null, previous: { 계획구역모임장소: '교회당', 계획조모임장소: '김레아s 가정' }, activity: null });
  assert.equal(v.meet, '교회당');
  assert.equal(v.small, '김레아s 가정');
});

test('전도·심방은 늘 최신 명단을 씀 (명단 없으면 예전 글)', () => {
  const saved = { 구역모임장소: '교회당', 전도: '예전글', 심방: '김대환B' };
  const live = livePresent(saved, { 전도: [{ 이름: '가' }, { 이름: '나' }, { 이름: '가' }], 심방: [] });
  assert.equal(live.전도, '가, 나');
  assert.equal(live.심방, '김대환B');
  assert.equal(livePresent(null, {}), null);
  const r = reportWithLiveCounts({ 주일말씀: 20, 전도: 1, 심방: 4 }, { 전도: [{}, {}, {}], 심방: [] });
  assert.equal(r.전도, 3);
  assert.equal(r.심방, 4);
});

test('통계표 달 순서', () => {
  const keys = tableMonthKeys('2026-11');
  assert.equal(keys[0], '2025-12');
  assert.equal(keys[11], '2026-11');
  assert.equal(tableMonthKeys('2026-12')[0], '2026-12');
});

test('통계 우선순위: 월간보고 → 이전 자료 → 계산', () => {
  const report = { 주일말씀: 20, 수요말씀: 10, 구역모임: 12, 주일말씀회별: { 은장회: 5, 봉사회: 5, 어머니회: 7, 청년회: 3 }, 전도: 2, 심방: 1 };
  const h = buildHistory({
    statsMonth: '2026-11',
    reportOf: (k) => (k === '2026-11' ? report : null),
    baseline: { months: { '2026-01': { sunday: [1, 2, 3, 4] } } },
    computed: (k) => (k === '2026-10' ? { sunday: [9, 9, 9, 9] } : null),
  });
  assert.deepEqual(h['2026-11'], recordFromReport(report));
  assert.deepEqual(h['2026-11'].sunday, [5, 5, 7, 3]);
  assert.deepEqual(h['2026-01'].sunday, [1, 2, 3, 4]);
  assert.deepEqual(h['2026-10'].sunday, [9, 9, 9, 9]);
  assert.equal(h['2026-09'], undefined);
});
