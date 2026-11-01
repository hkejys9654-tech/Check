import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import { calculateMonthlyFormStats, matchGoogleFormItems, buildPrefilledGoogleFormUrl, normalizeGoogleFormUrl, extractGoogleFormUrl } from '../js/google-form-utils.js';
import { initGoogleFormExport } from '../js/google-form-export.js';
import { localMonthKey, shiftMonthKey } from '../js/date-utils.js';
import { CAT_NAMES } from '../js/config.js';

const district = '11구역';
const month = '2026-10';
const viewUrl = 'https://docs.google.com/forms/d/e/test-form/viewform';
const proxyUrl = 'https://script.google.com/macros/s/test-deployment/exec';
const announcement = `안녕하세요?
한주간 대집회로 수고가 많으십니다.

이번주 전체 임원 모임을 앞두고 10월 구역 통계를 정리합니다.
구역장님께서는 하단의 링크에 10월 통계 입력 부탁드립니다.

https://forms.gle/Gp1FqAscK9ZSLkbGA

-오늘 부탁드립니다 ^^-`;
const values = {
  gathering: 4, sunday: 3, wednesday: 3, total: 28, evangelism: 0, visits: 2, author: '테스트 & 이름', district,
  sundayByCat: { 은장회: 2, 봉사회: 1, 어머니회: 0, 청년회: 1 },
  wednesdayByCat: { 은장회: 1, 봉사회: 0, 어머니회: 2, 청년회: 0 },
  gatheringByCat: { 은장회: 0, 봉사회: 2, 어머니회: 1, 청년회: 1 },
};
const titles = ['구역모임 평균', '주일 평균', '수요 평균', '총원', '전도', '심방', '작성자 이름', '몇 구역인가요?'];
const form = { ok: true, viewUrl, items: titles.map((title, index) => ({ title, entry: String(index + 100) })) };
const submission = (date, type, count, total = 20) => ({ 구역: district, 날짜: date, 모임: type, 출석데이터: { 은장회: { 인원: count, 전체: Array(total).fill('명단') } } });

test('월·구역을 분리하고 각 모임의 평균을 합산 후 한 번 올림한다', () => {
  const actual = calculateMonthlyFormStats({ district, month, submissions: [
    submission('2026-10-02', '구역모임', 3), submission('2026-10-09', '구역모임', 4),
    submission('2026-10-04', '주일말씀', 2), submission('2026-10-11', '주일말씀', 3),
    submission('2026-10-07', '수요말씀', 3), submission('2026-09-30', '수요말씀', 90),
    { ...submission('2026-10-14', '수요말씀', 99), 구역: '12구역' },
  ], monthlyActivity: { 관리자확정총원: 28, 구역장입력총원: 30, 전도: [], 심방: [{}, {}] } });
  assert.deepEqual(actual, {
    gathering: 4, sunday: 3, wednesday: 3, total: 28, evangelism: 0, visits: 2,
    sundayByCat: { 은장회: 3, 봉사회: 0, 어머니회: 0, 청년회: 0 },
    wednesdayByCat: { 은장회: 3, 봉사회: 0, 어머니회: 0, 청년회: 0 },
    gatheringByCat: { 은장회: 4, 봉사회: 0, 어머니회: 0, 청년회: 0 },
  });
});

test('빈 값은 0이고 총원 0도 유효한 확정값으로 유지한다', () => {
  assert.deepEqual(calculateMonthlyFormStats({ district, month }), {
    gathering: 0, sunday: 0, wednesday: 0, total: 0, evangelism: 0, visits: 0,
    sundayByCat: { 은장회: 0, 봉사회: 0, 어머니회: 0, 청년회: 0 },
    wednesdayByCat: { 은장회: 0, 봉사회: 0, 어머니회: 0, 청년회: 0 },
    gatheringByCat: { 은장회: 0, 봉사회: 0, 어머니회: 0, 청년회: 0 },
  });
  assert.equal(calculateMonthlyFormStats({ district, month, monthlyActivity: { 관리자확정총원: 0, 구역장입력총원: 20 } }).total, 0);
});

