import "dotenv/config";
import type { SupabaseClient } from "@supabase/supabase-js";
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
  // database.types.ts에는 아직 새 테이블 타입이 없으므로 연결 점검에서는 테이블 이름만 사용합니다.
  const db: SupabaseClient = getSupabase();
  for (const table of tables) {
    const { error } = await db.from(table).select("id").limit(1);
    if (error) throwDatabaseError(error);
    console.log(`[Supabase] ${table} 연결 확인 성공`);
  }
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
