import {
  deleteDoc,
  doc,
  fetchAdminMonthlyActivities,
  fetchAdminRosters,
  fetchAdminSubmissions,
  fetchLatestSubmission,
  fetchStatsSettings,
  getDoc,
  saveRoster,
  db,
  serverTimestamp,
  setDoc,
  updateDoc,
} from './firebase-store.js?v=2026.11.30-place';
import { ALL_DISTRICTS, CAT_META, CAT_NAMES, MEETING_TYPES, ROSTER_SWITCH } from './config.js';
import {
  dayOfDateKey,
  datesInMonthByWeekday,
  expectedMeetingTypeForDate,
  formatKoreanDate,
  localDateKey,
  localMonthKey,
  shiftMonthKey,
  recentMonthKeys,
} from './date-utils.js';
import { categoryMembersFromSubmission, legacyMemberId, normalizeName, normalizeRosterMembers } from './data-model.js';
import {
  clampPercent,
  expectedSubmissionCount as calculateExpectedSubmissionCount,
  safeRate as calculateRate,
  scheduledMeetingCounts,
} from './stats-utils.js';
import { escapeHtml as escapeHtmlValue, installAccessibleModals } from './ui-utils.js?v=2026.11.30-fast';
import { defaultReportMonth, formatByCat, reportOf, summaryBoxes } from './monthly-report.js?v=2027.01.01-rep';
import { isHangulName } from './user-profile.js?v=2026.11.30-login';
import { switchDistrictRoster } from './roster-switch.js';
import { calculateMonthlyFormStats } from './google-form-utils.js';
import { livePresent, monthLabel as zoneMonthLabel, presentOf } from './zone-present.js?v=2026.12.28-host';
import { activityLines, buildHistory, buildZonePresentationPpt, monthRecord, recordFromStats, reportWithLiveCounts, tableMonthKeys } from './zone-ppt.js?v=2026.12.28-gyogu';
import { ZONE_BASELINE_STATS } from './zone-baseline.js';
import { barClass, gyoguChartHtml, gyoguSeries, lastMonths, legendHtml, periodBands } from './gyogu-stats.js?v=2027.01.02-band';
const ADMIN_PIN = '0000';
let pinInput = '',
  pinCallback = null,
  editingSubmission = null,
  currentTab = 'monthly',
  allSubmissions = [],
  allMonthlyActivities = [],
  editingMonthlyActivity = null,
  allRosters = {},
  editingRosterPerson = null,
  statsExcluded = new Map(),
  statsDenomMode = 'submitted',
  statsExcludeOpen = false;
const submissionCache = new Map();
const monthlyActivityCache = new Map();
let baseDataLoaded = false;
const elMonth = document.getElementById('month-select'),
  elDate = document.getElementById('date-select'),
  elType = document.getElementById('type-select'),
  elPersonalDistrict = document.getElementById('personal-district'),
  elPersonalCat = document.getElementById('personal-cat'),
  elPersonalType = document.getElementById('personal-type'),
  elPersonalMonth = document.getElementById('personal-month'),
  elMonthContext = document.getElementById('month-context').querySelector('span'),
  elSessionRateDistrict = document.getElementById('session-rate-district'),
  elSessionRateMonth = document.getElementById('session-rate-month'),
  elRosterDistrict = document.getElementById('roster-district'),
  elRosterViewFilter = document.getElementById('roster-view-filter');
elDate.value = localDateKey();
function refreshIcons() {
  if (window.lucide) window.lucide.createIcons();
}
let excelJsLoadPromise = null;
function ensureExcelJs() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  if (excelJsLoadPromise) return excelJsLoadPromise;
  excelJsLoadPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
    s.async = true;
    s.onload = () => {
      if (window.ExcelJS) resolve(window.ExcelJS);
      else {
        excelJsLoadPromise = null;
        reject(new Error('ExcelJS 로딩 실패'));
      }
    };
    s.onerror = () => {
      excelJsLoadPromise = null;
      reject(new Error('ExcelJS 로딩 실패'));
    };
    document.head.appendChild(s);
  });
  return excelJsLoadPromise;
}
function escapeHtml(v) {
  return escapeHtmlValue(v);
}
function safeRate(n, d) {
  return calculateRate(n, d);
}
function clampPct(v) {
  return clampPercent(v);
}
function rateBox(rate) {
  const pct = clampPct(rate);
  return `<div class="rate-box"><div class="rate-text">${pct}%</div><div class="mini-track"><div class="mini-fill" style="width:${pct}%;"></div></div></div>`;
}
function getCategoryCount(s, c) {
  return s.출석데이터?.[c]?.인원 || 0;
}
function getCategoryAllNames(s, c) {
  const a = s.출석데이터?.[c]?.전체;
  return Array.isArray(a) ? a : [];
}
function getCategoryMembers(s, c) {
  return categoryMembersFromSubmission(s, c);
}
function getSubmissionTotal(s) {
  return CAT_NAMES.reduce((sum, c) => sum + getCategoryCount(s, c), 0);
}
function totalRegisteredInSubmission(s) {
  return CAT_NAMES.reduce((sum, c) => sum + getCategoryAllNames(s, c).length, 0);
}
function getMonthlyActivity(district, monthKey) {
  return allMonthlyActivities.find((x) => x.구역 === district && x.월 === monthKey) || null;
}
function getSubmissionMonthKey(s) {
  return String(s?.날짜 || '').slice(0, 7);
}
function getSubmissionRegisteredTotal(s) {
  const x = getMonthlyActivity(s.구역, getSubmissionMonthKey(s));
  if (x) {
    const admin = Number(x.관리자확정총원);
    if (Number.isFinite(admin)) return admin;
    const leader = Number(x.구역장입력총원);
    if (Number.isFinite(leader)) return leader;
  }
  return totalRegisteredInSubmission(s);
}
function formatDate(dateKey) {
  return formatKoreanDate(dateKey);
}
function expectedMeetingTypeByDate(dateKey) {
  return expectedMeetingTypeForDate(dateKey);
}
function setLoading() {
  [
    'monthly-summary',
    'monthly-district-list',
    'monthly-district-detail',
    'meeting-stats-wrap',
    'category-stats-wrap',
    'district-table-wrap',
    'total-wrap',
    'personal-wrap',
    'session-rate-wrap',
    'monthly-check-wrap',
    'activity-board-wrap',
    'roster-list',
    'roster-summary',
    'roster-total-wrap',
    'stats-audit-wrap',
  ].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.innerHTML = '<div class="loading">데이터 불러오는 중...</div>';
  });
}
function initOptions() {
  const editDistrictSelect = document.getElementById('edit-district');
  ALL_DISTRICTS.forEach((d) => {
    const o = document.createElement('option');
    o.value = d;
    o.textContent = d;
    elPersonalDistrict.appendChild(o);
    if (editDistrictSelect) {
      const editOption = document.createElement('option');
      editOption.value = d;
      editOption.textContent = d;
      editDistrictSelect.appendChild(editOption);
    }
    if (elSessionRateDistrict) {
      const sr = document.createElement('option');
      sr.value = d;
      sr.textContent = d;
      elSessionRateDistrict.appendChild(sr);
    }
    if (elRosterDistrict) {
      const rr = document.createElement('option');
      rr.value = d;
      rr.textContent = d;
      elRosterDistrict.appendChild(rr);
    }
  });
}
function rebuildCachedCollections() {
  const submissions = new Map();
  submissionCache.forEach((rows) => {
    rows.forEach((row) => {
      const district = row.구역 || row._pathDistrict || '';
      submissions.set(`${district}|${row.id || `${row.날짜}_${row.모임}`}`, { ...row, 구역: district });
    });
  });
  allSubmissions = [...submissions.values()];

  const activities = new Map();
  monthlyActivityCache.forEach((rows) => {
    rows.forEach((row) => activities.set(`${row.구역}|${row.월}`, row));
  });
  allMonthlyActivities = [...activities.values()];
}

function currentDataScope() {
  if (currentTab === 'daily') return String(elDate.value || localDateKey()).slice(0, 7);
  if (currentTab === 'personal') return elPersonalMonth.value || localMonthKey();
  if (currentTab === 'monthly') return scopeOf(elMonth.value) || localMonthKey();
  return localMonthKey();
}

function invalidateDataScope(monthKey) {
  if (monthKey) {
    submissionCache.delete(monthKey);
    monthlyActivityCache.delete(monthKey);
  }
  // 전체 기간 캐시는 어떤 월의 변경에도 오래된 값이 되므로 함께 비웁니다.
  submissionCache.delete('all');
  monthlyActivityCache.delete('all');
}

function showLoadWarnings(errors) {
  document.querySelector('#admin-load-warning')?.remove();
  if (!errors.length) return;
  const warning = document.createElement('div');
  warning.id = 'admin-load-warning';
  warning.className = 'note';
  warning.style.margin = '0 14px 14px';
  warning.textContent = `일부 데이터(${errors.join(', ')})를 불러오지 못했습니다. 나머지 데이터는 정상 표시합니다.`;
  document.querySelector('main')?.prepend(warning);
}

// 새 연도 명단 스위치가 켜져 있으면 관리자 화면을 여는 순간 전 구역을 교체합니다.
async function switchAllRosters(errors) {
  const failed = [];
  let switchedCount = 0;
  for (const district of ALL_DISTRICTS) {
    try {
      const result = await switchDistrictRoster({
        district,
        remote: allRosters[district],
        save: (d, members, extra) => saveRoster(d, members, extra),
        today: localDateKey(),
      });
      if (result) {
        switchedCount += 1;
        allRosters[district] = {
          ...allRosters[district],
          exists: true,
          members: normalizeRosterMembers(result.members, district),
          updatedAtMs: result.updatedAtMs,
          명단버전: ROSTER_SWITCH.version,
        };
      }
    } catch (e) {
      console.warn('roster switch failed', district, e);
      failed.push(district);
    }
  }
  if (failed.length) errors.push(`새 명단 교체 실패(${failed.join(', ')})`);
  if (switchedCount) console.info(`새 명단으로 ${switchedCount}개 구역을 교체했습니다.`);
}
async function loadAll(options = {}) {
  const scope = options.scope || currentDataScope();
  const force = options.force === true;
  if (force) { // 새로고침하거나 기록을 고치면 지난달 그래프도 다시 받습니다.
    gyoguPast.activities = null;
    gyoguPast.subs.clear();
  }
  setLoading();

  const tasks = [];
  const labels = [];
  if (force || !submissionCache.has(scope)) {
    tasks.push(fetchAdminSubmissions(scope));
    labels.push('출석 기록');
  }
  if (force || !monthlyActivityCache.has(scope)) {
    tasks.push(fetchAdminMonthlyActivities(scope));
    labels.push('월간 기록');
  }
  if (force || !baseDataLoaded) {
    tasks.push(fetchAdminRosters());
    labels.push('명단');
    tasks.push(fetchStatsSettings());
    labels.push('통계 설정');
  }

  const results = await Promise.allSettled(tasks);
  const errors = [];
  let rostersLoaded = false;
  results.forEach((result, index) => {
    const label = labels[index];
    if (result.status === 'rejected') {
      errors.push(label);
      console.warn(`${label} load failed`, result.reason);
      return;
    }

    if (Array.isArray(result.value) && result.value.loadWarnings?.length) {
      errors.push(`${label} 일부(${result.value.loadWarnings.join(', ')})`);
    }

    if (label === '출석 기록') submissionCache.set(scope, result.value);
    if (label === '월간 기록') monthlyActivityCache.set(scope, result.value);
    if (label === '명단') {
      const nextRosters = {};
      ALL_DISTRICTS.forEach(
        (district) => (nextRosters[district] = { exists: false, members: [], updatedAtMs: 0 }),
      );
      result.value.forEach((roster) => {
        nextRosters[roster.district] = {
          ...roster,
          members: normalizeRosterMembers(roster.members, roster.district),
        };
      });
      allRosters = nextRosters;
      rostersLoaded = true;
    }
    if (label === '통계 설정') {
      statsExcluded = new Map();
      const excluded = result.value.exists() ? result.value.data()?.excluded : [];
      if (Array.isArray(excluded)) {
        excluded.forEach((item) => {
          if (item?.date) statsExcluded.set(String(item.date), String(item.reason || '모임 없음'));
        });
      }
    }
  });

  if (rostersLoaded) await switchAllRosters(errors);
  if (!errors.includes('명단') && !errors.includes('통계 설정')) baseDataLoaded = true;
  rebuildCachedCollections();
  updateMonthOptions(scope);
  renderMonthly();
  renderDaily();
  renderPersonal();
  if (currentTab === 'roster') renderRosterAdmin();
  lastLoadErrors = errors;
  showLoadWarnings(errors);
  refreshIcons();
}
let lastLoadErrors = [];
let refreshing = false;
async function refreshNow() {
  if (refreshing) return;
  refreshing = true;
  const btn = document.getElementById('refresh-btn-monthly');
  const note = document.getElementById('refresh-note');
  btn.classList.add('busy');
  btn.querySelector('span').textContent = '불러오는 중…';
  try {
    await loadAll({ scope: scopeOf(elMonth.value), force: true });
    const failed = lastLoadErrors.length;
    note.textContent = failed
      ? '일부를 불러오지 못했어요. 다시 눌러주세요.'
      : `방금 새로고침 · ${new Date().toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' })}`;
    note.classList.toggle('bad', !!failed);
  } catch (e) {
    console.warn('refresh failed', e);
    note.textContent = '불러오지 못했어요. 인터넷 연결을 확인해주세요.';
    note.classList.add('bad');
  } finally {
    btn.classList.remove('busy');
    btn.querySelector('span').textContent = '새로고침';
    refreshing = false;
  }
}
function getMonthLabel(v) {
  if (!v || v === 'all') return '전체 기간 월별 통계';
  const [y, m] = v.split('-');
  return `${y}년 ${parseInt(m, 10)}월 월별 통계`;
}
function updateMonthOptions(preferred = '') {
  const months = [
    ...new Set([
      ...recentMonthKeys(36),
      ...allSubmissions.filter((s) => s.날짜).map((s) => s.날짜.substring(0, 7)),
      ...allMonthlyActivities.filter((x) => x.월).map((x) => x.월),
    ]),
  ]
    .sort()
    .reverse();
  const fill = (sel, keep, withAll = true) => {
    sel.innerHTML = withAll ? '<option value="all">전체 기간</option>' : '';
    months.forEach((ym) => {
      const [y, m] = ym.split('-');
      sel.innerHTML += `<option value="${ym}">${y}년 ${parseInt(m, 10)}월</option>`;
    });
    if ([...sel.options].some((o) => o.value === keep)) sel.value = keep;
    else if (months.length) sel.value = months[0];
    sel.dataset.optionsReady = 'true';
  };
  const keepFor = (select) =>
    select.dataset.optionsReady ? select.value : preferred || select.value || localMonthKey();
  fill(elMonth, elMonth.dataset.optionsReady && elMonth.value !== 'all' ? elMonth.value : preferred && preferred !== 'all' ? preferred : localMonthKey(), false);
  // 맨 위에 연도 전체 보기를 넣습니다.
  const keepYear = elMonth.dataset.yearPick || '';
  // 이번 달 기록만 불러온 상태에서도 지난해를 고를 수 있게, 기록이 시작된 2026년부터 올해까지 늘 넣습니다.
  const thisYear = Number(localMonthKey().slice(0, 4));
  const years = Array.from({ length: thisYear - 2026 + 1 }, (_, i) => String(thisYear - i));
  elMonth.insertAdjacentHTML('afterbegin', years.map((y) => `<option value="Y${y}">${y}년 전체</option>`).join(''));
  if (keepYear) elMonth.value = keepYear;
  fill(elPersonalMonth, keepFor(elPersonalMonth));
  if (elSessionRateMonth) fill(elSessionRateMonth, keepFor(elSessionRateMonth));
  elMonthContext.textContent = getMonthLabel(elMonth.value);
}
function getMonthFilteredRows() {
  const v = elMonth.value;
  return allSubmissions.filter((s) => s.날짜 && (v === 'all' || s.날짜.startsWith(periodPrefix(v))));
}
function expectedSubmissionCount(rows, type) {
  return calculateExpectedSubmissionCount({
    rows,
    type,
    monthKey: elMonth.value,
    districtCount: ALL_DISTRICTS.length,
    excludedDates: statsExcluded,
  });
}
function summarizeRows(rows) {
  const typeStats = {},
    catStats = {};
  MEETING_TYPES.forEach(
    (t) => (typeStats[t] = { present: 0, registered: 0, submissions: 0, dates: new Set() }),
  );
  CAT_NAMES.forEach((c) => (catStats[c] = { present: 0, registered: 0, submissions: 0 }));
  rows.forEach((s) => {
    const type = s.모임;
    if (!typeStats[type]) return;
    typeStats[type].submissions++;
    typeStats[type].dates.add(s.날짜);
    typeStats[type].present += getSubmissionTotal(s);
    typeStats[type].registered += getSubmissionRegisteredTotal(s);
    CAT_NAMES.forEach((cat) => {
      const p = getCategoryCount(s, cat),
        r = getCategoryAllNames(s, cat).length;
      catStats[cat].present += p;
      catStats[cat].registered += r;
      catStats[cat].submissions++;
    });
  });
  return { typeStats, catStats };
}

