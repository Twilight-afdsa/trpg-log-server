import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { test, before, beforeEach, after } from "node:test";

const schema = readFileSync(
  path.join(__dirname, "../supabase/schema.sql"),
  "utf8",
);
const seed = readFileSync(path.join(__dirname, "../supabase/seed.sql"), "utf8");
const adminId = "11111111-1111-4111-8111-111111111111";
const userId = "22222222-2222-4222-8222-222222222222";
const tables = [
  "categories", "events", "poll_dates", "poll_members", "poll_responses",
  "polls", "profiles", "records", "sessions",
];
// 로컬 검사에만 Supabase Auth의 역할·계정 테이블을 준비합니다.
// 실제 Supabase 프로젝트에는 이 구조가 이미 제공됩니다.
const authBootstrap = `create role anon; create role authenticated; create role service_role bypassrls;
  create schema auth; create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb,raw_app_meta_data jsonb);`;
let db: PGlite;
before(async () => {
  db = new PGlite();
  await db.exec(authBootstrap);
  await db.exec(schema);
});
beforeEach(async () => {
  await db.exec(
    `reset role; drop function if exists public.fail_update() cascade;
    truncate auth.users,${tables.map((t) => `public.${t}`).join(",")} restart identity cascade;`,
  );
  await db.exec(seed);
  await db.query(
    `insert into auth.users values ($1,'admin@example.test','{"name":"관리자","user_type":"admin"}','{"provider":"email"}'),($2,'user@example.test','{"name":"일반 사용자"}','{"provider":"email"}')`,
    [adminId, userId],
  );
  await db.query("update public.profiles set user_type=$1 where id=$2", [
    "admin",
    adminId,
  ]);
});
after(async () => {
  await db?.close();
});

async function one<T>(sql: string, params: unknown[] = []) {
  return (await db.query<T>(sql, params)).rows[0];
}
async function count(table: string) {
  return Number(
    (await one<{ n: number }>(`select count(*)::int as n from public.${table}`))
      .n,
  );
}
async function createSession(owner = userId) {
  return (
    await one<{ id: number }>(
      "insert into public.sessions(owner_id,title) values ($1,'캠페인') returning id",
      [owner],
    )
  ).id;
}
async function createPoll(owner = userId) {
  const poll = await one<{ id: number }>(
    "insert into public.polls(owner_id,title) values ($1,'조율') returning id",
    [owner],
  );
  const dates = await db.query<{ id: number }>(
    "insert into public.poll_dates(poll_id,poll_date) values ($1,'2026-12-05'),($1,'2026-12-06') returning id",
    [poll.id],
  );
  const member = await one<{ id: number }>(
    "insert into public.poll_members(poll_id,name) values ($1,'멤버A') returning id",
    [poll.id],
  );
  return { id: poll.id, dateIds: dates.rows.map((r) => r.id), memberId: member.id };
}
async function createEvent(owner = userId, sessionId: number | null = null) {
  return (
    await one<{ id: number }>(
      "insert into public.events(owner_id,session_id,title,event_date,start_time) values ($1,$2,'회차','2026-12-01','20:00') returning id",
      [owner, sessionId],
    )
  ).id;
}

test("빈 DB에 테이블 9개를 만들고 재실행해도 데이터·프로필을 보존한다", async () => {
  const fresh = new PGlite();
  const id = "55555555-5555-4555-8555-555555555555";
  try {
    await fresh.exec(authBootstrap);
    await fresh.query(
      `insert into auth.users values ($1,'before-schema@example.test','{"name":"등록 사용자","user_type":"admin"}','{"provider":"email"}')`,
      [id],
    );
    await fresh.exec(schema);
    const result = await fresh.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema='public' order by table_name",
    );
    assert.deepEqual(result.rows.map((row) => row.table_name), tables);
    const profile = await fresh.query<{ user_type: string; play_role: string }>(
      "select user_type,play_role from public.profiles where id=$1",
      [id],
    );
    assert.equal(profile.rows[0].user_type, "user");
    assert.equal(profile.rows[0].play_role, "both");
    await fresh.exec(seed);
    await fresh.query(
      "insert into public.categories(owner_id,name,color) values ($1,'정기','#ff8800')",
      [id],
    );
    await fresh.exec(schema);
    await fresh.exec(seed);
    assert.equal(
      (await fresh.query("select * from public.categories")).rows.length,
      1,
    );
  } finally {
    await fresh.close();
  }
});

