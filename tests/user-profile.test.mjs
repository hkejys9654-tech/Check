import test from 'node:test';
import assert from 'node:assert/strict';
import { isHangulName, parseDistrictInput, stripNonHangul, validateProfile } from '../js/user-profile.js';

test('구역 번호를 읽고 00은 전체 관리자로 본다', () => {
  assert.equal(parseDistrictInput('11'), '11구역');
  assert.equal(parseDistrictInput('11구역'), '11구역');
  assert.equal(parseDistrictInput('00'), '00');
  assert.equal(parseDistrictInput('16'), null);
  assert.equal(parseDistrictInput('abc'), null);
});

test('새 이름은 한글만 받는다', () => {
  assert.equal(isHangulName('홍길동'), true);
  assert.equal(isHangulName('이 현'), true);
  assert.equal(isHangulName('김숙희A'), false);
  assert.equal(isHangulName('dsb'), false);
  assert.equal(isHangulName('ㅎㄱㄷ'), false);
  assert.equal(stripNonHangul('홍d길s동b1!'), '홍길동');
});

test('세 칸을 모두 확인한다', () => {
  assert.match(validateProfile({ district: '99', role: '구역장', name: '홍길동' }).error, /구역/);
  assert.match(validateProfile({ district: '11', role: '', name: '홍길동' }).error, /직분/);
  assert.match(validateProfile({ district: '11', role: '총무', name: 'Hong' }).error, /한글/);
  assert.equal(validateProfile({ district: '11', role: '조장', name: '홍길동' }).profile.district, '11구역');
});
