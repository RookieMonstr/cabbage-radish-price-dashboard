// Cloudflare Pages Functions 형식: /api/price
// 로컬에서는 server.mjs가 같은 함수를 호출한다.
import { ApiError, queryPrices } from '../../public/upstream.js';

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export async function onRequestGet({ request, env }) {
  const query = new URL(request.url).searchParams;
  try {
    return json(await queryPrices({
      key: request.headers.get('x-service-key') || env.SERVICE_KEY,
      start: query.get('start'),
      end: query.get('end'),
      sgg: query.get('sgg'),
      item: query.get('item'),
      endpoint: env.UPSTREAM_URL || undefined,
    }));
  } catch (error) {
    if (error instanceof ApiError) return json({ error: { code: error.code, message: error.message } }, error.status);
    return json({ error: { code: 'INTERNAL', message: '처리 중 오류가 발생했습니다.' } }, 500);
  }
}
