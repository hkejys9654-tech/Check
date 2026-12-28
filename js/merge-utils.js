// 여러 사람이 같은 목록(전도·심방)을 고칠 때, 내가 바꾼 부분만 서버 최신 목록에 반영합니다.
// base: 내가 화면을 열 때 목록, mine: 내가 저장하려는 목록, server: 지금 서버 목록
// 같은 사람의 상황 글을 내가 고쳤으면 내 것으로 바꿉니다.
const tidy = (x) =>
  JSON.stringify(
    Object.keys(x || {})
      .sort()
      .filter((k) => x[k] !== '' && x[k] !== undefined && x[k] !== null)
      .map((k) => [k, x[k]]),
  );

export function mergeList(base = [], mine = [], server = [], keyOf = (x) => JSON.stringify(x)) {
  const baseMap = new Map(base.map((x) => [keyOf(x), x]));
  const mineMap = new Map(mine.map((x) => [keyOf(x), x]));
  const removed = new Set([...baseMap.keys()].filter((k) => !mineMap.has(k)));
  const result = [];
  const seen = new Set();
  [...server, ...mine.filter((x) => !baseMap.has(keyOf(x)))].forEach((item) => {
    const key = keyOf(item);
    if (removed.has(key) || seen.has(key)) return;
    seen.add(key);
    const edited = baseMap.has(key) && mineMap.has(key) && tidy(baseMap.get(key)) !== tidy(mineMap.get(key));
    result.push(edited ? mineMap.get(key) : item);
  });
  return result;
}
export const evangelismKey = (x) => `${x?.이름 || ''}|${x?.인도자 || ''}`;
export const visitKey = (x) => `${x?.이름 || ''}|${x?.날짜 || ''}`;