test('총원은 구역장 값 다음으로 대상 월의 마지막 출석 명단을 사용한다', () => {
  const submissions = [submission('2026-10-04', '주일말씀', 2, 10), submission('2026-10-11', '주일말씀', 3, 21)];
  assert.equal(calculateMonthlyFormStats({ district, month, submissions }).total, 21);
  assert.equal(calculateMonthlyFormStats({ district, month, submissions, monthlyActivity: { 관리자확정총원: '', 구역장입력총원: 30 } }).total, 30);
});

test('관리자가 고친 서버 인원과 저장 대기 중인 최신 로컬 저장·삭제를 반영한다', () => {
  const actual = calculateMonthlyFormStats({ district, month,
    submissions: [submission('2026-10-04', '주일말씀', 10), submission('2026-10-11', '주일말씀', 20), submission('2026-10-18', '주일말씀', 5)],
    localRecords: { '2026-10-04': { 주일말씀: ['old-local'] } },
    pendingWrites: {
      one: { op: 'save', district, date: '2026-10-11', type: '주일말씀', record: ['a', 'b', 'b'] },
      two: { op: 'delete', district, date: '2026-10-18', type: '주일말씀' },
    },
  });
  assert.equal(actual.sunday, 6); // (서버 10 + 최신 기기 2) / 2
});

test('회별 평균을 각각 올림하고 모임별 회차 수를 정확히 분리한다', () => {
  const categorySubmission = (date, type, counts) => ({
    구역: district, 날짜: date, 모임: type,
    출석데이터: Object.fromEntries(CAT_NAMES.map((category, index) => [category, { 인원: counts[index] }])),
  });
  const actual = calculateMonthlyFormStats({ district, month, submissions: [
    categorySubmission('2026-10-04', '주일말씀', [3, 1, 0, 0]),
    categorySubmission('2026-10-11', '주일말씀', [3, 2, 0, 0]),
    categorySubmission('2026-10-18', '주일말씀', [4, 2, 0, 0]),
    categorySubmission('2026-10-07', '수요말씀', [2, 0, 1, 2]),
    categorySubmission('2026-10-02', '구역모임', [0, 1, 2, 0]),
    categorySubmission('2026-10-09', '구역모임', [0, 0, 1, 0]),
  ] });
  assert.deepEqual(actual.sundayByCat, { 은장회: 4, 봉사회: 2, 어머니회: 0, 청년회: 0 });
  assert.deepEqual(actual.wednesdayByCat, { 은장회: 2, 봉사회: 0, 어머니회: 1, 청년회: 2 });
  assert.deepEqual(actual.gatheringByCat, { 은장회: 0, 봉사회: 1, 어머니회: 2, 청년회: 0 });
  assert.deepEqual(Object.keys(actual.sundayByCat), CAT_NAMES);
  assert.equal(actual.sunday, 5); // 회별 올림 합계 6에 맞춰 전체 평균을 보정하지 않습니다.
});

test('회별 서버 인원 0을 우선하고 숫자가 없으면 출석 ID·이름의 고유 개수를 사용한다', () => {
  const actual = calculateMonthlyFormStats({ district, month, submissions: [{
    구역: district, 날짜: '2026-10-04', 모임: '주일말씀', 출석데이터: {
      은장회: { 인원: 0, 출석ID: ['a', 'b'] },
      봉사회: { 출석ID: ['c', 'c', 'd'], 출석: ['이름'] },
      어머니회: { 인원: '', 출석: ['동일 이름', '동일 이름', '다른 이름'] },
    },
  }] });
  assert.deepEqual(actual.sundayByCat, { 은장회: 0, 봉사회: 2, 어머니회: 2, 청년회: 0 });
  assert.equal(actual.sunday, 4);
});

