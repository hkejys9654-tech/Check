// 구역발표(매월 둘째 주 토요일 봉사회임원모임) 1페이지 내용.
// 12월 발표 = 12월 활동사항 + 1월 계획사항. 통계는 끝난 달(11월)까지.
// 구역장은 글만 적어 제출하고, PPT는 관리자 화면에서 전 구역을 한 파일로 만듭니다.
// 저장 위치: monthlyActivities/{구역}/months/{발표월} 문서의 `구역발표` 필드.
import { shiftMonthKey, localMonthKey } from './date-utils.js';

export const ZONE_FIELD = '구역발표';
export const PLAN_LINES = 3;

export function secondSaturday(monthKey) {
  const [y, m] = monthKey.split('-').map(Number);
  const first = new Date(y, m - 1, 1).getDay();
  const day = 1 + ((6 - first + 7) % 7) + 7;
  return `${monthKey}-${String(day).padStart(2, '0')}`;
}

// 발표 달 = 이번 달 (달이 바뀌면 자동으로 다음 달 발표로)
export function pickPresentMonth(today = new Date()) {
  return localMonthKey(today);
}

export const planMonthOf = (presentMonth) => shiftMonthKey(presentMonth, 1);
export const monthLabel = (month) => `${Number(String(month).slice(5))}월`;

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();

export function namesText(list) {
  const names = (Array.isArray(list) ? list : []).map((x) => clean(x?.이름)).filter(Boolean);
  return [...new Set(names)].join(', ');
}

export function planLines(text) {
  return String(text ?? '')
    .split('\n')
    .map((line) => clean(line).replace(/^[-·•]\s*/, ''))
    .filter(Boolean);
}

// 전도·심방은 '월간 총원·전도·심방' 창에 적은 명단을 그대로 씁니다. 명단이 비어 있으면 예전에 적어 낸 글을 씁니다.
export function livePresent(present, activity) {
  if (!present) return null;
  const ev = namesText(activity?.전도);
  const vi = namesText(activity?.심방);
  return { ...present, 전도: ev || present.전도 || '', 심방: vi || present.심방 || '' };
}

export function presentOf(activity) {
  const x = activity?.[ZONE_FIELD];
  return x && typeof x === 'object' ? x : null;
}

export function buildZonePresent({ district, presentMonth, values, author = '', now = new Date() }) {
  if (!district) throw new Error('구역을 확인해주세요.');
  const plans = planLines(values.plan);
  if (plans.length > PLAN_LINES) throw new Error(`계획은 ${PLAN_LINES}줄까지만 들어가요.`);
  if (!clean(values.meet)) throw new Error(`${monthLabel(presentMonth)} 구역모임 장소를 적어주세요.`);
  if (!clean(values.pmeet)) throw new Error(`${monthLabel(planMonthOf(presentMonth))} 구역모임 장소를 적어주세요.`);
  return {
    구역: district,
    발표월: presentMonth,
    활동월: presentMonth,
    구역모임장소: clean(values.meet),
    조모임장소: clean(values.small),
    전도: clean(values.ev), // 제출할 때의 전도·심방 명단 (PPT는 늘 최신 명단을 씀)
    심방: clean(values.vi),
    기타: clean(values.etc),
    계획구역모임장소: clean(values.pmeet),
    계획조모임장소: clean(values.psmall),
    계획: plans,
    작성자: clean(author),
    제출일시: now.toISOString(),
    수정요청: null, // 다시 내면 관리자 수정 요청을 지웁니다.
  };
}

// 처음 열 때: 장소는 지난달에 적은 계획에서, 전도·심방은 그달 입력한 명단에서 가져옵니다.
export function prefillZonePresent({ saved, previous, activity }) {
  if (saved) {
    return {
      meet: saved.구역모임장소 || '',
      small: saved.조모임장소 || '',
      etc: saved.기타 || '',
      pmeet: saved.계획구역모임장소 || '',
      psmall: saved.계획조모임장소 || '',
      plan: (saved.계획 || []).join('\n'),
    };
  }
  return {
    meet: previous?.계획구역모임장소 || '',
    small: previous?.계획조모임장소 || '',
    etc: '',
    pmeet: previous?.계획구역모임장소 || '',
    psmall: '',
    plan: '',
  };
}

const FIELDS = ['meet', 'small', 'etc', 'pmeet', 'psmall', 'plan'];

