// 구역발표 PPT: 전 구역의 구역현황·통계 슬라이드를 한 파일로 이어 붙입니다.
// 서식은 mobile-ppt-maker의 zone-template.pptx를 그대로 씁니다.
import { CAT_NAMES } from './config.js';
import { shiftMonthKey } from './date-utils.js';

const PPT_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const P_NS = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const RELS_NS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const CT_NS = 'http://schemas.openxmlformats.org/package/2006/content-types';
const EP_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/extended-properties';
const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const SLIDE_TYPE = 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml';
const SECTION_EXT = '{521415D9-36F7-43E2-AB2F-B90AF26B5E84}';
export const TABLE_MONTHS = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

// ── 통계표 값 (DOM 없이 계산) ──

// 통계표는 12월~11월. 마지막 통계 달이 속한 해의 표를 고릅니다.
export function tableMonthKeys(statsMonth) {
  const year = Number(statsMonth.slice(0, 4));
  const month = Number(statsMonth.slice(5));
  const decemberYear = month === 12 ? year : year - 1;
  return TABLE_MONTHS.map((m) => `${m === 12 ? decemberYear : decemberYear + 1}-${String(m).padStart(2, '0')}`);
}

const catArray = (byCat) => CAT_NAMES.map((cat) => (byCat && Number.isFinite(Number(byCat[cat])) ? Number(byCat[cat]) : null));

// 월간보고(또는 같은 모양의 계산값) → 통계표 한 칸
export function recordFromReport(r) {
  if (!r) return null;
  return {
    sunday: catArray(r.주일말씀회별),
    wednesday: catArray(r.수요말씀회별),
    meeting: catArray(r.구역모임회별),
    totals: { sunday: r.주일말씀 ?? null, wednesday: r.수요말씀 ?? null, meeting: r.구역모임 ?? null },
    evangelismCount: r.전도 ?? null,
    visitCount: r.심방 ?? null,
  };
}

// 월간보고의 전도·심방 수는 낸 뒤에 명단이 늘 수 있어서, 명단이 있으면 명단 수로 바꿉니다.
export function reportWithLiveCounts(report, activity) {
  if (!report) return null;
  const n = (list) => (Array.isArray(list) && list.length ? list.length : null);
  return { ...report, 전도: n(activity?.전도) ?? report.전도, 심방: n(activity?.심방) ?? report.심방 };
}

export function recordFromStats(stats, activity) {
  if (!stats) return null;
  // 그달 그 모임 기록이 없으면 0 대신 빈칸으로 둡니다.
  const cats = (total, byCat) => (total ? catArray(byCat) : CAT_NAMES.map(() => null));
  return {
    sunday: cats(stats.sunday, stats.sundayByCat),
    wednesday: cats(stats.wednesday, stats.wednesdayByCat),
    meeting: cats(stats.gathering, stats.gatheringByCat),
    totals: { sunday: stats.sunday || null, wednesday: stats.wednesday || null, meeting: stats.gathering || null },
    evangelismCount: Array.isArray(activity?.전도) ? activity.전도.length : null,
    visitCount: Array.isArray(activity?.심방) ? activity.심방.length : null,
  };
}

// 우선순위: 월간보고 → 앱 도입 전 자료 → 출석 기록으로 계산
export const monthRecord = (key, { reportOf, baseline, computed }) =>
  recordFromReport(reportOf(key)) || baseline?.months?.[key] || computed(key);

export function buildHistory({ statsMonth, reportOf, baseline, computed }) {
  const months = {};
  tableMonthKeys(statsMonth).forEach((key) => {
    if (key > statsMonth) return;
    const record = monthRecord(key, { reportOf, baseline, computed });
    if (record) months[key] = record;
  });
  return months;
}

// ── PPT 조립 (브라우저 DOM 사용) ──

const kids = (node, ns, name) => Array.from(node.children).filter((c) => c.namespaceURI === ns && c.localName === name);
const idOf = (node) => node.getElementsByTagNameNS(P_NS, 'cNvPr')[0]?.getAttribute('id');

