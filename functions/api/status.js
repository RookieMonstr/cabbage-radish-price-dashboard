// /api/status: 서버(.env 또는 Cloudflare 환경 변수)에 인증키가 있는지만 알려준다. 키 값은 보내지 않는다.
export function onRequestGet({ env }) {
  return new Response(JSON.stringify({ hasServerKey: Boolean(env.SERVICE_KEY) }), {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}
