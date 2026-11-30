# 서울·경기권 배추·무 가격 대시보드

## 실행

PowerShell에서 `price-dashboard` 폴더로 이동한 뒤 실행합니다. 설치할 패키지는 없습니다.

```powershell
npm start
```

브라우저에서 http://localhost:8788 을 엽니다. 종료는 `Ctrl+C`입니다.
차트·엑셀 라이브러리는 인터넷(cdnjs)에서 불러오므로 인터넷 연결이 필요합니다.

## 인증키 설정 (.env)

`price-dashboard` 폴더의 `.env` 파일에서 `SERVICE_KEY=` 뒤에 키를 붙여 넣고 저장합니다.
파일이 없으면 `.env.example`을 복사해 만듭니다.

```powershell
notepad .env
```

- 저장 후 브라우저를 새로고침하면 적용됩니다. 서버를 다시 켤 필요는 없습니다.
- 서버만 키를 읽습니다. 브라우저에는 키가 전달되지 않고 입력칸이 숨겨집니다.
- `.env`에 키가 없으면 화면의 입력칸을 사용할 수 있습니다.
- Encoding 키와 Decoding 키 모두 사용할 수 있습니다.
- `.env`는 공유하거나 업로드하지 마세요. `.gitignore`에 등록돼 있습니다.

먼저 [공공데이터포털](https://www.data.go.kr/data/15156062/openapi.do)에서 활용신청이 되어 있어야 합니다.

## GitHub Pages 배포

접속 주소: https://rookiemonstr.github.io/cabbage-radish-price-dashboard/

- `main` 브랜치에 push하면 GitHub Actions가 `public/` 폴더를 자동 배포합니다.
- GitHub Pages에는 서버가 없어 `.env`를 사용하지 않습니다. **접속한 사람이 자신의 인증키를 화면에 입력**합니다.
- 입력한 키는 해당 브라우저 탭에만 보관되고, 브라우저에서 공공데이터포털(`apis.data.go.kr`)로 직접 전송됩니다. 저장소에는 올라가지 않습니다.

## 구성

| 경로 | 역할 |
|---|---|
| `public/` | 화면, 차트, 표, 엑셀 생성 |
| `public/upstream.js` | API 호출·검증·오류 처리 (서버와 브라우저 공용) |
| `functions/api/price.js` | 서버 실행 때의 API 중계 (Cloudflare Pages Functions 형식) |
| `.github/workflows/pages.yml` | GitHub Pages 자동 배포 |
| `functions/api/status.js` | 서버에 키가 설정됐는지 확인 |
| `server.mjs` | 로컬 실행용 서버. `.env`를 읽음 (내 PC에서만 접속 가능) |
| `.env` | 인증키 (직접 입력, 업로드 금지) |

## 동작 기준

- 지역 7곳 × 품목 2개를 나눠 조회합니다. 한 번의 조회에 API를 최소 14회 호출하며, 자료가 1,000건을 넘는 항목은 추가 호출합니다.
- 조회 기간은 최대 366일입니다. 트래픽 보호를 위한 앱의 제한이며 API 명세의 제한이 아닙니다.
- 가격은 조사일 평균가격(`exmn_dd_avg_prc`)이고, 단위는 `unit_sz`와 `unit`을 이어 표시합니다.
- 지역·품종·등급을 평균하거나 빈 날짜를 채우지 않습니다.

## 실제 자료에서 확인한 내용 (2026-11-24 ~ 11-30 조회)

| 구분 | 배추 | 무 |
|---|---|---|
| 소매 | 1포기 | 1개 |
| 중도매 | 10kg(그물망 3포기) | 20kg |
| 친환경(신규) | 100g | 800g |

이 기간에는 중도매와 친환경 자료가 서울에만 있었고, 경기(`3100`)·의정부는 자료가 없었습니다.