test('기기 기록은 명단 ID의 소속 회로 분류하고 중복 ID는 한 번만 센다', () => {
  const roster = [
    { id: 'e', cat: '은장회', active: false },
    { id: 'b', cat: '봉사회' },
    { id: 'm', cat: '어머니회' },
    { id: 'y', cat: '청년회' },
  ];
  const actual = calculateMonthlyFormStats({ district, month, roster,
    localRecords: { '2026-10-04': { 주일말씀: ['e', 'b', 'b', 'm', 'y', 'unknown'] } },
  });
  assert.deepEqual(actual.sundayByCat, { 은장회: 1, 봉사회: 1, 어머니회: 1, 청년회: 1 });
  assert.equal(actual.sunday, 5); // 소속 회를 모르는 ID도 기존 전체 집계에서는 유지합니다.
});

test('회별 집계도 기기 → 서버 → 전송 대기 순서로 대체하며 삭제 회차를 분모에서 뺀다', () => {
  const actual = calculateMonthlyFormStats({ district, month,
    roster: [{ id: 'e', cat: '은장회' }, { id: 'y', cat: '청년회' }],
    localRecords: { '2026-10-04': { 주일말씀: ['e', 'e'] }, '2026-10-11': { 주일말씀: ['e'] } },
    submissions: [
      { 구역: district, 날짜: '2026-10-04', 모임: '주일말씀', 출석데이터: { 은장회: { 인원: 1 }, 봉사회: { 인원: 2 } } },
      submission('2026-10-11', '주일말씀', 90), submission('2026-10-18', '주일말씀', 90),
    ],
    pendingWrites: {
      save: { op: 'save', district, date: '2026-10-11', type: '주일말씀', record: ['y', 'y'] },
      remove: { op: 'delete', district, date: '2026-10-18', type: '주일말씀' },
      otherDistrict: { op: 'save', district: '12구역', date: '2026-10-04', type: '주일말씀', record: ['y'] },
      otherMonth: { op: 'save', district, date: '2026-09-27', type: '주일말씀', record: ['y'] },
    },
  });
  assert.equal(actual.sunday, 2);
  assert.deepEqual(actual.sundayByCat, { 은장회: 1, 봉사회: 1, 어머니회: 0, 청년회: 1 });
});

test('특정 회가 없는 회차도 분모에 포함하고 명단 미제공 시 잘못된 회로 분류하지 않는다', () => {
  const actual = calculateMonthlyFormStats({ district, month, submissions: [
    { ...submission('2026-10-04', '주일말씀', 3), 출석데이터: { 봉사회: { 인원: 3 } } },
    submission('2026-10-11', '주일말씀', 0),
  ] });
  assert.equal(actual.sundayByCat.봉사회, 2); // (3 + 0) / 2를 올림합니다.
  const local = calculateMonthlyFormStats({ district, month, localRecords: { '2026-10-04': { 주일말씀: ['e'] } } });
  assert.deepEqual(local.sundayByCat, { 은장회: 0, 봉사회: 0, 어머니회: 0, 청년회: 0 });
});

test('구역모임·이름 키워드가 구역보다 우선하고 문항 순서가 달라도 제목으로 매칭한다', () => {
  const matches = matchGoogleFormItems([form.items[7], form.items[6], form.items[0], form.items[3]], values);
  assert.deepEqual(matches.map((item) => item.value), [district, values.author, '4', '28']);
  assert.ok(matches.every((item) => !item.fallback));
});

test('알 수 없는 제목은 1~8번 순서로 매칭하고 추가 문항은 직접 입력하게 남긴다', () => {
  const matches = matchGoogleFormItems(Array.from({ length: 9 }, (_, index) => ({ title: `질문 ${index + 1}`, entry: index })), values);
  assert.deepEqual(matches.slice(0, 8).map((item) => item.value), ['4', '3', '3', '28', '0', '2', values.author, district]);
  assert.ok(matches[0].fallback);
  assert.ok(matches[8].skipped);
});

