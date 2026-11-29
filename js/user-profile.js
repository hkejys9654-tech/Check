// 접속한 사람의 구역·직분·이름. 00 구역은 전체 관리자입니다.
import { ALL_DISTRICTS } from './config.js';
import { normalizeName } from './data-model.js';

export const PROFILE_KEY = 'guAttendance_user_v1';
export const ADMIN_DISTRICT = '00';
export const ROLES = Object.freeze(['구역장', '부구역장', '조장', '총무']);

// 완성된 한글 글자와 띄어쓰기만 허용합니다.
export function isHangulName(value) {
  return /^[가-힣]+( [가-힣]+)*$/.test(normalizeName(value));
}
// 입력 중에는 한글(자모 포함)과 띄어쓰기 외의 글자를 지웁니다.
export function stripNonHangul(value) {
  return String(value || '').replace(/[^가-힣ㄱ-ㅎㅏ-ㅣ\s]/g, '');
}

export function parseDistrictInput(value) {
  const raw = String(value || '').replace(/구역/g, '').trim();
  if (raw === '00') return ADMIN_DISTRICT;
  const name = `${Number(raw)}구역`;
  return /^\d+$/.test(raw) && ALL_DISTRICTS.includes(name) ? name : null;
}

export function readProfile(storage = localStorage) {
  try {
    const p = JSON.parse(storage.getItem(PROFILE_KEY) || 'null');
    if (!p || !p.district || !p.name || !ROLES.includes(p.role)) return null;
    if (p.district !== ADMIN_DISTRICT && !ALL_DISTRICTS.includes(p.district)) return null;
    return p;
  } catch {
    return null;
  }
}

export function saveProfile(profile, storage = localStorage) {
  storage.setItem(PROFILE_KEY, JSON.stringify(profile));
}

export function isAdminProfile(profile) {
  return profile?.district === ADMIN_DISTRICT;
}

export function validateProfile({ district, role, name }) {
  const d = parseDistrictInput(district);
  if (!d) return { error: '구역 번호를 확인해주세요. (예: 11)' };
  if (!ROLES.includes(role)) return { error: '직분을 골라주세요.' };
  if (!isHangulName(name)) return { error: '이름은 한글로만 적어주세요.' };
  return { profile: { district: d, role, name: normalizeName(name), savedAt: new Date().toISOString() } };
}