function formatActivityDate(value) {
  if (!value) return '-';
  const m = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[2])}/${Number(m[3])}` : String(value);
}
// 전도·심방 한 사람: 이름 + 인도자(전도) 또는 날짜(심방) + 상황
function activityPersonHtml(kind, v) {
  const side = kind === '전도' ? v.인도자 || '' : v.날짜 ? formatActivityDate(v.날짜) : '';
  return `<div class="act-row"><b>${escapeHtml(v.이름 || '-')}</b><span>${escapeHtml(side)}</span>${v.상황 ? `<small>${escapeHtml(v.상황)}</small>` : ''}</div>`;
}
let activityKind = '전도'; // 전도·심방 화면에서 고른 쪽
function renderActivityBoard() {
  const wrap = document.getElementById('activity-board-wrap');
  if (!wrap) return;
  const listOf = (x, kind) => (Array.isArray(x[kind]) ? x[kind] : []);
  const rows = allMonthlyActivities.filter((x) => String(x.월 || '').startsWith(periodPrefix(elMonth.value)));
  const totalOf = (kind) => rows.reduce((n, x) => n + listOf(x, kind).length, 0);
  const tabs = ['전도', '심방']
    .map((kind) => `<button type="button" class="act-tab ${kind === '전도' ? 'ev' : 'vi'}${kind === activityKind ? ' on' : ''}" data-kind="${kind}">${kind} <b>${totalOf(kind)}</b></button>`)
    .join('');
  const zoneHtml = (x) => {
    const list = listOf(x, activityKind);
    return `<div class="act-zone g${parseInt(x.구역, 10) / 10 | 0}"><div class="act-zone-name"><b>${escapeHtml(x.구역 || '')}</b><small>${list.length}명</small></div><div class="act-rows">${list.map((v) => activityPersonHtml(activityKind, v)).join('')}</div></div>`;
  };
  const shown = rows
    .filter((x) => listOf(x, activityKind).length)
    .sort((a, b) => (b.월 || '').localeCompare(a.월 || '') || (a.구역 || '').localeCompare(b.구역 || '', 'ko'));
  const months = [...new Set(shown.map((x) => x.월))];
  wrap.innerHTML = `<div class="act-tabs">${tabs}</div>${months
    .map((key) => (isYearView() ? `<div class="act-month">${escapeHtml(monthLabelShort(key))}</div>` : '') + shown.filter((x) => x.월 === key).map(zoneHtml).join(''))
    .join('')}`;
  wrap.querySelectorAll('.act-tab').forEach((btn) => {
    btn.onclick = () => {
      activityKind = btn.dataset.kind;
      renderActivityBoard();
    };
  });
}
function renderMonthlyCheck() {
  const wrap = document.getElementById('monthly-check-wrap'),
    badge = document.getElementById('monthly-check-badge');
  if (!wrap || !badge) return;
  const month = elMonth.value;
  const source = month === 'all' ? allMonthlyActivities : allMonthlyActivities.filter((x) => x.월 === month);
  const pendingRows = source
    .filter((x) => x.상태 === '확인대기')
    .sort((a, b) => (b.월 || '').localeCompare(a.월 || '') || (a.구역 || '').localeCompare(b.구역 || 'ko'));
  badge.textContent = `확인대기 ${pendingRows.length}건`;
  if (month === 'all') {
    if (!pendingRows.length) {
      wrap.innerHTML =
        '<div class="empty-msg">전체 기간에 확인 대기 중인 총원 변경이 없습니다.<br>특정 월을 선택하면 구역별 총원을 직접 수정할 수 있습니다.</div>';
      return;
    }
    const html = pendingRows
      .map((x) => {
        const leader = Number.isFinite(Number(x.구역장입력총원)) ? Number(x.구역장입력총원) : null,
          admin = Number.isFinite(Number(x.관리자확정총원)) ? Number(x.관리자확정총원) : null,
          ev = Array.isArray(x.전도) ? x.전도.length : 0,
          vi = Array.isArray(x.심방) ? x.심방.length : 0;
        return `<div class="monthly-check-item pending"><div class="monthly-check-top"><div class="monthly-check-title">${escapeHtml(x.구역)} · ${escapeHtml(x.월)}</div><span class="monthly-check-status wait">확인대기</span></div><div class="monthly-check-values"><div class="monthly-check-kpi"><small>구역장</small><b>${leader === null ? '—' : leader + '명'}</b></div><div class="monthly-check-kpi"><small>기존 관리자</small><b>${admin === null ? '—' : admin + '명'}</b></div><div class="monthly-check-kpi"><small>전도</small><b>${ev}명</b></div><div class="monthly-check-kpi"><small>심방</small><b>${vi}명</b></div></div><div class="monthly-check-note">${admin !== null ? `기존 공식 ${admin}명 · 새 요청 ${leader}명` : '첫 총원 확인이 필요합니다.'}</div><button class="monthly-check-btn" data-monthly-district="${escapeHtml(x.구역)}" data-monthly-month="${escapeHtml(x.월)}">확인 / 확정</button></div>`;
      })
      .join('');
    wrap.innerHTML = `<div class="monthly-check-grid">${html}</div>`;
    wrap
      .querySelectorAll('[data-monthly-district]')
      .forEach(
        (btn) =>
          (btn.onclick = () =>
            openPinModal(() =>
              openMonthlyConfirmModal(btn.dataset.monthlyDistrict, btn.dataset.monthlyMonth),
            )),
      );
    return;
  }
  const ym = month;
  const html = ALL_DISTRICTS.map((d) => {
    const x = getMonthlyActivity(d, ym);
    const leader = x && Number.isFinite(Number(x.구역장입력총원)) ? Number(x.구역장입력총원) : null;
    const admin = x && Number.isFinite(Number(x.관리자확정총원)) ? Number(x.관리자확정총원) : null;
    const ev = x && Array.isArray(x.전도) ? x.전도.length : 0,
      vi = x && Array.isArray(x.심방) ? x.심방.length : 0;
    const wait = !!(x && x.상태 === '확인대기');
    // 월간보고만 있고 총원·전도·심방을 입력하지 않은 문서는 미입력으로 봅니다.
    const entered = !!(x && (leader !== null || admin !== null || ev > 0 || vi > 0 || x.상태));
    const status = !entered ? '미입력' : wait ? '확인대기' : '확정';
    const cls = !entered ? 'none' : wait ? 'wait' : '';
    return `<div class="monthly-check-item ${wait ? 'pending' : ''}"><div class="monthly-check-top"><div class="monthly-check-title">${d}</div><span class="monthly-check-status ${cls}">${status}</span></div><div class="monthly-check-values"><div class="monthly-check-kpi"><small>구역장</small><b>${leader === null ? '—' : leader + '명'}</b></div><div class="monthly-check-kpi"><small>관리자</small><b>${admin === null ? '—' : admin + '명'}</b></div><div class="monthly-check-kpi"><small>전도</small><b>${ev}명</b></div><div class="monthly-check-kpi"><small>심방</small><b>${vi}명</b></div></div><div class="monthly-check-note">${wait && admin !== null ? `기존 공식 ${admin}명 · 새 요청 ${leader}명` : wait ? '관리자 확인이 필요합니다.' : entered ? '관리자 확정값이 통계에 적용됩니다.' : '구역장 월간 기록 미입력'}</div><button class="monthly-check-btn" data-monthly-district="${d}" data-monthly-month="${ym}">${wait ? '확인 / 확정' : '총원 수정'}</button></div>`;
  }).join('');
  wrap.innerHTML = `<div class="monthly-check-grid">${html}</div>`;
  wrap
    .querySelectorAll('[data-monthly-district]')
    .forEach(
      (btn) =>
        (btn.onclick = () =>
          openPinModal(() => openMonthlyConfirmModal(btn.dataset.monthlyDistrict, btn.dataset.monthlyMonth))),
    );
}
function openMonthlyConfirmModal(district, monthKey) {
  let x = getMonthlyActivity(district, monthKey);
  if (!x) x = { 구역: district, 월: monthKey, 전도: [], 심방: [], 총원이력: [] };
  editingMonthlyActivity = x;
  const leader = Number.isFinite(Number(x.구역장입력총원)) ? Number(x.구역장입력총원) : null;
  const admin = Number.isFinite(Number(x.관리자확정총원)) ? Number(x.관리자확정총원) : null;
  document.getElementById('monthly-confirm-info').innerHTML =
    `<b>${escapeHtml(district)} · ${escapeHtml(monthKey)}</b><br>${x.상태 === '확인대기' ? '구역장이 입력한 총원 변경을 확인해주세요.' : '관리자 총원을 직접 수정할 수 있습니다.'}`;
  document.getElementById('monthly-leader-total-view').value = leader === null ? '' : leader;
  document.getElementById('monthly-admin-total-edit').value =
    admin === null ? (leader === null ? '' : leader) : admin;
  const ev = Array.isArray(x.전도) ? x.전도 : [],
    vi = Array.isArray(x.심방) ? x.심방 : [];
  document.getElementById('monthly-activity-detail').innerHTML =
    `<b>전도 ${ev.length}명</b><br>${ev.length ? ev.map((v) => `${escapeHtml(v.이름 || '')} · 인도자 ${escapeHtml(v.인도자 || '-')}`).join('<br>') : '없음'}<br><br><b>심방 ${vi.length}명</b><br>${vi.length ? vi.map((v) => `${escapeHtml(v.이름 || '')} · ${escapeHtml(v.날짜 || '-')}`).join('<br>') : '없음'}`;
  const hist = Array.isArray(x.총원이력) ? x.총원이력 : [];
  document.getElementById('monthly-history').innerHTML = `<b>총원 변경 이력</b><br>${
    hist.length
      ? hist
          .slice(-10)
          .reverse()
          .map((h) => `${escapeHtml(h.일시 || '')} · ${escapeHtml(h.구분 || '변경')} ${Number(h.값) || 0}명`)
          .join('<br>')
      : '이력 없음'
  }`;
  document.getElementById('monthly-confirm-modal').classList.add('show');
}
async function saveMonthlyConfirm() {
  if (!editingMonthlyActivity) return;
  const v = Number(document.getElementById('monthly-admin-total-edit').value);
  if (!Number.isFinite(v) || v < 0) {
    alert('관리자 확정 총원을 입력해주세요.');
    return;
  }
  const x = editingMonthlyActivity,
    district = x.구역,
    monthKey = x.월,
    history = Array.isArray(x.총원이력) ? [...x.총원이력] : [];
  history.push({ 구분: '관리자확정', 값: v, 일시: new Date().toISOString() });
  try {
    await setDoc(
      doc(db, 'monthlyActivities', district, 'months', monthKey),
      {
        구역: district,
        월: monthKey,
        관리자확정총원: v,
        상태: '확정',
        총원이력: history,
        관리자확정일시: new Date().toISOString(),
        수정시간: serverTimestamp(),
      },
      { merge: true },
    );
    document.getElementById('monthly-confirm-modal').classList.remove('show');
    editingMonthlyActivity = null;
    invalidateDataScope(monthKey);
    await loadAll({ scope: monthKey, force: true });
    alert(`${district} ${monthKey} 총원을 ${v}명으로 확정했습니다.`);
  } catch (e) {
    alert('총원 확정 실패: ' + e.message);
  }
}

function statsDayOf(dateKey) {
  return dayOfDateKey(dateKey);
}
function statsDatesInMonth(monthKey, weekday) {
  return datesInMonthByWeekday(monthKey, weekday);
}
function statsScheduledCounts(monthKey) {
  return scheduledMeetingCounts(monthKey, statsExcluded);
}
function getMonthlyOfficialTotal(district, monthKey, monthRows) {
  // 총원은 명단의 활동 인원을 우선 사용합니다. 명단이 없을 때만 예전 입력값을 씁니다.
  const rosterActive = activeRosterMembers(district).length;
  if (rosterActive > 0) return rosterActive;
  const act = getMonthlyActivity(district, monthKey);
  if (act) {
    const adminVal = Number(act.관리자확정총원);
    if (Number.isFinite(adminVal)) return adminVal;
    const leaderVal = Number(act.구역장입력총원);
    if (Number.isFinite(leaderVal)) return leaderVal;
  }
  const active = activeRosterMembers(district).length;
  if (active > 0) return active;
  const sorted = [...(monthRows || [])]
    .filter((s) => s?.날짜)
    .sort((a, b) => (a.날짜 || '').localeCompare(b.날짜 || ''));
  return sorted.length ? totalRegisteredInSubmission(sorted[sorted.length - 1]) : 0;
}
function buildStatsAudit(monthKey) {
  if (!/^\d{4}-\d{2}$/.test(monthKey || '')) return null;
  const scheduled = statsScheduledCounts(monthKey);
  const issues = { missing: [], weekday: [], thin: [], excluded: [] };
  const districtRows = [];

  ALL_DISTRICTS.forEach((district) => {
    const recs = allSubmissions
      .filter((s) => s.구역 === district && String(s.날짜 || '').startsWith(monthKey))
      .sort((a, b) => (a.날짜 || '').localeCompare(b.날짜 || ''));

    if (!recs.length) issues.missing.push(district);

    const officialTotal = getMonthlyOfficialTotal(district, monthKey, recs);
    const row = { district, total: officialTotal, meets: {} };

    MEETING_TYPES.forEach((type) => {
      const of = recs.filter((s) => s.모임 === type);
      const good = [];
      of.forEach((s) => {
        const date = s.날짜 || '';
        if (statsExcluded.has(date) || s.집회 === true) {
          issues.excluded.push({ district, type, date, reason: statsExcluded.get(date) || '집회' });
          return;
        }
        const wanted = type === '주일말씀' ? 0 : type === '수요말씀' ? 3 : null;
        if (wanted !== null && statsDayOf(date) !== wanted && !s.요일예외) {
          issues.weekday.push({ district, type, date, day: statsDayOf(date) });
          return;
        }
        good.push(s);
      });

      const expected = scheduled[type] || 0;
      if (expected > 0 && good.length < expected) {
        issues.thin.push({ district, type, n: good.length, expected });
      }

      const sum = good.reduce((a, s) => a + getSubmissionTotal(s), 0);
      const denomRounds = statsDenomMode === 'scheduled' ? Math.max(expected, good.length) : good.length;
      const avg = denomRounds ? sum / denomRounds : null;
      const pct = avg !== null && officialTotal > 0 ? avg / officialTotal : null;
      row.meets[type] = { n: good.length, expected, sum, avg, pct };
    });
    districtRows.push(row);
  });

  const totals = {};
  MEETING_TYPES.forEach((type) => {
    const valid = districtRows.filter((r) => r.total > 0 && r.meets[type]?.avg !== null);
    const people = valid.reduce((a, r) => a + r.total, 0);
    const avgAttendance = valid.reduce((a, r) => a + (r.meets[type].avg || 0), 0);
    totals[type] = {
      pct: people ? avgAttendance / people : null,
      avgAttendance,
      districts: valid.length,
      expected: scheduled[type],
    };
  });

  return { scheduled, issues, districtRows, totals };
}
function statsPct(v) {
  return v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`;
}
function statsDayLabel(n) {
  return ['일', '월', '화', '수', '목', '금', '토'][n] || '?';
}
function compactIssueList(items, formatter, max = 16) {
  if (!items.length) return '';
  const shown = items.slice(0, max).map(formatter);
  if (items.length > max) shown.push(`외 ${items.length - max}건`);
  return shown.join(' · ');
}
// ───────── 화면 구성: 첫 화면 + 눌러 들어가는 하위 화면 ─────────
const PAGE_TITLES = {
  home: '출석통계 관리자',
  requests: '명단 변경 요청',
  districts: '구역별 현황',
  district: '구역 상세',
  report: '월간보고',
  meeting: '모임별 통계',
  activity: '전도 · 심방',
  exclude: '집회 · 제외일',
  daily: '일자별 제출',
  present: '구역발표',
};
const PAGE_DEPTH = { home: 0, district: 2 };
const MONTH_PAGES = new Set(['home', 'districts', 'district', 'report', 'present', 'meeting', 'activity', 'exclude']);
let currentPage = 'home';
let currentDistrict = '';
const SHORT_TYPE = { 주일말씀: '주일', 수요말씀: '수요', 구역모임: '구역모임' };
const SHORT_CAT = { 은장회: '은장', 봉사회: '봉사', 어머니회: '어머니', 청년회: '청년' };