test('실제 폼 11개 문항에서 회별 구분 내역 3문항도 각각 자동 입력한다', () => {
  const titles = [
    '몇 구역의 내용인가요? (예시: 11구역)',
    '작성자의 이름을 알려주세요',
    '현재 구역의 총원은 몇명인가요?',
    '이번달 구역의 "주일말씀" 평균 참석 숫자는 몇명인가요?',
    '주일말씀 참석 숫자를 회별로 구분해서 작성해주세요\n(예 : 은장회 0 명, 봉사회 0명, 어머니회 0명, 청년회 0명)',
    '이번달 구역의 "수요말씀" 평균 참석 숫자는 몇명인가요?',
    '수요말씀의 참석 숫자를 회별 구분해 작성해주세요\n(예 : 은장회 0 명, 봉사회 0명, 어머니회 0명, 청년회 0명)',
    '이번달 구역모임의 참석 숫자는 몇명인가요?',
    '구역모임의 참석 숫자를 회별 구분해 작성해주세요\n(예 : 은장회 0 명, 봉사회 0명, 어머니회 0명, 청년회 0명)',
    '이번달 전도된 숫자는 몇명입니까? (없으면 0)',
    '이번달 심방횟수를 알려주세요 (없으면 0)',
  ];
  const matches = matchGoogleFormItems(titles.map((title, index) => ({ title, entry: index })), values);
  assert.deepEqual(matches.map((item) => item.key),
    ['district', 'author', 'total', 'sunday', 'sundayByCat', 'wednesday', 'wednesdayByCat', 'gathering', 'gatheringByCat', 'evangelism', 'visits']);
  assert.equal(matches.filter((item) => item.skipped).length, 0);
  const url = new URL(buildPrefilledGoogleFormUrl(viewUrl, matches));
  assert.equal(url.searchParams.get('entry.4'), '은장회 2명, 봉사회 1명, 어머니회 0명, 청년회 1명');
  assert.equal(url.searchParams.get('entry.6'), '은장회 1명, 봉사회 0명, 어머니회 2명, 청년회 0명');
  assert.equal(url.searchParams.get('entry.8'), '은장회 0명, 봉사회 2명, 어머니회 1명, 청년회 1명');
  assert.equal(url.searchParams.get('entry.3'), '3'); // 일반 평균 문항은 숫자만 유지합니다.
});

test('회별 문항은 3.3 → 4명으로 올림하고 누락 회도 0명으로 모두 적는다', () => {
  const matches = matchGoogleFormItems([{ title: '주일말씀의 참석 숫자를 회별로 구분해주세요', entry: '33' }], {
    sunday: 99, sundayByCat: { 은장회: 3.3, 봉사회: 2.1, 어머니회: 3.0 },
  });
  assert.equal(matches[0].value, '은장회 4명, 봉사회 3명, 어머니회 3명, 청년회 0명');
  assert.equal(matches[0].skipped, false);
  const empty = matchGoogleFormItems([{ title: '구역 모임의 참석 숫자를 회별로 구분해주세요', entry: '34' }], {});
  assert.equal(empty[0].value, '은장회 0명, 봉사회 0명, 어머니회 0명, 청년회 0명');
});

test('한글·공백·특수문자를 인코딩하고 제출 경로를 viewform으로 바꾼다', () => {
  const url = buildPrefilledGoogleFormUrl(viewUrl.replace('viewform', 'formResponse') + '?entry.100=old', matchGoogleFormItems(form.items, values));
  const parsed = new URL(url);
  assert.equal(parsed.pathname.endsWith('/viewform'), true);
  assert.equal(parsed.searchParams.get('usp'), 'pp_url');
  assert.equal(parsed.searchParams.get('entry.106'), values.author);
  assert.equal(parsed.searchParams.get('entry.100'), '4');
  assert.ok(!url.includes('명'));
});

test('구글 설문 이외 목적지와 중복 entry, 잘못된 월을 거부한다', () => {
  assert.throws(() => normalizeGoogleFormUrl('https://docs.google.com.evil.example/forms/d/e/id/viewform'));
  assert.throws(() => normalizeGoogleFormUrl('javascript:alert(1)'));
  assert.throws(() => matchGoogleFormItems([{ entry: '1' }, { entry: '1' }], values));
  assert.throws(() => calculateMonthlyFormStats({ district, month: '2026-13' }));
});

test('사용자가 보내준 안내문 전체에서 설문 주소만 추출한다', () => {
  assert.equal(extractGoogleFormUrl(announcement), 'https://forms.gle/Gp1FqAscK9ZSLkbGA');
});

