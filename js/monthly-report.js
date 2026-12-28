// 구역장 월간보고: 구글 설문 링크 없이 앱에서 바로 제출하고, 관리자 화면에서 종합합니다.
// 보고는 monthlyActivities/{구역}/months/{월} 문서의 `월간보고` 필드에 저장합니다.
import { CAT_NAMES } from './config.js';
import { localMonthKey, shiftMonthKey } from './date-utils.js';

const AUTHOR_KEY = 'guAttendance_reportAuthor_v1';
const LEGACY_FORM_KEY = 'guAttendance_googleForm_v1';
export const REPORT_FIELD = '월간보고';
const FUTURE_TEXT = '아직 오지 않은 달이에요. 보고할 월을 다시 골라주세요.';

// 1~10일에는 지난달 보고를, 그 뒤에는 이번 달 보고를 기본으로 보여줍니다.
export function defaultReportMonth(today = new Date()) {
  const month = localMonthKey(today);
  return today.getDate() <= 10 ? shiftMonthKey(month, -1) : month;
}

function nonNegativeInt(value) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isInteger(n) && n >= 0 ? n : null;
}

function byCat(counts) {
  return Object.fromEntries(CAT_NAMES.map((cat) => [cat, Math.ceil(Number(counts?.[cat]) || 0)]));
}

export function formatByCat(counts) {
  return CAT_NAMES.map((cat) => `${cat} ${Number(counts?.[cat]) || 0}명`).join(', ');
}

export function buildMonthlyReport({ district, month, author, stats, evangelism, visits, now = new Date() }) {
  const ev = nonNegativeInt(evangelism);
  const vi = nonNegativeInt(visits);
  if (!district) throw new Error('구역을 확인해주세요.');
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) throw new Error('보고할 월을 선택해주세요.');
  if (month > localMonthKey(now)) throw new Error(FUTURE_TEXT);
  if (!String(author || '').trim()) throw new Error('작성자 이름을 입력해주세요.');
  if (ev === null) throw new Error('전도 인원 수를 확인해주세요.');
  if (vi === null) throw new Error('심방 인원 수를 확인해주세요.');
  return {
    구역: district,
    월: month,
    작성자: String(author).trim(),
    주일말씀: Number(stats?.sunday) || 0,
    수요말씀: Number(stats?.wednesday) || 0,
    구역모임: Number(stats?.gathering) || 0,
    주일말씀회별: byCat(stats?.sundayByCat),
    수요말씀회별: byCat(stats?.wednesdayByCat),
    구역모임회별: byCat(stats?.gatheringByCat),
    총원: Number(stats?.total) || 0,
    전도: ev,
    심방: vi,
    제출일시: now.toISOString(),
  };
}

export function reportOf(activity) {
  const report = activity?.[REPORT_FIELD];
  return report && typeof report === 'object' ? report : null;
}

function monthLabel(month) {
  return `${Number(String(month).slice(5))}월`;
}

function readAuthor(storage) {
  try {
    const saved = storage.getItem(AUTHOR_KEY);
    if (saved) return saved;
    return String(JSON.parse(storage.getItem(LEGACY_FORM_KEY) || '{}').author || '');
  } catch {
    return '';
  }
}