function findShape(docNode, id) {
  const shape = Array.from(docNode.getElementsByTagNameNS(P_NS, 'sp')).find((s) => idOf(s) === String(id));
  if (!shape) throw new Error(`PPT 서식의 입력 칸(${id})을 찾지 못했어요.`);
  return shape;
}

function paragraphWithText(template, text) {
  const p = template.cloneNode(true);
  Array.from(p.children).forEach((c) => {
    if (c.namespaceURI === A_NS && ['r', 'br', 'fld'].includes(c.localName)) c.remove();
  });
  if (text === '') return p;
  const runs = Array.from(template.getElementsByTagNameNS(A_NS, 'r'));
  const source = runs.find((r) => r.getElementsByTagNameNS(A_NS, 'rPr')[0]?.getAttribute('lang') === 'ko-KR') || runs[0];
  let run;
  if (source) run = source.cloneNode(true);
  else {
    run = p.ownerDocument.createElementNS(A_NS, 'a:r');
    const rPr = p.ownerDocument.createElementNS(A_NS, 'a:rPr');
    const end = kids(template, A_NS, 'endParaRPr')[0];
    if (end) {
      Array.from(end.attributes).forEach((a) => rPr.setAttribute(a.name, a.value));
      Array.from(end.childNodes).forEach((c) => rPr.appendChild(c.cloneNode(true)));
    }
    run.appendChild(rPr);
  }
  let t = run.getElementsByTagNameNS(A_NS, 't')[0];
  if (!t) {
    t = p.ownerDocument.createElementNS(A_NS, 'a:t');
    run.appendChild(t);
  }
  t.textContent = text;
  if (/^\s|\s$|\s{2,}/.test(text)) t.setAttributeNS(XML_NS, 'xml:space', 'preserve');
  Array.from(run.getElementsByTagNameNS(A_NS, 't')).slice(1).forEach((n) => n.remove());
  p.insertBefore(run, kids(p, A_NS, 'endParaRPr')[0] || null);
  return p;
}

function replaceShapeText(docNode, id, text) {
  const body = findShape(docNode, id).getElementsByTagNameNS(P_NS, 'txBody')[0];
  const paragraphs = kids(body, A_NS, 'p');
  paragraphs.forEach((p) => p.remove());
  body.appendChild(paragraphWithText(paragraphs[0], text));
}

function replaceParagraphs(docNode, id, map) {
  const body = findShape(docNode, id).getElementsByTagNameNS(P_NS, 'txBody')[0];
  const paragraphs = kids(body, A_NS, 'p');
  Object.entries(map).forEach(([i, text]) => {
    const p = paragraphs[Number(i)];
    if (!p) throw new Error('구역발표 서식의 글 위치를 찾지 못했어요.');
    p.replaceWith(paragraphWithText(p, text));
  });
}

function replaceZoneName(docNode, id, zoneName) {
  const runs = Array.from(findShape(docNode, id).getElementsByTagNameNS(A_NS, 'r'));
  const m = zoneName.match(/^(\d+)(구역)$/);
  const t1 = runs[0]?.getElementsByTagNameNS(A_NS, 't')[0];
  const t2 = runs[1]?.getElementsByTagNameNS(A_NS, 't')[0];
  if (m && t1 && t2) {
    t1.textContent = m[1];
    t2.textContent = m[2];
  } else replaceShapeText(docNode, id, zoneName);
}

const show = (v) => (v === null || v === undefined ? '' : String(Math.round(Number(v) * 100) / 100));
const parse = (xml) => {
  const d = new DOMParser().parseFromString(xml, 'application/xml');
  if (d.getElementsByTagName('parsererror').length) throw new Error('PPT 서식을 읽지 못했어요.');
  return d;
};
const mLabel = (key) => `${Number(key.slice(5))}월`;

