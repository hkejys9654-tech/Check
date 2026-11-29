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
} from './firebase-store.js';
import { ALL_DISTRICTS, CAT_META, CAT_NAMES, MEETING_TYPES, ROSTER_SWITCH } from './config.js';
import {
  dayOfDateKey,
  datesInMonthByWeekday,
  expectedMeetingTypeForDate,
  formatKoreanDate,
  localDateKey,
  localMonthKey,
  recentMonthKeys,
} from './date-utils.js';
import { categoryMembersFromSubmission, normalizeRosterMembers } from './data-model.js';
import {
  clampPercent,
  expectedSubmissionCount as calculateExpectedSubmissionCount,
  safeRate as calculateRate,
  scheduledMeetingCounts,
} from './stats-utils.js';
import { escapeHtml as escapeHtmlValue, installAccessibleModals } from './ui-utils.js';
import { defaultReportMonth, formatByCat, reportOf } from './monthly-report.js';
import { switchDistrictRoster } from './roster-switch.js';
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
  if (currentTab === 'monthly') return elMonth.value || localMonthKey();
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
  showLoadWarnings(errors);
  refreshIcons();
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
  const fill = (sel, keep) => {
    sel.innerHTML = '<option value="all">전체 기간</option>';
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
  fill(elMonth, keepFor(elMonth));
  fill(elPersonalMonth, keepFor(elPersonalMonth));
  if (elSessionRateMonth) fill(elSessionRateMonth, keepFor(elSessionRateMonth));
  elMonthContext.textContent = getMonthLabel(elMonth.value);
}
function getMonthFilteredRows() {
  const v = elMonth.value;
  return allSubmissions.filter((s) => s.날짜 && (v === 'all' || s.날짜.startsWith(v)));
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
function renderActivityBoard() {
  const wrap = document.getElementById('activity-board-wrap'),
    badge = document.getElementById('activity-board-badge');
  if (!wrap || !badge) return;
  const selected = elMonth.value;
  const rows = (
    selected === 'all' ? allMonthlyActivities : allMonthlyActivities.filter((x) => x.월 === selected)
  )
    .filter((x) => (Array.isArray(x.전도) && x.전도.length) || (Array.isArray(x.심방) && x.심방.length))
    .sort((a, b) => (b.월 || '').localeCompare(a.월 || '') || (a.구역 || '').localeCompare(b.구역 || 'ko'));
  const evTotal = rows.reduce((n, x) => n + (Array.isArray(x.전도) ? x.전도.length : 0), 0);
  const viTotal = rows.reduce((n, x) => n + (Array.isArray(x.심방) ? x.심방.length : 0), 0);
  badge.textContent = `전도 ${evTotal} · 심방 ${viTotal}`;
  if (!rows.length) {
    wrap.innerHTML = '<div class="empty-msg">선택한 기간에 입력된 전도·심방 기록이 없습니다.</div>';
    return;
  }
  const months = [...new Set(rows.map((x) => x.월))];
  wrap.innerHTML = months
    .map((monthKey) => {
      const monthRows = rows.filter((x) => x.월 === monthKey);
      const monthEv = monthRows.reduce((n, x) => n + (Array.isArray(x.전도) ? x.전도.length : 0), 0);
      const monthVi = monthRows.reduce((n, x) => n + (Array.isArray(x.심방) ? x.심방.length : 0), 0);
      const districtHtml = monthRows
        .map((x) => {
          const ev = Array.isArray(x.전도) ? x.전도 : [],
            vi = Array.isArray(x.심방) ? x.심방 : [];
          const evHtml = ev.length
            ? ev
                .map(
                  (v) =>
                    `<div class="activity-entry"><b>${escapeHtml(v.이름 || '-')}</b><small>인도자 · ${escapeHtml(v.인도자 || '-')}</small></div>`,
                )
                .join('')
            : '<div class="activity-empty">전도 기록 없음</div>';
          const viHtml = vi.length
            ? vi
                .map(
                  (v) =>
                    `<div class="activity-entry"><b>${escapeHtml(v.이름 || '-')}</b><small>날짜 · ${escapeHtml(formatActivityDate(v.날짜))}</small></div>`,
                )
                .join('')
            : '<div class="activity-empty">심방 기록 없음</div>';
          return `<div class="activity-district-card">
        <div class="activity-district-title"><span>${escapeHtml(x.구역 || '')}</span><span class="activity-total-chip">전도 ${ev.length} · 심방 ${vi.length}</span></div>
        <div class="activity-columns">
          <div class="activity-column"><div class="activity-column-title ev"><span>전도</span><span class="activity-count">${ev.length}명</span></div>${evHtml}</div>
          <div class="activity-column"><div class="activity-column-title vi"><span>심방</span><span class="activity-count">${vi.length}명</span></div>${viHtml}</div>
        </div>
      </div>`;
        })
        .join('');
      const title =
        monthKey && monthKey.includes('-')
          ? `${monthKey.split('-')[0]}년 ${Number(monthKey.split('-')[1])}월`
          : monthKey;
      return `<div class="activity-month-block"><div class="activity-month-title"><span>${escapeHtml(title)}</span><span class="activity-month-summary">${monthRows.length}개 구역 · 전도 ${monthEv} · 심방 ${monthVi}</span></div><div class="activity-district-grid">${districtHtml}</div></div>`;
    })
    .join('');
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
    // 월간 보고만 있고 총원·전도·심방을 입력하지 않은 문서는 미입력으로 봅니다.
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
        if (statsExcluded.has(date)) {
          issues.excluded.push({ district, type, date, reason: statsExcluded.get(date) });
          return;
        }
        const wanted = type === '주일말씀' ? 0 : type === '수요말씀' ? 3 : null;
        if (wanted !== null && statsDayOf(date) !== wanted) {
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
function renderStatsAudit() {
  const wrap = document.getElementById('stats-audit-wrap');
  const badge = document.getElementById('stats-audit-badge');
  const help = document.getElementById('stats-mode-help');
  const toggle = document.getElementById('stats-exclude-toggle');
  const panel = document.getElementById('stats-exclude-panel');
  if (!wrap || !badge || !help || !toggle || !panel) return;

  document
    .querySelectorAll('[data-stats-denom]')
    .forEach((btn) => btn.classList.toggle('active', btn.dataset.statsDenom === statsDenomMode));
  help.textContent =
    statsDenomMode === 'submitted'
      ? '실제로 제출된 회차만 평균냅니다. 빠진 회차는 0명으로 계산하지 않습니다.'
      : '예정된 회차 중 빠진 회차를 0명으로 반영합니다. 누락이 많으면 참석률이 낮아집니다.';

  const monthKey = elMonth.value;
  if (monthKey === 'all') {
    badge.textContent = '월 선택 필요';
    badge.className = 'stats-audit-badge';
    wrap.innerHTML = '<div class="empty-msg">통계 검증은 특정 월을 선택하면 확인할 수 있습니다.</div>';
    toggle.disabled = true;
    statsExcludeOpen = false;
    panel.classList.remove('show');
    return;
  }

  toggle.disabled = false;
  const A = buildStatsAudit(monthKey);
  if (!A) {
    wrap.innerHTML = '<div class="empty-msg">월 정보를 확인할 수 없습니다</div>';
    return;
  }

  const issueCount = A.issues.missing.length + A.issues.weekday.length + A.issues.thin.length;
  badge.textContent = `확인 필요 ${issueCount}건`;
  badge.className = `stats-audit-badge ${issueCount ? 'warn' : ''}`;

  wrap.innerHTML = `<div class="stats-audit-kpis">
    ${MEETING_TYPES.map((type) => {
      const x = A.totals[type];
      const short = type === '주일말씀' ? '주일' : type === '수요말씀' ? '수요' : '구역모임';
      return `<div class="stats-audit-kpi"><div class="lab">${short} 참석률</div><div class="val">${statsPct(x.pct)}</div><div class="sub">예정 ${x.expected}회 · 집계 ${x.districts}개 구역</div></div>`;
    }).join('')}
  </div>
  <div class="stats-issues">
    ${A.issues.missing.length ? `<div class="stats-issue alert"><div class="k">미제출 구역 ${A.issues.missing.length}개</div><div class="v">${escapeHtml(A.issues.missing.join(', '))}</div></div>` : ''}
    ${A.issues.thin.length ? `<div class="stats-issue warn"><div class="k">회차 부족 ${A.issues.thin.length}건</div><div class="v">${compactIssueList(A.issues.thin, (x) => `${escapeHtml(x.district)} ${x.type === '주일말씀' ? '주일' : x.type === '수요말씀' ? '수요' : '구역'} ${x.n}/${x.expected}회`)}</div></div>` : ''}
    ${A.issues.weekday.length ? `<div class="stats-issue alert"><div class="k">요일 오류 ${A.issues.weekday.length}건</div><div class="v">${compactIssueList(A.issues.weekday, (x) => `${escapeHtml(x.district)} ${escapeHtml(x.date)} ${escapeHtml(x.type)}(${statsDayLabel(x.day)}요일)`)}</div></div>` : ''}
    ${A.issues.excluded.length ? `<div class="stats-issue"><div class="k">제외일 기록 ${A.issues.excluded.length}건</div><div class="v">${compactIssueList(A.issues.excluded, (x) => `${escapeHtml(x.date)} ${escapeHtml(x.reason)}`)}</div></div>` : ''}
    ${!issueCount ? '<div class="stats-ok">현재 선택한 달은 확인이 필요한 통계 오류가 없습니다.</div>' : ''}
  </div>`;

  renderStatsExcludePanel();
  refreshIcons();
}
function renderStatsExcludePanel() {
  const panel = document.getElementById('stats-exclude-panel');
  const chips = document.getElementById('stats-date-chips');
  const status = document.getElementById('stats-exclude-status');
  if (!panel || !chips || !status) return;
  const monthKey = elMonth.value;
  if (monthKey === 'all') {
    panel.classList.remove('show');
    return;
  }
  panel.classList.toggle('show', statsExcludeOpen);
  if (!statsExcludeOpen) return;

  const dates = [...new Set([...statsDatesInMonth(monthKey, 0), ...statsDatesInMonth(monthKey, 3)])].sort();
  chips.innerHTML = dates
    .map((date) => {
      const on = statsExcluded.has(date),
        day = Number(date.slice(8)),
        wd = statsDayLabel(statsDayOf(date));
      const reason = on ? statsExcluded.get(date) : '';
      return `<button type="button" class="stats-date-chip ${on ? 'on' : ''}" data-stats-ex-date="${date}" title="${escapeHtml(reason)}">${day}일 ${wd}${on ? ` · ${escapeHtml(reason)}` : ''}</button>`;
    })
    .join('');

  const monthExcluded = [...statsExcluded.entries()].filter(([d]) => d.startsWith(monthKey));
  status.textContent = monthExcluded.length
    ? `현재 ${monthExcluded.length}일 제외 중: ${monthExcluded.map(([d, r]) => `${Number(d.slice(8))}일 ${r}`).join(' · ')}`
    : '현재 제외된 날짜가 없습니다.';

  chips.querySelectorAll('[data-stats-ex-date]').forEach((btn) => {
    btn.onclick = () => openPinModal(() => toggleStatsExcludedDate(btn.dataset.statsExDate));
  });
}
async function toggleStatsExcludedDate(date) {
  if (statsExcluded.has(date)) {
    if (!confirm(`${date} 제외 설정을 해제할까요?`)) return;
    statsExcluded.delete(date);
  } else {
    const reason = prompt(`${date} 통계 제외 사유를 입력해주세요.`, `수양회`);
    if (reason === null) return;
    statsExcluded.set(date, String(reason).trim() || '모임 없음');
  }
  try {
    const excluded = [...statsExcluded.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([date, reason]) => ({ date, reason }));
    await setDoc(doc(db, 'settings', 'stats'), { excluded, updatedAt: serverTimestamp() }, { merge: true });
    renderStatsAudit();
  } catch (e) {
    alert('제외일 저장 실패: ' + e.message);
  }
}

function renderMonthly() {
  elMonthContext.textContent = getMonthLabel(elMonth.value);
  renderMonthlyCheck();
  renderActivityBoard();
  renderStatsAudit();
  const rows = getMonthFilteredRows();
  if (!rows.length) {
    document.getElementById('monthly-summary').innerHTML =
      '<div class="empty-msg">해당 기간 제출 데이터가 없습니다</div>';
    document.getElementById('monthly-district-list').innerHTML =
      '<div class="empty-msg">제출한 구역이 없습니다</div>';
    document.getElementById('session-rate-wrap').innerHTML =
      '<div class="empty-msg">해당 기간 제출 데이터가 없습니다</div>';
    const detailCard = document.getElementById('monthly-district-detail-card');
    if (detailCard) detailCard.style.display = 'none';
    const badge = document.getElementById('monthly-district-badge');
    if (badge) {
      badge.textContent = '0개 구역';
      badge.className = 'badge badge-no';
    }
    if (elMonth.value !== 'all') {
      renderMeetingStats([], summarizeRows([]).typeStats);
    } else {
      document.getElementById('meeting-stats-wrap').innerHTML = '<div class="empty-msg">기록 없음</div>';
    }
    document.getElementById('category-stats-wrap').innerHTML = '<div class="empty-msg">기록 없음</div>';
    return;
  }
  const submittedDistrictSet = new Set(rows.map((s) => s.구역).filter(Boolean));
  const submittedOfficial = ALL_DISTRICTS.filter((d) => submittedDistrictSet.has(d)).length;
  const missingCount = Math.max(ALL_DISTRICTS.length - submittedOfficial, 0);
  const recordCount = rows.length;
  document.getElementById('monthly-summary').innerHTML =
    `<div class="summary-grid"><div class="summary-card"><div class="summary-icon"><i data-lucide="map-pinned"></i></div><div class="s-label">제출 구역</div><div class="s-num">${submittedDistrictSet.size}개</div></div><div class="summary-card missing-card"><div class="summary-icon"><i data-lucide="triangle-alert"></i></div><div class="s-label">미제출 구역</div><div class="s-num">${missingCount}개</div></div><div class="summary-card"><div class="summary-icon"><i data-lucide="clipboard-check"></i></div><div class="s-label">제출 기록</div><div class="s-num">${recordCount}건</div></div></div>`;
  const { typeStats, catStats } = summarizeRows(rows);
  renderMonthlyDistricts(rows);
  renderSessionRateStats();
  renderMeetingStats(rows, typeStats);
  renderCategoryStats(catStats);
  refreshIcons();
}
function renderMonthlyDistricts(rows) {
  const list = document.getElementById('monthly-district-list'),
    badge = document.getElementById('monthly-district-badge'),
    detailCard = document.getElementById('monthly-district-detail-card');
  if (detailCard) detailCard.style.display = 'none';
  const map = {};
  rows.forEach((s) => {
    if (!s.구역) return;
    if (!map[s.구역]) map[s.구역] = [];
    map[s.구역].push(s);
  });
  const districts = ALL_DISTRICTS.filter((d) => map[d]?.length);
  const extra = Object.keys(map)
    .filter((d) => !ALL_DISTRICTS.includes(d))
    .sort((a, b) => a.localeCompare(b, 'ko'));
  const all = [...districts, ...extra];
  if (badge) {
    badge.textContent = `${all.length}개 구역`;
    badge.className = `badge ${all.length ? 'badge-ok' : 'badge-no'}`;
  }
  if (!all.length) {
    list.innerHTML = '<div class="empty-msg">제출한 구역이 없습니다</div>';
    return;
  }
  list.innerHTML = `<div class="monthly-district-grid">${all
    .map((d) => {
      const districtRows = map[d] || [];
      const counts = MEETING_TYPES.map((t) => districtRows.filter((s) => s.모임 === t).length);
      return `<button type="button" class="submit-district-card" data-district="${escapeHtml(d)}"><div class="district-card-title"><span>${escapeHtml(d)}</span><span class="district-card-count">${districtRows.length}건</span></div><div class="district-card-sub">주일 ${counts[0]} · 수요 ${counts[1]} · 구역 ${counts[2]}<br>눌러서 상세 통계 보기</div></button>`;
    })
    .join('')}</div>`;
  list.querySelectorAll('.submit-district-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (elSessionRateDistrict) elSessionRateDistrict.value = btn.dataset.district;
      renderSessionRateStats();
      renderMonthlyDistrictDetail(btn.dataset.district);
    });
  });
}
function getSessionMonthFilteredRows() {
  const district = elSessionRateDistrict?.value;
  const month = elSessionRateMonth?.value || elMonth.value;
  return allSubmissions
    .filter((s) => s.구역 === district)
    .filter((s) => s.날짜 && (month === 'all' || s.날짜.startsWith(month)))
    .sort((a, b) => (a.날짜 || '').localeCompare(b.날짜 || '') || (a.모임 || '').localeCompare(b.모임 || ''));
}
function renderSessionRateStats() {
  const wrap = document.getElementById('session-rate-wrap');
  if (!wrap || !elSessionRateDistrict || !elSessionRateMonth) return;
  if (!elSessionRateDistrict.value && ALL_DISTRICTS.length) elSessionRateDistrict.value = ALL_DISTRICTS[0];
  const rows = getSessionMonthFilteredRows();
  if (!rows.length) {
    wrap.innerHTML = '<div class="empty-msg">선택한 구역/월의 제출 기록이 없습니다</div>';
    return;
  }
  const totalPresent = rows.reduce((sum, s) => sum + getSubmissionTotal(s), 0);
  const totalRegistered = rows.reduce((sum, s) => sum + getSubmissionRegisteredTotal(s), 0);
  const avgRate = safeRate(totalPresent, totalRegistered);
  const avgPresent = rows.length ? totalPresent / rows.length : 0;
  wrap.innerHTML = `<div class="session-rate-kpi-grid"><div class="session-rate-kpi"><div class="label">회차</div><div class="value">${rows.length}회</div></div><div class="session-rate-kpi"><div class="label">평균 참여율</div><div class="value">${avgRate}%</div></div><div class="session-rate-kpi"><div class="label">평균 출석</div><div class="value">${avgPresent.toFixed(1)}명</div></div></div><div class="session-rate-list">${rows
    .map((s) => {
      const present = getSubmissionTotal(s),
        registered = getSubmissionRegisteredTotal(s),
        rate = safeRate(present, registered),
        fillClass = rate >= 70 ? '' : rate >= 40 ? 'mid' : 'low';
      const cats = CAT_NAMES.map((c) => {
        const cp = getCategoryCount(s, c),
          cr = getCategoryAllNames(s, c).length;
        return `<div class="session-rate-cat">${c}<b>${cp}/${cr}</b></div>`;
      }).join('');
      return `<div class="session-rate-item"><div class="session-rate-head"><div class="session-rate-title">${formatDate(s.날짜).replace(/^\d{4}\. /, '')} ${escapeHtml(s.모임)}</div><div class="session-rate-percent">${rate}%</div></div><div class="session-rate-sub">출석 ${present}명 / 총원 ${registered}명</div><div class="session-rate-track"><div class="session-rate-fill ${fillClass}" style="width:${clampPct(rate)}%;"></div></div><div class="session-rate-cats">${cats}</div></div>`;
    })
    .join(
      '',
    )}</div><div class="session-rate-help">참여율 = 해당 회차 출석 합계 ÷ 월간 총원 × 100 · 관리자 확정값 우선</div>`;
}
function renderMonthlyDistrictDetail(district) {
  const detailCard = document.getElementById('monthly-district-detail-card'),
    title = document.getElementById('monthly-district-detail-title'),
    detail = document.getElementById('monthly-district-detail');
  const rows = getMonthFilteredRows()
    .filter((s) => s.구역 === district)
    .sort((a, b) => (a.날짜 || '').localeCompare(b.날짜 || '') || (a.모임 || '').localeCompare(b.모임 || ''));
  if (!rows.length) {
    detail.innerHTML = '<div class="empty-msg">해당 구역 제출 기록이 없습니다</div>';
    detailCard.style.display = 'block';
    return;
  }
  title.textContent = `${district} · ${elMonth.value === 'all' ? '전체 기간' : getMonthLabel(elMonth.value).replace(' 월별 통계', '')}`;
  const totalPresent = rows.reduce((a, s) => a + getSubmissionTotal(s), 0),
    totalRegistered = rows.reduce((a, s) => a + getSubmissionRegisteredTotal(s), 0),
    avg = rows.length ? totalPresent / rows.length : 0;
  let table =
    '<table class="meeting-table"><thead><tr><th>모임</th><th>제출</th><th>평균출석</th><th>참여율</th><th>은장평균</th><th>봉사평균</th><th>어머니평균</th><th>청년평균</th></tr></thead><tbody>';
  MEETING_TYPES.forEach((type) => {
    const typeRows = rows.filter((s) => s.모임 === type),
      present = typeRows.reduce((a, s) => a + getSubmissionTotal(s), 0),
      registered = typeRows.reduce((a, s) => a + getSubmissionRegisteredTotal(s), 0),
      catVals = CAT_NAMES.map((c) =>
        typeRows.length ? typeRows.reduce((a, s) => a + getCategoryCount(s, c), 0) / typeRows.length : 0,
      );
    table += `<tr><td><div class="meeting-name"><span class="meeting-dot"></span><span>${type}</span></div></td><td>${typeRows.length}회</td><td><span class="avg-chip">${typeRows.length ? (present / typeRows.length).toFixed(1) : '0.0'}명</span></td><td>${rateBox(safeRate(present, registered))}</td><td class="td-eun">${catVals[0].toFixed(1)}</td><td class="td-bong">${catVals[1].toFixed(1)}</td><td class="td-mom">${catVals[2].toFixed(1)}</td><td class="td-youth">${catVals[3].toFixed(1)}</td></tr>`;
  });
  table += '</tbody></table>';
  detail.innerHTML = `<div class="district-kpi-grid"><div class="district-kpi"><div class="kpi-label">제출 기록</div><div class="kpi-value">${rows.length}건</div><div class="kpi-sub">선택 기간</div></div><div class="district-kpi"><div class="kpi-label">평균 출석</div><div class="kpi-value">${avg.toFixed(1)}명</div><div class="kpi-sub">제출 1회 기준</div></div><div class="district-kpi"><div class="kpi-label">참여율</div><div class="kpi-value">${safeRate(totalPresent, totalRegistered)}%</div><div class="kpi-sub">전체 대비</div></div></div>${table}<div class="session-dot-wrap">${rows.map((s) => `<span class="session-dot">${formatDate(s.날짜).replace(/^\d{4}\. /, '')}${s.모임.replace('말씀', '')}</span>`).join('')}</div>`;
  detailCard.style.display = 'block';
  detailCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  refreshIcons();
}
function renderMeetingStats(rows, typeStats) {
  let html =
    '<table class="meeting-table"><thead><tr><th>모임</th><th>날짜당<br>전체 구역 평균</th><th>참여율</th><th>제출률</th></tr></thead><tbody>';
  MEETING_TYPES.forEach((type) => {
    const st = typeStats[type];
    const dates = new Set(rows.filter((s) => s.모임 === type).map((s) => s.날짜));
    const avg = dates.size ? st.present / dates.size : 0;
    const attendanceRate = safeRate(st.present, st.registered);
    const submitRate = safeRate(st.submissions, expectedSubmissionCount(rows, type));
    html += `<tr><td><div class="meeting-name"><span class="meeting-dot"></span><span>${type}</span></div></td><td><span class="avg-chip">${avg.toFixed(1)}명</span></td><td>${rateBox(attendanceRate)}</td><td>${rateBox(submitRate)}</td></tr>`;
  });
  html += '</tbody></table>';
  document.getElementById('meeting-stats-wrap').innerHTML = html;
}
function renderCategoryStats(catStats) {
  let html = '<div class="category-grid">';
  CAT_NAMES.forEach((cat) => {
    const st = catStats[cat],
      avg = st.submissions ? st.present / st.submissions : 0,
      rate = safeRate(st.present, st.registered),
      meta = CAT_META[cat] || { cardClass: 'cat-eun', icon: 'users-round' };
    html += `<div class="cat-card ${meta.cardClass}"><div class="cat-icon"><i data-lucide="${meta.icon}"></i></div><div class="cat-name">${cat}</div><div class="cat-count">${avg.toFixed(1)}<span class="slash"> 명 / 구역·회차</span></div><div class="cat-rate">${rate}%</div><div class="progress"><div style="width:${Math.min(rate, 100)}%;"></div></div></div>`;
  });
  html += '</div>';
  document.getElementById('category-stats-wrap').innerHTML = html;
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
    '<table class="district-table"><thead><tr><th>구역</th><th>은장</th><th>봉사</th><th>어머니</th><th>청년</th><th>합계</th></tr></thead><tbody>';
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
  if (!submitted.length) {
    document.getElementById('total-wrap').innerHTML = '<div class="empty-msg">제출된 데이터가 없습니다</div>';
    return;
  }
  const t = {};
  CAT_NAMES.forEach((c) => (t[c] = 0));
  submitted.forEach((s) => CAT_NAMES.forEach((c) => (t[c] += getCategoryCount(s, c))));
  const grand = CAT_NAMES.reduce((a, c) => a + t[c], 0);
  document.getElementById('total-wrap').innerHTML =
    `<div class="category-grid" style="grid-template-columns:repeat(2,1fr);">${CAT_NAMES.map((c) => {
      const meta = CAT_META[c] || { cardClass: 'cat-eun', icon: 'users-round' };
      return `<div class="cat-card ${meta.cardClass}"><div class="cat-icon"><i data-lucide="${meta.icon}"></i></div><div class="cat-name">${c}</div><div class="cat-count">${t[c]}<span class="slash"> 명</span></div></div>`;
    }).join(
      '',
    )}</div><div class="note" style="background:linear-gradient(135deg,var(--navy),var(--primary));color:white;text-align:center;font-weight:950;font-size:1rem;">총 ${grand}명 참석 (${submitted.length}개 구역 제출)</div>`;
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
function openPinModal(cb) {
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

function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.getElementById('tab-monthly').style.display = tab === 'monthly' ? 'block' : 'none';
  document.getElementById('tab-personal').style.display = tab === 'personal' ? 'block' : 'none';
  document.getElementById('tab-daily').style.display = tab === 'daily' ? 'block' : 'none';
  document.getElementById('tab-roster').style.display = tab === 'roster' ? 'block' : 'none';
  document.getElementById('tab-report').style.display = tab === 'report' ? 'block' : 'none';
  if (tab === 'report') {
    elMonthContext.textContent = '구역별 월간 보고';
    loadReports();
  }
  if (tab === 'monthly') {
    elMonthContext.textContent = getMonthLabel(elMonth.value);
    renderMonthly();
  }
  if (tab === 'personal') {
    elMonthContext.textContent = '개인별 출석 현황';
    renderPersonal();
  }
  if (tab === 'daily') {
    elMonthContext.textContent = '일자별 제출현황';
    renderDaily();
  }
  if (tab === 'roster') {
    elMonthContext.textContent = '구역 명단 관리';
    renderRosterAdmin();
  }
  refreshIcons();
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
// ── 월간 보고 종합 ──
const elReportMonth = document.getElementById('report-month-select');
let reportRows = [];
let reportLoadId = 0;
function fillReportMonths() {
  const keep = elReportMonth.value || defaultReportMonth();
  elReportMonth.innerHTML = recentMonthKeys(24)
    .map((ym) => `<option value="${ym}">${ym.slice(0, 4)}년 ${Number(ym.slice(5))}월</option>`)
    .join('');
  if (![...elReportMonth.options].some((o) => o.value === keep)) {
    elReportMonth.insertAdjacentHTML('afterbegin', `<option value="${keep}">${keep.slice(0, 4)}년 ${Number(keep.slice(5))}월</option>`);
  }
  elReportMonth.value = keep;
}
async function loadReports() {
  const month = elReportMonth.value;
  const wrap = document.getElementById('report-wrap');
  const loadId = ++reportLoadId;
  wrap.innerHTML = '<div class="loading">데이터 불러오는 중...</div>';
  try {
    const activities = await fetchAdminMonthlyActivities(month);
    if (loadId !== reportLoadId) return;
    const byDistrict = new Map(activities.filter((x) => x.월 === month).map((x) => [x.구역, reportOf(x)]));
    reportRows = ALL_DISTRICTS.map((district) => ({ district, report: byDistrict.get(district) || null }));
    renderReports();
  } catch (e) {
    if (loadId !== reportLoadId) return;
    console.warn('report load failed', e);
    reportRows = [];
    wrap.innerHTML = '<div class="empty-msg">월간 보고를 불러오지 못했습니다.<br>새로고침을 눌러 다시 시도해주세요.</div>';
  }
}
function reportTotals(rows) {
  const keys = ['주일말씀', '수요말씀', '구역모임', '총원', '전도', '심방'];
  return Object.fromEntries(keys.map((k) => [k, rows.reduce((n, r) => n + (Number(r.report?.[k]) || 0), 0)]));
}
function renderReports() {
  const wrap = document.getElementById('report-wrap');
  const badge = document.getElementById('report-badge');
  const done = reportRows.filter((r) => r.report);
  badge.textContent = `${done.length} / ${reportRows.length} 제출`;
  badge.className = `badge ${done.length === reportRows.length ? 'badge-ok' : 'badge-no'}`;
  const num = (v) => (v === undefined || v === null ? '—' : escapeHtml(v));
  const body = reportRows
    .map(({ district, report: r }) => {
      if (!r) {
        return `<tr class="report-missing"><td>${escapeHtml(district)}<span class="report-chip no">미제출</span></td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td><td>—</td></tr>`;
      }
      const when = r.제출일시 ? new Date(r.제출일시).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' }) : '';
      return `<tr><td>${escapeHtml(district)}<span class="report-sub">${escapeHtml(r.작성자 || '')} · ${escapeHtml(when)}</span></td><td>${num(r.주일말씀)}</td><td>${num(r.수요말씀)}</td><td>${num(r.구역모임)}</td><td>${num(r.총원)}</td><td>${num(r.전도)}</td><td>${num(r.심방)}</td></tr>`;
    })
    .join('');
  const t = reportTotals(done);
  const total = `<tr class="report-total"><td>합계<span class="report-sub">${done.length}개 구역</span></td><td>${t.주일말씀}</td><td>${t.수요말씀}</td><td>${t.구역모임}</td><td>${t.총원}</td><td>${t.전도}</td><td>${t.심방}</td></tr>`;
  const detail = done
    .map(
      ({ district, report: r }) =>
        `<div class="report-detail-item"><b>${escapeHtml(district)}</b> · ${escapeHtml(r.작성자 || '')}<br>주일 ${escapeHtml(formatByCat(r.주일말씀회별))}<br>수요 ${escapeHtml(formatByCat(r.수요말씀회별))}<br>구역모임 ${escapeHtml(formatByCat(r.구역모임회별))}</div>`,
    )
    .join('');
  wrap.innerHTML = `<div class="report-scroll"><table class="stats-table report-table"><thead><tr><th>구역</th><th>주일</th><th>수요</th><th>모임</th><th>총원</th><th>전도</th><th>심방</th></tr></thead><tbody>${body}${total}</tbody></table></div>${detail ? `<div class="card-title" style="margin-top:16px;"><i data-lucide="list"></i>회별 상세</div><div class="report-detail">${detail}</div>` : ''}`;
  refreshIcons();
}
async function exportReportExcel() {
  if (!reportRows.length) {
    alert('불러온 월간 보고가 없습니다.');
    return;
  }
  try {
    await ensureExcelJs();
  } catch (e) {
    alert('엑셀 라이브러리를 불러오지 못했습니다. 인터넷 연결을 확인해주세요.');
    return;
  }
  const month = elReportMonth.value;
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
  fillReportMonths();
  elReportMonth.onchange = loadReports;
  document.getElementById('refresh-btn-report').onclick = loadReports;
  document.getElementById('report-export-btn').onclick = exportReportExcel;
  document.getElementById('admin-home-btn').onclick = () => {
    switchTab('monthly');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  document.getElementById('export-excel-btn').onclick = exportExcelReport;
  document.getElementById('open-notice-btn').onclick = () => openPinModal(openNoticeModal);
  document.querySelectorAll('.tab-btn').forEach((b) => (b.onclick = () => switchTab(b.dataset.tab)));
  document.getElementById('refresh-btn-monthly').onclick = () =>
    loadAll({ scope: elMonth.value, force: true });
  document.querySelectorAll('[data-stats-denom]').forEach(
    (btn) =>
      (btn.onclick = () => {
        statsDenomMode = btn.dataset.statsDenom;
        renderStatsAudit();
      }),
  );
  document.getElementById('stats-exclude-toggle').onclick = () => {
    statsExcludeOpen = !statsExcludeOpen;
    renderStatsExcludePanel();
  };
  document.getElementById('refresh-btn-personal').onclick = () =>
    loadAll({ scope: elPersonalMonth.value, force: true });
  document.getElementById('refresh-btn-daily').onclick = () =>
    loadAll({ scope: String(elDate.value || localDateKey()).slice(0, 7), force: true });
  document.getElementById('refresh-btn-roster').onclick = () =>
    loadAll({ scope: currentDataScope(), force: true });
  elRosterDistrict.onchange = renderRosterAdmin;
  elRosterViewFilter.onchange = renderRosterAdmin;
  document.getElementById('roster-add-btn').onclick = () => openPinModal(addRosterPerson);
  document.getElementById('roster-import-latest').onclick = () => openPinModal(importLatestRoster);
  document.getElementById('roster-export-btn').onclick = exportRosterExcel;
  document.getElementById('close-monthly-district-detail').onclick = () => {
    document.getElementById('monthly-district-detail-card').style.display = 'none';
  };
  elMonth.onchange = async () => {
    if (elSessionRateMonth) elSessionRateMonth.value = elMonth.value;
    await loadAll({ scope: elMonth.value });
  };
  elDate.onchange = () => loadAll({ scope: String(elDate.value || localDateKey()).slice(0, 7) });
  elType.onchange = renderDaily;
  [elPersonalDistrict, elPersonalCat, elPersonalType].forEach((el) => (el.onchange = renderPersonal));
  elPersonalMonth.onchange = () => loadAll({ scope: elPersonalMonth.value });
  if (elSessionRateDistrict) elSessionRateDistrict.onchange = renderSessionRateStats;
  if (elSessionRateMonth)
    elSessionRateMonth.onchange = async () => {
      await loadAll({ scope: elSessionRateMonth.value });
      renderSessionRateStats();
    };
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
