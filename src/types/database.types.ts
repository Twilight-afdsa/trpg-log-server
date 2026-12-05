// supabase/schema.sql과 같은 구조입니다. schema.sql을 바꾸면 이 파일도 함께 맞춥니다.
// date는 'YYYY-MM-DD', time은 'HH:MM:SS', timestamptz는 ISO 문자열로 주고받습니다.
export type ProfileRow = {
  id: string;
  email: string;
  name: string;
  avatar: string;
  provider: string;
  user_type: "user" | "admin";
  is_active: boolean;
  main_rule: string;
  play_role: "gm" | "pl" | "both";
  platforms: string[];
  bio: string;
  is_public: boolean;
  created_at: string;
  updated_at: string;
};
export type CategoryRow = {
  id: number;
  owner_id: string;
  name: string;
  color: string;
  created_at: string;
};
export type SessionRow = {
  id: number;
  owner_id: string;
  title: string;
  rule_name: string;
  scenario_title: string;
  category_id: number | null;
  status: "active" | "ended";
  ended_at: string | null;
  share_token: string;
  created_at: string;
  updated_at: string;
};
export type PollRow = {
  id: number;
  owner_id: string;
  session_id: number | null;
  title: string;
  status: "open" | "confirmed" | "closed";
  share_token: string;
  created_at: string;
  updated_at: string;
};
export type PollDateRow = {
  id: number;
  poll_id: number;
  poll_date: string;
};
export type PollMemberRow = {
  id: number;
  poll_id: number;
  name: string;
  user_id: string | null;
  memo: string | null;
  created_at: string;
};
export type PollResponseRow = {
  id: number;
  poll_id: number;
  member_id: number;
  poll_date_id: number;
  answer: "yes" | "no" | "maybe";
  created_at: string;
  updated_at: string;
};
export type EventRow = {
  id: number;
  owner_id: string;
  session_id: number | null;
  category_id: number | null;
  poll_id: number | null;
  title: string;
  event_date: string;
  start_time: string;
  end_time: string | null;
  status: "planned" | "in_progress" | "done";
  series_id: string | null;
  is_public: boolean;
  created_at: string;
  updated_at: string;
};
export type RecordRow = {
  id: number;
  owner_id: string;
  session_id: number | null;
  event_id: number | null;
  body: string;
  visibility: "public" | "protected" | "private";
  password_hash: string | null;
  created_at: string;
  updated_at: string;
};

// DB가 기본값을 채우는 열(id, created_at 등)은 insert에서 생략할 수 있습니다.
type Generated = "id" | "created_at" | "updated_at";
type InsertOf<Row, Required extends keyof Row> = Pick<Row, Required> &
  Partial<Omit<Row, Required | Generated>>;

export type CategoryInsert = InsertOf<CategoryRow, "owner_id" | "name" | "color">;
export type SessionInsert = InsertOf<SessionRow, "owner_id" | "title">;
export type PollInsert = InsertOf<PollRow, "owner_id" | "title">;
export type PollDateInsert = InsertOf<PollDateRow, "poll_id" | "poll_date">;
export type PollMemberInsert = InsertOf<PollMemberRow, "poll_id" | "name">;
export type PollResponseInsert = InsertOf<
  PollResponseRow,
  "poll_id" | "member_id" | "poll_date_id" | "answer"
>;
export type EventInsert = InsertOf<
  EventRow,
  "owner_id" | "title" | "event_date" | "start_time"
>;
export type RecordInsert = InsertOf<RecordRow, "owner_id" | "body">;

type Table<Row, Insert, Update = Partial<Insert>> = {
  Row: Row;
  Insert: Insert;
  Update: Update;
  Relationships: [];
};
export interface Database {
  public: {
    Tables: {
      profiles: Table<ProfileRow, ProfileRow>;
      categories: Table<CategoryRow, CategoryInsert>;
      sessions: Table<SessionRow, SessionInsert>;
      polls: Table<PollRow, PollInsert>;
      poll_dates: Table<PollDateRow, PollDateInsert>;
      poll_members: Table<PollMemberRow, PollMemberInsert>;
      poll_responses: Table<PollResponseRow, PollResponseInsert>;
      events: Table<EventRow, EventInsert>;
      records: Table<RecordRow, RecordInsert>;
    };
    Views: Record<never, never>;
    Functions: {
      set_foodmap_user_type: {
        Args: { p_user_id: string; p_user_type: string };
        Returns: ProfileRow[];
      };
      deactivate_foodmap_account: {
        Args: { p_user_id: string };
        Returns: undefined;
      };
      bulk_create_events: {
        Args: {
          p_owner_id: string;
          p_title: string;
          p_session_id: number | null;
          p_category_id: number | null;
          p_items: { event_date: string; start_time: string; end_time: string | null }[];
        };
        Returns: EventRow[];
      };
      create_recurring_events: {
        Args: {
          p_owner_id: string;
          p_title: string;
          p_session_id: number | null;
          p_category_id: number | null;
          p_start_date: string;
          p_start_time: string;
          p_end_time: string | null;
          p_interval_weeks: number;
          p_count: number;
        };
        Returns: EventRow[];
      };
      confirm_poll: {
        Args: {
          p_poll_id: number;
          p_owner_id: string;
          p_items: { poll_date_id: number; start_time: string; end_time: string | null }[];
        };
        Returns: EventRow[];
      };
      create_poll: {
        Args: {
          p_owner_id: string;
          p_title: string;
          p_session_id: number | null;
          p_dates: string[];
          p_members: string[];
        };
        Returns: PollRow[];
      };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
}