// 글이 많으면 빈 줄부터 빼고, 그래도 넘치면 글씨를 줄입니다.
const TEXT_WIDTH_PT = 868;
const TEXT_HEIGHT_PT = 432;
const LINE_GAP = 1.3;
const charEm = (ch) => (/[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3\u4e00-\u9fff\u3000-\u303f\uff00-\uffef■]/.test(ch) ? 1 : ch === ' ' ? 0.3 : 0.56);

export function estimateLines(texts, sizePt) {
  const perLine = TEXT_WIDTH_PT / sizePt;
  return texts.reduce((sum, text) => {
    const em = Array.from(String(text)).reduce((n, ch) => n + charEm(ch), 0);
    return sum + Math.max(1, Math.ceil(em / perLine));
  }, 0);
}

const shortDay = (date) => {
  const m = String(date || '').match(/^\d{4}-(\d{2})-(\d{2})$/);
  return m ? `${Number(m[1])}/${Number(m[2])}` : '';
};
const multiLines = (v) =>
  (Array.isArray(v) ? v : String(v ?? '').split('\n')).map((x) => String(x).trim()).filter(Boolean);

// 활동·계획 글 목록: { kind: 'head' | 'item' | 'sub' | 'blank', text }
export function activityLines(p, presentMonth, { compact = false, compactEv = compact, compactVi = compact } = {}) {
  const out = [];
  const item = (label, inline, extra = []) => {
    const lines = [...extra];
    let first = String(inline || '').trim();
    if (!first && lines.length === 1) first = lines.shift();
    out.push({ kind: 'item', text: first ? `${label} : ${first}` : `${label} :` });
    lines.forEach((t) => out.push({ kind: 'sub', text: `      - ${t}` }));
  };
  const gap = () => out.push({ kind: 'blank', text: '', soft: true });
  const place = (a, b) => `${a || ''}              - 조모임 주관 : ${b || ''}`;
  out.push({ kind: 'head', text: `■ ${mLabel(presentMonth)} 활동사항` });
  out.push({ kind: 'blank', text: '' });
  item('1. 구역모임 주관', place(p.구역모임장소, p.조모임장소));
  gap();
  // 상황을 적은 사람이 있으면 같은 상황끼리 묶어 한 줄씩: 홍길동(김철수D), 박영수 : 대집회 참석
  // 사람이 많으면(compact) 묶음들을 한 문단으로 이어 씁니다.
  const people = (label, text, list, subOf, oldNote, tight) => {
    const rows = Array.isArray(list) ? list : [];
    if (!rows.some((x) => x.상황)) {
      item(label, text, multiLines(oldNote));
      return;
    }
    const groups = [];
    rows.forEach((x) => {
      const sub = subOf(x);
      const name = `${x.이름}${sub ? `(${sub})` : ''}`;
      const g = groups.find((v) => v.상황 === (x.상황 || ''));
      if (g) g.names.push(name);
      else groups.push({ 상황: x.상황 || '', names: [name] });
    });
    const texts = groups.map((g) => `${g.names.join(', ')}${g.상황 ? ` : ${g.상황}` : ''}`);
    if (tight) item(label, texts.join(' / '), multiLines(oldNote));
    else item(label, '', [...texts, ...multiLines(oldNote)]);
  };
  people('2. 전도', p.전도, p.전도목록, (x) => x.인도자, p.전도메모, compactEv);
  gap();
  people('3. 심방', p.심방, p.심방목록, (x) => shortDay(x.날짜), p.심방메모, compactVi);
  gap();
  item('4. 성도 근황', '', multiLines(p.근황));
  gap();
  item('5. 기타', '', multiLines(p.기타));
  out.push({ kind: 'blank', text: '' });
  out.push({ kind: 'blank', text: '', soft: true });
  out.push({ kind: 'head', text: `■ ${mLabel(shiftMonthKey(presentMonth, 1))} 계획사항`, plan: true });
  out.push({ kind: 'blank', text: '' });
  item('1. 구역모임 주관', place(p.계획구역모임장소, p.계획조모임장소));
  gap();
  item('2. 심방 계획', '', multiLines(p.계획심방));
  item('3. 전도 계획', '', multiLines(p.계획전도));
  item('4. 기타 계획', '', multiLines(p.계획));
  return out;
}

