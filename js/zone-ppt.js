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
export function buildHistory({ statsMonth, reportOf, baseline, computed }) {
  const months = {};
  tableMonthKeys(statsMonth).forEach((key) => {
    if (key > statsMonth) return;
    const record = recordFromReport(reportOf(key)) || baseline?.months?.[key] || computed(key);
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

function tableCell(docNode, tableId, row, col) {
  const frame = Array.from(docNode.getElementsByTagNameNS(P_NS, 'graphicFrame')).find((f) => idOf(f) === String(tableId));
  const table = frame?.getElementsByTagNameNS(A_NS, 'tbl')[0];
  const tr = table && kids(table, A_NS, 'tr')[row - 1];
  return tr ? kids(tr, A_NS, 'tc')[col - 1] : null;
}

function setCell(docNode, tableId, row, col, text) {
  const cell = tableCell(docNode, tableId, row, col);
  const p = cell && kids(kids(cell, A_NS, 'txBody')[0], A_NS, 'p')[0];
  if (!p) throw new Error('통계표 칸을 찾지 못했어요.');
  const next = paragraphWithText(p, String(text));
  // 원래 서식은 달마다 글씨 굵기가 달라서, 숫자는 모두 같은 크기·굵게 맞춥니다.
  ['rPr', 'defRPr', 'endParaRPr'].forEach((tag) =>
    Array.from(next.getElementsByTagNameNS(A_NS, tag)).forEach((n) => {
      n.setAttribute('sz', '1000');
      n.setAttribute('b', '1');
    }),
  );
  p.replaceWith(next);
}

// 원래 서식은 7월까지만 합계 칸이 네 줄 합쳐져 있어서, 8~11월도 똑같이 합칩니다.
function mergeTotalCell(docNode, tableId, row, col) {
  const top = tableCell(docNode, tableId, row, col);
  if (!top || top.getAttribute('rowSpan') === '4') return;
  top.setAttribute('rowSpan', '4');
  top.removeAttribute('vMerge');
  for (let k = 1; k < 4; k += 1) {
    const below = tableCell(docNode, tableId, row + k, col);
    if (below) {
      below.setAttribute('vMerge', '1');
      below.removeAttribute('rowSpan');
    }
  }
}

const show = (v) => (v === null || v === undefined ? '' : String(Math.round(Number(v) * 100) / 100));
const parse = (xml) => {
  const d = new DOMParser().parseFromString(xml, 'application/xml');
  if (d.getElementsByTagName('parsererror').length) throw new Error('PPT 서식을 읽지 못했어요.');
  return d;
};
const mLabel = (key) => `${Number(key.slice(5))}월`;

function fillActivity(docNode, zone, presentMonth) {
  const p = zone.present;
  const plans = p.계획 || [];
  replaceZoneName(docNode, 4, zone.zoneName);
  replaceParagraphs(docNode, 2, {
    0: `■ ${mLabel(presentMonth)} 활동사항`,
    2: `1. 구역모임 장소 : ${p.구역모임장소 || ''}              - 조모임 장소 : ${p.조모임장소 || ''}`,
    4: `2. 전도 : ${p.전도 || ''}`,
    6: `3. 심방 : ${p.심방 || ''}`,
    8: `4. 기타 : ${p.기타 || ''}`,
    11: `■ ${mLabel(shiftMonthKey(presentMonth, 1))} 계획사항`,
    13: `1. 구역모임 장소 : ${p.계획구역모임장소 || ''}              - 조모임 장소 : ${p.계획조모임장소 || ''}`,
    16: plans[0] ? `- ${plans[0]}` : '-',
    17: plans[1] ? `- ${plans[1]}` : '-',
    18: plans[2] ? `- ${plans[2]}` : '-',
  });
}

function fillStats(docNode, zone, statsMonth) {
  replaceZoneName(docNode, 4, zone.zoneName);
  replaceShapeText(docNode, 8, `1. 말씀/구역모임 평균 참석 인원    총원 : ${zone.totalMembers}명`);
  tableMonthKeys(statsMonth).forEach((key, i) => {
    const r = zone.history[key] || null;
    const valueCol = 3 + i * 2;
    [
      { row: 2, key: 'sunday' },
      { row: 6, key: 'wednesday' },
      { row: 10, key: 'meeting' },
    ].forEach((g) => {
      const vals = r && Array.isArray(r[g.key]) ? r[g.key] : [];
      for (let k = 0; k < 4; k += 1) setCell(docNode, 5, g.row + k, valueCol, show(vals[k]));
      mergeTotalCell(docNode, 5, g.row, valueCol + 1);
      setCell(docNode, 5, g.row, valueCol + 1, show(r?.totals?.[g.key]));
    });
    setCell(docNode, 5, 14, valueCol, show(r?.evangelismCount));
    setCell(docNode, 5, 15, valueCol, show(r?.visitCount));
  });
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
    const act = parse(actXml);
    fillActivity(act, zone, presentMonth);
    addSlide(ser.serializeToString(act), actRels);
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