test("seed.sql은 관리자가 없으면 아무 데이터도 넣지 않는다", async () => {
  // beforeEach는 프로필이 하나도 없을 때 seed를 실행합니다.
  for (const table of tables.filter((t) => t !== "profiles"))
    assert.equal(await count(table), 0);
  // 프로필은 있지만 관리자가 없거나(일반 사용자만), 관리자가 비활성이어도 넣지 않습니다.
  await db.query("update public.profiles set user_type='user' where id=$1", [adminId]);
  await db.exec(seed);
  await db.query("update public.profiles set user_type='admin',is_active=false where id=$1", [adminId]);
  await db.exec(seed);
  assert.equal(await count("categories"), 0);
  assert.equal(await count("sessions"), 0);
});

test("seed.sql은 관리자가 있고 테이블이 비어 있으면 샘플을 한 번만 넣는다", async () => {
  await db.exec(seed);
  await db.exec(seed);
  const categories = await db.query<{ owner_id: string }>("select owner_id from public.categories");
  const sessions = await db.query<{ owner_id: string; category_owner: string }>(
    `select s.owner_id, c.owner_id as category_owner
     from public.sessions s join public.categories c on c.id = s.category_id`,
  );
  assert.equal(categories.rows.length, 2);
  assert.equal(sessions.rows.length, 1);
  assert.ok(categories.rows.every((row) => row.owner_id === adminId));
  assert.equal(sessions.rows[0].owner_id, adminId);
  assert.equal(sessions.rows[0].category_owner, adminId);
  assert.equal(await count("events"), 0);
});

test("seed.sql은 categories나 sessions에 데이터가 있으면 아무것도 바꾸지 않는다", async () => {
  await db.query("insert into public.categories(owner_id,name,color) values ($1,'내 카테고리','#123456')", [userId]);
  await db.exec(seed);
  assert.equal(await count("categories"), 1);
  assert.equal(await count("sessions"), 0);
  await db.exec("truncate public.categories restart identity cascade");
  await createSession();
  await db.exec(seed);
  assert.equal(await count("categories"), 0);
  assert.equal(await count("sessions"), 1);
});

test("이메일·이름이 없는 네이버 OIDC 사용자도 UUID 프로필을 만들고 이름을 보완할 수 있다", async () => {
  const id = "44444444-4444-4444-8444-444444444444";
  await db.query(
    `insert into auth.users values ($1,null,'{}','{"provider":"custom:naver"}')`,
    [id],
  );
  const row = await one<{ email: string; name: string; provider: string; user_type: string }>(
    "select * from public.profiles where id=$1",
    [id],
  );
  assert.equal(row.email, "");
  assert.equal(row.name, "사용자");
  assert.equal(row.provider, "custom:naver");
  assert.equal(row.user_type, "user");
  await db.query("update public.profiles set name='네이버 사용자' where id=$1", [id]);
  assert.equal(
    (await one<{ name: string }>("select name from public.profiles where id=$1", [id])).name,
    "네이버 사용자",
  );
});

test("Auth 트리거가 프로필을 생성하며 metadata로 관리자 권한을 얻을 수 없다", async () => {
  const id = "33333333-3333-4333-8333-333333333333";
  await db.query(
    `insert into auth.users values ($1,'injected@example.test','{"name":"관리자","user_type":"admin","userType":"admin"}','{"provider":"email"}')`,
    [id],
  );
  const row = await one<{ user_type: string; name: string }>(
    "select * from public.profiles where id=$1",
    [id],
  );
  assert.equal(row.user_type, "user");
  assert.equal(row.name, "관리자");
});

