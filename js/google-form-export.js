// 기존 Apps Script 배포 주소입니다. 코드 변경 시 배포 관리 → 수정 → 새 버전으로 갱신합니다.
export const FORM_PROXY_URL = 'https://script.google.com/macros/s/AKfycbxloGA4sBgrTcwQKF2Yzz70wpuUqmKATcqt_uyyzpHU7XPDNBFG9Lwt2mkSJl2B23kJfg/exec';

import { localMonthKey, shiftMonthKey } from './date-utils.js';
import {
  buildPrefilledGoogleFormUrl,
  isValidReportMonth,
  matchGoogleFormItems,
  normalizeGoogleFormUrl,
} from './google-form-utils.js';

const STORAGE_KEY = 'guAttendance_googleForm_v1';
const READ_ERROR = '설문을 읽지 못했어요. 링크를 확인해 주세요';

export function initGoogleFormExport({ root = document, storage = localStorage, host = window, loadReport, proxyUrl = FORM_PROXY_URL }) {
  const panel = root.getElementById('google-form-export');
  if (!panel) return;
  const linkInput = root.getElementById('google-form-link');
  const authorInput = root.getElementById('google-form-author');
  const monthInput = root.getElementById('google-form-month');
  const button = root.getElementById('btn-google-form-export');
  const status = root.getElementById('google-form-status');
  let busy = false;
  try {
    const saved = JSON.parse(storage.getItem(STORAGE_KEY) || '{}');
    linkInput.value = String(saved.link || '');
    authorInput.value = String(saved.author || '');
  } catch { /* 이전 저장값을 읽지 못해도 새 입력은 사용할 수 있습니다. */ }
  monthInput.value = shiftMonthKey(localMonthKey(), -1);

  const setStatus = (message, error = false) => {
    status.textContent = message;
    status.classList.toggle('is-error', error);
  };
  const updateButton = () => {
    button.disabled = busy || !linkInput.value.trim();
    button.textContent = busy ? '설문을 읽는 중…' : '구글 설문으로 전송';
    panel.setAttribute('aria-busy', String(busy));
  };
  const saveInputs = () => {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify({ link: linkInput.value, author: authorInput.value }));
    } catch { /* 저장공간을 사용할 수 없어도 현재 입력으로 전송할 수 있습니다. */ }
    updateButton();
    setStatus(!linkInput.value.trim()
      ? '이번 달에 받은 구글 설문 링크를 입력해주세요.'
      : !proxyUrl ? '설문 연결 설정이 준비되지 않았습니다.' : '입력값을 확인한 뒤 설문이 열립니다.');
  };
  linkInput.addEventListener('input', saveInputs);
  authorInput.addEventListener('input', saveInputs);
  monthInput.addEventListener('change', () => {
    if (!busy) setStatus('선택한 월의 통계로 입력합니다.');
  });
  saveInputs();

  button.addEventListener('click', async () => {
    if (busy || !linkInput.value.trim()) return;
    if (!proxyUrl) {
      setStatus('설문 연결 설정이 준비되지 않았습니다. 관리자에게 문의해주세요.', true);
      return;
    }
    let requestUrl;
    try {
      const formLink = normalizeGoogleFormUrl(linkInput.value);
      requestUrl = new URL(proxyUrl);
      if (requestUrl.protocol !== 'https:') throw new Error('설문 연결 주소를 확인해주세요.');
      requestUrl.searchParams.set('url', formLink);
    } catch {
      setStatus(READ_ERROR, true);
      return;
    }
    const month = monthInput.value;
    const author = authorInput.value.trim();
    if (!isValidReportMonth(month)) {
      setStatus('대상 월을 선택해주세요.', true);
      monthInput.focus();
      return;
    }
    if (!author) {
      setStatus('작성자 이름을 입력해주세요.', true);
      authorInput.focus();
      return;
    }

    // 사용자 클릭 처리 중, 첫 await 이전에 열어 모바일 팝업 차단을 피합니다.
    const popup = host.open('about:blank', '_blank');
    if (!popup) {
      setStatus('팝업이 차단됐어요. 팝업을 허용한 뒤 다시 눌러주세요.', true);
      return;
    }
    popup.opener = null;
    popup.document.title = '구글 설문 준비 중';
    popup.document.body.textContent = '설문을 읽고 있습니다. 출석 앱에서 입력값을 확인해주세요.';
    busy = true;
    [linkInput, authorInput, monthInput].forEach((input) => { input.disabled = true; });
    updateButton();
    setStatus('설문 문항과 선택한 월의 통계를 읽고 있어요…');
    const abort = new AbortController();
    const timer = host.setTimeout(() => abort.abort(), 30000);
    let readingForm = true;
    const closePopup = () => { if (!popup.closed) popup.close(); };
    try {
      const response = await host.fetch(requestUrl.href, {
        method: 'GET', credentials: 'omit', redirect: 'follow', signal: abort.signal,
      });
      if (!response.ok) throw new Error(READ_ERROR);
      const form = await response.json();
      if (form?.ok !== true) throw new Error(READ_ERROR);
      // 응답 구조와 Google Forms 목적지를 통계 조회 전에 검사합니다.
      normalizeGoogleFormUrl(form.viewUrl, { allowShort: false });
      matchGoogleFormItems(form.items, {});
      readingForm = false;
      const report = await loadReport(month);
      const matches = matchGoogleFormItems(form.items, { ...report.values, author, district: report.district });
      const prefilledUrl = buildPrefilledGoogleFormUrl(form.viewUrl, matches);
      if (popup.closed) {
        setStatus('설문 준비 탭이 닫혔어요. 다시 눌러주세요.', true);
        return;
      }
      const preview = matches.map((item, index) => `${index + 1}. ${item.title}${item.fallback ? ' [순서로 매칭]' : ''}\n   → ${item.skipped ? '직접 입력' : item.value}`).join('\n\n');
      const confirmed = host.confirm(`${report.district} · ${month} 월간 통계\n\n${preview}\n\n이 값으로 설문을 열까요?\n설문에서 확인 후 직접 제출해주세요.`);
      if (!confirmed) {
        closePopup();
        setStatus('설문 열기를 취소했습니다.');
        return;
      }
      popup.location.replace(prefilledUrl);
      setStatus('통계가 채워진 설문을 열었습니다. 설문에서 확인 후 직접 제출해주세요.');
    } catch (error) {
      closePopup();
      setStatus(readingForm ? READ_ERROR : '월간 통계를 불러오지 못했어요. 인터넷 연결을 확인한 뒤 다시 눌러주세요.', true);
    } finally {
      host.clearTimeout(timer);
      [linkInput, authorInput, monthInput].forEach((input) => { input.disabled = false; });
      busy = false;
      updateButton();
    }
  });
}
