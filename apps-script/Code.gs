/** 공개 Google Forms 문항만 읽는 중계 웹앱. 응답을 제출하지 않습니다. */
function doGet(e) {
  try {
    var url = validateFormUrl_(e && e.parameter && e.parameter.url);
    var response;
    for (var i = 0; i <= 5; i++) {
      response = UrlFetchApp.fetch(url, { followRedirects: false, muteHttpExceptions: true });
      var code = response.getResponseCode();
      if (code >= 300 && code < 400) {
        if (i === 5) throw new Error('설문 주소의 이동 횟수가 너무 많습니다.');
        var headers = response.getAllHeaders();
        var location = headers.Location || headers.location;
        if (Array.isArray(location)) location = location[0];
        if (!location) throw new Error('설문 이동 주소를 찾지 못했습니다.');
        if (location.indexOf('//') === 0) location = 'https:' + location;
        else if (location.charAt(0) === '/') location = url.match(/^https:\/\/[^/]+/)[0] + location;
        // 리디렉션 대상도 검사하여 Google Forms 이외의 주소는 읽지 않습니다.
        url = validateFormUrl_(location);
        continue;
      }
      if (code !== 200) throw new Error('설문에 접근할 수 없습니다. HTTP ' + code);
      break;
    }

    var html = response.getContentText();
    var match = html.match(/\bFB_PUBLIC_LOAD_DATA_\s*=\s*([\s\S]*?);\s*<\/script\s*>/i);
    if (!match) throw new Error('설문 데이터를 찾지 못했습니다. 공개된 응답용 링크인지 확인해주세요.');
    var data = JSON.parse(match[1]);
    var rawItems = data && data[1] && data[1][1];
    var items = (Array.isArray(rawItems) ? rawItems : [])
      .filter(function (item) { return item && item[4] && item[4][0] && /^\d+$/.test(String(item[4][0][0])); })
      .map(function (item) { return { title: String(item[1] || ''), entry: String(item[4][0][0]) }; });
    if (!items.length) throw new Error('입력할 수 있는 설문 문항이 없습니다.');
    var viewUrl = url.split(/[?#]/)[0].replace(/\/(?:formResponse|prefill)\/?$/, '/viewform');
    if (!/^https:\/\/docs\.google\.com\/forms\/(?:u\/\d+\/)?d\/(?:e\/)?[\w-]+\/viewform\/?$/.test(viewUrl)) {
      throw new Error('설문 응답용 주소를 찾지 못했습니다.');
    }
    return out({ ok: true, viewUrl: viewUrl, items: items });
  } catch (error) {
    return out({ ok: false, error: String(error && error.message || error) });
  }
}

function validateFormUrl_(value) {
  var url = String(value || '').trim();
  if (url.length > 4096 || /[\s\\]/.test(url)) throw new Error('설문 링크를 확인해주세요.');
  if (/^https:\/\/forms\.gle\/[\w-]+\/?(?:[?#].*)?$/.test(url)) return url;
  if (/^https:\/\/docs\.google\.com\/forms\/(?:u\/\d+\/)?d\/(?:e\/)?[\w-]+\/(?:viewform|formResponse|prefill)\/?(?:[?#].*)?$/.test(url)) return url;
  throw new Error('forms.gle 또는 docs.google.com/forms 응답용 링크만 사용할 수 있습니다.');
}

function out(value) {
  return ContentService.createTextOutput(JSON.stringify(value)).setMimeType(ContentService.MimeType.JSON);
}