test("스키마·seed 재실행이 관리자 역할과 일정을 보존한다", async () => {
  const eventId = await createEvent();
  await db.exec(schema);
  await db.exec(seed);
  assert.equal(
    (await one<{ user_type: string }>("select user_type from public.profiles where id=$1", [adminId])).user_type,
    "admin",
  );
  assert.equal(
    (await one<{ id: number }>("select id from public.events where id=$1", [eventId])).id,
    eventId,
  );
});

test("브라우저 역할은 9개 테이블·RPC에 접근할 수 없고 서버 역할은 사용할 수 있다", async () => {
  const rpcs = [
    ["select public.set_foodmap_user_type($1,'admin')", [userId]],
    ["select public.deactivate_foodmap_account($1)", [userId]],
    ["select public.bulk_create_events($1,'t',null,null,'[]'::jsonb)", [userId]],
    ["select public.create_recurring_events($1,'t',null,null,'2026-12-01','20:00',null,1,1)", [userId]],
    ["select public.confirm_poll(1,$1,'[]'::jsonb)", [userId]],
    ["select public.create_poll($1,'t',null,array['2026-12-05']::date[],array['A'])", [userId]],
  ] as const;
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    for (const table of tables)
      await assert.rejects(db.query(`select * from public.${table}`), { code: "42501" });
    for (const [sql, params] of rpcs)
      await assert.rejects(db.query(sql, [...params]), { code: "42501" });
    await db.exec("reset role");
  }
  await db.exec("set role service_role");
  await db.query(
    "insert into public.categories(owner_id,name,color) values ($1,'서버','#123456')",
    [userId],
  );
  await db.query(
    "select * from public.create_recurring_events($1,'서버 일정',null,null,'2026-12-01','20:00',null,1,2)",
    [userId],
  );
  assert.equal(await count("events"), 2);
});

test("마지막 관리자의 권한 해제·비활성화를 차단하고 다른 관리자가 있으면 변경한다", async () => {
  await assert.rejects(
    db.query("select public.set_foodmap_user_type($1,$2)", [adminId, "user"]),
    /LAST_ADMIN/,
  );
  await assert.rejects(
    db.query("select public.deactivate_foodmap_account($1)", [adminId]),
    /LAST_ADMIN/,
  );
  await db.query("select public.set_foodmap_user_type($1,$2)", [userId, "admin"]);
  await db.query("select public.set_foodmap_user_type($1,$2)", [adminId, "user"]);
  await db.query("select public.deactivate_foodmap_account($1)", [adminId]);
  await assert.rejects(
    db.query("select public.set_foodmap_user_type($1,$2)", [adminId, "admin"]),
    /INACTIVE_USER/,
  );
});

test("일괄 등록은 같은 series_id로 만들고 하나라도 실패하면 전체를 롤백한다", async () => {
  const sessionId = await createSession();
  const items = [
    { event_date: "2026-12-03", start_time: "20:00", end_time: "23:00" },
    { event_date: "2026-12-01", start_time: "21:00", end_time: "02:00" },
  ];
  const { rows } = await db.query<{ series_id: string; event_date: Date; session_id: number }>(
    "select * from public.bulk_create_events($1,'일괄',$2,null,$3::jsonb)",
    [userId, sessionId, JSON.stringify(items)],
  );
  assert.equal(rows.length, 2);
  assert.equal(new Set(rows.map((r) => r.series_id)).size, 1);
  assert.equal(rows[0].session_id, sessionId);
  await assert.rejects(
    db.query("select * from public.bulk_create_events($1,'일괄',null,null,$2::jsonb)", [
      userId,
      JSON.stringify([...items, { event_date: "2026-12-09", start_time: null }]),
    ]),
    { code: "23502" },
  );
  await assert.rejects(
    db.query("select * from public.bulk_create_events($1,'일괄',null,null,'[]'::jsonb)", [userId]),
    /INVALID_ITEMS/,
  );
  const tooMany = Array.from({ length: 61 }, () => items[0]);
  await assert.rejects(
    db.query("select * from public.bulk_create_events($1,'일괄',null,null,$2::jsonb)", [
      userId,
      JSON.stringify(tooMany),
    ]),
    /INVALID_ITEMS/,
  );
  assert.equal(await count("events"), 2);
});

