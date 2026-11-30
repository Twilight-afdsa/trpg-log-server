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
}
main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
