import "dotenv/config";
import { getSupabase, throwDatabaseError } from "../src/config/supabase";

// schema.sql이 만드는 테이블 9개입니다.
const tables = [
  "profiles",
  "categories",
  "sessions",
  "polls",
  "poll_dates",
  "poll_members",
  "poll_responses",
  "events",
  "records",
] as const;

async function main() {
  for (const table of tables) {
    const { error } = await getSupabase().from(table).select("id").limit(1);
    if (error) throwDatabaseError(error);
    console.log(`[Supabase] ${table} 연결 확인 성공`);
  }
  // 나중에 추가한 열이 실제 DB에도 있는지 확인합니다(schema.sql의 alter table ... add column).
  const { error } = await getSupabase().from("events").select("id,is_public").limit(1);
  if (error)
    throw new Error(
      `[Supabase] events.is_public 열 확인 실패: ${error.message}\n` +
        "schema.sql의 'alter table public.events add column if not exists is_public ...'을 SQL Editor에서 실행하세요.",
    );
  console.log("[Supabase] events.is_public 열 확인 성공");
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
