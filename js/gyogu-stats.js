// 교구별 매월 출석 (관리자 '구역별 현황' 아래쪽 그래프)
// 숫자는 월간보고·구역발표 PPT와 같은 기준의 구역별 월평균을 교구로 더한 값입니다.
import { shiftMonthKey } from './date-utils.js';

export const GYOGU_MEETS = Object.freeze([
  { key: 'sunday', label: '주일' },
  { key: 'wednesday', label: '수요' },
  { key: 'meeting', label: '구역모임' },
]);

export const lastMonths = (month, count = 12) => Array.from({ length: count }, (_, i) => shiftMonthKey(month, i - count + 1));

// recordOf(구역, 달) → { totals: { sunday, wednesday, meeting } } 또는 null
export function gyoguSeries({ districts, months, recordOf }) {
  const meets = GYOGU_MEETS.map(({ key, label }) => {
    const points = months.map((month) => {
      const missing = [];
      let sum = 0;
      let ppt = false; // 앱 쓰기 전 발표 PPT에서 옮긴 숫자
      districts.forEach((district) => {
        const record = recordOf(district, month);
        const n = Number(record?.totals?.[key]);
        if (Number.isFinite(n) && n > 0) {
          sum += n;
          if (record.ppt) ppt = true;
        } else missing.push(district);
      });
      return { month, value: missing.length === districts.length ? null : Math.round(sum), missing, ppt };
    });
    // 빠진 구역이 있는 달은 실제보다 낮으므로 평균에서 뺍니다.
    const full = points.filter((p) => !p.missing.length);
    const average = full.length ? Math.round(full.reduce((a, p) => a + p.value, 0) / full.length) : null;
    return { key, label, points, average };
  });
  // 앞쪽에 아무 기록도 없는 달은 그리지 않습니다.
  const first = months.findIndex((_, i) => meets.some((m) => m.points[i].value !== null));
  return meets.map((m) => ({ ...m, points: first < 0 ? [] : m.points.slice(first) }));
}

export const barClass = (p) => `${p.ppt ? ' ppt' : ''}${p.missing.length ? ' part' : ''}`;
// 그래프 밑 색 설명 (있는 것만)
export function legendHtml(points) {
  const shown = points.filter((p) => p.value !== null);
  const item = (cls, text) => `<span><i class="${cls}"></i>${text}</span>`;
  const items = [
    shown.some((p) => p.ppt) ? item('ppt', '발표 PPT 숫자') : '',
    shown.some((p) => p.missing.length) ? item('part', '안 낸 구역이 있는 달') : '',
  ].join('');
  return items ? `<div class="gy-key">${items}</div>` : '';
}

const barPath = (x, y, w, base) => {
  const r = Math.min(4, w / 2, base - y);
  return `M${x} ${base}V${y + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${base}z`;
};

export function gyoguChartHtml(meet) {
  const W = 330;
  const BASE = 84;
  const step = W / 12;
  const w = step - 8;
  const max = Math.max(1, ...meet.points.map((p) => p.value || 0));
  const bars = meet.points.map((p, i) => {
    const x = i * step + 4;
    const mid = (x + w / 2).toFixed(1);
    const label = `<text x="${mid}" y="99" class="m">${Number(p.month.slice(5))}</text>`;
    if (p.value === null) return label;
    const y = BASE - Math.max(2, (p.value / max) * 62);
    const tip = p.missing.length ? `${p.month} ${p.value}명 (빠진 구역: ${p.missing.join(', ')})` : `${p.month} ${p.value}명`;
    return `<g><title>${tip}</title><path class="bar${barClass(p)}" d="${barPath(x, y, w, BASE)}"/><text x="${mid}" y="${(y - 5).toFixed(1)}" class="v">${p.value}</text></g>${label}`;
  }).join('');
  const average = meet.average === null ? '' : `<span>평균 ${meet.average}명</span>`;
  return `<div class="gy-chart"><b>${meet.label}${average}</b><svg viewBox="0 0 ${W} 104" role="img" aria-label="${meet.label} 매월 출석"><line x1="0" x2="${W}" y1="${BASE}" y2="${BASE}"/>${bars}</svg></div>`;
}