export function initZonePresent({ root = document, getDistrict, getAuthor = () => '', loadActivity, save, onSaved = () => {} }) {
  const openBtn = root.getElementById('btn-zone-present');
  const modal = root.getElementById('zone-present-modal');
  if (!openBtn || !modal) return { refresh: async () => {} };
  const label = root.getElementById('zone-present-label');
  const badge = root.getElementById('zone-present-badge');
  const submitBtn = root.getElementById('btn-zone-save');
  const input = (key) => root.getElementById(`zp-${key}`);
  let presentMonth = pickPresentMonth();
  let busy = false;
  let names = { ev: '', vi: '' };
  const paintNames = () => {
    // 명단이 있을 때만 보여줍니다.
    const show = (id, text) => {
      const el = root.getElementById(id);
      el.textContent = text;
      el.parentNode.hidden = !text;
    };
    show('zp-ev', names.ev);
    show('zp-vi', names.vi);
    root.getElementById('zp-auto').hidden = !names.ev && !names.vi;
  };

  const paintBadge = (present) => {
    const fix = !!present?.수정요청;
    label.textContent = `${monthLabel(presentMonth)} 구역발표`;
    badge.textContent = fix ? '수정 요청' : present ? '제출 완료' : '미제출';
    badge.classList.toggle('done', !!present && !fix);
    badge.classList.toggle('fix', fix);
  };

  const paintStats = (report) => {
    const box = root.getElementById('zp-stats');
    const cell = (name, v) => `<div><small>${name}</small><b>${v ?? '—'}</b></div>`;
    box.innerHTML = report
      ? cell('주일', report.주일말씀) + cell('수요', report.수요말씀) + cell('구역모임', report.구역모임)
      : '<p class="zp-empty">월간보고를 내면 자동으로 들어가요.</p>';
  };

  async function refresh() {
    presentMonth = pickPresentMonth();
    label.textContent = `${monthLabel(presentMonth)} 구역발표`;
    try {
      const activity = await loadActivity(getDistrict(), presentMonth);
      paintBadge(presentOf(activity));
    } catch {
      badge.textContent = '확인 불가';
      badge.classList.remove('done');
    }
  }

  async function open() {
    const district = getDistrict();
    const prev = shiftMonthKey(presentMonth, -1);
    root.getElementById('zone-present-title').textContent = `${monthLabel(presentMonth)} 구역발표`;
    root.getElementById('zp-act-title').textContent = `${monthLabel(presentMonth)} 활동사항`;
    root.getElementById('zp-plan-title').textContent = `${monthLabel(planMonthOf(presentMonth))} 계획사항`;
    root.getElementById('zp-stats-title').textContent = `${monthLabel(prev)} 월간보고에서 자동`;
    FIELDS.forEach((k) => (input(k).value = ''));
    names = { ev: '', vi: '' };
    paintNames();
    const fixNote = root.getElementById('zp-fix');
    fixNote.hidden = true;
    submitBtn.disabled = true;
    modal.classList.add('show');
    try {
      const [activity, before] = await Promise.all([loadActivity(district, presentMonth), loadActivity(district, prev)]);
      const saved = presentOf(activity);
      const values = prefillZonePresent({ saved, previous: presentOf(before), activity });
      FIELDS.forEach((k) => (input(k).value = values[k]));
      names = { ev: namesText(activity?.전도), vi: namesText(activity?.심방) };
      paintNames();
      if (saved?.수정요청) {
        fixNote.textContent = `관리자 수정 요청: ${saved.수정요청.메모 || ''}`;
        fixNote.hidden = false;
      }
      paintStats(before?.월간보고 || null);
      submitBtn.textContent = saved ? '다시 제출' : '제출';
    } catch {
      paintStats(null);
    }
    submitBtn.disabled = false;
  }

  async function submit() {
    if (busy) return;
    if (navigator.onLine === false) {
      alert('인터넷 연결 후 다시 눌러주세요.');
      return;
    }
    const district = getDistrict();
    let data;
    try {
      data = buildZonePresent({
        district,
        presentMonth,
        author: getAuthor(),
        values: { ...Object.fromEntries(FIELDS.map((k) => [k, input(k).value])), ...names },
      });
    } catch (err) {
      alert(err.message);
      return;
    }
    busy = true;
    submitBtn.disabled = true;
    try {
      await save(district, data.발표월, { [ZONE_FIELD]: data });
      paintBadge(data);
      modal.classList.remove('show');
      alert('제출했어요.');
      onSaved();
    } catch (err) {
      alert('제출하지 못했어요: ' + err.message);
    } finally {
      busy = false;
      submitBtn.disabled = false;
    }
  }

  new MutationObserver(() => root.body.classList.toggle('report-open', modal.classList.contains('show')))
    .observe(modal, { attributes: true, attributeFilter: ['class'] });
  openBtn.addEventListener('click', open);
  submitBtn.addEventListener('click', submit);
  refresh();
  return { refresh };
}
