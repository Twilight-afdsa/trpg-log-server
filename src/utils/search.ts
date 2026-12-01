/**
 * 검색어를 PostgREST의 or 필터에 안전하게 넣습니다.
 * LIKE 와일드카드(%, _, \)는 글자 그대로 찾도록 이스케이프하고, 값 전체를 큰따옴표로 감싸
 * 쉼표·괄호가 필터 문법으로 해석되지 않게 합니다. PostgREST가 와일드카드로 바꾸는 *는 제거합니다.
 */
export function searchFilter(columns: string[], q: string) {
  const like = `%${q.replace(/\*/g, "").replace(/[\\%_]/g, "\\$&")}%`;
  const quoted = `"${like.replace(/["\\]/g, "\\$&")}"`;
  return columns.map((column) => `${column}.ilike.${quoted}`).join(",");
}