function fmt(v) {
  const n = Number(v) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
// 관리자 제외일(A)이거나 구역장이 집회로 표시(B)한 회차는 평균·참석률에서 뺍니다.
function isStatExcluded(s) {
  return statsExcluded.has(s?.날짜) || s?.집회 === true;
}
// 위 선택값: '2026-11'(월) 또는 'Y2026'(연도 전체)
function isYearView(v = elMonth.value) {
  return String(v || '').startsWith('Y');
}
function periodPrefix(v = elMonth.value) {
  return isYearView(v) ? v.slice(1) : v;
}
function scopeOf(v) {
  return isYearView(v) ? 'all' : v;
}
function monthRowsAll() {
  const p = periodPrefix();
  return allSubmissions.filter((s) => s.날짜 && s.날짜.startsWith(p));
}
function monthStatRows() {
  return monthRowsAll().filter((s) => !isStatExcluded(s));
}
function monthGatherings() {
  return monthRowsAll()
    .filter((s) => s.집회 === true)
    .sort((a, b) => (a.날짜 || '').localeCompare(b.날짜 || '') || (a.구역 || '').localeCompare(b.구역 || ''));
}
function monthLabelShort(v) {
  return v ? `${v.slice(0, 4)}년 ${Number(v.slice(5))}월` : '';
}
function emptyMsg(text) {
  return `<div class="empty-msg">${escapeHtml(text)}</div>`;
}

function showPage(page, { district = '', push = true } = {}) {
  if (!PAGE_TITLES[page]) page = 'home';
  currentPage = page;
  if (district) currentDistrict = district;
  currentTab = page === 'daily' ? 'daily' : 'monthly';
  document.querySelectorAll('.page').forEach((el) => el.classList.toggle('active', el.id === `page-${page}`));
  document.body.dataset.depth = String(PAGE_DEPTH[page] ?? 1);
  document.body.dataset.page = page;
  document.getElementById('page-title').textContent =
    page === 'district' && currentDistrict ? currentDistrict : PAGE_TITLES[page];
  document.getElementById('back-btn').hidden = page === 'home';
  document.getElementById('month-pick').hidden = !MONTH_PAGES.has(page);
  if (push) history.pushState({ page, district: currentDistrict }, '', page === 'home' ? '#' : `#${page}`);
  renderCurrentPage();
  window.scrollTo({ top: 0 });
  refreshIcons();
}
function initNavigation() {
  document.querySelectorAll('[data-go]').forEach((btn) => (btn.onclick = () => showPage(btn.dataset.go)));
  document.getElementById('back-btn').onclick = () => {
    if (history.state && history.state.page && history.state.page !== 'home') history.back();
    else showPage('home');
  };
  window.addEventListener('popstate', (e) => {
    const st = e.state || { page: 'home' };
    showPage(st.page || 'home', { district: st.district || '', push: false });
  });
  history.replaceState({ page: 'home' }, '', '#');
  document.body.dataset.depth = '0';
  document.body.dataset.page = 'home';
}
function renderCurrentPage() {
  if (currentPage === 'home') renderHome();
  else if (currentPage === 'requests') renderRequestsPage();
  else if (currentPage === 'districts') renderDistrictsPage();
  else if (currentPage === 'district') renderDistrictPage(currentDistrict);
  else if (currentPage === 'report') renderReportPage();
  else if (currentPage === 'present') renderPresentPage();
  else if (currentPage === 'meeting') renderMeetingPage();
  else if (currentPage === 'activity') renderActivityBoard();
  else if (currentPage === 'exclude') renderExcludePage();
  else if (currentPage === 'daily') renderDaily();
  refreshIcons();
}
// loadAll이 데이터를 받은 뒤 부르는 함수입니다.
function renderMonthly() {
  renderHome();
  if (currentPage !== 'home') renderCurrentPage();
}

function reportFor(district, month = elMonth.value) {
  return reportOf(getMonthlyActivity(district, month));
}
function rosterTotalAll() {
  return ALL_DISTRICTS.reduce((n, d) => n + activeRosterMembers(d).length, 0);
}
// ── 홈 맨 위 숫자·그래프: 누른 모임(주일·수요·구역모임)이 크게 나옵니다. 월간보고·교구 그래프와 같은 숫자를 씁니다.
let homeMeet = 'sunday';
let homeTurn = 0;
async function renderHomeStats() {
  const turn = ++homeTurn;
  const v = elMonth.value;
  const year = isYearView(v);
  const prefix = periodPrefix(v);
  const hero = document.getElementById('home-hero');
  const sub = document.getElementById('home-sub');
  const trend = document.getElementById('home-trend');
  const yearMonths = (y) => Array.from({ length: 12 }, (_, i) => `${y}-${String(i + 1).padStart(2, '0')}`);
  const months = year ? yearMonths(prefix) : [shiftMonthKey(prefix, -1), prefix];
  try {
    if (needsGyoguData(months)) {
      hero.innerHTML = '<div class="loading">불러오는 중...</div>';
      sub.innerHTML = '';
      trend.hidden = true;
      await loadGyoguData(months);
    }
  } catch (e) {
    console.warn('home stats failed', e);
    if (turn === homeTurn) hero.innerHTML = '<div class="loading">불러오지 못했어요. 새로고침해주세요.</div>';
    return;
  }
  if (turn !== homeTurn) return;
  const meets = gyoguSeries({ districts: ALL_DISTRICTS, months, recordOf: gyoguRecordOf }).map((m) => {
    const at = (key) => m.points.find((p) => p.month === key) || { month: key, value: null, missing: [] };
    if (!year) return { ...m, value: at(prefix).value, now: at(prefix), before: at(months[0]) };
    const have = m.points.filter((p) => p.value !== null);
    return { ...m, all: months.map(at), value: m.average ?? (have.length ? Math.round(have.reduce((n, p) => n + p.value, 0) / have.length) : null) };
  });
  const big = meets.find((m) => m.key === homeMeet) || meets[0];
  const total = rosterTotalAll();
  let delta = '';
  // 빠진 구역이 있는 달과 비교하면 늘고 준 게 틀리게 보이므로, 둘 다 다 모였을 때만 보여줍니다.
  if (!year && big.value !== null && big.before.value !== null && !big.now.missing.length && !big.before.missing.length) {
    const d = big.value - big.before.value;
    delta = `<span class="delta">지난달보다 ${d === 0 ? '같음' : `${Math.abs(d)}명 ${d > 0 ? '↑' : '↓'}`}</span>`;
  }
  const people = (n) => (n === null ? '—' : `${n}명`);
  hero.innerHTML = `<small>${year ? `${prefix}년` : `${Number(prefix.slice(5))}월`} ${big.label} 평균 출석</small>
    <div class="big"><b>${people(big.value)}</b>${delta}</div>
    <div class="ratio">${big.value !== null && total ? `전체 ${total}명 중 ${Math.round((big.value / total) * 100)}%` : ''}</div>`;
  sub.innerHTML = meets
    .filter((m) => m !== big)
    .map((m) => `<button type="button" data-meet="${m.key}"><small>${m.label} 평균</small><b>${people(m.value)}</b></button>`)
    .join('');
  sub.querySelectorAll('[data-meet]').forEach((btn) => (btn.onclick = () => {
    homeMeet = btn.dataset.meet;
    renderHomeStats();
  }));
  trend.hidden = !year;
  if (year) {
    const max = Math.max(1, ...big.all.map((p) => p.value || 0));
    trend.innerHTML = `<div class="card-title">월별 ${big.label} 평균</div><div class="trend">${big.all
      .map((p, i) => `<div class="bar ${p.value === null ? 'empty' : barClass(p)}"><b>${p.value ?? ''}</b><span style="height:${p.value === null ? 3 : Math.max(6, Math.round((p.value / max) * 84))}px"></span><em>${i + 1}월</em></div>`)
      .join('')}</div><div class="trend-bands">${periodBands(big.all)
      .map((b) => `<span class="${b.ppt ? 'ppt' : ''}" style="grid-column:${b.start + 1}/span ${b.size}">${b.text}</span>`)
      .join('')}</div>${legendHtml(big.all)}`;
  }
}
function renderHome() {
  const v = elMonth.value;
  const year = isYearView(v);
  const prefix = periodPrefix(v);
  renderHomeStats();

  // 월: 챙길 일 (구역 이름으로)
  const todo = document.getElementById('home-todo');
  const reqCount = allRequests().length;
  const reqBadge = document.getElementById('menu-req-count');
  reqBadge.hidden = !reqCount;
  reqBadge.textContent = reqCount;
  const lines = [];
  const nums = (list) => list.map((d) => d.replace('구역', '')).join(' · ') + '구역';
  if (!year) {
    const checks = ALL_DISTRICTS.map((d) => ({ d, c: districtCheck(d, prefix) }));
    const none = checks.filter((x) => x.c.missingAll).map((x) => x.d);
    const gaps = checks.filter((x) => !x.c.missingAll && x.c.problems.length).map((x) => x.d);
    const reported = ALL_DISTRICTS.filter((d) => reportFor(d, prefix));
    if (none.length) lines.push(['alert-circle', '', `출석 안 올림 · <b>${nums(none)}</b>`, 'districts']);
    if (gaps.length) lines.push(['calendar-minus', '', `빠진 날 있음 · <b>${nums(gaps)}</b>`, 'districts']);
    lines.push(['send', 'info', reported.length
      ? `월간보고 냄 · <b>${nums(reported)}</b>${reported.length < ALL_DISTRICTS.length ? ` <em>(${ALL_DISTRICTS.length - reported.length}곳 아직)</em>` : ''}`
      : '월간보고 · <em>아직 낸 구역이 없어요</em>', 'report']);
  }
  if (reqCount) lines.unshift(['user-check', '', `명단 요청 <b>${reqCount}건</b> 기다리는 중`, 'requests']);
  todo.hidden = !lines.length;
  todo.innerHTML = lines.length
    ? `<div class="card-title">챙길 일</div>${lines.map(([icon, cls, html, go]) => `<button type="button" class="todo-line ${cls}" data-go="${go}"><i data-lucide="${icon}"></i><span>${html}</span></button>`).join('')}`
    : '';
  todo.querySelectorAll('[data-go]').forEach((b) => (b.onclick = () => showPage(b.dataset.go)));
  refreshIcons();
}

// ── 명단 변경 요청 승인 ──
const reqKey = (r) => `${r.district}|${r.type}|${normalizeName(r.name)}|${r.type === 'add' ? r.cat : ''}`;
function allRequests() {
  // 같은 사람에 대한 같은 요청은 한 줄로 묶습니다.
  const groups = new Map();
  ALL_DISTRICTS.forEach((district) => {
    (Array.isArray(allRosters[district]?.변경요청) ? allRosters[district].변경요청 : []).forEach((r) => {
      const item = { ...r, district };
      const key = reqKey(item);
      if (!groups.has(key)) groups.set(key, { ...item, ids: [] });
      groups.get(key).ids.push(r.id);
    });
  });
  return [...groups.values()].sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
}
let rosterPool = [];
async function loadRosterPool() {
  try {
    const snap = await getDoc(doc(db, 'settings', 'rosterPool'));
    rosterPool = snap.exists() && Array.isArray(snap.data().people) ? snap.data().people : [];
  } catch (e) {
    console.warn('pool load failed', e);
  }
  return rosterPool;
}
async function saveRosterPool(next) {
  await setDoc(doc(db, 'settings', 'rosterPool'), { people: next, updatedAt: serverTimestamp() }, { merge: true });
  rosterPool = next;
}
function renderRequestsPage() {
  const list = allRequests();
  const badge = document.getElementById('requests-badge');
  badge.textContent = `${list.length}건`;
  badge.className = `badge ${list.length ? 'badge-no' : 'badge-ok'}`;
  const wrap = document.getElementById('requests-list');
  wrap.innerHTML = list.length
    ? list
        .map((r, i) => {
          const when = r.at ? new Date(r.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
          const kind = r.type === 'add' ? '<span class="chip ok">추가</span>' : '<span class="chip no">빼기</span>';
          const dup = r.ids.length > 1 ? `<span class="req-count">${r.ids.length}번 요청</span>` : '';
          return `<div class="req-item"><div class="req-top">${kind}<b>${escapeHtml(r.district)} · ${escapeHtml(r.name)}</b>${dup}${r.cat ? `<span class="card-hint">${escapeHtml(r.cat)}</span>` : ''}</div>
        <div class="req-meta">${escapeHtml(r.by || '')} ${escapeHtml(when)}</div>
        <div class="req-actions"><button type="button" class="req-no" data-req-i="${i}" data-ok="0">거절</button><button type="button" class="req-ok" data-req-i="${i}" data-ok="1">승인</button></div></div>`;
        })
        .join('')
    : emptyMsg('대기 중인 요청이 없어요.');
  wrap.querySelectorAll('[data-req-i]').forEach((b) => {
    b.onclick = () => decideRosterRequest(list[Number(b.dataset.reqI)], b.dataset.ok === '1');
  });
  renderPool();
  loadRosterPool().then(renderPool);
}
function renderPool() {
  const wrap = document.getElementById('pool-list');
  if (!wrap) return;
  wrap.innerHTML = rosterPool.length
    ? rosterPool
        .map((p, i) => `<button type="button" class="pool-item" data-pool="${i}"><span>${escapeHtml(p.name)}</span><span class="chip">${escapeHtml(p.cat || '')}</span><small>${escapeHtml(p.from || '')}에서 · 눌러서 편성</small></button>`)
        .join('')
    : emptyMsg('없어요.');
  wrap.querySelectorAll('[data-pool]').forEach((b) => (b.onclick = () => placeFromPool(Number(b.dataset.pool))));
}

// 편성 창: { action:'move', district, cat } | { action:'later' } | { action:'remove' } | null
function askPlacement({ name, cat, from = '', allowLater = true, allowRemove = true, sub = '' }) {
  const modal = document.getElementById('place-modal');
  document.getElementById('place-title').textContent = `${name} 님을 어디로 편성할까요?`;
  document.getElementById('place-sub').textContent = sub || (from ? `지금 ${from}` : '편성 대기 중');
  document.getElementById('place-remove').hidden = !allowRemove;
  const catSel = document.getElementById('place-cat');
  catSel.value = cat || '은장회';
  const grid = document.getElementById('place-grid');
  grid.innerHTML = ALL_DISTRICTS.map((d) => `<button type="button" data-to="${d}" ${d === from ? 'disabled' : ''}>${d.replace('구역', '')}</button>`).join('');
  document.getElementById('place-later').hidden = !allowLater;
  modal.classList.add('show');
  return new Promise((resolve) => {
    const done = (v) => {
      modal.classList.remove('show');
      resolve(v);
    };
    grid.querySelectorAll('[data-to]').forEach((b) => (b.onclick = () => done({ action: 'move', district: b.dataset.to, cat: catSel.value })));
    document.getElementById('place-later').onclick = () => done({ action: 'later' });
    document.getElementById('place-remove').onclick = () => {
      if (confirm(`${name} 님을 어느 구역에도 넣지 않고 명단에서 뺄까요?`)) done({ action: 'remove' });
    };
    document.getElementById('place-cancel').onclick = () => done(null);
  });
}

// 구역 명단 하나를 읽어서 고친 뒤 저장합니다.
async function updateRosterDoc(district, change) {
  const ref = doc(db, 'rosters', district);
  const snap = await getDoc(ref);
  const data = snap.exists() ? snap.data() : {};
  const members = normalizeRosterMembers(data.members || [], district).map((m) => ({ ...m }));
  const list = Array.isArray(data.변경요청) ? data.변경요청 : [];
  const extra = change(members, list) || {};
  const payload = { members, updatedAtMs: Date.now(), updatedAt: serverTimestamp(), ...extra };
  await setDoc(ref, payload, { merge: true });
  allRosters[district] = {
    ...(allRosters[district] || {}),
    exists: true,
    members: normalizeRosterMembers(payload.members, district),
    updatedAtMs: payload.updatedAtMs,
    ...(extra.변경요청 ? { 변경요청: extra.변경요청 } : {}),
  };
}
function addOrRevive(members, district, person) {
  const name = normalizeName(person.name);
  const old = (person.id && members.find((m) => String(m.id) === String(person.id)))
    || members.find((m) => normalizeName(m.name) === name && m.active === false);
  if (old) {
    Object.assign(old, { name, cat: person.cat, active: true, leftAt: '', reason: '', ...(person.movedFrom ? { movedFrom: person.movedFrom } : {}) });
    return;
  }
  let id = person.id || legacyMemberId(district, person.cat, name);
  for (let n = 2; members.some((m) => String(m.id) === id); n += 1) id = `${legacyMemberId(district, person.cat, name)}_${n}`;
  members.push({ id, name, cat: person.cat, active: true, joinedAt: localDateKey(), ...(person.movedFrom ? { movedFrom: person.movedFrom } : {}) });
}
async function decideRosterRequest(req, approve) {
  if (!req) return;
  const ids = new Set(req.ids);
  try {
    if (!approve) {
      await updateRosterDoc(req.district, (members, list) => ({ 변경요청: list.filter((r) => !ids.has(r.id)) }));
    } else if (req.type === 'add') {
      // 추가 요청도 어느 구역에 넣을지 먼저 묻습니다.
      const choice = await askPlacement({
        name: req.name, cat: req.cat, allowRemove: false, sub: `${req.district}에서 추가 요청`,
      });
      if (!choice) return;
      await updateRosterDoc(req.district, (members, list) => {
        if (choice.action === 'move' && choice.district === req.district) {
          addOrRevive(members, req.district, { name: req.name, cat: choice.cat });
        }
        return { 변경요청: list.filter((r) => !ids.has(r.id)) };
      });
      if (choice.action === 'move' && choice.district !== req.district) {
        await updateRosterDoc(choice.district, (members) => {
          addOrRevive(members, choice.district, { name: req.name, cat: choice.cat });
        });
      }
      if (choice.action === 'move') alert(`${req.name} 님을 ${choice.district}에 편성했어요.`);
      if (choice.action === 'later') {
        await loadRosterPool();
        await saveRosterPool([...rosterPool, { id: '', name: req.name, cat: req.cat, from: `${req.district} 추가 요청`, at: new Date().toISOString() }]);
      }
    } else {
      const current = rosterMembers(req.district).find((m) => (req.memberId && String(m.id) === String(req.memberId)) || normalizeName(m.name) === normalizeName(req.name));
      const choice = await askPlacement({ name: req.name, cat: current?.cat || req.cat, from: req.district });
      if (!choice) return;
      await moveMember(req.district, { id: current?.id || req.memberId, name: req.name, cat: current?.cat || req.cat }, choice, ids);
    }
    renderHome();
    renderRequestsPage();
  } catch (e) {
    alert('처리하지 못했어요: ' + e.message);
  }
}
// 원래 구역에서 빼고(비활성), 고른 곳(다른 구역 / 편성 대기)으로 보냅니다.
async function moveMember(from, person, choice, clearIds = new Set(), removeReason = '구역장 요청') {
  const reason = choice.action === 'move' ? `${choice.district}으로 이동` : choice.action === 'later' ? '편성 대기' : removeReason;
  if (from) {
    await updateRosterDoc(from, (members, list) => {
      const m = (person.id && members.find((x) => String(x.id) === String(person.id)))
        || members.find((x) => normalizeName(x.name) === normalizeName(person.name) && x.active !== false);
      if (m) Object.assign(m, { active: false, leftAt: localDateKey(), reason });
      return { 변경요청: list.filter((r) => !clearIds.has(r.id)) };
    });
  }
  if (choice.action === 'move') {
    await updateRosterDoc(choice.district, (members) => {
      addOrRevive(members, choice.district, { id: person.id, name: person.name, cat: choice.cat, movedFrom: from || '' });
    });
    alert(`${person.name} 님을 ${choice.district}에 편성했어요.`);
  } else if (choice.action === 'later') {
    await loadRosterPool();
    await saveRosterPool([...rosterPool, { id: person.id || '', name: person.name, cat: person.cat, from: from || '', at: new Date().toISOString() }]);
  }
}
async function placeFromPool(index) {
  const p = rosterPool[index];
  if (!p) return;
  const choice = await askPlacement({ name: p.name, cat: p.cat, from: '', allowLater: false });
  if (!choice) return;
  try {
    if (choice.action === 'move') {
      await updateRosterDoc(choice.district, (members) => {
        addOrRevive(members, choice.district, { id: p.id, name: p.name, cat: choice.cat, movedFrom: p.from || '' });
      });
    }
    await saveRosterPool(rosterPool.filter((_, i) => i !== index));
    renderRequestsPage();
    if (choice.action === 'move') alert(`${p.name} 님을 ${choice.district}에 편성했어요.`);
  } catch (e) {
    alert('처리하지 못했어요: ' + e.message);
  }
}

const md = (date) => `${Number(date.slice(5, 7))}/${Number(date.slice(8))}`;
// 구역 하나의 이 달 제출 상태를 쉬운 말로 정리합니다. 오늘 이후 날짜와 제외일은 따지지 않습니다.
function districtCheck(district, month = elMonth.value) {
  const today = localDateKey();
  const rows = allSubmissions.filter((s) => s.구역 === district && String(s.날짜 || '').startsWith(month));
  const problems = [];
  if (!rows.length) {
    return { missingAll: true, short: '미제출', problems: ['이 달에 출석을 한 번도 올리지 않았어요.'] };
  }
  [['주일말씀', 0], ['수요말씀', 3]].forEach(([type, weekday]) => {
    const due = datesInMonthByWeekday(month, weekday).filter((d) => d <= today && !statsExcluded.has(d));
    if (!due.length) return;
    const have = new Set(rows.filter((s) => s.모임 === type).map((s) => s.날짜));
    const missing = due.filter((d) => !have.has(d));
    if (missing.length) {
      problems.push({
        short: `${SHORT_TYPE[type]} ${due.length - missing.length}/${due.length}회`,
        text: `${type} ${due.length}번 중 ${due.length - missing.length}번만 올렸어요. 빠진 날: ${missing.map(md).join(', ')}`,
      });
    }
  });
  const monthOver = month < localMonthKey();
  if (monthOver && !rows.some((s) => s.모임 === '구역모임')) {
    problems.push({ short: '구역모임 없음', text: '구역모임 기록이 한 번도 없어요.' });
  }
  rows.forEach((s) => {
    const want = s.모임 === '주일말씀' ? 0 : s.모임 === '수요말씀' ? 3 : null;
    if (want !== null && dayOfDateKey(s.날짜) !== want && !s.요일예외) {
      const wd = ['일', '월', '화', '수', '목', '금', '토'][dayOfDateKey(s.날짜)];
      problems.push({
        short: `${md(s.날짜)} 요일 확인`,
        text: `${md(s.날짜)}(${wd})에 ${s.모임}으로 올렸어요. 날짜나 모임 종류가 맞는지 확인해주세요.`,
      });
    }
  });
  return {
    missingAll: false,
    short: problems.length ? problems[0].short + (problems.length > 1 ? ` 외 ${problems.length - 1}` : '') : '',
    problems: problems.map((p) => p.text),
  };
}
function renderDistrictsPage() {
  if (isYearView()) {
    document.getElementById('district-list').innerHTML = emptyMsg('위에서 월을 골라주세요.');
    return;
  }
  const wrap = document.getElementById('district-list');
  const month = elMonth.value;
  const audit = buildStatsAudit(month);
  if (!audit) {
    wrap.innerHTML = emptyMsg('월을 선택해주세요.');
    return;
  }
  const gyogu = currentGyogu;
  const tabs = `<div class="gyogu-tabs">${[1, 2, 3, 4].map((g) => `<button type="button" class="gyogu-tab ${g === gyogu ? 'on' : ''}" data-gyogu="${g}">${g}교구</button>`).join('')}</div>`;
  const body = audit.districtRows
    .filter((row) => Math.floor(parseInt(row.district, 10) / 10) === gyogu)
    .map((row) => {
      const check = districtCheck(row.district, month);
      const avg = (t) => (row.meets[t]?.avg === null || row.meets[t]?.avg === undefined ? '—' : fmt(row.meets[t].avg));
      const chip = check.missingAll
        ? '<span class="chip no">미제출</span>'
        : check.problems.length
          ? `<span class="chip warn">${escapeHtml(check.short)}</span>`
          : '<span class="chip ok">정상</span>';
      return `<tr class="tap" data-district="${escapeHtml(row.district)}"><td class="left">${escapeHtml(row.district)}</td><td>${avg('주일말씀')}</td><td>${avg('수요말씀')}</td><td>${avg('구역모임')}</td><td>${row.total || '—'}</td><td>${chip}</td></tr>`;
    })
    .join('');
  wrap.innerHTML = `${tabs}<table class="t"><thead><tr><th class="left">구역</th><th>주일</th><th>수요</th><th>구역모임</th><th>총원</th><th>상태</th></tr></thead><tbody>${body}</tbody></table><p class="hint">숫자는 평균 출석 인원이에요. 구역을 누르면 명단과 자세한 내용을 볼 수 있어요.</p><div id="gyogu-stats"></div>`;
  wrap.querySelectorAll('[data-gyogu]').forEach((b) => (b.onclick = () => { currentGyogu = Number(b.dataset.gyogu); renderDistrictsPage(); }));
  wrap.querySelectorAll('[data-district]').forEach((tr) =>
    (tr.onclick = () => showPage('district', { district: tr.dataset.district })),
  );
  renderGyoguStats();
}
// ── 교구별 매월 출석 그래프 ──
const gyoguPast = { activities: null, subs: new Map() }; // 지난달들 자료 (한 번 받아두고 씀)
let gyoguLoad = 0;
function gyoguRecordOf(district, key) {
  const activityOf = (k) => getMonthlyActivity(district, k)
    || gyoguPast.activities.find((x) => x.구역 === district && x.월 === k) || null;
  const baseline = ZONE_BASELINE_STATS[district];
  const record = monthRecord(key, {
    reportOf: (k) => reportOf(activityOf(k)),
    baseline,
    computed: (k) => {
      const rows = (submissionCache.get(k) || submissionCache.get('all') || gyoguPast.subs.get(k) || [])
        .filter((r) => (r.구역 || r._pathDistrict) === district && String(r.날짜 || '').startsWith(k));
      if (!rows.length) return null;
      return recordFromStats(calculateMonthlyFormStats({
        district,
        month: k,
        submissions: rows.map((r) => ({ ...r, 구역: district })),
        roster: rosterMembers(district),
        rosterTotal: activeRosterMembers(district).length,
        monthlyActivity: activityOf(k),
        isExcluded: (date) => statsExcluded.has(date),
      }), activityOf(k));
    },
  });
  return record && record === baseline?.months?.[key] ? { ...record, ppt: true } : record;
}
const missingSubs = (months) =>
  months.filter((k) => k <= localMonthKey() && !submissionCache.has(k) && !submissionCache.has('all') && !gyoguPast.subs.has(k));
const needsGyoguData = (months) => !gyoguPast.activities || missingSubs(months).length > 0;
async function loadGyoguData(months) {
  const [activities] = await Promise.all([
    gyoguPast.activities || fetchAdminMonthlyActivities('all'),
    ...missingSubs(months).map(async (k) => {
      const rows = await fetchAdminSubmissions(k);
      if (rows.loadWarnings?.length) throw new Error(rows.loadWarnings.join(', ')); // 일부만 받은 숫자는 보여주지 않습니다.
      gyoguPast.subs.set(k, rows);
    }),
  ]);
  gyoguPast.activities = activities;
}
async function renderGyoguStats() {
  const box = document.getElementById('gyogu-stats');
  if (!box) return;
  const turn = ++gyoguLoad;
  const months = lastMonths(elMonth.value);
  try {
    if (needsGyoguData(months)) {
      box.innerHTML = '<div class="empty-msg">불러오는 중…</div>';
      await loadGyoguData(months);
    }
  } catch (e) {
    console.warn('gyogu stats failed', e);
    if (turn === gyoguLoad) box.innerHTML = emptyMsg('불러오지 못했어요. 새로고침해주세요.');
    return;
  }
  if (turn !== gyoguLoad || !box.isConnected) return; // 그사이 다른 교구·달을 눌렀으면 그쪽을 따릅니다.
  const districts = ALL_DISTRICTS.filter((d) => Math.floor(parseInt(d, 10) / 10) === currentGyogu);
  const meets = gyoguSeries({ districts, months, recordOf: gyoguRecordOf });
  const total = districts.reduce((n, d) => n + activeRosterMembers(d).length, 0);
  box.innerHTML = `<div class="gy-title">${currentGyogu}교구 매월 출석<span>총원 ${total}명</span></div>${meets.map(gyoguChartHtml).join('')}${legendHtml(meets.flatMap((m) => m.points))}`;
}
// ── 구역 상세: 명단 (관리자가 바로 넣고·빼고·옮김) ──
function rosterCardHtml(district) {
  const members = rosterMembers(district);
  const active = members.filter((m) => m.active !== false);
  const off = members.filter((m) => m.active === false);
  const groups = CAT_NAMES.map((cat) => {
    const people = active.filter((m) => (m.cat || '은장회') === cat).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
    return `<div class="r-group"><div class="r-head"><b>${cat}</b><span>${people.length}명</span><button type="button" class="r-add" data-add-cat="${cat}">+ 추가</button></div>
      <div class="r-chips">${people.map((m) => `<button type="button" class="r-chip" data-member="${escapeHtml(m.id)}">${escapeHtml(m.name)}</button>`).join('') || '<span class="r-empty">없음</span>'}</div></div>`;
  }).join('');
  const offHtml = off.length
    ? `<details class="r-off"><summary>빠진 사람 ${off.length}명</summary><div class="r-chips">${off
        .map((m) => `<button type="button" class="r-chip off" data-revive="${escapeHtml(m.id)}">${escapeHtml(m.name)}<small>${escapeHtml(m.reason || '')}</small></button>`)
        .join('')}</div></details>`
    : '';
  return `<div class="card"><div class="card-title">명단 <span class="card-hint">총원 ${active.length}명</span></div>${groups}${offHtml}<p class="hint">이름을 누르면 옮기기·회 바꾸기·빼기를 할 수 있어요.</p></div>`;
}
function bindRosterCard(wrap, district) {
  wrap.querySelectorAll('[data-member]').forEach((b) => (b.onclick = () => openMemberActions(district, b.dataset.member)));
  wrap.querySelectorAll('[data-add-cat]').forEach((b) => (b.onclick = () => adminAddMember(district, b.dataset.addCat)));
  wrap.querySelectorAll('[data-revive]').forEach((b) => (b.onclick = () => adminReviveMember(district, b.dataset.revive)));
}
async function rosterAction(work) {
  try {
    await work();
    renderDistrictPage(currentDistrict);
    renderHome();
  } catch (e) {
    alert('저장하지 못했어요: ' + e.message);
  }
}
function adminAddMember(district, cat) {
  const raw = prompt(`${district} ${cat}에 추가할 이름 (한글)`, '');
  if (raw === null) return;
  const name = normalizeName(raw);
  if (!isHangulName(name)) {
    alert('이름은 한글로만 적어주세요.');
    return;
  }
  if (activeRosterMembers(district).some((m) => normalizeName(m.name) === name)
    && !confirm(`${name} 님은 이미 ${district}에 있어요. 그래도 추가할까요?`)) return;
  rosterAction(() => updateRosterDoc(district, (members) => { addOrRevive(members, district, { name, cat }); }));
}
function adminReviveMember(district, id) {
  const m = rosterMembers(district).find((x) => String(x.id) === String(id));
  if (!m || !confirm(`${m.name} 님을 ${district} 명단에 다시 넣을까요?`)) return;
  rosterAction(() => updateRosterDoc(district, (members) => {
    const t = members.find((x) => String(x.id) === String(id));
    if (t) Object.assign(t, { active: true, leftAt: '', reason: '' });
  }));
}
function openMemberActions(district, id) {
  const m = rosterMembers(district).find((x) => String(x.id) === String(id));
  if (!m) return;
  const modal = document.getElementById('member-modal');
  document.getElementById('member-title').textContent = `${m.name} 님`;
  document.getElementById('member-sub').textContent = `${district} · ${m.cat || '은장회'}`;
  const chips = document.getElementById('member-cats');
  chips.innerHTML = CAT_NAMES.map((c) => `<button type="button" class="${c === (m.cat || '은장회') ? 'on' : ''}" data-cat="${c}">${c}</button>`).join('');
  modal.classList.add('show');
  const close = () => modal.classList.remove('show');
  chips.querySelectorAll('[data-cat]').forEach((b) => (b.onclick = () => {
    if (b.dataset.cat === (m.cat || '은장회')) return;
    close();
    rosterAction(() => updateRosterDoc(district, (members) => {
      const t = members.find((x) => String(x.id) === String(id));
      if (t) t.cat = b.dataset.cat;
    }));
  }));
  document.getElementById('member-move').onclick = async () => {
    close();
    const choice = await askPlacement({ name: m.name, cat: m.cat, from: district, allowRemove: false });
    if (choice) rosterAction(() => moveMember(district, { id: m.id, name: m.name, cat: m.cat }, choice));
  };
  document.getElementById('member-remove').onclick = () => {
    if (!confirm(`${m.name} 님을 ${district} 명단에서 뺄까요?\n예전 출석 기록은 남아요.`)) return;
    close();
    rosterAction(() => moveMember(district, { id: m.id, name: m.name, cat: m.cat }, { action: 'remove' }, new Set(), '관리자 정리'));
  };
  document.getElementById('member-cancel').onclick = close;
}

let currentGyogu = 1;
function renderDistrictPage(district) {
  const wrap = document.getElementById('district-detail');
  if (!district) {
    wrap.innerHTML = emptyMsg('구역을 선택해주세요.');
    return;
  }
  const month = elMonth.value;
  const audit = buildStatsAudit(month);
  const row = audit?.districtRows.find((r) => r.district === district);
  const check = districtCheck(district, month);
  const all = monthRowsAll()
    .filter((s) => s.구역 === district)
    .sort((a, b) => (a.날짜 || '').localeCompare(b.날짜 || '') || (a.모임 || '').localeCompare(b.모임 || ''));
  const stat = all.filter((s) => !isStatExcluded(s));
  const total = row?.total || 0;
  const meetBody = MEETING_TYPES.map((t) => {
    const m = row?.meets[t];
    const rate = m?.pct === null || m?.pct === undefined ? '—' : `${Math.round(m.pct * 100)}%`;
    return `<tr><td class="left">${SHORT_TYPE[t]}</td><td>${m ? `${m.n}/${m.expected}` : '—'}</td><td>${m?.avg === null || m?.avg === undefined ? '—' : fmt(m.avg)}</td><td>${rate}</td></tr>`;
  }).join('');
  const catBody = MEETING_TYPES.map((t) => {
    const of = stat.filter((s) => s.모임 === t);
    const cells = CAT_NAMES.map((c) => `<td>${of.length ? fmt(of.reduce((a, s) => a + getCategoryCount(s, c), 0) / of.length) : '—'}</td>`).join('');
    return `<tr><td class="left">${SHORT_TYPE[t]}</td>${cells}</tr>`;
  }).join('');
  const sessions = all
    .map((s) => {
      const present = getSubmissionTotal(s);
      const tag = s.집회 === true ? '<span class="chip warn">집회</span>' : statsExcluded.has(s.날짜) ? '<span class="chip">제외일</span>' : '';
      return `<tr class="tap" data-id="${escapeHtml(s.id)}"><td class="left">${Number(s.날짜.slice(5, 7))}/${Number(s.날짜.slice(8))}</td><td>${SHORT_TYPE[s.모임] || escapeHtml(s.모임)}</td><td>${present}</td><td>${tag}</td></tr>`;
    })
    .join('');
  wrap.innerHTML = `
    <div class="mini-kpis"><div><small>총원</small><b>${total || '—'}</b></div><div><small>제출</small><b>${all.length}회</b></div><div><small>상태</small><b class="${check.problems.length ? 'warn-text' : 'ok-text'}">${check.problems.length ? (check.missingAll ? '미제출' : '확인') : '정상'}</b></div></div>
    <div class="check-box ${check.problems.length ? 'warn' : 'ok'}">${check.problems.length
      ? `<b>${check.missingAll ? '아직 올린 기록이 없어요' : '이런 게 빠졌어요'}</b><ul>${check.problems.map((t) => `<li>${escapeHtml(t)}</li>`).join('')}</ul>`
      : '<b>빠진 날 없이 잘 올렸어요.</b>'}</div>
    ${rosterCardHtml(district)}
    <div class="card"><div class="card-title">모임별 <span class="card-hint">${escapeHtml(monthLabelShort(month))}</span></div>
      <table class="t"><thead><tr><th class="left">모임</th><th>회차</th><th>평균</th><th>참석률</th></tr></thead><tbody>${meetBody}</tbody></table></div>
    <div class="card"><div class="card-title">회별 평균</div>
      <table class="t"><thead><tr><th class="left">모임</th>${CAT_NAMES.map((c) => `<th>${SHORT_CAT[c]}</th>`).join('')}</tr></thead><tbody>${catBody}</tbody></table></div>
    <div class="card"><div class="card-title">제출 기록</div>
      ${sessions ? `<table class="t"><thead><tr><th class="left">날짜</th><th>모임</th><th>출석</th><th></th></tr></thead><tbody>${sessions}</tbody></table><p class="hint">줄을 누르면 수정할 수 있어요.</p>` : emptyMsg('이 달 제출 기록이 없어요.')}</div>`;
  wrap.querySelectorAll('tr[data-id]').forEach((tr) => {
    const s = all.find((x) => String(x.id) === tr.dataset.id);
    tr.onclick = () => s && openPinModal(() => openEditModal(s));
  });
  bindRosterCard(wrap, district);
}

let reportRows = [];
function renderReportPage() {
  if (isYearView()) {
    document.getElementById('report-wrap').innerHTML = emptyMsg('위에서 월을 골라주세요.');
    return;
  }
  const month = elMonth.value;
  reportRows = ALL_DISTRICTS.map((district) => ({ district, report: reportFor(district, month) }));
  const wrap = document.getElementById('report-wrap');
  const badge = document.getElementById('report-badge');
  const done = reportRows.filter((r) => r.report);
  badge.textContent = `${done.length} / ${reportRows.length}`;
  badge.className = `badge ${done.length === reportRows.length ? 'badge-ok' : 'badge-no'}`;
  const num = (v) => (v === undefined || v === null ? '—' : escapeHtml(v));
  const body = reportRows
    .map(({ district, report: r }) => {
      if (!r) return `<tr class="muted-row"><td class="left">${escapeHtml(district)}</td><td colspan="6"><span class="chip no">미제출</span></td></tr>`;
      const when = r.제출일시 ? new Date(r.제출일시).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
      const detail = `<div class="rep-who">${escapeHtml([r.작성자, when].filter(Boolean).join(' · '))}</div>${summaryBoxes({
        sunday: r.주일말씀, sundayByCat: r.주일말씀회별,
        wednesday: r.수요말씀, wednesdayByCat: r.수요말씀회별,
        gathering: r.구역모임, gatheringByCat: r.구역모임회별,
      })}${['전도', '심방'].map((kind) => {
        const people = (getMonthlyActivity(district, month)?.[kind] || []).filter((v) => v?.이름);
        const count = people.length || Number(r[kind]) || 0;
        if (!count) return '';
        return `<div class="rep-act ${kind === '전도' ? 'ev' : 'vi'}"><div class="rep-act-head"><b>${kind}</b><span>${count}명</span></div>${people.map((v) => activityPersonHtml(kind, v)).join('')}</div>`;
      }).join('')}`;
      const g = `g${Math.floor(parseInt(district, 10) / 10)}`;
      const few = (v) => `<td class="${Number(v) ? '' : 'zero'}">${num(v)}</td>`;
      return `<tr class="tap ${g}" data-report="${escapeHtml(district)}"><td class="left">${escapeHtml(district)}<small>${escapeHtml(r.작성자 || '')} ▾</small></td><td>${num(r.주일말씀)}</td><td>${num(r.수요말씀)}</td><td>${num(r.구역모임)}</td><td>${num(r.총원)}</td>${few(r.전도)}${few(r.심방)}</tr><tr class="report-open ${g}" data-report-detail="${escapeHtml(district)}" hidden><td colspan="7">${detail}</td></tr>`;
    })
    .join('');
  const t = reportTotals(done);
  const total = `<tr class="total-row"><td class="left">합계</td><td>${t.주일말씀}</td><td>${t.수요말씀}</td><td>${t.구역모임}</td><td>${t.총원}</td><td>${t.전도}</td><td>${t.심방}</td></tr>`;
  wrap.innerHTML = `<table class="t rep"><thead><tr><th class="left">구역</th><th>주일</th><th>수요</th><th>모임</th><th>총원</th><th>전도</th><th>심방</th></tr></thead><tbody>${body}${total}</tbody></table>`;
  wrap.querySelectorAll('[data-report]').forEach((tr) => {
    tr.onclick = () => {
      const open = wrap.querySelector(`[data-report-detail="${CSS.escape(tr.dataset.report)}"]`);
      if (open) open.hidden = !open.hidden;
      tr.classList.toggle('opened', open && !open.hidden);
    };
  });
}
// ── 구역발표: 위에서 고른 달 = 발표 달 = 활동 달 (계획은 다음 달, 통계는 전달까지) ──
let presentPick = { month: '', set: new Set() };

function renderPresentPage() {
  const wrap = document.getElementById('present-wrap');
  const badge = document.getElementById('present-badge');
  const btn = document.getElementById('present-ppt-btn');
  if (isYearView()) {
    wrap.innerHTML = emptyMsg('위에서 월을 골라주세요.');
    btn.hidden = true;
    return;
  }
  const month = elMonth.value;
  const rows = ALL_DISTRICTS.map((district) => ({ district, present: presentOf(getMonthlyActivity(district, month)) }));
  const done = rows.filter((r) => r.present);
  document.getElementById('present-title').textContent = `${zoneMonthLabel(month)} 구역발표`;
  badge.textContent = `${done.length} / ${rows.length}`;
  badge.className = `badge ${done.length === rows.length ? 'badge-ok' : 'badge-no'}`;
  if (presentPick.month !== month) presentPick = { month, set: new Set() };
  const picked = presentPick.set;
  wrap.innerHTML = `<div class="present-grid">${rows
    .map(({ district, present: p }) => {
      const cls = p ? (p.수정요청 ? ' fix' : ' done') + (picked.has(district) ? ' sel' : '') : '';
      const sub = p ? (p.수정요청 ? '수정 요청' : p.작성자 || '제출') : '미제출';
      const view = p ? `<button type="button" class="present-view-btn" aria-label="${escapeHtml(district)} 내용 보기">내용 보기</button>` : '';
      return `<div class="present-cell${cls}" data-present="${escapeHtml(district)}"><b>${escapeHtml(district)}</b><span>${escapeHtml(sub)}</span>${view}</div>`;
    })
    .join('')}</div>`;
  // 누르면 선택/해제, 눈 모양은 내용 보기
  wrap.querySelectorAll('.present-cell.done, .present-cell.fix').forEach((el) => {
    const district = el.dataset.present;
    el.onclick = () => {
      if (picked.has(district)) picked.delete(district);
      else picked.add(district);
      renderPresentPage();
    };
    el.querySelector('.present-view-btn').onclick = (e) => {
      e.stopPropagation();
      openPresentModal(district, month);
    };
  });
  refreshIcons();
  btn.hidden = false;
  btn.disabled = !done.length;
  btn.querySelector('span').textContent = picked.size
    ? `선택한 ${picked.size}개 구역 PPT 받기`
    : done.length
      ? `전체 PPT 받기 (${done.length}개 구역)`
      : 'PPT 받기';
}

function openPresentModal(district, month) {
  const activity = getMonthlyActivity(district, month);
  const p = livePresent(presentOf(activity), activity);
  if (!p) return;
  const modal = document.getElementById('present-modal');
  document.getElementById('present-modal-title').textContent = `${district} · ${zoneMonthLabel(month)} 구역발표`;
  document.getElementById('present-view').innerHTML =
    (p.수정요청 ? `<div class="pv-note">수정 요청함: ${escapeHtml(p.수정요청.메모 || '')}</div>` : '') +
    activityLines(p, month)
      .filter((x) => x.kind !== 'blank')
      .map((x) => (x.kind === 'head' ? `<h4>${escapeHtml(x.text)}</h4>` : `<p${x.kind === 'sub' ? ' class="pv-sub"' : ''}>${escapeHtml(x.text.trim())}</p>`))
      .join('') +
    `<p style="margin-top:8px;color:#8a979c;font-size:.78rem">${escapeHtml(p.작성자 || '')} · ${p.제출일시 ? new Date(p.제출일시).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''}</p>`;
  const box = document.getElementById('present-fix-box');
  const text = document.getElementById('present-fix-text');
  box.hidden = true;
  text.value = '';
  document.getElementById('present-close').onclick = () => modal.classList.remove('show');
  document.getElementById('present-fix-btn').onclick = () => {
    box.hidden = false;
    text.focus();
  };
  document.getElementById('present-fix-send').onclick = async () => {
    const memo = text.value.replace(/\s+/g, ' ').trim();
    if (!memo) {
      text.focus();
      return;
    }
    const 수정요청 = { 메모: memo, 시각: new Date().toISOString() };
    try {
      await setDoc(doc(db, 'monthlyActivities', district, 'months', month), { 구역발표: { 수정요청 } }, { merge: true });
      const row = getMonthlyActivity(district, month);
      if (row?.구역발표) row.구역발표.수정요청 = 수정요청;
      modal.classList.remove('show');
      renderPresentPage();
      alert(`${district}에 수정 요청을 보냈어요.`);
    } catch (e) {
      alert('보내지 못했어요: ' + e.message);
    }
  };
  modal.classList.add('show');
}

function loadScript(src, globalName) {
  if (window[globalName]) return Promise.resolve(window[globalName]);
  return new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = src;
    el.onload = () => (window[globalName] ? resolve(window[globalName]) : reject(new Error('불러오기 실패')));
    el.onerror = () => reject(new Error('불러오기 실패'));
    document.head.appendChild(el);
  });
}