test('괄호·마크다운·끝 문장부호가 섞인 단축/전체 설문 주소도 읽는다', () => {
  assert.equal(extractGoogleFormUrl('작성해주세요 (https://forms.gle/test-form). 감사합니다.'), 'https://forms.gle/test-form');
  assert.equal(extractGoogleFormUrl(`설문: [여기](${viewUrl}?usp=sf_link)`), `${viewUrl}?usp=sf_link`);
  assert.equal(extractGoogleFormUrl('입력: 「https://forms.gle/test-form」。'), 'https://forms.gle/test-form');
  assert.equal(extractGoogleFormUrl('https://forms.gle/test-\u200Bform\n-오늘 부탁드립니다-'), 'https://forms.gle/test-form');
});

test('다른 사이트 주소를 건너뛰고 첫 번째 유효한 구글 설문을 고른다', () => {
  const text = 'https://example.com/notice https://forms.gle.evil.example/test https://forms.gle/first https://forms.gle/second';
  assert.equal(extractGoogleFormUrl(text), 'https://forms.gle/first');
  assert.throws(() => extractGoogleFormUrl('https://evil.example/?next=https://forms.gle/test-form'));
  assert.throws(() => extractGoogleFormUrl('http://forms.gle/test-form'));
  assert.throws(() => extractGoogleFormUrl('주소는 다음에 보내겠습니다.'));
});

class Element {
  value = ''; disabled = false; textContent = ''; events = {}; attributes = {};
  children = []; hidden = false;
  classList = { toggle() {} };
  addEventListener(type, callback) { this.events[type] = callback; }
  setAttribute(name, value) { this.attributes[name] = value; }
  append(...children) { this.children.push(...children); }
  replaceChildren(...children) { this.children = [...children]; }
  focus() { this.focused = true; }
  async trigger(type) { await this.events[type]?.(); }
}

function elementText(element) {
  return [element.textContent, ...element.children.map(elementText)].filter(Boolean).join('\n');
}

function createUi(options = {}) {
  const ids = ['google-form-export', 'google-form-link', 'google-form-author', 'google-form-month', 'btn-google-form-export', 'google-form-status', 'google-form-preview', 'google-form-preview-title', 'google-form-preview-items', 'district-select'];
  const elements = Object.fromEntries(ids.map((id) => [id, new Element()]));
  const calls = [];
  const saved = new Map(options.saved || []);
  const storage = { getItem: (key) => saved.get(key) || null, setItem: (key, value) => saved.set(key, value) };
  const host = {
    open() { calls.push(['open']); throw new Error('새 창을 열면 안 됩니다.'); },
    location: { assign(url) { calls.push(['navigate', url]); } },
    fetch: async (url, init) => {
      calls.push(['fetch', url, init]);
      if (options.fetchError) throw new Error('network failure');
      return { ok: options.httpOk !== false, json: async () => options.form || form };
    },
    confirm() { calls.push(['confirm']); throw new Error('별도 확인창을 열면 안 됩니다.'); },
    setTimeout, clearTimeout,
  };
  initGoogleFormExport({ root: { getElementById: (id) => elements[id], createElement: () => new Element() }, storage, host,
    proxyUrl: options.proxyUrl ?? proxyUrl,
    loadReport: async () => {
      calls.push(['report']);
      options.onReport?.();
      if (options.reportGate) await options.reportGate;
      if (options.reportError) throw new Error('report failure');
      return { district, values: options.values || values };
    },
  });
  return { elements, calls, saved, setUp: async () => {
    elements['google-form-link'].value = 'https://forms.gle/test-form';
    elements['google-form-author'].value = '테스트 & 이름';
    await elements['google-form-link'].trigger('input');
  }, send: () => elements['btn-google-form-export'].trigger('click') };
}

test('초기 링크가 없으면 버튼을 비활성화하고 기본 월은 지난달이다', () => {
  const ui = createUi();
  assert.equal(ui.elements['btn-google-form-export'].disabled, true);
  assert.equal(ui.elements['google-form-month'].value, shiftMonthKey(localMonthKey(), -1));
  assert.match(ui.elements['google-form-status'].textContent, /링크를 입력/);
});

