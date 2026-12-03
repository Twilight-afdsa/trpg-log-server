import HttpError from "./httpError";

export function objectBody(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new HttpError(400, "JSON 객체를 입력하세요.");
  return value as Record<string, unknown>;
}
export function textField(
  value: unknown,
  field: string,
  required = false,
  max = 2000,
): string {
  if (value === undefined || value === null) {
    if (required) throw new HttpError(400, `'${field}' is required`);
    return "";
  }
  if (
    typeof value !== "string" ||
    value.trim().length > max ||
    (required && !value.trim())
  ) {
    throw new HttpError(400, `'${field}' 값이 올바르지 않습니다.`);
  }
  return value.trim();
}
export function menuField(value: unknown): string[] {
  if (value === undefined || value === null || value === "") return [];
  const menu: unknown =
    typeof value === "string" ? value.split(/[,\n]/) : value;
  if (
    !Array.isArray(menu) ||
    menu.length > 30 ||
    menu.some((item) => typeof item !== "string" || item.trim().length > 100)
  ) {
    throw new HttpError(400, "추천 메뉴는 문자열 배열이어야 합니다.");
  }
  return menu.map((item) => String(item).trim()).filter(Boolean);
}
export function numericId(value: string): number {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new HttpError(400, "ID는 양의 정수여야 합니다.");
  return Number(value);
}
export function uuid(value: string): string {
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
    throw new HttpError(400, "사용자 ID가 올바르지 않습니다.");
  return value;
}

// 아래 함수들은 값이 없으면(undefined) "입력하지 않음"으로 보고 undefined를 돌려줍니다.
// 필수 항목이면 required=true로 호출합니다. 수정(PATCH)에서는 생략한 항목을 바꾸지 않는 데 씁니다.
function missing(value: unknown, field: string, required: boolean) {
  if (value !== undefined) return false;
  if (required) throw new HttpError(400, `'${field}' is required`);
  return true;
}

/** 'YYYY-MM-DD' 형식이고 달력에 실제로 있는 날짜만 받습니다(예: 2026-02-30 거절). */
export function dateField(value: unknown, field: string, required: true): string;
export function dateField(value: unknown, field: string, required?: boolean): string | undefined;
export function dateField(value: unknown, field: string, required = false) {
  if (missing(value, field, required)) return undefined;
  const match =
    typeof value === "string" ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (match) {
    const [year, month, day] = match.slice(1).map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    )
      return value;
  }
  throw new HttpError(400, `'${field}'은 YYYY-MM-DD 형식의 날짜여야 합니다.`);
}

/** 'HH:MM'(00:00~23:59)만 받습니다. null은 "시각 없음"(예: 종료 시각 생략)으로 허용합니다. */
export function timeField(value: unknown, field: string, required: true): string;
export function timeField(value: unknown, field: string, required?: boolean): string | null | undefined;
export function timeField(value: unknown, field: string, required = false) {
  if (missing(value, field, required)) return undefined;
  if (value === null && !required) return null;
  if (typeof value === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(value))
    return value;
  throw new HttpError(400, `'${field}'은 HH:MM 형식의 시각이어야 합니다.`);
}

/** 정해진 값 목록 중 하나만 받습니다. */
export function enumField<T extends string>(value: unknown, field: string, allowed: readonly T[], required: true): T;
export function enumField<T extends string>(value: unknown, field: string, allowed: readonly T[], required?: boolean): T | undefined;
export function enumField<T extends string>(
  value: unknown,
  field: string,
  allowed: readonly T[],
  required = false,
) {
  if (missing(value, field, required)) return undefined;
  if (typeof value === "string" && (allowed as readonly string[]).includes(value))
    return value as T;
  throw new HttpError(400, `'${field}'은 ${allowed.join(", ")} 중 하나여야 합니다.`);
}

/** 선택 연결 ID(세션·카테고리 등). undefined는 변경 없음, null은 연결 해제, 양의 정수는 연결입니다. */
export function optionalId(value: unknown, field: string): number | null | undefined {
  if (value === undefined || value === null) return value;
  const text = typeof value === "number" ? String(value) : value;
  if (
    typeof text === "string" &&
    /^[1-9]\d*$/.test(text) &&
    Number.isSafeInteger(Number(text))
  )
    return Number(text);
  throw new HttpError(400, `'${field}'은 양의 정수 ID 또는 null이어야 합니다.`);
}

/** '#RRGGBB' 색상만 받고 소문자로 맞춥니다. */
export function colorField(value: unknown, field: string, required: true): string;
export function colorField(value: unknown, field: string, required?: boolean): string | undefined;
export function colorField(value: unknown, field: string, required = false) {
  if (missing(value, field, required)) return undefined;
  if (typeof value === "string" && /^#[0-9A-Fa-f]{6}$/.test(value))
    return value.toLowerCase();
  throw new HttpError(400, `'${field}'은 #RRGGBB 형식의 색이어야 합니다.`);
}

/** true/false만 받습니다. 문자열 "true"·숫자 1은 거절합니다. */
export function booleanField(value: unknown, field: string, required: true): boolean;
export function booleanField(value: unknown, field: string, required?: boolean): boolean | undefined;
export function booleanField(value: unknown, field: string, required = false) {
  if (missing(value, field, required)) return undefined;
  if (typeof value === "boolean") return value;
  throw new HttpError(400, `'${field}'은 true 또는 false여야 합니다.`);
}

/**
 * 공유 링크 token(uuid). 형식이 틀리면 DB를 조회하지 않고 404로 응답합니다.
 * 없는 링크와 같은 응답을 주어 링크의 존재 여부를 알 수 없게 합니다.
 */
export function tokenField(value: unknown): string {
  if (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
  )
    return value.toLowerCase();
  throw new HttpError(404, "링크를 찾을 수 없습니다.");
}

/** 문자열 배열(예: 플랫폼 목록). 항목은 앞뒤 공백을 자르고 빈 항목·중복은 뺍니다. */
export function stringListField(
  value: unknown,
  field: string,
  maxItems = 10,
  maxLength = 40,
): string[] | undefined {
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.length > maxItems ||
    value.some((item) => typeof item !== "string" || item.trim().length > maxLength)
  )
    throw new HttpError(
      400,
      `'${field}'는 ${maxLength}자 이하 문자열 ${maxItems}개 이하의 배열이어야 합니다.`,
    );
  return [...new Set((value as string[]).map((item) => item.trim()).filter(Boolean))];
}
