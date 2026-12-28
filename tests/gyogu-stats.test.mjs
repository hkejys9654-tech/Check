import test from 'node:test';
import assert from 'node:assert/strict';
import { gyoguChartHtml, gyoguSeries, lastMonths } from '../js/gyogu-stats.js';

test('고른 달까지 최근 12개월', () => {
  const keys = lastMonths('2027-01');
  assert.equal(keys.length, 12);
  assert.equal(keys[0], '2026-02');
  assert.equal(keys[11], '2027-01');
});

test('빠진 구역이 있는 달은 표시하고 평균에서 뺀다', () => {
  const data = { '11구역|2026-10': 20, '12구역|2026-10': 30, '11구역|2026-11': 10, '11구역|2026-12': 21, '12구역|2026-12': 31 };
  const recordOf = (d, m) => (data[`${d}|${m}`] ? { totals: { sunday: data[`${d}|${m}`] } } : null);
  const [sunday, wednesday] = gyoguSeries({ districts: ['11구역', '12구역'], months: ['2026-09', '2026-10', '2026-11', '2026-12'], recordOf });
  assert.deepEqual(sunday.points.map((p) => p.value), [50, 10, 52]);
  assert.deepEqual(sunday.points[1].missing, ['12구역']);
  assert.equal(sunday.average, 51);
  assert.equal(wednesday.average, null);
  assert.match(gyoguChartHtml(sunday), /평균 51명/);
  assert.equal((gyoguChartHtml(sunday).match(/bar part/g) || []).length, 1);
  assert.doesNotMatch(gyoguChartHtml(wednesday), /class="bar/);
});