const fits = (list, size) => estimateLines(list.map((x) => x.text || ' '), size) * size * LINE_GAP <= TEXT_HEIGHT_PT;
const READABLE = 14;

export function fitActivity(lines, minSize = 11) {
  for (let size = 18; size >= minSize; size -= 1) {
    for (const keepSoft of [true, false]) {
      const list = keepSoft ? lines : lines.filter((x) => !x.soft);
      if (fits(list, size)) return { lines: list, size };
    }
  }
  return null;
}

// 한 장에 안 들어가면 계획사항부터 다음 장으로, 그래도 넘치면 '(계속)' 장을 더 만듭니다.
// 뒷장에 한두 줄만 남지 않도록 장마다 비슷한 양으로 나눕니다.
const heightOf = (list) => estimateLines(list.map((x) => x.text || ' '), READABLE) * READABLE * LINE_GAP;

function splitSection(lines, limit) {
  const pages = [];
  let cur = [];
  const head = lines[0]?.kind === 'head' ? lines[0].text : '';
  lines.forEach((line) => {
    if (heightOf([...cur, line]) > limit && cur.some((x) => x.kind !== 'head' && x.kind !== 'blank')) {
      pages.push(cur);
      cur = head ? [{ kind: 'head', text: `${head} (계속)` }, { kind: 'blank', text: '' }] : [];
      if (line.kind === 'blank') return;
    }
    cur.push(line);
  });
  if (cur.length) pages.push(cur);
  return pages;
}

function paginate(lines) {
  const plain = lines.filter((x) => !x.soft);
  const at = plain.findIndex((x) => x.plan);
  const sections = at > 0 ? [plain.slice(0, at), plain.slice(at)] : [plain];
  return sections.flatMap((section) => {
    while (section.length && section.at(-1).kind === 'blank') section = section.slice(0, -1);
    const first = splitSection(section, TEXT_HEIGHT_PT);
    if (first.length < 2) return first;
    const even = Math.min(TEXT_HEIGHT_PT, heightOf(section) / first.length + READABLE * LINE_GAP * 3);
    const balanced = splitSection(section, even);
    return balanced.length === first.length ? balanced : first;
  });
}

// 한 문단이 너무 길면(사람이 아주 많을 때) 쉼표 단위로 끊어 여러 줄로 나눕니다. 장을 나눌 수 있게요.
function splitLong(lines, maxRows = 6) {
  const out = [];
  lines.forEach((line) => {
    if (estimateLines([line.text], READABLE) <= maxRows) {
      out.push(line);
      return;
    }
    let cur = '';
    line.text.split(', ').forEach((part) => {
      const next = cur ? `${cur}, ${part}` : part;
      if (cur && estimateLines([next], READABLE) > maxRows) {
        out.push({ ...line, text: `${cur},` });
        cur = `      ${part}`;
      } else cur = next;
    });
    if (cur) out.push({ ...line, text: cur });
  });
  return out;
}

// 활동 슬라이드 장 목록: [{ lines, size }]
export function layoutActivity(present, presentMonth) {
  // 한 사람(묶음)씩 줄 나누기 → 사람이 더 많은 쪽부터 이어 쓰기 → 둘 다. 14pt 이상으로 한 장에 들어가는 첫 방법을 씁니다.
  const evMore = (present.전도목록 || []).length >= (present.심방목록 || []).length;
  const options = [{}, evMore ? { compactEv: true } : { compactVi: true }, evMore ? { compactVi: true } : { compactEv: true }, { compact: true }];
  for (const opt of options) {
    const fit = fitActivity(activityLines(present, presentMonth, opt), READABLE);
    if (fit) return [fit];
  }
  const compact = activityLines(present, presentMonth, { compact: true });
  return paginate(splitLong(compact)).map((page) => fitActivity(page, 11) || { lines: page, size: 11 });
}

