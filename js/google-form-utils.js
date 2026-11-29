import { CAT_NAMES, MEETING_TYPES } from './config.js';
import { isValidDateKey } from './date-utils.js';

// 제목을 알 수 없는 1~8번 문항은 요청한 표의 순서로 대체합니다.
export const FORM_FIELD_ORDER = Object.freeze([
  'gathering', 'sunday', 'wednesday', 'total', 'evangelism', 'visits', 'author', 'district',
]);

function optionalNumber(value) {
  if (value === null || value === undefined || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

function uniqueCount(values) {
  return Array.isArray(values) ? new Set(values.filter((value) => value !== '' && value != null)).size : 0;
}

function emptyCategoryCounts() {
  return Object.fromEntries(CAT_NAMES.map((category) => [category, 0]));
}

function submissionCategoryCounts(submission) {
  return Object.fromEntries(CAT_NAMES.map((category) => {
    const data = submission?.출석데이터?.[category] || {};
    const present = Array.isArray(data.출석ID) ? data.출석ID : data.출석;
    return [category, optionalNumber(data.인원) ?? uniqueCount(present)];
  }));
}

function recordCategoryCounts(record, categoryById) {
  const counts = emptyCategoryCounts();
  const ids = new Set(record.filter((value) => value !== '' && value != null).map(String));
  ids.forEach((id) => {
    const category = categoryById.get(id);
    if (category) counts[category] += 1;
  });
  return counts;
}

function formatCategoryAverages(counts) {
  return CAT_NAMES.map((category) =>
    `${category} ${Math.ceil(optionalNumber(counts?.[category]) ?? 0)}명`,
  ).join(', ');
}

function registeredCount(submission) {
  return CAT_NAMES.reduce((sum, category) => {
    const data = submission?.출석데이터?.[category] || {};
    return sum + (Array.isArray(data.전체ID) && data.전체ID.length ? data.전체ID.length : (data.전체?.length || 0));
  }, 0);
}

export function isValidReportMonth(month) {
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''));
}

export function calculateMonthlyFormStats({ district, month, submissions = [], localRecords = {}, pendingWrites = {}, monthlyActivity = null, roster = [], isExcluded = () => false, rosterTotal = null }) {
  if (!isValidReportMonth(month)) throw new Error('대상 월을 선택해주세요.');
  const sessions = new Map();
  // 비활성 인원도 과거 출석을 분류할 수 있도록 전체 명단의 ID와 소속 회를 사용합니다.
  const categoryById = new Map();
  (Array.isArray(roster) ? roster : []).forEach((person) => {
    const id = person?.id ?? person?.memberId;
    const category = person?.cat ?? person?.구분;
    if (id != null && String(id) && CAT_NAMES.includes(category)) {
      categoryById.set(String(id), category);
    }
  });
  const belongsToMonth = (date, type) => isValidDateKey(date) && date.startsWith(`${month}-`) && MEETING_TYPES.includes(type);

  // 서버에 아직 없는 기기 기록도 포함합니다. 같은 회차의 서버 기록은 관리자 수정값을 우선합니다.
  Object.entries(localRecords).forEach(([date, dayRecords]) => {
    Object.entries(dayRecords || {}).forEach(([type, record]) => {
      if (belongsToMonth(date, type) && Array.isArray(record)) {
        sessions.set(`${date}|${type}`, { date, type, count: uniqueCount(record), byCat: recordCategoryCounts(record, categoryById) });
      }
    });
  });

  const monthSubmissions = submissions.filter((item) =>
    item && (!item.구역 || item.구역 === district) && belongsToMonth(item.날짜, item.모임),
  );
  monthSubmissions.forEach((item) => {
    const byCat = submissionCategoryCounts(item);
    sessions.set(`${item.날짜}|${item.모임}`, {
      date: item.날짜,
      type: item.모임,
      count: CAT_NAMES.reduce((sum, category) => sum + byCat[category], 0),
      byCat,
    });
  });

  // 서버 전송 대기 중인 최신 저장/삭제가 서버의 오래된 값보다 우선합니다.
  Object.values(pendingWrites).forEach((entry) => {
    if (!entry || entry.district !== district || !belongsToMonth(entry.date, entry.type)) return;
    const key = `${entry.date}|${entry.type}`;
    if (entry.op === 'delete') sessions.delete(key);
    else if (entry.op === 'save') {
      const record = Array.isArray(entry.record) ? entry.record : [];
      sessions.set(key, { date: entry.date, type: entry.type, count: uniqueCount(record), byCat: recordCategoryCounts(record, categoryById) });
    }
  });

  // 집회·제외일로 표시된 회차는 평균에서 뺍니다.
  const gatheringKeys = new Set(monthSubmissions.filter((item) => item.집회 === true).map((item) => `${item.날짜}|${item.모임}`));
  [...sessions.keys()].forEach((key) => {
    const [date, type] = key.split('|');
    if (gatheringKeys.has(key) || isExcluded(date, type)) sessions.delete(key);
  });

  const average = (type) => {
    const values = [...sessions.values()].filter((item) => item.type === type);
    return values.length ? Math.ceil(values.reduce((sum, item) => sum + item.count, 0) / values.length) : 0;
  };
  const averageByCategory = (type) => {
    const values = [...sessions.values()].filter((item) => item.type === type);
    return Object.fromEntries(CAT_NAMES.map((category) => [
      category,
      values.length ? Math.ceil(values.reduce((sum, item) => sum + item.byCat[category], 0) / values.length) : 0,
    ]));
  };
  const latest = [...monthSubmissions].sort((a, b) => b.날짜.localeCompare(a.날짜))[0];
  const officialTotal = optionalNumber(monthlyActivity?.관리자확정총원);
  const leaderTotal = optionalNumber(monthlyActivity?.구역장입력총원);

  return {
    gathering: average('구역모임'),
    sunday: average('주일말씀'),
    wednesday: average('수요말씀'),
    sundayByCat: averageByCategory('주일말씀'),
    wednesdayByCat: averageByCategory('수요말씀'),
    gatheringByCat: averageByCategory('구역모임'),
    total: optionalNumber(rosterTotal) || (officialTotal ?? leaderTotal ?? registeredCount(latest)),
    evangelism: Array.isArray(monthlyActivity?.전도) ? monthlyActivity.전도.length : 0,
    visits: Array.isArray(monthlyActivity?.심방) ? monthlyActivity.심방.length : 0,
  };
}