test("일정 RPC는 다른 사람의 세션·카테고리와 비활성 계정을 거절한다", async () => {
  const otherSession = await createSession(adminId);
  const otherCategory = (
    await one<{ id: number }>(
      "insert into public.categories(owner_id,name,color) values ($1,'남의 것','#000000') returning id",
      [adminId],
    )
  ).id;
  const items = JSON.stringify([{ event_date: "2026-12-01", start_time: "20:00" }]);
  await assert.rejects(
    db.query("select * from public.bulk_create_events($1,'t',$2,null,$3::jsonb)", [userId, otherSession, items]),
    /SESSION_NOT_FOUND/,
  );
  await assert.rejects(
    db.query("select * from public.create_recurring_events($1,'t',null,$2,'2026-12-01','20:00',null,1,3)", [userId, otherCategory]),
    /CATEGORY_NOT_FOUND/,
  );
  await db.query("update public.profiles set is_active=false where id=$1", [userId]);
  await assert.rejects(
    db.query("select * from public.bulk_create_events($1,'t',null,null,$2::jsonb)", [userId, items]),
    /OWNER_NOT_ACTIVE/,
  );
  assert.equal(await count("events"), 0);
});

test("반복 등록은 매주·격주 N회만 만들고 범위를 벗어나면 거절한다", async () => {
  const weekly = await db.query<{ d: string }>(
    "select event_date::text as d from public.create_recurring_events($1,'매주',null,null,'2026-12-01','20:00','23:00',1,4)",
    [userId],
  );
  assert.deepEqual(weekly.rows.map((r) => r.d), ["2026-12-01", "2026-12-08", "2026-12-15", "2026-12-22"]);
  const biweekly = await db.query<{ d: string }>(
    "select event_date::text as d from public.create_recurring_events($1,'격주',null,null,'2026-12-01','20:00',null,2,3)",
    [userId],
  );
  assert.deepEqual(biweekly.rows.map((r) => r.d), ["2026-12-01", "2026-12-15", "2026-12-29"]);
  for (const [weeks, times] of [[3, 2], [1, 0], [1, 53]])
    await assert.rejects(
      db.query("select * from public.create_recurring_events($1,'x',null,null,'2026-12-01','20:00',null,$2,$3)", [userId, weeks, times]),
      /INVALID_ITEMS/,
    );
  assert.equal(await count("events"), 7);
});

test("조율 확정은 주최자만 하고, 일정을 만든 뒤 재호출하면 같은 일정을 반환한다", async () => {
  const sessionId = await createSession();
  const poll = await createPoll();
  await db.query("update public.polls set session_id=$1 where id=$2", [sessionId, poll.id]);
  const items = JSON.stringify(poll.dateIds.map((id) => ({ poll_date_id: id, start_time: "20:00" })));
  await assert.rejects(
    db.query("select * from public.confirm_poll($1,$2,$3::jsonb)", [poll.id, adminId, items]),
    /NOT_OWNER/,
  );
  const first = await db.query<{ id: number; poll_id: number; session_id: number }>(
    "select * from public.confirm_poll($1,$2,$3::jsonb)",
    [poll.id, userId, items],
  );
  assert.equal(first.rows.length, 2);
  assert.ok(first.rows.every((r) => r.poll_id === poll.id && r.session_id === sessionId));
  assert.equal(
    (await one<{ status: string }>("select status from public.polls where id=$1", [poll.id])).status,
    "confirmed",
  );
  const second = await db.query<{ id: number }>(
    "select * from public.confirm_poll($1,$2,$3::jsonb)",
    [poll.id, userId, items],
  );
  assert.deepEqual(second.rows.map((r) => r.id), first.rows.map((r) => r.id));
  assert.equal(await count("events"), 2);
  await assert.rejects(
    db.query("select * from public.confirm_poll(999,$1,$2::jsonb)", [userId, items]),
    /POLL_NOT_FOUND/,
  );
});

