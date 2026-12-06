# TRPG Log — 서버

TRPG 일정과 플레이 기록을 하나의 흐름으로 관리하는 웹 서비스 TRPG Log의 API 서버입니다.
카테고리·세션·일정(일괄·반복 등록)·일정 조율(공유 링크 응답)·플레이 기록(공개/비밀번호 보호/비공개)·프로필·사용자 관리를 다룹니다.

> 8주차 실습 서버 코드를 기반으로 만들었습니다.

- 서버: https://trpg-log-server.onrender.com
- 클라이언트: https://trpg-log-client.vercel.app
- 클라이언트 저장소: https://github.com/Twilight-afdsa/trpg-log-client

## 기술 스택

| 구분 | 사용 |
| --- | --- |
| 런타임 | Node.js 24.x (`.node-version`) |
| 서버 | Express 5, TypeScript, cors, dotenv |
| DB·인증 | Supabase (PostgreSQL, Auth), `@supabase/supabase-js` |
| 테스트 | Jest + ts-jest + supertest (API), PGlite + `node:test` (SQL) |
| 배포 | Render |

## 계층 구조

```text
server.ts            # 진입 파일: app 생성 후 PORT(기본 3000)로 실행
src/
├── app.ts           # 미들웨어·라우터 연결, GET /health
├── routes/          # 주소와 미들웨어(로그인·관리자·요청 횟수 제한) 연결
├── controllers/     # 요청을 받아 서비스 호출, 응답 형식 만들기
├── services/        # 입력 검사, 소유자(owner_id) 확인 등 업무 규칙
├── models/          # DB 행 → API 응답 형태 변환
├── middleware/      # 인증(auth·optionalAuth), 요청 횟수 제한, 404·오류 처리, 수집 거부 헤더
├── utils/           # asyncHandler, HttpError, 입력 도우미, 비밀번호 해시
├── types/           # DB 타입, 인증 타입
└── config/          # Supabase 클라이언트, DB 오류 → HTTP 응답 변환
scripts/             # 점검·설정 스크립트
supabase/            # schema.sql, seed.sql
tests/               # Jest 테스트, PGlite SQL 검사
```

요청은 `routes → controllers → services → models` 순서로 흐르고, 비동기 처리의 오류는 `asyncHandler`가 오류 미들웨어로 넘깁니다.

## 주요 API

권한: **공개** = 로그인 없이 가능, **선택** = 로그인 없이 가능하고 로그인하면 본인 여부를 반영, **로그인** = 로그인 필요(본인 데이터만), **관리자** = 로그인 + `admin` 역할.

