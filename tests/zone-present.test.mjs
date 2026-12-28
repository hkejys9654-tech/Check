import test from 'node:test';
import assert from 'node:assert/strict';
import { buildZoneDraft, buildZonePresent, evangelismText, livePresent, needsResubmit, pickPresentMonth, resolvePresentMonth, prefillZonePresent, secondSaturday, planLines, visitText } from '../js/zone-present.js';
import { activityLines, buildHistory, fitActivity, recordFromReport, reportWithLiveCounts, tableMonthKeys } from '../js/zone-ppt.js';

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
  const many = buildZonePresent({ district: '25구역', presentMonth: '2026-12', values: { meet: 'a', pmeet: 'a', plan: '1\n2\n3\n4', news: ' 결혼 \n\n 입원 ' } });
  assert.equal(many.계획.length, 4);
  assert.equal(many.근황, '결혼\n입원');
  const draft = buildZoneDraft({ district: '25구역', presentMonth: '2026-12', values: { meet: '', pmeet: '' } });
  assert.ok(draft.저장일시);
  assert.equal(draft.제출일시, undefined);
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
  assert.equal(evangelismText([{ 이름: '홍길동', 인도자: '김철수D' }, { 이름: '박영수', 인도자: '' }]), '홍길동(김철수D), 박영수');
  assert.equal(visitText([{ 이름: '이민호B', 날짜: '2026-12-17' }, { 이름: '정수진S', 날짜: '2026-12-17' }, { 이름: '가', 날짜: '2026-12-03' }]), '이민호B, 정수진S(12/17), 가(12/3)');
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

test('임시저장이 더 최근이면 임시저장 내용으로 염', () => {
  const saved = { 구역모임장소: '제출본', 계획구역모임장소: 'x', 제출일시: '2026-12-01T00:00:00Z' };
  const draft = { 구역모임장소: '임시본', 계획: ['가'], 저장일시: '2026-12-02T00:00:00Z' };
  assert.equal(prefillZonePresent({ saved, draft }).meet, '임시본');
  assert.equal(prefillZonePresent({ saved, draft: { ...draft, 저장일시: '2026-11-30T00:00:00Z' } }).meet, '제출본');
  assert.equal(prefillZonePresent({ saved: null, draft }).plan, '가');
});

test('PPT 활동 글: 길면 빈 줄 빼고 글씨 줄임', () => {
  const p = { 구역모임장소: '교회당', 전도: '홍길동(김철수D)', 전도메모: '대집회 참석', 근황: '결혼\n입원', 계획: ['신년 모임'] };
  const lines = activityLines(p, '2026-12');
  assert.equal(lines[0].text, '■ 12월 활동사항');
  assert.ok(lines.some((x) => x.text === '2. 전도 : 홍길동(김철수D)'));
  assert.ok(lines.some((x) => x.kind === 'sub' && x.text.includes('대집회 참석')));
  assert.ok(lines.some((x) => x.text === '■ 1월 계획사항'));
  assert.ok(lines.some((x) => x.text === '4. 기타 계획 : 신년 모임'));
  assert.equal(fitActivity(lines).size, 18);
  const long = { ...p, 근황: Array.from({ length: 14 }, (_, i) => `성도 근황 ${i}번째 줄 내용이 조금 길게 들어갑니다`).join('\n') };
  const fit = fitActivity(activityLines(long, '2026-12'));
  assert.ok(fit.size < 18);
  assert.ok(!fit.lines.some((x) => x.soft));
});

test('상황 적은 사람이 있으면 PPT에 한 사람씩', () => {
  const p = livePresent({ 구역모임장소: '교회당' }, {
    전도: [{ 이름: '홍길동', 인도자: '김철수D', 상황: '대집회 참석' }, { 이름: '박영수', 인도자: '' }],
    심방: [{ 이름: '이민호B', 날짜: '2026-12-17' }],
  });
  const lines = activityLines(p, '2026-12').map((x) => x.text.trim());
  assert.ok(lines.includes('2. 전도 :'));
  assert.ok(lines.includes('- 홍길동(김철수D) : 대집회 참석'));
  assert.ok(lines.includes('- 박영수'));
  assert.ok(lines.includes('3. 심방 : 이민호B(12/17)'));
});

test('사람이 많으면 이어 쓰고, 그래도 넘치면 장을 더 만듦', async () => {
  const { layoutActivity } = await import('../js/zone-ppt.js');
  const people = (n, key, val) => Array.from({ length: n }, (_, i) => ({ 이름: `사람${i}`, [key]: val, 상황: `${i}번 대집회 참석, 말씀 듣고 다음 주 다시 오기로 함` }));
  const base = { 구역모임장소: '교회당', 계획구역모임장소: '교회당', 계획: ['신년 모임'] };
  const ten = layoutActivity({ ...base, 전도목록: people(10, '인도자', '김철수D') }, '2026-12');
  assert.equal(ten.length, 1);
  assert.ok(ten[0].size >= 14);
  const many = layoutActivity({ ...base, 전도목록: people(25, '인도자', '김철수D'), 심방목록: people(25, '날짜', '2026-12-17') }, '2026-12');
  assert.ok(many.length >= 2);
  assert.ok(many.every((pg) => pg.size >= 14));
  assert.ok(many.some((pg) => pg.lines[0].text.includes('(계속)')));
  assert.equal(many.at(-1).lines[0].text, '■ 1월 계획사항');
});

test('낸 뒤 임시저장만 하면 다시 제출 필요', () => {
  const saved = { 제출일시: '2026-12-10T00:00:00Z' };
  assert.equal(needsResubmit(saved, { 저장일시: '2026-12-11T00:00:00Z' }), true);
  assert.equal(needsResubmit(saved, { 저장일시: '2026-12-09T00:00:00Z' }), false);
  assert.equal(needsResubmit(saved, null), false);
  assert.equal(needsResubmit(null, { 저장일시: '2026-12-11T00:00:00Z' }), false);
});

test('1~10일에는 임시저장만 한 지난달 글을 이어서 엶', async () => {
  const draft = { 구역발표임시: { 저장일시: '2026-12-28T00:00:00Z' } };
  const sent = { 구역발표: { 제출일시: '2026-12-29T00:00:00Z' }, 구역발표임시: null };
  const again = { 구역발표: { 제출일시: '2026-12-20T00:00:00Z' }, ...draft };
  const on = (day, activity) => resolvePresentMonth(async (m) => (m === '2026-12' ? activity : null), new Date(2027, 0, day));
  assert.equal(await on(1, draft), '2026-12');
  assert.equal(await on(10, draft), '2026-12');
  assert.equal(await on(11, draft), '2027-01');
  assert.equal(await on(1, sent), '2027-01');
  assert.equal(await on(1, again), '2026-12');
  assert.equal(await on(1, null), '2027-01');
});
