// Cloudflare Pages Functions 형식: /api/price
// 로컬에서는 server.mjs가 같은 함수를 호출한다.

const UPSTREAM = 'https://apis.data.go.kr/B552845/perRegion/price';
const REGIONS = ['1101', '3100', '3111', '3112', '3113', '3138', '3145'];
const ITEMS = ['211', '231'];
const PAGE_SIZE = 1000; // 명세의 최대값
const MAX_PAGES = 40;
const MAX_DAYS = 366; // 트래픽 보호를 위한 앱 자체 제한 (API 명세에는 기간 제한 기재 없음)
const TIMEOUT_MS = 20000;

const FIELDS = [
  'exmn_ymd', 'se_cd', 'se_nm', 'item_cd', 'item_nm', 'vrty_cd', 'vrty_nm',
  'grd_cd', 'grd_nm', 'sgg_cd', 'sgg_nm', 'unit', 'unit_sz', 'exmn_dd_avg_prc',
];

// 공식 Swagger에 기재된 오류 코드
const API_ERRORS = {
  '-1': '제공기관 시스템 내부 오류가 발생했습니다.',
  '-3': '등록되지 않은 서비스입니다. 활용신청 상태와 인증키를 확인하세요.',
  '-5': '제공기관 API 서버 오류가 발생했습니다.',
  '-10': 'API 트래픽 허용 횟수를 초과했습니다.',
};

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export function parseDate(text) {
  if (!/^\d{8}$/.test(text || '')) return null;
  const y = Number(text.slice(0, 4));
  const m = Number(text.slice(4, 6));
  const d = Number(text.slice(6, 8));
  const date = new Date(Date.UTC(y, m - 1, d));
  const valid = date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  return valid ? date.getTime() : null;
}

// 포털의 Encoding 키와 Decoding 키를 모두 받는다.
function normalizeKey(raw) {
  const key = String(raw || '').trim();
  if (!key.includes('%')) return key;
  try {
    return decodeURIComponent(key);
  } catch {
    return key;
  }
}

export function extractItems(items) {
  if (!items) return [];
  if (Array.isArray(items)) {
    return items.flatMap((entry) => (entry && entry.item !== undefined ? extractItems(entry.item) : entry ? [entry] : []));
  }
  if (items.item !== undefined) return extractItems(items.item);
  return items.exmn_ymd !== undefined ? [items] : [];
}

function gatewayError(text, status) {
  const reason = text.match(/<(?:returnAuthMsg|resultMsg|errMsg)>([^<]{1,200})</)?.[1];
  const authLike = status === 401 || status === 403 || /SERVICE.?KEY|UNREGISTERED|NOT_REGISTERED|Unauthorized|Forbidden/i.test(text);
  if (/LIMITED.?NUMBER|REQUESTS?.?EXCEEDS/i.test(text) || status === 429) {
    return new ApiError(429, 'QUOTA', API_ERRORS['-10']);
  }
  if (authLike) {
    return new ApiError(401, 'AUTH', `인증키를 확인하세요. 활용신청 승인 직후에는 반영에 시간이 걸릴 수 있습니다. (HTTP ${status}${reason ? `, ${reason}` : ''})`);
  }
  return new ApiError(502, 'UPSTREAM', `API 응답을 해석하지 못했습니다. (HTTP ${status}${reason ? `, ${reason}` : ''})`);
}

async function fetchPage(endpoint, params) {
  const url = new URL(endpoint);
  for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);

  let response;
  let text;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    text = await response.text();
  } catch (error) {
    // 오류 원문에는 인증키가 담긴 URL이 포함될 수 있어 그대로 전달하지 않는다.
    const timedOut = error?.name === 'TimeoutError';
    throw new ApiError(502, 'NETWORK', timedOut ? 'API 응답 시간이 초과됐습니다.' : '공공데이터포털에 연결하지 못했습니다.');
  }

  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw gatewayError(text, response.status);
  }

  const root = data?.response ?? data;
  const code = String(root?.header?.resultCode ?? '');
  if (API_ERRORS[code]) {
    const kind = code === '-10' ? 'QUOTA' : code === '-3' ? 'AUTH' : 'UPSTREAM';
    throw new ApiError(kind === 'QUOTA' ? 429 : kind === 'AUTH' ? 401 : 502, kind, `${API_ERRORS[code]} (코드 ${code})`);
  }
  const body = root?.body;
  const total = Number(body?.totalCount);
  if (!response.ok || !body || !Number.isFinite(total)) {
    if (response.status === 401 || response.status === 403 || response.status === 429) throw gatewayError(text, response.status);
    const message = String(root?.header?.resultMsg ?? '').slice(0, 200);
    throw new ApiError(502, 'UPSTREAM', `API가 정상 결과를 반환하지 않았습니다. (HTTP ${response.status}, 코드 ${code || '없음'}${message ? `, ${message}` : ''})`);
  }
  return { total, rows: extractItems(body.items) };
}

export async function onRequestGet({ request, env }) {
  const query = new URL(request.url).searchParams;
  const start = query.get('start');
  const end = query.get('end');
  const sgg = query.get('sgg');
  const item = query.get('item');

  try {
    const from = parseDate(start);
    const to = parseDate(end);
    if (from === null || to === null) throw new ApiError(400, 'BAD_REQUEST', '날짜는 YYYYMMDD 형식이어야 합니다.');
    if (from > to) throw new ApiError(400, 'BAD_REQUEST', '시작일은 종료일보다 늦을 수 없습니다.');
    if ((to - from) / 86400000 + 1 > MAX_DAYS) throw new ApiError(400, 'BAD_REQUEST', `조회 기간은 최대 ${MAX_DAYS}일입니다.`);
    if (!REGIONS.includes(sgg) || !ITEMS.includes(item)) throw new ApiError(400, 'BAD_REQUEST', '지원하지 않는 지역 또는 품목입니다.');

    const key = normalizeKey(request.headers.get('x-service-key') || env.SERVICE_KEY);
    if (!key) throw new ApiError(401, 'NO_KEY', '인증키가 없습니다. .env 파일에 SERVICE_KEY를 설정하거나 화면에 입력하세요.');

    const rows = [];
    let total = 0;
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const result = await fetchPage(env.UPSTREAM_URL || UPSTREAM, {
        serviceKey: key,
        returnType: 'JSON',
        pageNo: String(page),
        numOfRows: String(PAGE_SIZE),
        'cond[exmn_ymd::GTE]': start,
        'cond[exmn_ymd::LTE]': end,
        'cond[sgg_cd::EQ]': sgg,
        'cond[item_cd::EQ]': item,
      });
      total = result.total;
      rows.push(...result.rows);
      if (page === 1 && total > 0 && result.rows.length === 0) {
        throw new ApiError(502, 'SHAPE', '자료 건수는 있지만 응답 구조가 예상과 달라 읽지 못했습니다.');
      }
      if (result.rows.length === 0 || rows.length >= total) break;
    }

    return json({
      totalCount: total,
      truncated: rows.length < total,
      rows: rows.map((row) => Object.fromEntries(FIELDS.map((name) => [name, row[name] ?? null]))),
    });
  } catch (error) {
    if (error instanceof ApiError) return json({ error: { code: error.code, message: error.message } }, error.status);
    return json({ error: { code: 'INTERNAL', message: '처리 중 오류가 발생했습니다.' } }, 500);
  }
}
