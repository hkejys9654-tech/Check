import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMonthlyReport, defaultReportMonth, formatByCat, reportOf } from '../js/monthly-report.js';

const stats = {
  sunday: 12, wednesday: 8, gathering: 6, total: 25, evangelism: 2, visits: 3,
  sundayByCat: { 은장회: 2, 봉사회: 5, 어머니회: 4, 청년회: 1 },
  wednesdayByCat: { 은장회: 1, 봉사회: 3, 어머니회: 3, 청년회: 1 },
  gatheringByCat: { 은장회: 1, 봉사회: 2, 어머니회: 2, 청년회: 1 },
};

test('1~10일은 지난달, 그 뒤는 이번 달을 기본 보고 월로 쓴다', () => {
  assert.equal(defaultReportMonth(new Date(2026, 11, 3)), '2026-11');
  assert.equal(defaultReportMonth(new Date(2026, 0, 10)), '2025-12');
  assert.equal(defaultReportMonth(new Date(2026, 10, 28)), '2026-11');
});

test('보고에는 직접 고친 전도·심방 숫자를 저장한다', () => {
  const now = new Date('2026-11-28T12:00:00Z');
  const report = buildMonthlyReport({ district: '11구역', month: '2026-11', author: ' 강지승 ', stats, evangelism: '2', visits: '7', now });
  assert.equal(report.작성자, '강지승');
  assert.equal(report.전도, 2);
  assert.equal(report.심방, 7);
  assert.equal(report.주일말씀, 12);
  assert.deepEqual(report.주일말씀회별, stats.sundayByCat);
  assert.equal(report.제출일시, now.toISOString());
});

test('작성자·월·숫자가 잘못되면 저장하지 않는다', () => {
  const base = { district: '11구역', month: '2026-11', author: '강지승', stats, evangelism: 1, visits: 1 };
  assert.throws(() => buildMonthlyReport({ ...base, author: ' ' }), /작성자/);
  assert.throws(() => buildMonthlyReport({ ...base, month: '2026-13' }), /월/);
  assert.throws(() => buildMonthlyReport({ ...base, visits: '' }), /심방/);
  assert.throws(() => buildMonthlyReport({ ...base, evangelism: -1 }), /전도/);
  assert.throws(() => buildMonthlyReport({ ...base, visits: 1.5 }), /심방/);
});

test('회별 문구와 보고 읽기', () => {
  assert.equal(formatByCat(stats.gatheringByCat), '은장회 1명, 봉사회 2명, 어머니회 2명, 청년회 1명');
  assert.equal(reportOf(null), null);
  assert.equal(reportOf({ 월간보고: { 전도: 1 } }).전도, 1);
});

test('아직 오지 않은 달은 보고할 수 없다', () => {
  const base = { district: '11구역', author: '강지승', stats, evangelism: 1, visits: 1, now: new Date(2026, 11, 28) };
  assert.throws(() => buildMonthlyReport({ ...base, month: '2027-03' }), /오지 않은/);
  assert.equal(buildMonthlyReport({ ...base, month: '2026-12' }).월, '2026-12');
});

test('요약은 세 칸: 평균과 회별 숫자', async () => {
  const { summaryHtml } = await import('../js/monthly-report.js');
  const html = summaryHtml({ total: 29, sunday: 23, sundayByCat: { 은장회: 4, 봉사회: 7, 어머니회: 8, 청년회: 6 }, wednesday: 10, gathering: 0 });
  assert.equal((html.match(/mr-box"/g) || []).length, 3);
  assert.match(html, /총원 29명/);
  assert.match(html, /<strong>23<\/strong><p><span>은장<\/span><b>4<\/b>/);
  assert.doesNotMatch(html, /undefined|NaN/);
});
