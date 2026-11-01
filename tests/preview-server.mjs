// 화면 확인용 서버: Firebase 대신 샘플 데이터를 사용하므로 운영 데이터를 수정하지 않습니다.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve, dirname, extname, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sample = {
  구역: '11구역', 날짜: '2026-10-04', 모임: '주일말씀',
  출석데이터: { 은장회: { 전체: ['화면테스트'], 전체ID: ['sample-member'], 출석: ['화면테스트'], 출석ID: ['sample-member'], 인원: 1 } },
};
const storeStub = `
export const deleteAttendance = async () => {};
export const getDistrictRecords = async () => ${JSON.stringify([sample])};
export const getDistrictMonthRecords = async () => ${JSON.stringify([sample])};
export const getGlobalNotice = async () => null;
export const getMonthlyActivity = async () => ({관리자확정총원:20,전도:[],심방:[]});
export const getRoster = async () => ({exists:true,members:[{id:'sample-member',name:'화면테스트',cat:'은장회',active:true}],updatedAtMs:1});
export const saveMonthlyActivity = async () => {};
export const saveRoster = async () => 1;
export const submitAttendance = async () => {};
`;
const contentTypes = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png' };
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1');
    const pathname = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    const filename = resolve(root, '.' + pathname);
    if (!filename.startsWith(root + sep)) { response.writeHead(403); response.end(); return; }
    let body = pathname === '/js/firebase-store.js' ? storeStub : await readFile(filename);
    if (pathname === '/js/google-form-export.js') {
      body = body.toString().replace(/export const FORM_PROXY_URL = '[^']*';/, "export const FORM_PROXY_URL = 'https://script.google.com/macros/s/local-preview/exec';");
    }
    if (pathname === '/index.html') {
      const items = ['구역모임', '주일', '수요', '총원', '전도', '심방', '이름', '몇 구역'].map((title, index) => ({ title, entry: index + 100 }));
      const fakeResponse = { ok: true, viewUrl: 'https://docs.google.com/forms/d/e/local-preview/viewform', items };
      body = body.toString().replace('<head>', `<head><script>
        const originalFetch = window.fetch.bind(window);
        window.fetch = (url, init) => String(url).startsWith('https://script.google.com/macros/s/local-preview/exec')
          ? Promise.resolve(new Response(${JSON.stringify(JSON.stringify(fakeResponse))}, { headers: { 'Content-Type': 'application/json' } }))
          : originalFetch(url, init);
      </script>`);
    }
    response.writeHead(200, { 'Content-Type': contentTypes[extname(filename)] || 'text/plain', 'Cache-Control': 'no-store' });
    response.end(body);
  } catch {
    response.writeHead(404); response.end('Not found');
  }
});
server.listen(8768, '127.0.0.1', () => console.log('샘플 데이터 미리보기: http://127.0.0.1:8768'));