test('링크와 이름은 새로 초기화해도 저장된 값을 복원한다', async () => {
  const ui = createUi(); await ui.setUp();
  const restored = createUi({ saved: ui.saved });
  assert.equal(restored.elements['google-form-link'].value, 'https://forms.gle/test-form');
  assert.equal(restored.elements['google-form-author'].value, values.author);
});

test('공지문을 붙이면 주소만 입력·저장·조회하고 선택한 대상 월은 유지한다', async () => {
  const ui = createUi(); await ui.setUp();
  ui.elements['google-form-month'].value = '2026-09';
  await ui.elements['google-form-month'].trigger('change');
  ui.elements['google-form-link'].value = announcement;
  await ui.elements['google-form-link'].trigger('input');
  assert.equal(ui.elements['google-form-link'].value, 'https://forms.gle/Gp1FqAscK9ZSLkbGA');
  assert.equal(ui.elements['google-form-month'].value, '2026-09');
  const restored = createUi({ saved: ui.saved });
  assert.equal(restored.elements['google-form-link'].value, 'https://forms.gle/Gp1FqAscK9ZSLkbGA');
  await ui.send();
  const request = new URL(ui.calls.find((call) => call[0] === 'fetch')[1]);
  assert.equal(request.searchParams.get('url'), 'https://forms.gle/Gp1FqAscK9ZSLkbGA');
  assert.ok(!request.href.includes(encodeURIComponent('안녕하세요')));
  assert.equal(ui.elements['google-form-preview'].hidden, false);
  assert.ok(!ui.calls.some((call) => ['open', 'confirm', 'navigate'].includes(call[0])));
});

test('예전에 저장한 공지문도 복원할 때 설문 주소만 정리한다', () => {
  const ui = createUi({ saved: [['guAttendance_googleForm_v1', JSON.stringify({ link: announcement, author: '테스트' })]] });
  assert.equal(ui.elements['google-form-link'].value, 'https://forms.gle/Gp1FqAscK9ZSLkbGA');
  assert.equal(ui.elements['google-form-author'].value, '테스트');
});

test('주소가 없는 공지문은 보존하고 잘못된 서버 요청을 보내지 않는다', async () => {
  const ui = createUi(); await ui.setUp();
  const text = '안녕하세요? 통계 입력을 부탁드립니다. 주소는 다음에 보내겠습니다.';
  ui.elements['google-form-link'].value = text;
  await ui.elements['google-form-link'].trigger('input');
  await ui.send();
  assert.equal(ui.elements['google-form-link'].value, text);
  assert.equal(ui.calls.length, 0);
  assert.equal(ui.elements['google-form-preview'].hidden, true);
});

test('조회하면 새 창이나 확인창 없이 같은 화면에 입력값을 표시한다', async () => {
  const ui = createUi(); await ui.setUp(); await ui.send();
  assert.deepEqual(ui.calls.map((call) => call[0]), ['fetch', 'report']);
  const request = new URL(ui.calls[0][1]);
  assert.equal(request.searchParams.get('url'), 'https://forms.gle/test-form');
  assert.ok(!request.searchParams.has('author'));
  assert.equal(ui.calls[0][2].method, 'GET');
  assert.equal(ui.elements['google-form-preview'].hidden, false);
  assert.match(ui.elements['google-form-preview-title'].textContent, /11구역/);
  assert.match(elementText(ui.elements['google-form-preview-items']), /구역모임 평균\n4/);
  assert.equal(ui.elements['btn-google-form-export'].textContent, '구글 설문에서 제출');
  assert.equal(ui.elements['btn-google-form-export'].disabled, false);
});

test('하단 버튼을 직접 눌렀을 때만 같은 창에서 채워진 설문으로 이동한다', async () => {
  const ui = createUi(); await ui.setUp(); await ui.send();
  assert.ok(!ui.calls.some((call) => call[0] === 'navigate'));
  await ui.send();
  assert.deepEqual(ui.calls.map((call) => call[0]), ['fetch', 'report', 'navigate']);
  const url = new URL(ui.calls[2][1]);
  assert.equal(url.searchParams.get('entry.106'), values.author);
  assert.equal(url.pathname.endsWith('/viewform'), true);
  assert.ok(ui.calls.filter((call) => call[0] === 'fetch').every((call) => call[2].method === 'GET'));
});

