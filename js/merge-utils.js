// 여러 사람이 같은 목록(전도·심방)을 고칠 때, 내가 바꾼 부분만 서버 최신 목록에 반영합니다.
// base: 내가 화면을 열 때 목록, mine: 내가 저장하려는 목록, server: 지금 서버 목록
export function mergeList(base = [], mine = [], server = [], keyOf = (x) => JSON.stringify(x)) {
  const baseKeys = new Set(base.map(keyOf));
  const mineKeys = new Set(mine.map(keyOf));
  const removed = new Set([...baseKeys].filter((k) => !mineKeys.has(k)));
  const result = [];
  const seen = new Set();
  [...server, ...mine.filter((x) => !baseKeys.has(keyOf(x)))].forEach((item) => {
    const key = keyOf(item);
    if (removed.has(key) || seen.has(key)) return;
    seen.add(key);
    result.push(item);
  });
  return result;
}
export const evangelismKey = (x) => `${x?.이름 || ''}|${x?.인도자 || ''}`;
export const visitKey = (x) => `${x?.이름 || ''}|${x?.날짜 || ''}`;