test("다른 조율의 날짜나 닫힌 조율은 확정할 수 없고 실패하면 일정도 롤백된다", async () => {
  const poll = await createPoll();
  const other = await createPoll();
  await assert.rejects(
    db.query("select * from public.confirm_poll($1,$2,$3::jsonb)", [
      poll.id,
      userId,
      JSON.stringify([{ poll_date_id: other.dateIds[0], start_time: "20:00" }]),
    ]),
    /INVALID_ITEMS/,
  );
  await db.exec(`create function public.fail_update() returns trigger language plpgsql as $$ begin raise exception 'forced failure'; end $$;
    create trigger fail_update before update on public.polls for each row execute function public.fail_update();`);
  await assert.rejects(
    db.query("select * from public.confirm_poll($1,$2,$3::jsonb)", [
      poll.id,
      userId,
      JSON.stringify([{ poll_date_id: poll.dateIds[0], start_time: "20:00" }]),
    ]),
    /forced failure/,
  );
  assert.equal(await count("events"), 0);
  await db.exec("drop function public.fail_update() cascade");
  await db.query("update public.polls set status='closed' where id=$1", [poll.id]);
  await assert.rejects(
    db.query("select * from public.confirm_poll($1,$2,$3::jsonb)", [
      poll.id,
      userId,
      JSON.stringify([{ poll_date_id: poll.dateIds[0], start_time: "20:00" }]),
    ]),
    /POLL_NOT_OPEN/,
  );
});

test("조율 응답은 같은 조율의 멤버·날짜에만, 날짜마다 한 번만 저장된다", async () => {
  const poll = await createPoll();
  const other = await createPoll();
  await db.query(
    "insert into public.poll_responses(poll_id,member_id,poll_date_id,answer) values ($1,$2,$3,'yes')",
    [poll.id, poll.memberId, poll.dateIds[0]],
  );
  await assert.rejects(
    db.query(
      "insert into public.poll_responses(poll_id,member_id,poll_date_id,answer) values ($1,$2,$3,'no')",
      [poll.id, poll.memberId, poll.dateIds[0]],
    ),
    { code: "23505" },
  );
  await assert.rejects(
    db.query(
      "insert into public.poll_responses(poll_id,member_id,poll_date_id,answer) values ($1,$2,$3,'yes')",
      [poll.id, other.memberId, poll.dateIds[1]],
    ),
    { code: "23503" },
  );
  await assert.rejects(
    db.query(
      "insert into public.poll_responses(poll_id,member_id,poll_date_id,answer) values ($1,$2,$3,'yes')",
      [poll.id, poll.memberId, other.dateIds[0]],
    ),
    { code: "23503" },
  );
  await assert.rejects(
    db.query(
      "insert into public.poll_responses(poll_id,member_id,poll_date_id,answer) values ($1,$2,$3,'sure')",
      [poll.id, poll.memberId, poll.dateIds[1]],
    ),
    { code: "23514" },
  );
  await assert.rejects(
    db.query("insert into public.poll_members(poll_id,name) values ($1,'멤버A')", [poll.id]),
    { code: "23505" },
  );
});