function fillActivity(docNode, zone, page) {
  replaceZoneName(docNode, 4, zone.zoneName);
  const body = findShape(docNode, 2).getElementsByTagNameNS(P_NS, 'txBody')[0];
  const paragraphs = kids(body, A_NS, 'p');
  if (paragraphs.length < 17) throw new Error('구역발표 서식의 글 위치를 찾지 못했어요.');
  const tpl = { head: paragraphs[0], item: paragraphs[2], sub: paragraphs[16], blank: paragraphs[3] };
  const { lines, size } = page;
  const made = lines.map((x) => paragraphWithText(tpl[x.kind], x.text));
  paragraphs.forEach((node) => node.remove());
  made.forEach((node) => body.appendChild(node));
  if (size !== 18) {
    ['rPr', 'endParaRPr'].forEach((tag) =>
      Array.from(body.getElementsByTagNameNS(A_NS, tag)).forEach((el) => el.setAttribute('sz', String(size * 100))),
    );
  }
}

// ── 통계표 (C안): 모임마다 은장·봉사·어머니·청년 + 합계, 맨 아래 전도·심방 ──
const GROUPS = [
  { label: '주일', key: 'sunday', tint: 'E6F4F0', ink: '2F7F6D' },
  { label: '수요', key: 'wednesday', tint: 'EEEBFA', ink: '5B4AA8' },
  { label: '구역', key: 'meeting', tint: 'FCEFE4', ink: 'A85A26' },
];
const CAT_SHORT = ['은장회', '봉사회', '어머니회', '청년회'];
const LINE = 'DFE5EE';
const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function cellXml(text, { fill = 'FFFFFF', color = '24364F', size = 1200, bold = false, attrs = '' } = {}) {
  const line = (tag) => `<a:${tag} w="9525"><a:solidFill><a:srgbClr val="${LINE}"/></a:solidFill></a:${tag}>`;
  const run = text === '' || text === null || text === undefined
    ? `<a:endParaRPr lang="ko-KR" sz="${size}"/>`
    : `<a:r><a:rPr lang="ko-KR" altLang="en-US" sz="${size}" b="${bold ? 1 : 0}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:rPr><a:t>${esc(text)}</a:t></a:r>`;
  return `<a:tc${attrs}><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:pPr algn="ctr"/>${run}</a:p></a:txBody>` +
    `<a:tcPr marL="0" marR="0" marT="0" marB="0" anchor="ctr">${line('lnL')}${line('lnR')}${line('lnT')}${line('lnB')}` +
    `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill></a:tcPr></a:tc>`;
}

export function statsTableXml(zone, statsMonth, width, height) {
  const keys = tableMonthKeys(statsMonth);
  const recs = keys.map((k) => zone.history[k] || null);
  const c1 = 640000;
  const c2 = 980000;
  const cm = Math.floor((width - c1 - c2) / 12);
  const headH = 330000;
  const rowH = Math.floor((height - headH) / 17);
  const grid = [c1, c2, ...keys.map(() => cm)].map((w) => `<a:gridCol w="${w}"/>`).join('');
  const rows = [];
  const head = { fill: '6F97D6', color: 'FFFFFF', size: 1350, bold: true };
  rows.push(
    `<a:tr h="${headH}">${cellXml('', { ...head, attrs: ' gridSpan="2"' })}${cellXml('', { ...head, attrs: ' hMerge="1"' })}` +
      keys.map((k) => cellXml(mLabel(k), head)).join('') + '</a:tr>',
  );
  GROUPS.forEach((g) => {
    CAT_SHORT.forEach((cat, i) => {
      const first = i === 0
        ? cellXml(g.label, { fill: g.tint, color: g.ink, size: 1500, bold: true, attrs: ' rowSpan="5"' })
        : cellXml('', { fill: g.tint, attrs: ' vMerge="1"' });
      const vals = recs.map((r) => cellXml(show(r?.[g.key]?.[i]))).join('');
      rows.push(`<a:tr h="${rowH}">${first}${cellXml(cat, { color: '5E6F86', bold: true })}${vals}</a:tr>`);
    });
    const tot = { fill: g.tint, color: g.ink, size: 1350, bold: true };
    rows.push(
      `<a:tr h="${rowH}">${cellXml('', { fill: g.tint, attrs: ' vMerge="1"' })}${cellXml('합계', tot)}` +
        recs.map((r) => cellXml(show(r?.totals?.[g.key]), tot)).join('') + '</a:tr>',
    );
  });
  [['전도', 'evangelismCount'], ['심방', 'visitCount']].forEach(([label, key]) => {
    const lab = { fill: 'F1F4F8', size: 1350, bold: true };
    rows.push(
      `<a:tr h="${rowH}">${cellXml(label, { ...lab, attrs: ' gridSpan="2"' })}${cellXml('', { ...lab, attrs: ' hMerge="1"' })}` +
        recs.map((r) => cellXml(show(r?.[key]), { bold: true })).join('') + '</a:tr>',
    );
  });
  return `<a:tbl xmlns:a="${A_NS}"><a:tblPr/><a:tblGrid>${grid}</a:tblGrid>${rows.join('')}</a:tbl>`;
}

