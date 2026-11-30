// 로컬 실행용 서버 (설치할 패키지 없음). 내 PC에서만 접속할 수 있다.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { onRequestGet as price } from './functions/api/price.js';
import { onRequestGet as status } from './functions/api/status.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(ROOT, 'public');
const ROUTES = { '/api/price': price, '/api/status': status };
const LOCAL_HOSTS = ['localhost', '127.0.0.1'];
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

// "이름=값" 형식. 주석(#) 줄은 건너뛰고 값을 감싼 따옴표는 제거한다.
export function parseEnv(text) {
  const vars = {};
  for (const line of text.replace(/^﻿/, '').split(/\r?\n/)) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/);
    if (match) vars[match[1]] = match[2].replace(/^(["'])(.*)\1$/, '$2').trim();
  }
  return vars;
}

// .env 파일은 요청마다 읽으므로 수정 후 서버를 다시 켜지 않아도 된다.
async function loadVars() {
  try {
    return parseEnv(await readFile(path.join(ROOT, '.env'), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') console.error(`.env 파일을 읽지 못했습니다. (${error.code})`);
    return {};
  }
}

function send(res, code, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store' });
  res.end(body);
}

export function createApp(extraEnv = {}) {
  return http.createServer(async (req, res) => {
    try {
      const host = (req.headers.host || '').replace(/:\d+$/, '');
      if (!LOCAL_HOSTS.includes(host)) return send(res, 403, 'Forbidden');
      if (req.method !== 'GET') return send(res, 405, 'Method Not Allowed');

      const url = new URL(req.url, 'http://localhost');
      const handler = ROUTES[url.pathname];
      if (handler) {
        const headers = {};
        if (req.headers['x-service-key']) headers['x-service-key'] = req.headers['x-service-key'];
        const response = await handler({
          request: new Request(url, { headers }),
          env: { ...(await loadVars()), ...extraEnv },
        });
        return send(res, response.status, await response.text(), response.headers.get('content-type'));
      }

      const name = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
      const file = path.join(PUBLIC, name);
      if (!file.startsWith(PUBLIC + path.sep)) return send(res, 404, 'Not Found');
      try {
        return send(res, 200, await readFile(file), TYPES[path.extname(file)] || 'application/octet-stream');
      } catch {
        return send(res, 404, 'Not Found');
      }
    } catch {
      return send(res, 500, 'Server Error');
    }
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 8788;
  const server = createApp();
  server.on('error', (error) => {
    console.error(error.code === 'EADDRINUSE'
      ? `${port}번 포트를 이미 사용 중입니다. 먼저 켜 둔 서버를 닫아 주세요.`
      : error.message);
    process.exit(1);
  });
  server.listen(port, '127.0.0.1', () => {
    console.log(`대시보드 실행 중: http://localhost:${port}  (종료: Ctrl+C)`);
  });
}