test("CHECK·UNIQUE 제약이 잘못된 값을 거절하고 자정을 넘기는 일정은 허용한다", async () => {
  await db.query(
    "insert into public.categories(owner_id,name,color) values ($1,'정기','#ABCDEF')",
    [userId],
  );
  await assert.rejects(
    db.query("insert into public.categories(owner_id,name,color) values ($1,'정기','#000000')", [userId]),
    { code: "23505" },
  );
  await assert.rejects(
    db.query("insert into public.categories(owner_id,name,color) values ($1,'색','red')", [userId]),
    { code: "23514" },
  );
  await db.query(
    "insert into public.events(owner_id,title,event_date,start_time,end_time) values ($1,'밤샘','2026-12-01','21:00','02:00')",
    [userId],
  );
  await assert.rejects(
    db.query(
      "insert into public.events(owner_id,title,event_date,start_time,end_time) values ($1,'같은 시각','2026-12-01','21:00','21:00')",
      [userId],
    ),
    { code: "23514" },
  );
  await assert.rejects(
    db.query(
      "insert into public.events(owner_id,title,event_date,start_time,status) values ($1,'상태','2026-12-01','21:00','cancelled')",
      [userId],
    ),
    { code: "23514" },
  );
  await assert.rejects(
    db.query("insert into public.events(owner_id,title,event_date,start_time) values ($1,' ','2026-12-01','21:00')", [userId]),
    { code: "23514" },
  );
  const sessionId = await createSession();
  await assert.rejects(
    db.query("update public.sessions set status='ended' where id=$1", [sessionId]),
    { code: "23514" },
  );
  await db.query("update public.sessions set status='ended',ended_at=now() where id=$1", [sessionId]);
  await assert.rejects(
    db.query("insert into public.records(owner_id,body) values ($1,'대상 없음')", [userId]),
    { code: "23514" },
  );
  await assert.rejects(
    db.query(
      "insert into public.records(owner_id,session_id,body,visibility) values ($1,$2,'보호','protected')",
      [userId, sessionId],
    ),
    { code: "23514" },
  );
  await db.query(
    "insert into public.records(owner_id,session_id,body,visibility,password_hash) values ($1,$2,'보호','protected','hash')",
    [userId, sessionId],
  );
  await assert.rejects(
    db.query("update public.profiles set play_role='dm' where id=$1", [userId]),
    { code: "23514" },
  );
});

test("세션을 삭제하면 일정은 남고 기록은 함께 삭제된다", async () => {
  const sessionId = await createSession();
  const eventId = await createEvent(userId, sessionId);
  await db.query("insert into public.polls(owner_id,session_id,title) values ($1,$2,'조율')", [userId, sessionId]);
  await db.query(
    "insert into public.records(owner_id,session_id,event_id,body) values ($1,$2,$3,'기록')",
    [userId, sessionId, eventId],
  );
  await db.query("delete from public.sessions where id=$1", [sessionId]);
  assert.equal(
    (await one<{ session_id: number | null }>("select session_id from public.events where id=$1", [eventId])).session_id,
    null,
  );
  assert.equal(
    (await one<{ session_id: number | null }>("select session_id from public.polls")).session_id,
    null,
  );
  assert.equal(await count("records"), 0);
});

test("일정에만 달린 기록이 있으면 일정 삭제를 막고, 세션 기록이면 연결만 끊는다", async () => {
  const lonely = await createEvent();
  await db.query("insert into public.records(owner_id,event_id,body) values ($1,$2,'일정 기록')", [userId, lonely]);
  await assert.rejects(
    db.query("delete from public.events where id=$1", [lonely]),
    /EVENT_HAS_RECORDS/,
  );
  const sessionId = await createSession();
  const linked = await createEvent(userId, sessionId);
  await db.query(
    "insert into public.records(owner_id,session_id,event_id,body) values ($1,$2,$3,'세션 기록')",
    [userId, sessionId, linked],
  );
  await db.query("delete from public.events where id=$1", [linked]);
  assert.equal(
    (await one<{ event_id: number | null }>("select event_id from public.records where session_id=$1", [sessionId])).event_id,
    null,
  );
});

