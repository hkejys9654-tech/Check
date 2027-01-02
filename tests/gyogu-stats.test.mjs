import test from 'node:test';
import assert from 'node:assert/strict';
import { gyoguChartHtml, gyoguSeries, lastMonths, legendHtml, periodBands } from '../js/gyogu-stats.js';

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

test('발표 PPT에서 온 달은 회색으로 구분한다', () => {
  const recordOf = (d, m) => (m === '2026-07' ? { totals: { sunday: 20 }, ppt: true } : { totals: { sunday: 30 } });
  const [sunday] = gyoguSeries({ districts: ['41구역'], months: ['2026-07', '2026-08'], recordOf });
  assert.deepEqual(sunday.points.map((p) => p.ppt), [true, false]);
  assert.match(gyoguChartHtml(sunday), /class="bar ppt"/);
  assert.match(legendHtml(sunday.points), /발표 PPT 숫자/);
  assert.equal(legendHtml(sunday.points.slice(1)), '');
});

test('막대 밑 기간 띠: 어플 비운영/운영', () => {
  const pt = (ppt, value = 10) => ({ value, ppt, missing: [] });
  const bands = periodBands([...Array(7).fill(pt(true)), ...Array(5).fill(pt(false))]);
  assert.deepEqual(bands.map((b) => [b.start, b.size, b.text]), [[0, 7, '어플 비운영 기간'], [7, 5, '어플 운영 기간']]);
  assert.equal(periodBands(Array(12).fill(pt(false))).length, 0);
  assert.equal(periodBands([pt(true), pt(false), pt(false), pt(false, null)])[1].size, 2);
});