export function normalizeGoogleFormUrl(value, { allowShort = true } = {}) {
  const url = new URL(String(value || '').trim());
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw new Error('유효한 구글 설문 링크가 아닙니다.');
  if (allowShort && url.hostname === 'forms.gle' && /^\/[\w-]+\/?$/.test(url.pathname)) return url.href;
  if (url.hostname !== 'docs.google.com' || !/^\/forms\/(?:u\/\d+\/)?d\/(?:e\/)?[\w-]+\/(?:viewform|formResponse|prefill)\/?$/.test(url.pathname)) {
    throw new Error('유효한 구글 설문 링크가 아닙니다.');
  }
  url.pathname = url.pathname.replace(/\/(?:formResponse|prefill)\/?$/, '/viewform');
  return url.href;
}

export function extractGoogleFormUrl(value) {
  const text = String(value || '').replace(/[\u200B-\u200D\uFEFF]/g, '');
  // 공지문·괄호·마크다운에 섞인 URL도 찾되, 다른 사이트의 URL은 사용하지 않습니다.
  const candidates = text.match(/https?:\/\/[^\s<>"'`\[\]{}()（）「」『』【】]+/gi) || [];
  for (const candidate of candidates) {
    const cleaned = candidate.replace(/[.,!?;:…。，！？；：〉》]+$/u, '');
    try {
      return normalizeGoogleFormUrl(cleaned);
    } catch { /* 관련 없는 링크는 건너뛰고 다음 설문 주소를 찾습니다. */ }
  }
  throw new Error('안내문에서 구글 설문 주소를 찾지 못했습니다.');
}

export function matchGoogleFormItems(items, values) {
  if (!Array.isArray(items) || !items.length) throw new Error('설문 문항이 없습니다.');
  const seen = new Set();
  return items.map((item, index) => {
    const entry = String(item?.entry ?? '');
    if (!/^\d+$/.test(entry) || seen.has(entry)) throw new Error('설문 문항 번호를 확인할 수 없습니다.');
    seen.add(entry);
    const title = String(item.title || `${index + 1}번 문항`);
    const keywordTitle = title.replace(/\s+/g, '');
    // 회별 상세 문항에는 전체 합계 대신 각 회의 월평균을 입력합니다.
    const requiresBreakdown = /(?:회별|범주별|부서별)/.test(keywordTitle)
      && /(?:구분|은장회|봉사회|어머니회|청년회)/.test(keywordTitle);
    if (requiresBreakdown) {
      let key = null;
      if (keywordTitle.includes('구역모임')) key = 'gatheringByCat';
      else if (keywordTitle.includes('주일')) key = 'sundayByCat';
      else if (keywordTitle.includes('수요')) key = 'wednesdayByCat';
      return { title, entry, key, value: key ? formatCategoryAverages(values[key]) : '', fallback: false, skipped: !key };
    }
    let key;
    if (keywordTitle.includes('구역모임')) key = 'gathering';
    else if (keywordTitle.includes('주일')) key = 'sunday';
    else if (keywordTitle.includes('수요')) key = 'wednesday';
    else if (keywordTitle.includes('총원')) key = 'total';
    else if (keywordTitle.includes('전도')) key = 'evangelism';
    else if (keywordTitle.includes('심방')) key = 'visits';
    else if (keywordTitle.includes('이름')) key = 'author';
    else if (keywordTitle.includes('몇구역') || keywordTitle.includes('구역')) key = 'district';
    const fallback = !key && index < FORM_FIELD_ORDER.length;
    key ||= FORM_FIELD_ORDER[index];
    const value = key === 'author' || key === 'district'
      ? String(values[key] || '')
      : key ? String(optionalNumber(values[key]) ?? 0) : '';
    return { title, entry, key: key || null, value, fallback, skipped: !key };
  });
}

export function buildPrefilledGoogleFormUrl(viewUrl, matches) {
  const url = new URL(normalizeGoogleFormUrl(viewUrl, { allowShort: false }));
  // 이전 입력값과 제출용 경로를 유지하지 않고 확인용 viewform URL만 만듭니다.
  url.search = '';
  url.hash = '';
  const parameters = ['usp=pp_url'];
  matches.filter((item) => !item.skipped).forEach((item) => {
    parameters.push(`entry.${item.entry}=${encodeURIComponent(item.value)}`);
  });
  return `${url.href}?${parameters.join('&')}`;
}