async function downloadPresentPpt() {
  const btn = document.getElementById('present-ppt-btn');
  const label = btn.querySelector('span');
  const before = label.textContent;
  const month = elMonth.value;
  const statsMonth = shiftMonthKey(month, -1);
  btn.disabled = true;
  label.textContent = 'PPT 만드는 중...';
  try {
    const [JSZip, template, activities] = await Promise.all([
      loadScript('./vendor/jszip.min.js', 'JSZip'),
      fetch('./assets/zone-template.pptx', { cache: 'no-cache' }).then((r) => {
        if (!r.ok) throw new Error('PPT 서식을 불러오지 못했어요.');
        return r.arrayBuffer();
      }),
      fetchAdminMonthlyActivities('all'),
    ]);
    const activityOf = (d, key) => activities.find((x) => x.구역 === d && x.월 === key) || null;
    // 통계표에 비는 달은 그 달 출석 기록으로 계산합니다. (필요한 달만 받아옴)
    const subsByMonth = new Map();
    const needMonths = tableMonthKeys(statsMonth).filter((key) => key <= statsMonth);
    await Promise.all(
      needMonths.map(async (key) => {
        const cached = submissionCache.get(key);
        subsByMonth.set(key, cached || (await fetchAdminSubmissions(key).catch(() => [])));
      }),
    );
    const picked = presentPick.month === month ? presentPick.set : new Set();
    const zones = ALL_DISTRICTS.map((district) => {
      if (picked.size && !picked.has(district)) return null;
      const present = livePresent(presentOf(activityOf(district, month)), activityOf(district, month));
      if (!present) return null;
      const roster = rosterMembers(district);
      const history = buildHistory({
        statsMonth,
        reportOf: (key) => reportWithLiveCounts(reportOf(activityOf(district, key)), activityOf(district, key)),
        baseline: ZONE_BASELINE_STATS[district],
        computed: (key) => {
          const rows = (subsByMonth.get(key) || []).filter((r) => (r.구역 || r._pathDistrict) === district && String(r.날짜 || '').startsWith(key));
          if (!rows.length) return null;
          const stats = calculateMonthlyFormStats({
            district,
            month: key,
            submissions: rows.map((r) => ({ ...r, 구역: district })),
            roster,
            rosterTotal: activeRosterMembers(district).length,
            monthlyActivity: activityOf(district, key),
            isExcluded: (date) => statsExcluded.has(date),
          });
          return recordFromStats(stats, activityOf(district, key));
        },
      });
      return { zoneName: district, present, totalMembers: activeRosterMembers(district).length, history };
    }).filter(Boolean);
    const blob = await buildZonePresentationPpt({ JSZip, template, presentMonth: month, zones });
    const present = month;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const suffix = !picked.size ? '' : zones.length === 1 ? ` ${zones[0].zoneName}` : ` ${zones.length}개 구역`;
    a.download = `${present.slice(0, 4)}년 ${zoneMonthLabel(present)} 구역발표${suffix}.pptx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (e) {
    console.warn('present ppt failed', e);
    alert('PPT를 만들지 못했어요: ' + e.message);
  } finally {
    btn.disabled = false;
    label.textContent = before;
  }
}

function reportTotals(rows) {
  const keys = ['주일말씀', '수요말씀', '구역모임', '총원', '전도', '심방'];
  return Object.fromEntries(keys.map((k) => [k, rows.reduce((n, r) => n + (Number(r.report?.[k]) || 0), 0)]));
}

function renderMeetingPage() {
  const rows = monthStatRows();
  const all = monthRowsAll();
  const { typeStats, catStats } = summarizeRows(rows);
  const meetBody = MEETING_TYPES.map((type) => {
    const st = typeStats[type];
    const dates = new Set(rows.filter((s) => s.모임 === type).map((s) => s.날짜));
    const avg = dates.size ? st.present / dates.size : 0;
    const submitRate = safeRate(all.filter((s) => s.모임 === type).length, expectedSubmissionCount(all, type));
    return `<tr><td class="left">${SHORT_TYPE[type]}</td><td>${fmt(avg)}</td><td>${safeRate(st.present, st.registered)}%</td><td>${submitRate}%</td></tr>`;
  }).join('');
  document.getElementById('meeting-stats-wrap').innerHTML = rows.length
    ? `<table class="t"><thead><tr><th class="left">모임</th><th>평균 출석</th><th>참석률</th><th>제출률</th></tr></thead><tbody>${meetBody}</tbody></table><p class="hint">평균 출석은 하루 전체 구역 합계예요.</p>`
    : emptyMsg('이 달 기록이 없어요.');
  const catBody = CAT_NAMES.map((cat) => {
    const st = catStats[cat];
    return `<tr><td class="left">${cat}</td><td>${fmt(st.submissions ? st.present / st.submissions : 0)}</td><td>${safeRate(st.present, st.registered)}%</td></tr>`;
  }).join('');
  document.getElementById('category-stats-wrap').innerHTML = rows.length
    ? `<table class="t"><thead><tr><th class="left">회</th><th>평균 출석</th><th>참석률</th></tr></thead><tbody>${catBody}</tbody></table>`
    : emptyMsg('이 달 기록이 없어요.');
}

function renderExcludePage() {
  if (isYearView()) {
    document.getElementById('gathering-list').innerHTML = emptyMsg('위에서 월을 골라주세요.');
    document.getElementById('stats-date-chips').innerHTML = '';
    return;
  }
  const month = elMonth.value;
  const chips = document.getElementById('stats-date-chips');
  const dates = [...new Set([...datesInMonthByWeekday(month, 0), ...datesInMonthByWeekday(month, 3)])].sort();
  chips.innerHTML = dates
    .map((date) => {
      const on = statsExcluded.has(date);
      const wd = ['일', '월', '화', '수', '목', '금', '토'][dayOfDateKey(date)];
      return `<button type="button" class="date-chip ${on ? 'on' : ''}" data-ex-date="${date}">${Number(date.slice(8))}일 ${wd}${on ? `<small>${escapeHtml(statsExcluded.get(date))}</small>` : ''}</button>`;
    })
    .join('');
  chips.querySelectorAll('[data-ex-date]').forEach((b) => (b.onclick = () => openPinModal(() => toggleStatsExcludedDate(b.dataset.exDate))));
  const list = monthGatherings();
  const wrap = document.getElementById('gathering-list');
  wrap.innerHTML = list.length
    ? `<table class="t"><thead><tr><th class="left">구역</th><th>날짜</th><th>모임</th><th></th></tr></thead><tbody>${list
        .map((s) => `<tr><td class="left">${escapeHtml(s.구역)}</td><td>${Number(s.날짜.slice(5, 7))}/${Number(s.날짜.slice(8))}</td><td>${SHORT_TYPE[s.모임] || escapeHtml(s.모임)}</td><td><button type="button" class="mini-btn" data-ungather="${escapeHtml(s.구역)}|${escapeHtml(s.id)}">해제</button></td></tr>`)
        .join('')}</tbody></table>`
    : emptyMsg('이 달은 없어요.');
  wrap.querySelectorAll('[data-ungather]').forEach((b) => {
    const [district, id] = b.dataset.ungather.split('|');
    b.onclick = () => openPinModal(() => clearGathering(district, id));
  });
}
async function toggleStatsExcludedDate(date) {
  if (statsExcluded.has(date)) {
    if (!confirm(`${date} 제외를 풀까요?`)) return;
    statsExcluded.delete(date);
  } else {
    const reason = prompt(`${date} 제외 사유 (예: 집회, 수양회)`, '집회');
    if (reason === null) return;
    statsExcluded.set(date, String(reason).trim() || '집회');
  }
  try {
    const excluded = [...statsExcluded.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([d, r]) => ({ date: d, reason: r }));
    await setDoc(doc(db, 'settings', 'stats'), { excluded, updatedAt: serverTimestamp() }, { merge: true });
  } catch (e) {
    alert('제외일 저장 실패: ' + e.message);
  }
  renderMonthly();
}
async function clearGathering(district, id) {
  const s = allSubmissions.find((x) => x.구역 === district && String(x.id) === id);
  if (!s || !confirm(`${district} ${s.날짜} ${s.모임}의 집회 표시를 풀까요?\n다시 통계에 들어갑니다.`)) return;
  try {
    await setDoc(doc(db, 'submissions', district, 'records', id), { 집회: false }, { merge: true });
    s.집회 = false;
    renderMonthly();
  } catch (e) {
    alert('해제 실패: ' + e.message);
  }
}

function renderDaily() {
  const date = elDate.value,
    type = elType.value,
    todayData = {};
  allSubmissions.forEach((s) => {
    if (s.날짜 === date && s.모임 === type) todayData[s.구역] = s;
  });
  const count = Object.keys(todayData).length,
    badge = document.getElementById('submit-badge');
  badge.textContent = `${count}개 제출`;
  badge.className = `badge ${count ? 'badge-ok' : 'badge-no'}`;
  renderDistrictTable(todayData);
  renderTotal(todayData);
  refreshIcons();
}
function renderDistrictTable(todayData) {
  let html =
    '<table class="t district-table"><thead><tr><th>구역</th><th>은장</th><th>봉사</th><th>어머니</th><th>청년</th><th>합계</th></tr></thead><tbody>';
  ALL_DISTRICTS.forEach((d) => {
    const s = todayData[d];
    if (!s) {
      html += `<tr><td>${d}</td><td colspan="5" class="not-submitted">미제출</td></tr>`;
    } else {
      const vals = CAT_NAMES.map((c) => getCategoryCount(s, c)),
        total = vals.reduce((a, b) => a + b, 0);
      let time = '';
      if (s.제출시간?.toDate) {
        const t = s.제출시간.toDate();
        time = `<span class="submit-time">${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}</span>`;
      }
      html += `<tr class="has-data" data-id="${escapeHtml(s.id)}"><td>${d}${time}</td><td class="td-eun">${vals[0]}</td><td class="td-bong">${vals[1]}</td><td class="td-mom">${vals[2]}</td><td class="td-youth">${vals[3]}</td><td class="td-total">${total}</td></tr>`;
    }
  });
  html += '</tbody></table>';
  const wrap = document.getElementById('district-table-wrap');
  wrap.innerHTML = html;
  wrap.querySelectorAll('.has-data').forEach((tr) => {
    const s = Object.values(todayData).find((x) => x.id === tr.dataset.id);
    tr.addEventListener('click', () => openPinModal(() => openEditModal(s)));
  });
}
function renderTotal(todayData) {
  const submitted = Object.values(todayData);
  const wrap = document.getElementById('total-wrap');
  if (!submitted.length) {
    wrap.innerHTML = '<div class="empty-msg">제출된 구역이 없어요.</div>';
    return;
  }
  const t = Object.fromEntries(CAT_NAMES.map((c) => [c, submitted.reduce((a, s) => a + getCategoryCount(s, c), 0)]));
  const grand = CAT_NAMES.reduce((a, c) => a + t[c], 0);
  wrap.innerHTML = `<table class="t"><thead><tr>${CAT_NAMES.map((c) => `<th>${c.replace('회', '')}</th>`).join('')}<th>합계</th></tr></thead><tbody><tr>${CAT_NAMES.map((c) => `<td>${t[c]}</td>`).join('')}<td><b>${grand}</b></td></tr></tbody></table><p class="hint">${submitted.length}개 구역 제출</p>`;
}
function getFilteredPersonalSubmissions() {
  return allSubmissions
    .filter(
      (s) =>
        (elPersonalDistrict.value === 'all' || s.구역 === elPersonalDistrict.value) &&
        s.모임 === elPersonalType.value &&
        (elPersonalMonth.value === 'all' || (s.날짜 || '').startsWith(elPersonalMonth.value)),
    )
    .sort((a, b) => (a.날짜 || '').localeCompare(b.날짜 || ''));
}
function renderPersonal() {
  const wrap = document.getElementById('personal-wrap'),
    summary = document.getElementById('personal-summary'),
    detail = document.getElementById('personal-detail');
  detail.style.display = 'none';
  const cat = elPersonalCat.value,
    rows = getFilteredPersonalSubmissions();
  if (!rows.length) {
    summary.innerHTML = '';
    wrap.innerHTML = '<div class="empty-msg">해당 조건의 제출 기록이 없습니다</div>';
    return;
  }
  const map = new Map();
  rows.forEach((s) => {
    getCategoryMembers(s, cat).forEach((member) => {
      if (!map.has(member.key)) {
        map.set(member.key, {
          key: member.key,
          name: member.name,
          total: 0,
          present: 0,
          dates: [],
          districts: new Set(),
        });
      }
      const item = map.get(member.key);
      item.name = member.name || item.name;
      item.total++;
      if (member.present) item.present++;
      item.dates.push({ district: s.구역, date: s.날짜, present: member.present });
      item.districts.add(s.구역);
    });
  });
  const members = [...map.values()].sort(
    (a, b) => b.present / (b.total || 1) - a.present / (a.total || 1) || a.name.localeCompare(b.name, 'ko'),
  );
  summary.innerHTML = `<div class="summary-grid"><div class="summary-card"><div class="summary-icon"><i data-lucide="files"></i></div><div class="s-label">제출 기록</div><div class="s-num">${rows.length}</div></div><div class="summary-card"><div class="summary-icon"><i data-lucide="map-pinned"></i></div><div class="s-label">구역 수</div><div class="s-num">${new Set(rows.map((s) => s.구역)).size}</div></div><div class="summary-card"><div class="summary-icon"><i data-lucide="user-check"></i></div><div class="s-label">평균 출석</div><div class="s-num">${(rows.reduce((a, s) => a + getCategoryCount(s, cat), 0) / rows.length).toFixed(1)}</div></div></div>`;
  if (!members.length) {
    wrap.innerHTML = '<div class="empty-msg">개인 명단 데이터가 없습니다</div>';
    refreshIcons();
    return;
  }
  wrap.innerHTML = '';
  members.forEach((m) => {
    const pct = m.total ? (m.present / m.total) * 100 : 0,
      bar = pct >= 75 ? 'bar-high' : pct >= 40 ? 'bar-mid' : pct > 0 ? 'bar-low' : 'bar-zero';
    const row = document.createElement('div');
    row.className = 'personal-member-row';
    row.innerHTML = `<div><div class="personal-member-name">${escapeHtml(m.name)}</div><div class="district-mini">${escapeHtml([...m.districts].join(', '))}</div></div><div class="personal-bar-wrap"><div class="personal-bar ${bar}" style="width:${Math.min(pct, 100)}%;"></div></div><div class="personal-count">${m.present}/${m.total}</div>`;
    row.onclick = () => showPersonalDetail(m, cat);
    wrap.appendChild(row);
  });
  refreshIcons();
}
function showPersonalDetail(m, cat) {
  const d = document.getElementById('personal-detail');
  d.innerHTML = `<div style="font-weight:950;color:var(--navy);margin-bottom:10px;">${escapeHtml(m.name)} · ${escapeHtml(cat)}</div><div class="date-dot-wrap">${m.dates
    .sort((a, b) => (a.date || '').localeCompare(b.date || ''))
    .map(
      (x) =>
        `<span class="date-dot ${x.present ? 'present' : 'absent'}">${Number(x.date.slice(5, 7))}/${Number(x.date.slice(8, 10))} ${escapeHtml(String(x.district || '').replace('구역', ''))}</span>`,
    )
    .join(
      '',
    )}</div><div class="note"><b>요약</b><br>출석 ${m.present}회 / 대상 ${m.total}회 · 참여율 ${m.total ? ((m.present / m.total) * 100).toFixed(0) : 0}%</div>`;
  d.style.display = 'block';
  d.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
// 관리자 비밀번호는 쓰지 않습니다. 확인 창 없이 바로 실행합니다.
function openPinModal(cb) {
  if (typeof cb === 'function') return cb();
  pinInput = '';
  pinCallback = cb;
  document.getElementById('pin-error').textContent = '';
  updatePinDots();
  document.getElementById('pin-modal').classList.add('show');
}
function updatePinDots() {
  for (let i = 0; i < 4; i++)
    document.getElementById('pd' + i).classList.toggle('filled', i < pinInput.length);
}
function handlePin(n) {
  if (pinInput.length >= 4) return;
  pinInput += n;
  updatePinDots();
  if (pinInput.length === 4) {
    if (pinInput === ADMIN_PIN) {
      document.getElementById('pin-modal').classList.remove('show');
      const cb = pinCallback;
      pinCallback = null;
      if (cb) cb();
    } else {
      document.getElementById('pin-error').textContent = '비밀번호가 맞지 않습니다.';
      pinInput = '';
      setTimeout(updatePinDots, 200);
    }
  }
}
function openEditModal(s) {
  editingSubmission = s;
  document.getElementById('edit-info').innerHTML =
    `<b>${escapeHtml(s.구역)}</b><br>구역, 날짜, 말씀 종류를 바꿔서 다른 위치로 이동 저장할 수 있습니다.`;
  document.getElementById('edit-district').value = s.구역;
  document.getElementById('edit-date').value = s.날짜;
  document.getElementById('edit-meeting-type').value = s.모임;
  document.getElementById('edit-eun').value = getCategoryCount(s, '은장회');
  document.getElementById('edit-bong').value = getCategoryCount(s, '봉사회');
  document.getElementById('edit-mom').value = getCategoryCount(s, '어머니회');
  document.getElementById('edit-youth').value = getCategoryCount(s, '청년회');
  updateEditTotal();
  document.getElementById('edit-modal').classList.add('show');
}
function updateEditTotal() {
  const total = ['edit-eun', 'edit-bong', 'edit-mom', 'edit-youth'].reduce(
    (a, id) => a + (parseInt(document.getElementById(id).value) || 0),
    0,
  );
  document.getElementById('edit-total-preview').innerHTML = `합계: <b>${total}명</b>`;
}
async function saveEdit() {
  if (!editingSubmission) return;
  const s = editingSubmission,
    newDistrict = document.getElementById('edit-district').value,
    newDate = document.getElementById('edit-date').value,
    newType = document.getElementById('edit-meeting-type').value;
  if (!newDistrict) {
    alert('구역을 선택해주세요.');
    return;
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(newDate)) {
    alert('날짜를 선택해주세요.');
    return;
  }
  const expected = expectedMeetingTypeByDate(newDate);
  if (expected && ['주일말씀', '수요말씀'].includes(newType) && expected !== newType) {
    if (
      !confirm(
        `${formatDate(newDate)}은 ${expected}입니다.\n현재 ${newType}으로 저장하려고 합니다.\n그래도 저장할까요?`,
      )
    )
      return;
  }
  const newData = { ...(s.출석데이터 || {}) };
  CAT_NAMES.forEach((cat) => {
    if (!newData[cat]) newData[cat] = { 전체: [], 출석: [], 인원: 0 };
  });
  newData['은장회'].인원 = parseInt(document.getElementById('edit-eun').value) || 0;
  newData['봉사회'].인원 = parseInt(document.getElementById('edit-bong').value) || 0;
  newData['어머니회'].인원 = parseInt(document.getElementById('edit-mom').value) || 0;
  newData['청년회'].인원 = parseInt(document.getElementById('edit-youth').value) || 0;
  const oldId = `${s.날짜}_${s.모임}`,
    newId = `${newDate}_${newType}`,
    oldRef = doc(db, 'submissions', s.구역, 'records', oldId),
    newRef = doc(db, 'submissions', newDistrict, 'records', newId),
    isMoved = newDistrict !== s.구역 || newId !== oldId;
  try {
    if (isMoved) {
      const snap = await getDoc(newRef);
      if (
        snap.exists() &&
        !confirm(`${newDistrict} ${newDate} ${newType} 기록이 이미 있습니다.\n덮어쓸까요?`)
      )
        return;
      await setDoc(
        newRef,
        {
          ...s,
          id: newId,
          구역: newDistrict,
          날짜: newDate,
          모임: newType,
          출석데이터: newData,
          수정시간: serverTimestamp(),
        },
        { merge: false },
      );
      await deleteDoc(oldRef);
      elDate.value = newDate;
      elType.value = newType;
      alert(
        `${s.구역} ${s.날짜} ${s.모임} 기록을\n${newDistrict} ${newDate} ${newType}(으)로 이동 저장했습니다.`,
      );
    } else {
      await updateDoc(oldRef, {
        구역: newDistrict,
        날짜: newDate,
        모임: newType,
        출석데이터: newData,
        수정시간: serverTimestamp(),
      });
      alert('수정되었습니다.');
    }
    document.getElementById('edit-modal').classList.remove('show');
    invalidateDataScope(String(s.날짜 || '').slice(0, 7));
    invalidateDataScope(String(newDate || '').slice(0, 7));
    await loadAll({ scope: String(newDate || '').slice(0, 7), force: true });
  } catch (e) {
    alert('수정 실패: ' + e.message);
  }
}
async function deleteEdit() {
  if (!editingSubmission) return;
  const s = editingSubmission;
  if (!confirm(`${s.구역} ${s.날짜} ${s.모임} 기록을 삭제하시겠습니까?\n삭제 후 복구가 불가능합니다.`))
    return;
  try {
    await deleteDoc(doc(db, 'submissions', s.구역, 'records', `${s.날짜}_${s.모임}`));
    document.getElementById('edit-modal').classList.remove('show');
    alert('삭제되었습니다.');
    const monthKey = String(s.날짜 || '').slice(0, 7);
    invalidateDataScope(monthKey);
    await loadAll({ scope: monthKey, force: true });
  } catch (e) {
    alert('삭제 실패: ' + e.message);
  }
}

function rosterMembers(d) {
  return Array.isArray(allRosters[d]?.members) ? allRosters[d].members : [];
}
function activeRosterMembers(d) {
  return rosterMembers(d).filter((m) => m && m.active !== false);
}
function rosterNewId() {
  return 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
function rosterToday() {
  return localDateKey();
}
function rosterCatClass(cat) {
  return cat === '봉사회' ? 'bong' : cat === '어머니회' ? 'mom' : cat === '청년회' ? 'youth' : 'eun';
}
function latestSubmissionForDistrict(d) {
  return (
    allSubmissions
      .filter((s) => s.구역 === d && s.날짜)
      .sort(
        (a, b) =>
          (b.날짜 || '').localeCompare(a.날짜 || '') ||
          (b.제출시간?.seconds || 0) - (a.제출시간?.seconds || 0),
      )[0] || null
  );
}
async function saveRosterWithConflict(d, members) {
  const loaded = allRosters[d] || { exists: false, members: [], updatedAtMs: 0 };
  const ref = doc(db, 'rosters', d);
  const snap = await getDoc(ref);
  const remoteExists = snap.exists();
  const remoteVersion = remoteExists ? Number(snap.data().updatedAtMs) || 0 : 0;
  if (
    remoteExists !== !!loaded.exists ||
    (remoteExists && remoteVersion !== (Number(loaded.updatedAtMs) || 0))
  ) {
    alert('다른 기기에서 이 구역 명단이 먼저 변경되었습니다.\n새로고침 후 다시 수정해주세요.');
    await loadAll({ scope: currentDataScope(), force: true });
    return false;
  }
  const updatedAtMs = Date.now();
  await setDoc(ref, { members, updatedAtMs, updatedAt: serverTimestamp() }, { merge: true });
  allRosters[d] = { exists: true, members: members.map((m) => ({ ...m })), updatedAtMs };
  return true;
}
function renderRosterAdmin() {
  if (!elRosterDistrict) return;
  if (!elRosterDistrict.value) elRosterDistrict.value = ALL_DISTRICTS[0];
  const d = elRosterDistrict.value,
    all = rosterMembers(d),
    active = activeRosterMembers(d),
    off = all.filter((m) => m && m.active === false);
  const latest = latestSubmissionForDistrict(d),
    latestTotal = latest
      ? CAT_NAMES.reduce((sum, c) => sum + getCategoryAllNames(latest, c).length, 0)
      : null;
  document.getElementById('roster-summary').innerHTML = `<div class="roster-summary-grid">
    <div class="roster-summary-item"><small>${d} 활동</small><b>${active.length}명</b></div>
    <div class="roster-summary-item"><small>비활동</small><b>${off.length}명</b></div>
    <div class="roster-summary-item"><small>최근 출석명단</small><b>${latestTotal === null ? '—' : latestTotal + '명'}</b></div>
  </div>`;

  const visible = elRosterViewFilter.value === 'all' ? all : active;
  const byCat = {};
  CAT_NAMES.forEach((c) => (byCat[c] = []));
  visible.forEach((m) => {
    if (!m) return;
    (byCat[m.cat] || byCat['은장회']).push(m);
  });
  const html = CAT_NAMES.map((cat) => {
    const list = byCat[cat].sort(
      (a, b) =>
        (a.active === false) - (b.active === false) || (a.name || '').localeCompare(b.name || '', 'ko'),
    );
    const actCount = active.filter((m) => m.cat === cat).length,
      totalCount = all.filter((m) => m.cat === cat).length;
    return `<div class="roster-category"><div class="roster-category-head"><span class="roster-cat-badge ${rosterCatClass(cat)}">${cat}</span><span>활동 ${actCount}명 · 전체 ${totalCount}명</span></div>${
      list.length
        ? list
            .map(
              (m) => `<div class="roster-person ${m.active === false ? 'off' : ''}">
        <span class="roster-name">${escapeHtml(m.name || '')}</span>
        <span class="roster-state-pill ${m.active === false ? 'off' : ''}">${m.active === false ? '비활동' : '활동'}</span>
        <span class="roster-meta">${m.active === false ? `${escapeHtml(m.leftAt || '')}${m.reason ? ' · ' + escapeHtml(m.reason) : ''}` : m.joinedAt ? escapeHtml(m.joinedAt) + ' 등록' : ''}</span>
        <span class="roster-person-actions"><button class="roster-mini-btn" data-roster-edit="${escapeHtml(m.id)}">수정</button>${m.active === false ? `<button class="roster-mini-btn restore" data-roster-on="${escapeHtml(m.id)}">복구</button>` : `<button class="roster-mini-btn warn" data-roster-off="${escapeHtml(m.id)}">비활성화</button>`}</span>
      </div>`,
            )
            .join('')
        : '<div class="empty-msg" style="padding:16px 0;">등록 인원 없음</div>'
    }</div>`;
  }).join('');
  document.getElementById('roster-list').innerHTML = html;

  document
    .querySelectorAll('[data-roster-edit]')
    .forEach((b) => (b.onclick = () => openPinModal(() => openRosterEdit(b.dataset.rosterEdit))));
  document
    .querySelectorAll('[data-roster-off]')
    .forEach((b) => (b.onclick = () => openPinModal(() => deactivateRosterPerson(b.dataset.rosterOff))));
  document
    .querySelectorAll('[data-roster-on]')
    .forEach((b) => (b.onclick = () => openPinModal(() => restoreRosterPerson(b.dataset.rosterOn))));

  const totalActive = ALL_DISTRICTS.reduce((sum, x) => sum + activeRosterMembers(x).length, 0),
    totalOff = ALL_DISTRICTS.reduce(
      (sum, x) => sum + rosterMembers(x).filter((m) => m?.active === false).length,
      0,
    ),
    empty = ALL_DISTRICTS.filter((x) => !activeRosterMembers(x).length).length;
  document.getElementById('roster-total-wrap').innerHTML =
    `<div class="roster-summary-grid"><div class="roster-summary-item"><small>전체 활동 총원</small><b>${totalActive}명</b></div><div class="roster-summary-item"><small>전체 비활동</small><b>${totalOff}명</b></div><div class="roster-summary-item"><small>명단 없는 구역</small><b>${empty}개</b></div></div><div class="roster-total-list">${ALL_DISTRICTS.map(
      (x) => {
        const a = activeRosterMembers(x),
          o = rosterMembers(x).filter((m) => m?.active === false);
        const per = CAT_NAMES.map(
          (c) => `${c.replace('회', '')} ${a.filter((m) => m.cat === c).length}`,
        ).join(' · ');
        return `<div class="roster-total-card" data-roster-jump="${x}"><b>${x}</b><span>${a.length}명</span><small>${per}${o.length ? ` · 비활동 ${o.length}` : ''}</small></div>`;
      },
    ).join('')}</div>`;
  document.querySelectorAll('[data-roster-jump]').forEach(
    (c) =>
      (c.onclick = () => {
        elRosterDistrict.value = c.dataset.rosterJump;
        renderRosterAdmin();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }),
  );
  refreshIcons();
}
function findRosterPerson(d, id) {
  return rosterMembers(d).find((m) => String(m.id) === String(id)) || null;
}
function openRosterEdit(id) {
  const d = elRosterDistrict.value,
    m = findRosterPerson(d, id);
  if (!m) return;
  editingRosterPerson = { district: d, id };
  document.getElementById('roster-edit-info').innerHTML =
    `<b>${d}</b> · ${m.active === false ? '비활동' : '활동'} 인원`;
  document.getElementById('roster-edit-name').value = m.name || '';
  document.getElementById('roster-edit-cat').value = CAT_NAMES.includes(m.cat) ? m.cat : '은장회';
  document.getElementById('roster-edit-modal').classList.add('show');
}
async function saveRosterEdit() {
  if (!editingRosterPerson) return;
  const { district, id } = editingRosterPerson;
  const name = document.getElementById('roster-edit-name').value.trim(),
    cat = document.getElementById('roster-edit-cat').value;
  if (!name) {
    alert('이름을 입력해주세요.');
    return;
  }
  const members = rosterMembers(district).map((m) => ({ ...m })),
    m = members.find((x) => String(x.id) === String(id));
  if (!m) return;
  m.name = name;
  m.cat = cat;
  try {
    if (await saveRosterWithConflict(district, members)) {
      document.getElementById('roster-edit-modal').classList.remove('show');
      editingRosterPerson = null;
      renderRosterAdmin();
      alert('명단을 수정했습니다.');
    }
  } catch (e) {
    alert('명단 수정 실패: ' + e.message);
  }
}
async function deactivateRosterPerson(id) {
  const d = elRosterDistrict.value,
    members = rosterMembers(d).map((m) => ({ ...m })),
    m = members.find((x) => String(x.id) === String(id));
  if (!m) return;
  const reason = prompt(`${m.name} 님을 비활성화합니다.\n사유를 입력해주세요. (선택)`, '') ?? null;
  if (reason === null) return;
  m.active = false;
  m.leftAt = rosterToday();
  m.reason = reason.trim();
  try {
    if (await saveRosterWithConflict(d, members)) {
      renderRosterAdmin();
      alert(`${m.name} 님을 비활성화했습니다.\n과거 기록은 삭제되지 않습니다.`);
    }
  } catch (e) {
    alert('비활성화 실패: ' + e.message);
  }
}
async function restoreRosterPerson(id) {
  const d = elRosterDistrict.value,
    members = rosterMembers(d).map((m) => ({ ...m })),
    m = members.find((x) => String(x.id) === String(id));
  if (!m) return;
  if (!confirm(`${m.name} 님을 현재 명단으로 복구할까요?`)) return;
  m.active = true;
  m.leftAt = '';
  m.reason = '';
  m.joinedAt = m.joinedAt || rosterToday();
  try {
    if (await saveRosterWithConflict(d, members)) {
      renderRosterAdmin();
      alert('복구했습니다.');
    }
  } catch (e) {
    alert('복구 실패: ' + e.message);
  }
}
async function addRosterPerson() {
  const d = elRosterDistrict.value,
    name = document.getElementById('roster-new-name').value.trim(),
    cat = document.getElementById('roster-new-cat').value;
  if (!name) {
    alert('이름을 입력해주세요.');
    return;
  }
  const members = rosterMembers(d).map((m) => ({ ...m }));
  const inactive = members.find((m) => m.active === false && (m.name || '').trim() === name);
  if (inactive) {
    if (confirm(`${name} 님의 비활동 기록이 있습니다.\n새로 추가하지 않고 복구할까요?`)) {
      inactive.active = true;
      inactive.cat = cat;
      inactive.leftAt = '';
      inactive.reason = '';
      inactive.joinedAt = inactive.joinedAt || rosterToday();
    } else
      members.push({
        id: rosterNewId(),
        name,
        cat,
        active: true,
        joinedAt: rosterToday(),
        leftAt: '',
        reason: '',
      });
  } else
    members.push({
      id: rosterNewId(),
      name,
      cat,
      active: true,
      joinedAt: rosterToday(),
      leftAt: '',
      reason: '',
    });
  try {
    if (await saveRosterWithConflict(d, members)) {
      document.getElementById('roster-new-name').value = '';
      renderRosterAdmin();
      alert('인원을 추가했습니다.');
    }
  } catch (e) {
    alert('추가 실패: ' + e.message);
  }
}
async function importLatestRoster() {
  const d = elRosterDistrict.value;
  let s = null;
  try {
    s = await fetchLatestSubmission(d);
  } catch (error) {
    console.warn('latest submission load failed', error);
    alert('최근 출석 기록을 불러오지 못했습니다.');
    return;
  }
  if (!s) {
    alert('가져올 출석 기록이 없습니다.');
    return;
  }
  if (!confirm(`${d}의 최근 출석기록(${s.날짜}) 명단을 가져올까요?\n기존 비활동 기록은 삭제하지 않습니다.`))
    return;
  const members = rosterMembers(d).map((m) => ({ ...m })),
    used = new Set();
  let added = 0,
    restored = 0;
  CAT_NAMES.forEach((cat) =>
    getCategoryMembers(s, cat).forEach((source) => {
      const name = String(source.name || '').trim();
      if (!name) return;
      let idx = source.id
        ? members.findIndex((m, i) => !used.has(i) && String(m.id || '') === String(source.id))
        : -1;
      if (idx < 0 && !source.id)
        idx = members.findIndex((m, i) => !used.has(i) && m.active !== false && m.name === name);
      if (idx < 0 && !source.id)
        idx = members.findIndex((m, i) => !used.has(i) && m.active === false && m.name === name);
      if (idx >= 0) {
        if (members[idx].active === false) restored++;
        members[idx].active = true;
        members[idx].cat = cat;
        members[idx].leftAt = '';
        members[idx].reason = '';
        used.add(idx);
      } else {
        members.push({
          id: source.id || rosterNewId(),
          name,
          cat,
          active: true,
          joinedAt: s.날짜 || rosterToday(),
          leftAt: '',
          reason: '',
        });
        used.add(members.length - 1);
        added++;
      }
    }),
  );
  try {
    if (await saveRosterWithConflict(d, members)) {
      renderRosterAdmin();
      alert(`가져오기 완료\n신규 ${added}명 · 복구 ${restored}명`);
    }
  } catch (e) {
    alert('가져오기 실패: ' + e.message);
  }
}
async function exportRosterExcel() {
  try {
    await ensureExcelJs();
  } catch (e) {
    alert('엑셀 기능을 불러오지 못했습니다.');
    return;
  }
  const wb = new window.ExcelJS.Workbook(),
    ws = wb.addWorksheet('명단');
  ws.addRow(['구역', '구분', '이름', '상태', '등록일', '비활성일', '사유']);
  ALL_DISTRICTS.forEach((d) =>
    rosterMembers(d).forEach((m) =>
      ws.addRow([
        d,
        m.cat || '',
        m.name || '',
        m.active === false ? '비활동' : '활동',
        m.joinedAt || '',
        m.leftAt || '',
        m.reason || '',
      ]),
    ),
  );
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B4FB3' } };
  ws.columns.forEach((c) => (c.width = 16));
  const buffer = await wb.xlsx.writeBuffer(),
    blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    url = URL.createObjectURL(blob),
    a = document.createElement('a');
  a.href = url;
  a.download = `봉선_구역명단_${localDateKey()}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function openNoticeModal() {
  document.getElementById('notice-modal').classList.add('show');
  try {
    const snap = await getDoc(doc(db, 'notices', 'global'));
    if (snap.exists()) {
      const n = snap.data();
      document.getElementById('notice-title').value = n.title || '공지사항';
      document.getElementById('notice-message').value = n.message || '';
      document.getElementById('notice-active').checked = n.active !== false;
      updateNoticePreview();
    }
  } catch (e) {
    console.warn(e);
  }
}
function updateNoticePreview() {
  const t = document.getElementById('notice-title').value || '공지사항',
    m = document.getElementById('notice-message').value || '공지 내용 미입력';
  document.getElementById('notice-preview').textContent = `[${t}]\n${m}`;
}
async function saveNotice() {
  const title = document.getElementById('notice-title').value.trim() || '공지사항',
    message = document.getElementById('notice-message').value.trim();
  if (!message) {
    alert('공지 내용을 입력해주세요.');
    return;
  }
  const noticeId = `notice_${Date.now()}`;
  try {
    await setDoc(
      doc(db, 'notices', 'global'),
      {
        noticeId,
        title,
        message,
        active: document.getElementById('notice-active').checked,
        createdAt: serverTimestamp(),
      },
      { merge: false },
    );
    alert('전체 공지를 저장했습니다.');
    document.getElementById('notice-modal').classList.remove('show');
  } catch (e) {
    alert('공지 저장 실패: ' + e.message);
  }
}
async function stopNotice() {
  if (!confirm('현재 공지를 중지할까요?')) return;
  try {
    await setDoc(
      doc(db, 'notices', 'global'),
      { active: false, stoppedAt: serverTimestamp() },
      { merge: true },
    );
    alert('공지 중지 완료');
    document.getElementById('notice-modal').classList.remove('show');
  } catch (e) {
    alert('공지 중지 실패: ' + e.message);
  }
}
async function exportExcelReport() {
  const rows = getMonthFilteredRows();
  if (!rows.length) {
    alert('추출할 제출 데이터가 없습니다.');
    return;
  }
  try {
    await ensureExcelJs();
  } catch (e) {
    alert('엑셀 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인해주세요.');
    return;
  }
  if (!window.ExcelJS) {
    alert('엑셀 라이브러리를 불러오지 못했습니다.');
    return;
  }
  const wb = new window.ExcelJS.Workbook(),
    ws = wb.addWorksheet('제출기록');
  ws.addRow([
    '날짜',
    '모임',
    '구역',
    '은장회',
    '봉사회',
    '어머니회',
    '청년회',
    '합계',
    '총원기준',
    '총원상태',
    '전도',
    '심방',
    '참여율',
  ]);
  rows
    .sort(
      (a, b) =>
        (a.날짜 || '').localeCompare(b.날짜 || '') ||
        (a.모임 || '').localeCompare(b.모임 || '') ||
        (a.구역 || '').localeCompare(b.구역 || 'ko'),
    )
    .forEach((s) => {
      const vals = CAT_NAMES.map((c) => getCategoryCount(s, c)),
        total = vals.reduce((a, b) => a + b, 0),
        registered = getSubmissionRegisteredTotal(s),
        rate = safeRate(total, registered),
        x = getMonthlyActivity(s.구역, getSubmissionMonthKey(s)),
        ev = x && Array.isArray(x.전도) ? x.전도.length : 0,
        vi = x && Array.isArray(x.심방) ? x.심방.length : 0,
        status = x ? x.상태 || '' : '미입력';
      ws.addRow([s.날짜, s.모임, s.구역, ...vals, total, registered, status, ev, vi, `${rate}%`]);
    });
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B4FB3' } };
  ws.columns.forEach((c) => (c.width = 14));
  const buffer = await wb.xlsx.writeBuffer(),
    blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    url = URL.createObjectURL(blob),
    anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `봉선출석통계_${localDateKey()}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function exportReportExcel() {
  if (!reportRows.length) {
    alert('불러온 월간보고가 없습니다.');
    return;
  }
  try {
    await ensureExcelJs();
  } catch (e) {
    alert('엑셀 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인해주세요.');
    return;
  }
  const month = elMonth.value;
  const wb = new window.ExcelJS.Workbook(),
    ws = wb.addWorksheet(`${Number(month.slice(5))}월 보고`);
  ws.addRow(['구역', '제출', '작성자', '주일말씀', '수요말씀', '구역모임', '총원', '전도', '심방', '주일 회별', '수요 회별', '구역모임 회별', '제출일시']);
  reportRows.forEach(({ district, report: r }) => {
    if (!r) {
      ws.addRow([district, '미제출']);
      return;
    }
    ws.addRow([
      district, '제출', r.작성자 || '', r.주일말씀, r.수요말씀, r.구역모임, r.총원, r.전도, r.심방,
      formatByCat(r.주일말씀회별), formatByCat(r.수요말씀회별), formatByCat(r.구역모임회별),
      r.제출일시 ? new Date(r.제출일시).toLocaleString('ko-KR') : '',
    ]);
  });
  const done = reportRows.filter((r) => r.report);
  const t = reportTotals(done);
  const totalRow = ws.addRow(['합계', `${done.length}개 구역`, '', t.주일말씀, t.수요말씀, t.구역모임, t.총원, t.전도, t.심방]);
  totalRow.font = { bold: true };
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0B4FB3' } };
  ws.columns.forEach((c, i) => (c.width = i >= 9 && i <= 11 ? 40 : 12));
  const buffer = await wb.xlsx.writeBuffer(),
    blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    url = URL.createObjectURL(blob),
    anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `구역별_월간보고_${month}.xlsx`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function initEvents() {
  document.getElementById('report-export-btn').onclick = exportReportExcel;
  document.getElementById('present-ppt-btn').onclick = downloadPresentPpt;
  initNavigation();
  document.getElementById('export-excel-btn').onclick = exportExcelReport;
  document.getElementById('open-notice-btn').onclick = () => openPinModal(openNoticeModal);
  document.getElementById('refresh-btn-monthly').onclick = () => refreshNow();
  // 다른 앱에 갔다가 돌아오면 최신 내용을 다시 받아옵니다.
  let lastAutoRefresh = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible' || Date.now() - lastAutoRefresh < 30000) return;
    if (document.querySelector('.modal.show')) return;
    lastAutoRefresh = Date.now();
    refreshNow();
  });
  document.getElementById('refresh-btn-personal').onclick = () =>
    loadAll({ scope: elPersonalMonth.value, force: true });
  document.getElementById('refresh-btn-roster').onclick = () =>
    loadAll({ scope: currentDataScope(), force: true });
  elRosterDistrict.onchange = renderRosterAdmin;
  elRosterViewFilter.onchange = renderRosterAdmin;
  document.getElementById('roster-add-btn').onclick = () => openPinModal(addRosterPerson);
  document.getElementById('roster-import-latest').onclick = () => openPinModal(importLatestRoster);
  document.getElementById('roster-export-btn').onclick = exportRosterExcel;
  elMonth.onchange = async () => {
    elMonth.dataset.yearPick = isYearView() ? elMonth.value : '';
    await loadAll({ scope: scopeOf(elMonth.value) });
  };
  elDate.onchange = () => loadAll({ scope: String(elDate.value || localDateKey()).slice(0, 7) });
  elType.onchange = renderDaily;
  [elPersonalDistrict, elPersonalCat, elPersonalType].forEach((el) => (el.onchange = renderPersonal));
  elPersonalMonth.onchange = () => loadAll({ scope: elPersonalMonth.value });
  document.querySelectorAll('.pin-btn[data-n]').forEach((b) => (b.onclick = () => handlePin(b.dataset.n)));
  document.getElementById('pin-del').onclick = () => {
    pinInput = pinInput.slice(0, -1);
    updatePinDots();
  };
  document.getElementById('pin-cancel').onclick = () =>
    document.getElementById('pin-modal').classList.remove('show');
  ['edit-eun', 'edit-bong', 'edit-mom', 'edit-youth'].forEach((id) =>
    document.getElementById(id).addEventListener('input', updateEditTotal),
  );
  document.getElementById('edit-cancel').onclick = () =>
    document.getElementById('edit-modal').classList.remove('show');
  document.getElementById('edit-save').onclick = saveEdit;
  document.getElementById('edit-delete').onclick = deleteEdit;
  document.getElementById('monthly-confirm-cancel').onclick = () =>
    document.getElementById('monthly-confirm-modal').classList.remove('show');
  document.getElementById('monthly-confirm-save').onclick = saveMonthlyConfirm;
  document.getElementById('roster-edit-cancel').onclick = () =>
    document.getElementById('roster-edit-modal').classList.remove('show');
  document.getElementById('roster-edit-save').onclick = saveRosterEdit;
  document.getElementById('notice-cancel').onclick = () =>
    document.getElementById('notice-modal').classList.remove('show');
  document.getElementById('notice-save').onclick = saveNotice;
  document.getElementById('notice-stop').onclick = stopNotice;
  ['notice-title', 'notice-message'].forEach((id) =>
    document.getElementById(id).addEventListener('input', updateNoticePreview),
  );
  document.querySelectorAll('.modal').forEach((m) =>
    m.addEventListener('click', (e) => {
      if (e.target === m) m.classList.remove('show');
    }),
  );
}
initOptions();
initEvents();
installAccessibleModals();
updateNoticePreview();
refreshIcons();
loadAll({ scope: localMonthKey() });
