// 새 연도 명단 교체: config.js의 ROSTER_SWITCH.active가 true일 때만 동작합니다.
// 이름이 같은 분은 기존 id를 그대로 써서 과거 출석 기록이 이어지고,
// 새 명단에 없는 분은 지우지 않고 비활성으로 남깁니다.
import { ROSTER_SWITCH } from './config.js';
import { legacyMemberId, normalizeName } from './data-model.js';

const VERSION_FIELD = '명단버전';

export function rosterNeedsSwitch(remote, config = ROSTER_SWITCH) {
  return !!config?.active && String(remote?.[VERSION_FIELD] || '') !== String(config.version);
}

export function mergeRoster(oldMembers, nextEntries, district, { today, reason = ROSTER_SWITCH.reason } = {}) {
  const old = (Array.isArray(oldMembers) ? oldMembers : []).filter((m) => m && normalizeName(m.name));
  const used = new Set();
  const usedIds = new Set();
  const findOld = (name, cat) => {
    const candidates = old.filter((m, i) => !used.has(i) && normalizeName(m.name) === name);
    if (!candidates.length) return -1;
    // 같은 회 → 활동 중 → 아무나 순서로 고릅니다.
    const pick = candidates.find((m) => m.cat === cat && m.active !== false)
      || candidates.find((m) => m.cat === cat)
      || candidates.find((m) => m.active !== false)
      || candidates[0];
    return old.indexOf(pick);
  };

  const next = (Array.isArray(nextEntries) ? nextEntries : []).map((entry) => {
    const name = normalizeName(entry.name);
    const cat = entry.cat;
    const index = findOld(name, cat);
    if (index >= 0) {
      used.add(index);
      const { leftAt, reason: oldReason, ...rest } = old[index];
      usedIds.add(String(rest.id));
      return { ...rest, name, cat, active: true };
    }
    let id = legacyMemberId(district, cat, name);
    for (let n = 2; usedIds.has(id) || old.some((m) => String(m.id) === id); n += 1) {
      id = `${legacyMemberId(district, cat, name)}_${n}`;
    }
    usedIds.add(id);
    return { id, name, cat, active: true, joinedAt: today };
  });

  const removed = old
    .filter((_, i) => !used.has(i))
    .map((m) => (m.active === false ? { ...m } : { ...m, active: false, leftAt: today, reason }));
  return [...next, ...removed];
}

let stagedPromise = null;
export function loadStagedRoster(fetcher = (url) => fetch(url, { cache: 'no-store' }), config = ROSTER_SWITCH) {
  if (!stagedPromise) {
    stagedPromise = fetcher(config.file)
      .then((res) => {
        if (!res.ok) throw new Error('새 명단 파일을 읽지 못했습니다.');
        return res.json();
      })
      .then((data) => {
        if (String(data?.version) !== String(config.version) || !data.districts) {
          throw new Error('새 명단 파일 버전이 맞지 않습니다.');
        }
        return data.districts;
      })
      .catch((err) => {
        stagedPromise = null;
        throw err;
      });
  }
  return stagedPromise;
}

// 구역 하나를 교체합니다. 교체했으면 새 members를, 할 일이 없으면 null을 돌려줍니다.
export async function switchDistrictRoster({ district, remote, save, today, config = ROSTER_SWITCH, load = loadStagedRoster }) {
  if (!rosterNeedsSwitch(remote, config)) return null;
  const districts = await load(undefined, config);
  const entries = districts[district];
  if (!Array.isArray(entries) || !entries.length) return null;
  const members = mergeRoster(remote?.members, entries, district, { today, reason: config.reason });
  const updatedAtMs = await save(district, members, { [VERSION_FIELD]: String(config.version) });
  return { members, updatedAtMs };
}
