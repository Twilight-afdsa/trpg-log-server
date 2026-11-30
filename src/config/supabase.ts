import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../types/database.types";
import HttpError from "../utils/httpError";

let client: SupabaseClient<Database> | undefined;

export function getSupabase(): SupabaseClient<Database> {
  if (client) return client;
  const url = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_SECRET_KEY?.trim();
  if (
    !url ||
    !key ||
    url.includes("your-project-ref") ||
    key.includes("replace_with")
  ) {
    throw new Error("서버의 SUPABASE_URL과 SUPABASE_SECRET_KEY를 설정하세요.");
  }
  // [이론: 세션] 전역 서버 SDK가 사용자 로그인 세션을 보관·갱신하지 않도록 설정합니다.
  // 브라우저 SDK와 Supabase Auth에서 관리하는 로그인 세션은 별도로 존재합니다.
  client = createClient<Database>(url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  return client;
}

// schema.sql의 함수·트리거가 raise하는 오류 코드와 HTTP 응답입니다.
const databaseErrors: [code: string, status: number, message: string][] = [
  ["SESSION_NOT_FOUND", 404, "세션을 찾을 수 없습니다."],
  ["CATEGORY_NOT_FOUND", 404, "카테고리를 찾을 수 없습니다."],
  ["POLL_NOT_FOUND", 404, "일정 조율을 찾을 수 없습니다."],
  ["USER_NOT_FOUND", 404, "사용자를 찾을 수 없습니다."],
  ["NOT_OWNER", 403, "주최자만 할 수 있는 작업입니다."],
  ["OWNER_NOT_ACTIVE", 403, "비활성화된 계정입니다."],
  ["POLL_NOT_OPEN", 409, "진행 중인 일정 조율만 확정할 수 있습니다."],
  [
    "EVENT_HAS_RECORDS",
    409,
    "이 일정에만 연결된 기록이 있어 삭제할 수 없습니다.",
  ],
  [
    "LAST_ADMIN",
    409,
    "마지막 관리자의 권한을 해제하거나 계정을 비활성화할 수 없습니다.",
  ],
  ["INACTIVE_USER", 409, "비활성 계정의 권한을 변경할 수 없습니다."],
  ["INVALID_ITEMS", 400, "날짜·시간·횟수 입력이 올바르지 않습니다."],
  ["INVALID_USER_TYPE", 400, "userType은 user 또는 admin이어야 합니다."],
];

export function throwDatabaseError(error: {
  code?: string;
  message: string;
}): never {
  for (const [code, status, message] of databaseErrors)
    if (error.message.includes(code)) throw new HttpError(status, message);
  if (error.code === "23505")
    throw new HttpError(409, "이미 등록되었거나 처리된 데이터입니다.");
  // 22007·22008: 형식이 틀리거나 존재하지 않는 날짜·시각(예: 2026-13-01)
  if (
    ["23502", "23503", "23514", "22P02", "22007", "22008"].includes(
      error.code ?? "",
    )
  )
    throw new HttpError(400, "입력값 또는 참조한 데이터가 올바르지 않습니다.");
  console.error("[Supabase]", error.code ?? "request", error.message);
  throw new HttpError(503, "Supabase 요청에 실패했습니다.");
}
