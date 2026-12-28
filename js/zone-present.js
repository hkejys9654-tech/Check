// 구역발표(매월 둘째 주 토요일 봉사회임원모임) 1페이지 내용.
// 12월 발표 = 12월 활동사항 + 1월 계획사항. 통계는 끝난 달(11월)까지.
// 구역장은 글만 적어 제출하고, PPT는 관리자 화면에서 전 구역을 한 파일로 만듭니다.
// 저장 위치: monthlyActivities/{구역}/months/{발표월} 문서의 `구역발표` 필드.
import { shiftMonthKey, localMonthKey } from './date-utils.js';
import { evangelismKey, mergeList, visitKey } from './merge-utils.js?v=2026.12.28-memo';

export const ZONE_FIELD = '구역발표';
export const DRAFT_FIELD = '구역발표임시';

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

// 12/17 처럼 짧게
export const shortDate = (date) => {
  const m = String(date || '').match(/^\d{4}-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[1])}/${Number(m[2])}` : '';
};

// 전도: 홍길동(김철수D), 박영수
export function evangelismText(list) {
  const seen = new Set();
  return (Array.isArray(list) ? list : [])
    .map((x) => ({ name: clean(x?.이름), guide: clean(x?.인도자) }))
    .filter((x) => x.name && !seen.has(x.name) && seen.add(x.name))
    .map((x) => (x.guide ? `${x.name}(${x.guide})` : x.name))
    .join(', ');
}

// 심방: 같은 날은 묶어서 이민호B, 정수진S(12/17)
export function visitText(list) {
  const groups = [];
  (Array.isArray(list) ? list : []).forEach((x) => {
    const name = clean(x?.이름);
    if (!name) return;
    const date = shortDate(x?.날짜);
    const last = groups[groups.length - 1];
    if (last && last.date === date) last.names.push(name);
    else groups.push({ date, names: [name] });
  });
  return groups.map((g) => g.names.join(', ') + (g.date ? `(${g.date})` : '')).join(', ');
}

// 여러 줄 글 → 줄 목록 (앞의 -·• 는 뗌)
export function planLines(text) {
  return String(text ?? '')
    .split('\n')
    .map((line) => clean(line).replace(/^[-·•]\s*/, ''))
    .filter(Boolean);
}

const multi = (v) => planLines(Array.isArray(v) ? v.join('\n') : v).join('\n');

// 전도·심방은 명단을 그대로 씁니다. 명단이 비어 있으면 예전에 적어 낸 글을 씁니다.
export function livePresent(present, activity) {
  if (!present) return null;
  const ev = evangelismText(activity?.전도);
  const vi = visitText(activity?.심방);
  const list = (x, key) => (Array.isArray(x) ? x.filter((v) => clean(v?.이름)).map((v) => ({ 이름: clean(v.이름), [key]: clean(v[key]), 상황: clean(v.상황) })) : []);
  return {
    ...present,
    전도: ev || present.전도 || '',
    심방: vi || present.심방 || '',
    전도목록: list(activity?.전도, '인도자'),
    심방목록: list(activity?.심방, '날짜'),
  };
}

export function presentOf(activity) {
  const x = activity?.[ZONE_FIELD];
  return x && typeof x === 'object' ? x : null;
}

export function draftOf(activity) {
  const x = activity?.[DRAFT_FIELD];
  return x && typeof x === 'object' ? x : null;
}

function contentOf(district, presentMonth, values, author) {
  return {
    구역: district,
    발표월: presentMonth,
    활동월: presentMonth,
    구역모임장소: clean(values.meet),
    조모임장소: clean(values.small),
    전도: clean(values.ev), // 제출할 때의 전도·심방 명단 (PPT는 늘 최신 명단을 씀)
    심방: clean(values.vi),
    근황: multi(values.news),
    기타: multi(values.etc),
    계획구역모임장소: clean(values.pmeet),
    계획조모임장소: clean(values.psmall),
    계획심방: multi(values.pvisit),
    계획전도: multi(values.pev),
    계획: planLines(values.plan),
    작성자: clean(author),
    schemaVersion: 2,
  };
}

export function buildZonePresent({ district, presentMonth, values, author = '', now = new Date() }) {
  if (!district) throw new Error('구역을 확인해주세요.');
  if (!clean(values.meet)) throw new Error(`${monthLabel(presentMonth)} 구역모임 장소를 적어주세요.`);
  if (!clean(values.pmeet)) throw new Error(`${monthLabel(planMonthOf(presentMonth))} 구역모임 장소를 적어주세요.`);
  return {
    ...contentOf(district, presentMonth, values, author),
    제출일시: now.toISOString(),
    수정요청: null, // 다시 내면 관리자 수정 요청을 지웁니다.
  };
}

// 임시저장: 빈 칸이 있어도 저장. 관리자 화면에는 안 보입니다.
export function buildZoneDraft({ district, presentMonth, values, author = '', now = new Date() }) {
  if (!district) throw new Error('구역을 확인해주세요.');
  return { ...contentOf(district, presentMonth, values, author), 저장일시: now.toISOString() };
}

const valuesOf = (x) => ({
  meet: x.구역모임장소 || '',
  small: x.조모임장소 || '',
  news: x.근황 || '',
  etc: x.기타 || '',
  pmeet: x.계획구역모임장소 || '',
  psmall: x.계획조모임장소 || '',
  pvisit: x.계획심방 || '',
  pev: x.계획전도 || '',
  plan: (x.계획 || []).join('\n'),
});

// 처음 열 때: 임시저장이 더 최근이면 그걸, 아니면 제출한 내용을. 둘 다 없으면 지난달 계획 장소를.
export function prefillZonePresent({ saved, draft, previous }) {
  const useDraft = draft && (!saved || String(draft.저장일시 || '') > String(saved.제출일시 || ''));
  if (useDraft) return valuesOf(draft);
  if (saved) return valuesOf(saved);
  return {
    ...valuesOf({}),
    meet: previous?.계획구역모임장소 || '',
    small: previous?.계획조모임장소 || '',
    pmeet: previous?.계획구역모임장소 || '',
  };
}

const FIELDS = ['meet', 'small', 'news', 'etc', 'pmeet', 'psmall', 'pvisit', 'pev', 'plan'];

const escapeHtml = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function initZonePresent({ root = document, getDistrict, getAuthor = () => '', loadActivity, save, onSaved = () => {} }) {
  const openBtn = root.getElementById('btn-zone-present');
  const modal = root.getElementById('zone-present-modal');
  if (!openBtn || !modal) return { refresh: async () => {} };
  const label = root.getElementById('zone-present-label');
  const badge = root.getElementById('zone-present-badge');
  const submitBtn = root.getElementById('btn-zone-save');
  const draftBtn = root.getElementById('btn-zone-draft');
  const input = (key) => root.getElementById(`zp-${key}`);
  let presentMonth = pickPresentMonth();
  let busy = false;
  // 화면을 열 때의 전도·심방 명단. 저장할 때 내가 바꾼 부분만 서버 최신 명단에 합칩니다.
  let baseline = { 전도: [], 심방: [] };

  // ── 전도·심방 줄 ──
  const LISTS = {
    ev: { wrap: 'zp-ev-rows', sub: (x) => x.인도자 || '', key: evangelismKey },
    vi: { wrap: 'zp-vi-rows', sub: (x) => shortDate(x.날짜), key: visitKey },
  };
  // 사람 한 명 = 이름 줄 + 그 밑 상황 칸
  function addPerson(kind, item = null) {
    const box = root.createElement('div');
    box.className = 'zp-person';
    const row = root.createElement('div');
    row.className = item ? 'zp-row' : 'zp-row zp-edit';
    if (item) {
      box.dataset.item = JSON.stringify(item);
      const sub = LISTS[kind].sub(item);
      row.innerHTML = `<span class="zp-name">${escapeHtml(item.이름)}</span>${sub ? `<span class="zp-sub">${escapeHtml(sub)}</span>` : ''}`;
    } else {
      row.innerHTML = kind === 'ev'
        ? '<input class="zp-in-name" type="text" placeholder="예: 홍길동"><input class="zp-in-sub" type="text" placeholder="인도자 예: 김철수D">'
        : `<input class="zp-in-name" type="text" placeholder="예: 홍길동B"><input class="zp-in-sub" type="date" value="${todayKey()}">`;
    }
    row.insertAdjacentHTML('beforeend', '<button class="zp-x" type="button" aria-label="빼기">✕</button>');
    row.querySelector('.zp-x').addEventListener('click', () => box.remove());
    const memo = root.createElement('input');
    memo.type = 'text';
    memo.className = 'zp-memo';
    memo.placeholder = kind === 'ev' ? '상황 (꼭 안 써도 돼요) 예: 대집회 참석' : '상황 (꼭 안 써도 돼요) 예: 병원 심방';
    memo.value = item?.상황 || '';
    box.append(row, memo);
    root.getElementById(LISTS[kind].wrap).appendChild(box);
    if (!item) row.querySelector('.zp-in-name').focus();
  }
  function collectList(kind) {
    return Array.from(root.getElementById(LISTS[kind].wrap).children)
      .map((box) => {
        const 상황 = clean(box.querySelector('.zp-memo')?.value);
        let item;
        if (box.dataset.item) item = JSON.parse(box.dataset.item);
        else {
          const name = clean(box.querySelector('.zp-in-name').value);
          const sub = clean(box.querySelector('.zp-in-sub').value);
          if (!name) return null;
          item = kind === 'ev' ? { 이름: name, 인도자: sub } : { 이름: name, 날짜: sub };
        }
        const out = { ...item };
        delete out.상황;
        if (상황) out.상황 = 상황;
        return out;
      })
      .filter(Boolean);
  }
  function paintLists(activity) {
    baseline = {
      전도: Array.isArray(activity?.전도) ? activity.전도.map((v) => ({ ...v })) : [],
      심방: Array.isArray(activity?.심방) ? activity.심방.map((v) => ({ ...v })) : [],
    };
    root.getElementById('zp-ev-rows').innerHTML = '';
    root.getElementById('zp-vi-rows').innerHTML = '';
    baseline.전도.filter((x) => x?.이름).forEach((x) => addPerson('ev', x));
    baseline.심방.filter((x) => x?.이름).forEach((x) => addPerson('vi', x));
  }
  root.getElementById('zp-ev-add').addEventListener('click', () => addPerson('ev'));
  root.getElementById('zp-vi-add').addEventListener('click', () => addPerson('vi'));

  const paintBadge = (present, draft) => {
    const fix = !!present?.수정요청;
    label.textContent = `${monthLabel(presentMonth)} 구역발표`;
    badge.textContent = fix ? '수정 요청' : present ? '제출 완료' : draft ? '임시저장' : '미제출';
    badge.classList.toggle('done', !!present && !fix);
    badge.classList.toggle('fix', fix);
  };

  const paintStats = (report) => {
    const box = root.getElementById('zp-stats');
    const cell = (name, v) => `<div><small>${name}</small><b>${v ?? '—'}</b></div>`;
    box.innerHTML = report
      ? cell('주일', report.주일말씀) + cell('수요', report.수요말씀) + cell('구역모임', report.구역모임)
      : '';
    box.parentNode.hidden = !report;
  };

  async function refresh() {
    presentMonth = pickPresentMonth();
    label.textContent = `${monthLabel(presentMonth)} 구역발표`;
    try {
      const activity = await loadActivity(getDistrict(), presentMonth);
      paintBadge(presentOf(activity), draftOf(activity));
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
    paintLists(null);
    const fixNote = root.getElementById('zp-fix');
    fixNote.hidden = true;
    submitBtn.disabled = true;
    draftBtn.disabled = true;
    modal.classList.add('show');
    try {
      const [activity, before] = await Promise.all([loadActivity(district, presentMonth), loadActivity(district, prev)]);
      const saved = presentOf(activity);
      const values = prefillZonePresent({ saved, draft: draftOf(activity), previous: presentOf(before) });
      FIELDS.forEach((k) => (input(k).value = values[k]));
      paintLists(activity);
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
    draftBtn.disabled = false;
  }

  // 전도·심방 명단을 서버 최신 명단과 합칩니다 ('전도·심방 입력' 창과 같은 명단)
  async function mergedLists(district) {
    let latest = null;
    try {
      latest = await loadActivity(district, presentMonth);
    } catch {
      latest = null;
    }
    const serverEv = Array.isArray(latest?.전도) ? latest.전도 : baseline.전도;
    const serverVi = Array.isArray(latest?.심방) ? latest.심방 : baseline.심방;
    return {
      전도: mergeList(baseline.전도, collectList('ev'), serverEv, evangelismKey),
      심방: mergeList(baseline.심방, collectList('vi'), serverVi, visitKey),
    };
  }

  async function store(asDraft) {
    if (busy) return;
    if (navigator.onLine === false) {
      alert('인터넷 연결 후 다시 눌러주세요.');
      return;
    }
    const district = getDistrict();
    const values = Object.fromEntries(FIELDS.map((k) => [k, input(k).value]));
    const lists = { 전도: collectList('ev'), 심방: collectList('vi') };
    let data;
    try {
      const args = {
        district,
        presentMonth,
        author: getAuthor(),
        values: { ...values, ev: namesText(lists.전도), vi: namesText(lists.심방) },
      };
      data = asDraft ? buildZoneDraft(args) : buildZonePresent(args);
    } catch (err) {
      alert(err.message);
      return;
    }
    busy = true;
    submitBtn.disabled = true;
    draftBtn.disabled = true;
    try {
      const merged = await mergedLists(district);
      const payload = asDraft
        ? { [DRAFT_FIELD]: data, ...merged }
        : { [ZONE_FIELD]: data, [DRAFT_FIELD]: null, ...merged };
      await save(district, presentMonth, payload);
      const activity = await loadActivity(district, presentMonth).catch(() => null);
      paintBadge(asDraft ? presentOf(activity) : data, asDraft ? data : null);
      if (asDraft) {
        paintLists(activity || merged);
        alert('임시저장했어요.');
      } else {
        modal.classList.remove('show');
        alert('제출했어요.');
      }
      onSaved();
    } catch (err) {
      alert((asDraft ? '저장하지 못했어요: ' : '제출하지 못했어요: ') + err.message);
    } finally {
      busy = false;
      submitBtn.disabled = false;
      draftBtn.disabled = false;
    }
  }

  new MutationObserver(() => root.body.classList.toggle('report-open', modal.classList.contains('show')))
    .observe(modal, { attributes: true, attributeFilter: ['class'] });
  openBtn.addEventListener('click', open);
  submitBtn.addEventListener('click', () => store(false));
  draftBtn.addEventListener('click', () => store(true));
  refresh();
  return { refresh };
}