test("계정을 삭제하면 일정에만 달린 기록이 있어도 모든 데이터가 함께 삭제된다", async () => {
  const eventId = await createEvent();
  await db.query("insert into public.records(owner_id,event_id,body) values ($1,$2,'기록')", [userId, eventId]);
  await createSession();
  await createPoll();
  await db.query("delete from auth.users where id=$1", [userId]);
  for (const table of tables.filter((t) => t !== "profiles"))
    assert.equal(await count(table), 0, table);
  assert.equal(await count("profiles"), 1);
});

test("조율 만들기는 조율·날짜·멤버를 함께 만들고 조율 행을 반환한다", async () => {
  const sessionId = await createSession();
  const { rows } = await db.query<{ id: number; owner_id: string; session_id: number; status: string; share_token: string }>(
    "select * from public.create_poll($1,'첫 조율',$2,$3::date[],$4::text[])",
    [userId, sessionId, ["2026-12-12", "2026-12-05"], [" 멤버A ", "멤버B"]],
  );
  assert.equal(rows.length, 1);
  assert.equal(rows[0].owner_id, userId);
  assert.equal(rows[0].session_id, sessionId);
  assert.equal(rows[0].status, "open");
  assert.ok(rows[0].share_token);
  const dates = await db.query<{ d: string }>(
    "select poll_date::text as d from public.poll_dates where poll_id=$1 order by poll_date",
    [rows[0].id],
  );
  assert.deepEqual(dates.rows.map((r) => r.d), ["2026-12-05", "2026-12-12"]);
  const members = await db.query<{ name: string }>(
    "select name from public.poll_members where poll_id=$1 order by id",
    [rows[0].id],
  );
  assert.deepEqual(members.rows.map((r) => r.name), ["멤버A", "멤버B"]);
});

test("조율 만들기는 후보 날짜 93개(최대 약 3개월)까지 받는다", async () => {
  const dates = Array.from({ length: 93 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10));
  const { rows } = await db.query<{ id: number }>(
    "select * from public.create_poll($1,'긴 조율',null,$2::date[],$3::text[])",
    [userId, dates, ["멤버A"]],
  );
  assert.equal(rows.length, 1);
  const saved = await db.query<{ n: number }>("select count(*)::int as n from public.poll_dates where poll_id=$1", [rows[0].id]);
  assert.equal(saved.rows[0].n, 93);
});

test("조율 만들기는 중복·범위 오류와 중간 실패 시 아무것도 남기지 않는다", async () => {
  const bad: [string[], string[]][] = [
    [["2026-12-05"], ["멤버A", " 멤버A"]],
    [["2026-12-05", "2026-12-05"], ["멤버A"]],
    [[], ["멤버A"]],
    [["2026-12-05"], []],
    [["2026-12-05"], [" "]],
    [["2026-12-05"], ["가".repeat(41)]],
    // 날짜 94개(2027-01-01부터 94일, 한도 93개 초과)
    [Array.from({ length: 94 }, (_, i) => new Date(Date.UTC(2027, 0, 1 + i)).toISOString().slice(0, 10)), ["멤버A"]],
    [["2026-12-05"], Array.from({ length: 31 }, (_, i) => `멤버${i}`)],
  ];
  for (const [dates, members] of bad)
    await assert.rejects(
      db.query("select * from public.create_poll($1,'조율',null,$2::date[],$3::text[])", [userId, dates, members]),
      /INVALID_ITEMS/,
    );
  // 검사를 통과한 뒤 멤버 insert에서 실패해도 앞에서 만든 조율·날짜가 롤백되어야 합니다.
  await db.exec(`create function public.fail_update() returns trigger language plpgsql as $$ begin raise exception 'forced failure'; end $$;
    create trigger fail_update before insert on public.poll_members for each row execute function public.fail_update();`);
  await assert.rejects(
    db.query("select * from public.create_poll($1,'조율',null,$2::date[],$3::text[])", [userId, ["2026-12-05"], ["멤버A"]]),
    /forced failure/,
  );
  for (const table of ["polls", "poll_dates", "poll_members"])
    assert.equal(await count(table), 0, table);
});