test('계산된 회별 값이 화면 내 미리보기와 사전입력 URL에 나타난다', async () => {
  const stats = calculateMonthlyFormStats({ district, month,
    roster: [{ id: 'b', cat: '봉사회' }],
    submissions: [submission('2026-10-04', '주일말씀', 3), submission('2026-10-11', '주일말씀', 4)],
    pendingWrites: { saved: { op: 'save', district, date: '2026-10-07', type: '수요말씀', record: ['b', 'b'] } },
  });
  const detailedForm = { ok: true, viewUrl, items: ['주일말씀', '수요말씀', '구역모임'].map((type, index) => ({ title: `${type} 참석 숫자를 회별로 구분해주세요`, entry: String(index + 200) })) };
  const ui = createUi({ form: detailedForm, values: stats });
  await ui.setUp(); await ui.send();
  const preview = elementText(ui.elements['google-form-preview-items']);
  assert.ok(!preview.includes('직접 입력'));
  assert.ok(preview.includes('은장회 4명, 봉사회 0명, 어머니회 0명, 청년회 0명'));
  assert.ok(preview.includes('은장회 0명, 봉사회 1명, 어머니회 0명, 청년회 0명'));
  await ui.send();
  const url = new URL(ui.calls.find((call) => call[0] === 'navigate')[1]);
  assert.equal(url.searchParams.get('entry.200'), '은장회 4명, 봉사회 0명, 어머니회 0명, 청년회 0명');
  assert.equal(url.searchParams.get('entry.201'), '은장회 0명, 봉사회 1명, 어머니회 0명, 청년회 0명');
  assert.equal(url.searchParams.get('entry.202'), '은장회 0명, 봉사회 0명, 어머니회 0명, 청년회 0명');
});

test('링크·작성자·월·구역 변경 시 이전 미리보기를 비우고 새로 조회한다', async () => {
  for (const [id, event] of [['google-form-link', 'input'], ['google-form-author', 'input'], ['google-form-month', 'change'], ['district-select', 'change']]) {
    const ui = createUi(); await ui.setUp(); await ui.send();
    await ui.elements[id].trigger(event);
    assert.equal(ui.elements['google-form-preview'].hidden, true);
    assert.equal(ui.elements['google-form-preview-items'].children.length, 0);
    assert.equal(ui.elements['btn-google-form-export'].textContent, '입력값 확인');
    await ui.send();
    assert.ok(!ui.calls.some((call) => call[0] === 'navigate'));
    assert.equal(ui.calls.filter((call) => call[0] === 'fetch').length, 2);
  }
});

test('프록시가 미설정이면 네트워크 요청하지 않는다', async () => {
  const unconfigured = createUi({ proxyUrl: '' }); await unconfigured.setUp(); await unconfigured.send();
  assert.equal(unconfigured.calls.length, 0);
});

test('로딩 중 중복 클릭을 막고 선택 내용이 바뀌면 오래된 결과를 버린다', async () => {
  let release;
  let reportStarted;
  const reportGate = new Promise((resolve) => { release = resolve; });
  const started = new Promise((resolve) => { reportStarted = resolve; });
  const ui = createUi({ reportGate, onReport: reportStarted });
  await ui.setUp();
  const loading = ui.send();
  await started;
  assert.equal(ui.elements['btn-google-form-export'].disabled, true);
  await ui.send();
  assert.equal(ui.calls.filter((call) => call[0] === 'fetch').length, 1);
  await ui.elements['district-select'].trigger('change');
  release();
  await loading;
  assert.equal(ui.elements['google-form-preview'].hidden, true);
  assert.equal(ui.elements['btn-google-form-export'].textContent, '입력값 확인');
  assert.match(ui.elements['google-form-status'].textContent, /선택 내용이 바뀌/);
});