function fillStats(docNode, zone, statsMonth) {
  replaceZoneName(docNode, 4, zone.zoneName);
  replaceShapeText(docNode, 8, `1. 말씀/구역모임 평균 참석 인원    총원 : ${zone.totalMembers}명`);
  const frame = Array.from(docNode.getElementsByTagNameNS(P_NS, 'graphicFrame')).find((f) => idOf(f) === '5');
  const old = frame?.getElementsByTagNameNS(A_NS, 'tbl')[0];
  if (!old) throw new Error('통계표 칸을 찾지 못했어요.');
  // 표 자리를 제목 바로 아래부터 슬라이드 아래쪽까지 넓게 씁니다.
  const xfrm = frame.getElementsByTagNameNS(P_NS, 'xfrm')[0];
  const off = xfrm.getElementsByTagNameNS(A_NS, 'off')[0];
  const ext = xfrm.getElementsByTagNameNS(A_NS, 'ext')[0];
  const width = Number(ext.getAttribute('cx'));
  const top = 1600000;
  const height = 6740000 - top;
  off.setAttribute('y', String(top));
  ext.setAttribute('cy', String(height));
  const table = parse(statsTableXml(zone, statsMonth, width, height)).documentElement;
  old.replaceWith(docNode.importNode(table, true));
}