export function initMonthlyReport({ root = document, storage = localStorage, getDistrict, loadStats, loadActivity, saveReport, defaultAuthor = '' }) {
  const openBtn = root.getElementById('btn-monthly-report');
  const modal = root.getElementById('monthly-report-modal');
  if (!openBtn || !modal) return { refresh: async () => {} };
  const btnLabel = root.getElementById('monthly-report-label');
  const badge = root.getElementById('monthly-report-badge');
  const title = root.getElementById('monthly-report-title');
  const monthInput = root.getElementById('monthly-report-month');
  const authorInput = root.getElementById('monthly-report-author');
  const items = root.getElementById('monthly-report-items');
  const evInput = root.getElementById('monthly-report-evangelism');
  const viInput = root.getElementById('monthly-report-visits');
  const evHint = root.getElementById('monthly-report-evangelism-hint');
  const viHint = root.getElementById('monthly-report-visits-hint');
  const status = root.getElementById('monthly-report-status');
  const submitBtn = root.getElementById('btn-monthly-report-submit');
  let stats = null;
  let existing = null;
  let busy = false;
  let revision = 0;

  authorInput.value = defaultAuthor || readAuthor(storage);
  authorInput.addEventListener('input', () => {
    try { storage.setItem(AUTHOR_KEY, authorInput.value.trim()); } catch { /* 저장 실패해도 입력값으로 제출합니다. */ }
  });

  const setStatus = (text, error = false) => {
    status.textContent = text;
    status.classList.toggle('is-error', error);
  };
  const setBusy = (value, text) => {
    busy = value;
    submitBtn.disabled = value || !stats;
    if (text) submitBtn.textContent = text;
    else submitBtn.textContent = existing ? '다시 제출하기' : '제출하기';
  };

  const renderBadge = (report, month) => {
    btnLabel.textContent = `${monthLabel(month)} 월간보고`;
    badge.textContent = report ? '제출 완료' : '미제출';
    badge.classList.toggle('done', !!report);
  };

  // 보여줄 보고 월: 지난달 보고를 이미 냈으면 이번 달, 아니면 10일까지만 지난달.
  let currentMonth = defaultReportMonth();
  async function pickMonth(today = new Date()) {
    const thisMonth = localMonthKey(today);
    const lastMonth = shiftMonthKey(thisMonth, -1);
    if (today.getDate() > 10) return { month: thisMonth, report: reportOf(await loadActivity(getDistrict(), thisMonth)) };
    const lastReport = reportOf(await loadActivity(getDistrict(), lastMonth));
    if (!lastReport) return { month: lastMonth, report: null };
    return { month: thisMonth, report: reportOf(await loadActivity(getDistrict(), thisMonth)) };
  }
  let pickedDay = '';
  async function refresh() {
    pickedDay = new Date().toDateString();
    let month = currentMonth;
    try {
      const picked = await pickMonth();
      month = currentMonth = picked.month;
      renderBadge(picked.report, month);
    } catch {
      btnLabel.textContent = `${monthLabel(month)} 월간보고`;
      badge.textContent = '확인 불가';
      badge.classList.remove('done');
    }
  }

  const row = (label, value) => {
    const wrap = root.createElement('div');
    wrap.className = 'monthly-report-item';
    const dt = root.createElement('dt');
    dt.textContent = label;
    const dd = root.createElement('dd');
    dd.textContent = value;
    wrap.append(dt, dd);
    return wrap;
  };

  // 명단에 이름이 있으면 그 수로 고정합니다. (구역발표 PPT도 명단 수를 쓰므로 숫자가 서로 달라지지 않게)
  const lockCount = (el, count) => {
    el.readOnly = count > 0;
    if (count > 0) el.value = count;
  };

  async function loadPreview() {
    const myRevision = ++revision;
    const district = getDistrict();
    const month = monthInput.value;
    stats = null;
    existing = null;
    items.replaceChildren();
    evInput.value = '';
    viInput.value = '';
    title.textContent = `${district} · ${month ? `${month.slice(0, 4)}년 ${monthLabel(month)}` : ''} 보고`;
    lockCount(evInput, 0);
    lockCount(viInput, 0);
    if (month > localMonthKey()) {
      evHint.textContent = '';
      viHint.textContent = '';
      setBusy(false);
      setStatus(FUTURE_TEXT, true);
      return;
    }
    setBusy(true, '숫자 불러오는 중…');
    setStatus('저장된 출석 기록으로 숫자를 계산하고 있어요…');
    try {
      const [nextStats, activity] = await Promise.all([loadStats(district, month), loadActivity(district, month)]);
      if (myRevision !== revision) return;
      stats = nextStats;
      existing = reportOf(activity);
      items.append(
        row('구역', district),
        row('주일말씀 평균', `${stats.sunday}명`),
        row('주일말씀 회별', formatByCat(stats.sundayByCat)),
        row('수요말씀 평균', `${stats.wednesday}명`),
        row('수요말씀 회별', formatByCat(stats.wednesdayByCat)),
        row('구역모임 평균', `${stats.gathering}명`),
        row('구역모임 회별', formatByCat(stats.gatheringByCat)),
        row('총원', `${stats.total}명`),
      );
      evInput.value = existing ? existing.전도 : stats.evangelism;
      viInput.value = existing ? existing.심방 : stats.visits;
      evHint.textContent = `월간 기록에 적은 이름 ${stats.evangelism}명`;
      viHint.textContent = `월간 기록에 적은 이름 ${stats.visits}명`;
      lockCount(evInput, stats.evangelism);
      lockCount(viInput, stats.visits);
      const locked = evInput.readOnly && viInput.readOnly;
      setStatus(existing
        ? `이미 제출했어요 (${new Date(existing.제출일시).toLocaleDateString('ko-KR')}). 다시 제출하면 새 숫자로 바뀌어요.`
        : `숫자를 확인하고 제출하기를 눌러주세요.${locked ? '' : ' 전도·심방은 직접 고칠 수 있어요.'}`);
    } catch (err) {
      if (myRevision !== revision) return;
      console.warn('monthly report preview failed', err);
      setStatus('숫자를 불러오지 못했어요. 인터넷 연결을 확인하고 다시 열어주세요.', true);
    } finally {
      if (myRevision === revision) setBusy(false);
    }
  }

  // 창이 열려 있는 동안 뒤 화면이 같이 움직이지 않게 잠급니다.
  new MutationObserver(() => root.body.classList.toggle('report-open', modal.classList.contains('show')))
    .observe(modal, { attributes: true, attributeFilter: ['class'] });
  openBtn.addEventListener('click', async () => {
    if (pickedDay !== new Date().toDateString()) await refresh(); // 앱을 켜둔 채 날이 바뀐 경우
    monthInput.max = localMonthKey();
    monthInput.value = currentMonth;
    modal.classList.add('show');
    loadPreview();
  });
  monthInput.addEventListener('change', loadPreview);

  submitBtn.addEventListener('click', async () => {
    if (busy || !stats) return;
    let report;
    try {
      report = buildMonthlyReport({
        district: getDistrict(),
        month: monthInput.value,
        author: authorInput.value,
        stats,
        evangelism: evInput.value,
        visits: viInput.value,
      });
    } catch (err) {
      setStatus(err.message, true);
      return;
    }
    if (report.전도 === 0 && report.심방 === 0
      && !confirm('전도·심방이 모두 0명이에요. 이대로 제출할까요?')) return;
    setBusy(true, '제출하는 중…');
    try {
      await saveReport(report.구역, report.월, report);
      existing = report;
      setStatus('제출했어요. 관리자 화면에 바로 반영됩니다.');
      modal.classList.remove('show');
      alert(`${report.구역} ${monthLabel(report.월)} 보고를 제출했어요.`);
      refresh();
    } catch (err) {
      setStatus(`제출하지 못했어요: ${err.message}`, true);
    } finally {
      setBusy(false);
    }
  });

  refresh();
  return { refresh };
}