test('미리보기의 이름과 문항 제목은 HTML로 실행하지 않고 글자로 표시한다', async () => {
  const literal = '<img src=x onerror=alert(1)>';
  const ui = createUi({ form: { ok: true, viewUrl, items: [{ title: `작성자 이름 ${literal}`, entry: '88' }] } });
  await ui.setUp();
  ui.elements['google-form-author'].value = literal;
  await ui.elements['google-form-author'].trigger('input');
  await ui.send();
  assert.equal(ui.elements['google-form-preview'].hidden, false);
  const row = ui.elements['google-form-preview-items'].children[0];
  assert.equal(row.children[0].textContent, `1. 작성자 이름 ${literal}`);
  assert.equal(row.children[1].textContent, literal);
  assert.equal(row.children[1].children.length, 0);
});

test('설문 읽기 실패 시 정확한 오류와 재시도 가능 상태로 복원한다', async () => {
  for (const failure of [{ fetchError: true }, { httpOk: false }, { form: { ok: false } }, { form: { ok: true, viewUrl, items: [] } }]) {
    const ui = createUi(failure); await ui.setUp(); await ui.send();
    assert.equal(ui.elements['google-form-preview'].hidden, true);
    assert.equal(ui.elements['google-form-status'].textContent, '설문을 읽지 못했어요. 링크를 확인해 주세요');
    assert.equal(ui.elements['btn-google-form-export'].disabled, false);
  }
});

test('통계 조회 오류를 빈 통계 0으로 오인해 전송하지 않는다', async () => {
  const ui = createUi({ reportError: true }); await ui.setUp(); await ui.send();
  assert.ok(!ui.calls.some((call) => ['open', 'confirm', 'navigate'].includes(call[0])));
  assert.match(ui.elements['google-form-status'].textContent, /통계를 불러오지/);
});

const gasCode = await readFile(new URL('../apps-script/Code.gs', import.meta.url), 'utf8');
function gasContext(responses = []) {
  const fetched = [];
  const context = vm.createContext({
    UrlFetchApp: { fetch(url) { fetched.push(url); const next = responses.shift(); if (!next) throw new Error('unexpected fetch'); return {
      getResponseCode: () => next.code || 200,
      getAllHeaders: () => next.headers || {},
      getContentText: () => next.html || '',
    }; } },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput(value) { return { setMimeType() { return JSON.parse(value); } }; } },
  });
  vm.runInContext(gasCode, context);
  return { context, fetched };
}
const formData = [null, [null, [[1, '구역모임', null, 0, [[12345]]], [2, '설명만', null, 6, null]]]];
const formHtml = `<script>var FB_PUBLIC_LOAD_DATA_ = ${JSON.stringify(formData)};</script>`;

test('Apps Script가 단축 링크를 따라가 문항과 entry를 읽는다', () => {
  const { context, fetched } = gasContext([{ code: 302, headers: { Location: viewUrl } }, { html: formHtml }]);
  const result = context.doGet({ parameter: { url: 'https://forms.gle/test-form' } });
  assert.equal(result.ok, true);
  assert.deepEqual(result.items, [{ title: '구역모임', entry: '12345' }]);
  assert.equal(result.viewUrl, viewUrl);
  assert.equal(fetched.length, 2);
});

test('Apps Script는 외부 호스트와 외부 리디렉션을 읽지 않는다', () => {
  const { context, fetched } = gasContext([{ code: 302, headers: { Location: 'https://evil.example/private' } }]);
  assert.equal(context.doGet({ parameter: { url: 'https://forms.gle/test-form' } }).ok, false);
  assert.equal(fetched.length, 1);
  assert.equal(context.doGet({ parameter: { url: 'https://localhost/private' } }).ok, false);
  assert.equal(fetched.length, 1);
});

test('Apps Script는 누락 URL·접근 불가·HTML 구조 변경을 오류 JSON으로 응답한다', () => {
  assert.equal(gasContext().context.doGet().ok, false);
  assert.equal(gasContext([{ code: 403 }]).context.doGet({ parameter: { url: viewUrl } }).ok, false);
  assert.equal(gasContext([{ html: '<html>로그인 필요</html>' }]).context.doGet({ parameter: { url: viewUrl } }).ok, false);
});