// zones: [{ zoneName, present, totalMembers, history }] (발표 순서대로)
// presentMonth: 발표 달(=활동 달). 통계표는 그 전달까지입니다.
export async function buildZonePresentationPpt({ JSZip, template, presentMonth, zones }) {
  const statsMonth = shiftMonthKey(presentMonth, -1);
  if (!zones.length) throw new Error('제출한 구역이 없어요.');
  const zip = await JSZip.loadAsync(template);
  const read = (path) => {
    const f = zip.file(path);
    if (!f) throw new Error('구역발표 서식 파일이 이상해요.');
    return f.async('string');
  };
  const [coverXml, actXml, statXml, actRels, statRels, presXml, presRelsXml, ctXml, appXml] = await Promise.all([
    read('ppt/slides/slide1.xml'),
    read('ppt/slides/slide3.xml'),
    read('ppt/slides/slide5.xml'),
    read('ppt/slides/_rels/slide3.xml.rels'),
    read('ppt/slides/_rels/slide5.xml.rels'),
    read('ppt/presentation.xml'),
    read('ppt/_rels/presentation.xml.rels'),
    read('[Content_Types].xml'),
    read('docProps/app.xml'),
  ]);
  const ser = new XMLSerializer();

  // 표지
  const cover = parse(coverXml);
  replaceParagraphs(cover, 3, { 0: `${presentMonth.slice(0, 4)}년 ${mLabel(presentMonth)}`, 1: '봉사회임원모임' });
  zip.file('ppt/slides/slide1.xml', ser.serializeToString(cover));

  // 표지만 남기고 원본 슬라이드를 모두 뺀 뒤, 구역마다 2장씩 새로 붙입니다.
  const pres = parse(presXml);
  const presRels = parse(presRelsXml);
  const ct = parse(ctXml);
  const idList = pres.getElementsByTagNameNS(P_NS, 'sldIdLst')[0];
  const relRoot = presRels.documentElement;
  const relById = new Map(Array.from(relRoot.getElementsByTagNameNS(RELS_NS, 'Relationship')).map((r) => [r.getAttribute('Id'), r]));
  kids(idList, P_NS, 'sldId').slice(1).forEach((s) => {
    const rel = relById.get(s.getAttributeNS(R_NS, 'id'));
    const target = rel?.getAttribute('Target');
    if (target) {
      zip.remove(`ppt/${target}`);
      zip.remove(`ppt/slides/_rels/${target.split('/').pop()}.rels`);
      Array.from(ct.documentElement.getElementsByTagNameNS(CT_NS, 'Override'))
        .filter((o) => o.getAttribute('PartName') === `/ppt/${target}`)
        .forEach((o) => o.remove());
      rel.remove();
    }
    s.remove();
  });
  // 구역(섹션) 목록은 새 슬라이드와 맞지 않으므로 지웁니다.
  Array.from(pres.getElementsByTagNameNS(P_NS, 'ext'))
    .filter((e) => e.getAttribute('uri') === SECTION_EXT)
    .forEach((e) => e.remove());

  const relNums = Array.from(relRoot.getElementsByTagNameNS(RELS_NS, 'Relationship')).map((r) => Number((r.getAttribute('Id').match(/\d+$/) || [0])[0]));
  let nextRel = Math.max(0, ...relNums) + 1;
  let nextSlideId = Math.max(255, ...kids(idList, P_NS, 'sldId').map((s) => Number(s.getAttribute('id')))) + 1;
  let slideNo = 1;
  const addSlide = (xml, rels) => {
    slideNo += 1;
    zip.file(`ppt/slides/slide${slideNo}.xml`, xml);
    zip.file(`ppt/slides/_rels/slide${slideNo}.xml.rels`, rels);
    const rid = `rId${nextRel++}`;
    const rel = presRels.createElementNS(RELS_NS, 'Relationship');
    rel.setAttribute('Id', rid);
    rel.setAttribute('Type', `${R_NS}/slide`);
    rel.setAttribute('Target', `slides/slide${slideNo}.xml`);
    relRoot.appendChild(rel);
    const sid = pres.createElementNS(P_NS, 'p:sldId');
    sid.setAttribute('id', String(nextSlideId++));
    sid.setAttributeNS(R_NS, 'r:id', rid);
    idList.appendChild(sid);
    const o = ct.createElementNS(CT_NS, 'Override');
    o.setAttribute('PartName', `/ppt/slides/slide${slideNo}.xml`);
    o.setAttribute('ContentType', SLIDE_TYPE);
    ct.documentElement.appendChild(o);
  };

  zones.forEach((zone) => {
    layoutActivity(zone.present, presentMonth).forEach((page) => {
      const act = parse(actXml);
      fillActivity(act, zone, page);
      addSlide(ser.serializeToString(act), actRels);
    });
    const stat = parse(statXml);
    fillStats(stat, zone, statsMonth);
    addSlide(ser.serializeToString(stat), statRels);
  });

  const app = parse(appXml);
  const slides = app.getElementsByTagNameNS(EP_NS, 'Slides')[0];
  if (slides) slides.textContent = String(slideNo);
  zip.file('ppt/presentation.xml', ser.serializeToString(pres));
  zip.file('ppt/_rels/presentation.xml.rels', ser.serializeToString(presRels));
  zip.file('[Content_Types].xml', ser.serializeToString(ct));
  zip.file('docProps/app.xml', ser.serializeToString(app));
  return zip.generateAsync({ type: 'blob', mimeType: PPT_MIME, compression: 'DEFLATE', compressionOptions: { level: 6 } });
}