| 경로 | 메서드 | 권한 | 설명 |
| --- | --- | --- | --- |
| `/health` | GET | 공개 | 서버 상태 |
| `/api/auth/providers` | GET | 공개 | 사용 가능한 로그인 방식 |
| `/api/auth/me` | GET | 로그인 | 내 프로필 |
| `/api/users/profile` | GET, PUT | 로그인 | 내 프로필 조회·수정 |
| `/api/users/account` | DELETE | 로그인 | 내 계정 비활성화 |
| `/api/users/all` | GET | 관리자 | 사용자 목록 |
| `/api/users/:userId/type` | PUT | 관리자 | 역할 변경(`user`/`admin`) |
| `/api/users/:userId/active` | PUT | 관리자 | 계정 활성·비활성 |
| `/api/profiles/:id` | GET | 선택 | 공개 프로필 |
| `/api/categories` | GET, POST | 로그인 | 카테고리 목록·생성 |
| `/api/categories/:id` | PATCH, DELETE | 로그인 | 카테고리 수정·삭제 |
| `/api/sessions` | GET, POST | 로그인 | 세션 목록·생성 |
| `/api/sessions/:id` | GET, PATCH, DELETE | 로그인 | 세션 조회·수정·삭제 |
| `/api/sessions/:id/end` | POST | 로그인 | 세션 종료 |
| `/api/events` | GET, POST | 로그인 | 일정 목록·생성 |
| `/api/events/bulk` | POST | 로그인 | 여러 날짜 일괄 등록 |
| `/api/events/recurring` | POST | 로그인 | 매주·격주 반복 등록 |
| `/api/events/:id` | GET, PATCH, DELETE | 로그인 | 일정 조회·수정·삭제 |
| `/api/events/:id/status` | PATCH | 로그인 | 일정 상태 변경 |
| `/api/events/public` | GET | 선택 | 공개 일정 목록 |
| `/api/events/public/:id` | GET | 선택 | 공개 일정 조회 |
| `/api/polls` | GET, POST | 로그인 | 일정 조율 목록·생성 |
| `/api/polls/:id` | GET, PATCH, DELETE | 로그인 | 조율 조회·수정·삭제 |
| `/api/polls/:id/confirm` | POST | 로그인 | 조율 확정(일정 생성) |
| `/api/shared/polls/:token` | GET | 공개 | 공유 링크로 조율 보기 |
| `/api/shared/polls/:token/responses` | PUT | 선택 | 공유 링크로 응답·메모 저장 |
| `/api/shared/polls/:token/claim` | POST | 로그인 | 참여자 이름을 내 계정과 연결 |
| `/api/records` | GET, POST | 로그인 | 기록 목록·작성 |
| `/api/records/:id` | GET, PATCH, DELETE | 로그인 | 기록 조회·수정·삭제 |
| `/api/records/public` | GET | 선택 | 공개 기록 목록 |
| `/api/records/public/:id` | GET | 선택 | 공개 기록 조회 |
| `/api/records/:id/unlock` | POST | 선택 | 비밀번호로 보호 기록 열기 |

로그인 없이 열리는 주소에는 IP당 1분 요청 한도가 있습니다: 공개 조회 60번, 공유 링크 응답·claim 20번, 기록 unlock 20번. 넘으면 429로 응답합니다.

로그인은 `Authorization: Bearer <Supabase 액세스 토큰>` 헤더로 확인합니다. 역할(`user`/`admin`)은 요청 본문이 아니라 서버가 조회한 `profiles.user_type`으로 판단합니다.

## 응답 형식

```jsonc
// 성공
{ "success": true, "data": ... }
// 실패 (오류 미들웨어, 404)
{ "success": false, "message": "오류 내용", "error": { "message": "오류 내용" } }
```

`/health`만 `{ "status": "ok" }`를 돌려줍니다. 모든 응답에는 검색·AI 수집 거부 헤더 `X-Robots-Tag: noindex, nofollow, noai, noimageai`가 붙습니다.

## 환경변수

`.env.example`을 복사해 `.env`를 만들고 값을 채웁니다. `.env`는 Git에 올리지 않습니다.

| 이름 | 필요 | 설명 |
| --- | --- | --- |
| `SUPABASE_URL` | 필수 | Supabase 프로젝트 주소 |
| `SUPABASE_SECRET_KEY` | 필수 | 서버 전용 Secret key(`service_role`). 브라우저에 두지 않습니다 |
| `CLIENT_URL` | 권장 | CORS 허용 주소. 여러 개면 쉼표로 구분. 비우면 `http://localhost:5173,http://127.0.0.1:5173` |
| `PORT` | 선택 | 비우면 3000 |
| `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` | 선택 | `npm run auth:setup-naver` 실행 때만 |

## 실행 방법

`server/` 폴더에서:

```bash
npm ci --include=dev
npm run dev          # http://localhost:3000 (파일 저장 시 다시 시작)
npm run build        # dist/ 생성
npm start            # dist/server.js 실행
```

클라이언트 개발 서버는 `http://127.0.0.1:5173`을 기준으로 합니다(소셜 로그인 설정도 이 주소 기준).

## 스크립트

`server/` 폴더에서 실행합니다. 모두 `.env`의 Supabase 설정을 사용합니다.