test("조율 만들기는 다른 사람의 세션과 비활성 계정을 거절한다", async () => {
  const otherSession = await createSession(adminId);
  await assert.rejects(
    db.query("select * from public.create_poll($1,'조율',$2,$3::date[],$4::text[])", [userId, otherSession, ["2026-12-05"], ["멤버A"]]),
    /SESSION_NOT_FOUND/,
  );
  await db.query("update public.profiles set is_active=false where id=$1", [userId]);
  await assert.rejects(
    db.query("select * from public.create_poll($1,'조율',null,$2::date[],$3::text[])", [userId, ["2026-12-05"], ["멤버A"]]),
    /OWNER_NOT_ACTIVE/,
  );
  assert.equal(await count("polls"), 0);
});

test("일정 공개 여부는 기본값이 공개(true)이고, 일괄·반복·조율 확정 RPC로 만든 일정도 공개다", async () => {
  const direct = await one<{ is_public: boolean }>(
    "insert into public.events(owner_id,title,event_date,start_time) values ($1,'직접','2026-12-01','20:00') returning is_public",
    [userId],
  );
  assert.equal(direct.is_public, true);
  const hidden = await one<{ is_public: boolean }>(
    "insert into public.events(owner_id,title,event_date,start_time,is_public) values ($1,'비공개','2026-12-01','20:00',false) returning is_public",
    [userId],
  );
  assert.equal(hidden.is_public, false);
  await assert.rejects(
    db.query(
      "insert into public.events(owner_id,title,event_date,start_time,is_public) values ($1,'널','2026-12-01','20:00',null)",
      [userId],
    ),
    { code: "23502" },
  );
  const bulk = await db.query<{ is_public: boolean }>(
    "select * from public.bulk_create_events($1,'일괄',null,null,$2::jsonb)",
    [userId, JSON.stringify([{ event_date: "2026-12-02", start_time: "20:00", end_time: null }])],
  );
  const recurring = await db.query<{ is_public: boolean }>(
    "select * from public.create_recurring_events($1,'매주',null,null,'2026-12-03','20:00',null,1,2)",
    [userId],
  );
  const poll = await createPoll();
  const confirmed = await db.query<{ is_public: boolean }>(
    "select * from public.confirm_poll($1,$2,$3::jsonb)",
    [poll.id, userId, JSON.stringify(poll.dateIds.map((id) => ({ poll_date_id: id, start_time: "20:00" })))],
  );
  for (const rows of [bulk.rows, recurring.rows, confirmed.rows]) {
    assert.ok(rows.length > 0);
    assert.ok(rows.every((row) => row.is_public === true));
  }
});

test("참여자 memo는 null·공백 제거 후 500자까지 허용하고, memo 열이 없던 기존 DB에도 재실행으로 추가된다", async () => {
  const poll = await createPoll();
  const memoOf = async () =>
    (await one<{ memo: string | null }>("select memo from public.poll_members where id=$1", [poll.memberId])).memo;
  assert.equal(await memoOf(), null);
  await db.query("update public.poll_members set memo=$1 where id=$2", [` ${"가".repeat(500)} `, poll.memberId]);
  assert.equal((await memoOf())?.trim().length, 500);
  await assert.rejects(
    db.query("update public.poll_members set memo=$1 where id=$2", ["가".repeat(501), poll.memberId]),
    { code: "23514" },
  );
  // memo 열을 지운 상태(이전 스키마로 만든 DB)에서 schema.sql을 다시 실행하면 열과 CHECK가 다시 생깁니다.
  await db.exec("alter table public.poll_members drop column memo");
  await db.exec(schema);
  assert.equal(await memoOf(), null);
  await assert.rejects(
    db.query("update public.poll_members set memo=$1 where id=$2", ["가".repeat(501), poll.memberId]),
    { code: "23514" },
  );
});
