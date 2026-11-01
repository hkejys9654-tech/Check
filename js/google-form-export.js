// 기존 Apps Script 배포 주소입니다. 코드 변경 시 배포 관리 → 수정 → 새 버전으로 갱신합니다.
export const FORM_PROXY_URL = 'https://script.google.com/macros/s/AKfycbxloGA4sBgrTcwQKF2Yzz70wpuUqmKATcqt_uyyzpHU7XPDNBFG9Lwt2mkSJl2B23kJfg/exec';

import { localMonthKey, shiftMonthKey } from './date-utils.js';
import {
  buildPrefilledGoogleFormUrl,
  extractGoogleFormUrl,
  isValidReportMonth,
  matchGoogleFormItems,
  normalizeGoogleFormUrl,
} from './google-form-utils.js?v=2026.11.01-form-link-extraction';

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
  const preview = root.getElementById('google-form-preview');
  const previewTitle = root.getElementById('google-form-preview-title');
  const previewItems = root.getElementById('google-form-preview-items');
  let busy = false;
  let preparedUrl = '';
  let revision = 0;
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
    button.textContent = busy ? '입력값을 불러오는 중…' : preparedUrl ? '구글 설문에서 제출' : '입력값 확인';
    panel.setAttribute('aria-busy', String(busy));
  };
  const clearPreview = () => {
    revision += 1;
    preparedUrl = '';
    preview.hidden = true;
    previewTitle.textContent = '';
    previewItems.replaceChildren();
    updateButton();
  };
  const saveInputs = () => {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify({ link: linkInput.value, author: authorInput.value }));
    } catch { /* 저장공간을 사용할 수 없어도 현재 입력으로 전송할 수 있습니다. */ }
    clearPreview();
    setStatus(!linkInput.value.trim()
      ? '이번 달에 받은 구글 설문 링크를 입력해주세요.'
      : !proxyUrl ? '설문 연결 설정이 준비되지 않았습니다.' : '입력값 확인을 눌러주세요.');
  };
  const readLinkInput = () => {
    try {
      const extracted = extractGoogleFormUrl(linkInput.value);
      if (linkInput.value !== extracted) linkInput.value = extracted;
    } catch { /* 주소가 아직 없거나 입력 중이면 원문을 그대로 둡니다. */ }
    saveInputs();
  };
  linkInput.addEventListener('input', readLinkInput);
  authorInput.addEventListener('input', saveInputs);
  monthInput.addEventListener('change', () => {
    clearPreview();
    if (!busy) setStatus('선택한 월의 통계로 입력합니다.');
  });
  root.getElementById('district-select')?.addEventListener('change', () => {
    clearPreview();
    if (!busy) setStatus('변경한 구역의 입력값을 다시 확인해주세요.');
  });
  readLinkInput();

  button.addEventListener('click', async () => {
    if (busy || !linkInput.value.trim()) return;
    if (preparedUrl) {
      // 확인한 값으로 현재 화면에서 이동합니다. 별도 탭이나 확인창을 띄우지 않습니다.
      host.location.assign(preparedUrl);
      return;
    }
    if (!proxyUrl) {
      setStatus('설문 연결 설정이 준비되지 않았습니다. 관리자에게 문의해주세요.', true);
      return;
    }
    let requestUrl;
    try {
      const formLink = extractGoogleFormUrl(linkInput.value);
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

    const requestRevision = revision;
    busy = true;
    [linkInput, authorInput, monthInput].forEach((input) => { input.disabled = true; });
    updateButton();
    setStatus('설문 문항과 선택한 월의 통계를 읽고 있어요…');
    const abort = new AbortController();
    const timer = host.setTimeout(() => abort.abort(), 30000);
    let readingForm = true;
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
      if (requestRevision !== revision) {
        setStatus('선택 내용이 바뀌었습니다. 입력값을 다시 확인해주세요.');
        return;
      }
      previewTitle.textContent = `${report.district} · ${month} 월간 통계`;
      previewItems.replaceChildren();
      matches.forEach((item, index) => {
        const row = root.createElement('div');
        row.className = 'google-form-preview-item';
        const title = root.createElement('dt');
        title.textContent = `${index + 1}. ${item.title}${item.fallback ? ' [순서로 매칭]' : ''}`;
        const value = root.createElement('dd');
        value.textContent = item.skipped ? '직접 입력' : item.value;
        row.append(title, value);
        previewItems.append(row);
      });
      preparedUrl = prefilledUrl;
      preview.hidden = false;
      setStatus('값을 확인한 뒤 아래 버튼을 누르면 현재 화면에서 구글 설문이 열립니다.');
      previewTitle.focus({ preventScroll: true });
      preview.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
    } catch (error) {
      clearPreview();
      setStatus(readingForm ? READ_ERROR : '월간 통계를 불러오지 못했어요. 인터넷 연결을 확인한 뒤 다시 눌러주세요.', true);
    } finally {
      host.clearTimeout(timer);
      [linkInput, authorInput, monthInput].forEach((input) => { input.disabled = false; });
      busy = false;
      updateButton();
    }
  });
}
