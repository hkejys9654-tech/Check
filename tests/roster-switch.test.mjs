import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mergeRoster, rosterNeedsSwitch, switchDistrictRoster } from '../js/roster-switch.js';
import { ROSTER_SWITCH, ALL_DISTRICTS } from '../js/config.js';

const old = [
  { id: 'a1', name: '김철수', cat: '봉사회', active: true, joinedAt: '2025-01-01' },
  { id: 'b1', name: '이영희', cat: '어머니회', active: true },
  { id: 'c1', name: '박민수', cat: '청년회', active: false, leftAt: '2026-03-01', reason: '이사' },
  { id: 'd1', name: '최떠남', cat: '은장회', active: true },
];
const next = [
  { name: '김철수', cat: '은장회' },
  { name: '이영희', cat: '어머니회' },
  { name: '박민수', cat: '청년회' },
  { name: '정새로', cat: '봉사회' },
];

test('스위치가 꺼져 있으면 아무것도 바꾸지 않는다', async () => {
  const off = { ...ROSTER_SWITCH, active: false };
  assert.equal(rosterNeedsSwitch({ members: old }, off), false);
  const r = await switchDistrictRoster({ district: '11구역', remote: { members: old }, config: off, save: () => assert.fail('저장하면 안 됨') });
  assert.equal(r, null);
});

test('켜지면 한 번만 교체하고 이미 바뀐 구역은 건너뛴다', () => {
  const on = { ...ROSTER_SWITCH, active: true };
  assert.equal(rosterNeedsSwitch({ members: old }, on), true);
  assert.equal(rosterNeedsSwitch({ 명단버전: '2027' }, on), false);
});

test('같은 이름은 id를 이어 쓰고, 빠진 분은 비활성으로 남긴다', () => {
  const merged = mergeRoster(old, next, '11구역', { today: '2027-01-01', reason: '2027 명단 개편' });
  const by = Object.fromEntries(merged.map((m) => [m.name, m]));
  assert.equal(by['김철수'].id, 'a1');
  assert.equal(by['김철수'].cat, '은장회');
  assert.equal(by['김철수'].joinedAt, '2025-01-01');
  assert.equal(by['박민수'].id, 'c1');
  assert.equal(by['박민수'].active, true);
  assert.equal(by['박민수'].leftAt, undefined);
  assert.equal(by['정새로'].active, true);
  assert.equal(by['정새로'].joinedAt, '2027-01-01');
  assert.equal(by['최떠남'].active, false);
  assert.equal(by['최떠남'].reason, '2027 명단 개편');
  assert.equal(new Set(merged.map((m) => m.id)).size, merged.length);
  assert.equal(merged.filter((m) => m.active).length, 4);
});

test('새 명단 파일은 20개 구역 600명이다', async () => {
  const data = JSON.parse(await readFile(new URL('../data/roster-2027.json', import.meta.url)));
  assert.equal(data.version, ROSTER_SWITCH.version);
  assert.deepEqual(Object.keys(data.districts).sort(), [...ALL_DISTRICTS].sort());
  assert.equal(Object.values(data.districts).flat().length, 600);
  Object.values(data.districts).flat().forEach((p) => assert.ok(['은장회', '봉사회', '어머니회', '청년회'].includes(p.cat)));
});
