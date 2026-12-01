// Supabase 조회 체인(from().select().eq()...)을 흉내 내는 테스트 도우미입니다.
// from()을 부를 때마다 호출 기록(calls)을 남기고, 결과는 results에 넣은 순서대로 돌려줍니다.
export type Result = { data: unknown; error: unknown };
type Call = { table: string; ops: [string, unknown[]][] };

export function createSupabaseMock() {
  const state = { results: [] as Result[], calls: [] as Call[] };
  const next = () => state.results.shift() ?? { data: null, error: null };
  function from(table: string) {
    const call: Call = { table, ops: [] };
    state.calls.push(call);
    const proxy: object = new Proxy(
      {},
      {
        get(_target, prop) {
          // 목록 조회처럼 single() 없이 await하는 경우
          if (prop === "then") {
            const result = next();
            return (resolve: (r: Result) => unknown) => resolve(result);
          }
          if (prop === "single" || prop === "maybeSingle")
            return () => {
              call.ops.push([prop, []]);
              return Promise.resolve(next());
            };
          return (...args: unknown[]) => {
            call.ops.push([String(prop), args]);
            return proxy;
          };
        },
      },
    );
    return proxy;
  }
  // rpc(name, args)도 호출 기록을 남기고 results의 다음 결과를 돌려줍니다. table은 "rpc:이름"입니다.
  function rpc(name: string, args: unknown) {
    state.calls.push({ table: `rpc:${name}`, ops: [["rpc", [args]]] });
    return Promise.resolve(next());
  }
  return {
    state,
    client: { from, rpc },
    reset() {
      state.results = [];
      state.calls = [];
    },
    /** index번째 from() 호출에서 op(예: "eq")에 넘긴 인자 목록 */
    opsOf(index: number, op: string) {
      return state.calls[index].ops.filter(([name]) => name === op).map(([, args]) => args);
    },
    /** index번째 from() 호출에서 부른 메서드 이름 목록 */
    namesOf(index: number) {
      return state.calls[index].ops.map(([name]) => name);
    },
  };
}
export const ok = (data: unknown): Result => ({ data, error: null });