| 명령 | 하는 일 |
| --- | --- |
| `npm run typecheck` | TypeScript 타입 검사 |
| `npm test` | Jest 테스트 후 PGlite SQL 검사(`test:sql`)까지 실행 |
| `npm run db:check` | 테이블 9개 연결과 `events.is_public` 열이 있는지 확인 |
| `npm run auth:check` | 이메일·Google·네이버(`custom:naver`, OIDC) 로그인 설정 확인. 읽기 전용이며 비밀값을 출력하지 않음 |
| `npm run auth:setup-naver` | `NAVER_CLIENT_ID`·`NAVER_CLIENT_SECRET`으로 Supabase에 네이버 Custom OIDC 공급자 등록 |
| `npm run change-user-type -- <이메일> <user\|admin>` | 해당 이메일 프로필의 역할 변경 |

첫 관리자 지정: 먼저 웹에서 회원가입한 뒤 다음을 실행합니다. 마지막 남은 관리자는 `user`로 내릴 수 없습니다.

```bash
npm run change-user-type -- me@example.com admin
```

## DB 준비 순서

Supabase **SQL Editor**에서 차례로 실행합니다. 둘 다 다시 실행해도 안전합니다.

1. `supabase/schema.sql` — 테이블 9개(profiles, categories, sessions, polls, poll_dates, poll_members, poll_responses, events, records), 제약조건, 트리거, RPC 함수, 권한. 기존 데이터와 관리자 역할은 보존하고, 나중에 추가된 열은 `alter table ... add column if not exists`로 넣습니다.
2. (선택) 첫 관리자 지정 — 위 `change-user-type`
3. `supabase/seed.sql` — 샘플 데이터. **활성 관리자 프로필이 있고 categories·sessions가 모두 비어 있을 때만** 가장 먼저 만든 관리자 계정에 카테고리 2개(정기 캠페인, 단편 시나리오)와 세션 1개를 넣습니다. 조건이 맞지 않으면 아무것도 바꾸지 않습니다.
4. `npm run db:check`로 확인

## RLS와 서버 접근

- 9개 테이블 모두 RLS(행 수준 보안)를 켜고 사용자별 정책은 두지 않습니다. `anon`·`authenticated`(브라우저 역할)의 테이블·함수 권한은 회수합니다.
- 브라우저는 Supabase Auth(로그인)만 쓰고, 업무 데이터는 Express 서버가 `service_role` 권한의 Secret key로 접근합니다.
- 본인 데이터 확인은 서버가 `owner_id`로 합니다.
- 새 Auth 계정이 생기면 트리거가 `profiles`를 `user` 역할로 만듭니다. 가입 metadata로 관리자가 될 수 없습니다.

## 테스트

`server/` 폴더에서:

```bash
npm run typecheck && npm test && npm run build
```

- **Jest** (`tests/*.test.ts`): Supabase를 흉내 낸 mock으로 라우트·입력 검사·소유자 확인·응답 형식을 검사합니다. 실제 DB에 접속하지 않습니다.
- **PGlite** (`tests/schema.postgres.ts`, `npm run test:sql`): 메모리 안의 PostgreSQL에 `schema.sql`·`seed.sql`을 실제로 실행해 제약조건, RPC, 권한, 재실행 안전성, seed 조건을 검사합니다.

## Render 배포 설정

| 항목 | 값 |
| --- | --- |
| Runtime | Node |
| Build Command | `npm ci --include=dev && npm run build` |
| Start Command | `npm start` |
| Health Check Path | `/health` |
| Environment | `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `CLIENT_URL`(Vercel 주소, 끝의 `/` 없이) |

`PORT`는 Render가 넣어 주는 값을 읽습니다. 배포 후 Vercel 클라이언트의 `VITE_API_BASE_URL`을 이 서버 주소로 설정합니다.

## 알려진 제한

- Render 무료 인스턴스는 한동안 요청이 없으면 잠들어, 첫 접속에 약 50초가 걸릴 수 있습니다.
- 네이버 로그인은 네이버 앱이 "개발 중" 상태라 네이버 Developers에 등록된 계정만 로그인할 수 있습니다.
