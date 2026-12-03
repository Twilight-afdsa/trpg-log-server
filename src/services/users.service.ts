import { getSupabase, throwDatabaseError } from "../config/supabase";
import { profileResponse } from "../types/auth.types";
import HttpError from "../utils/httpError";
import { booleanField, objectBody, textField, uuid } from "../utils/input";

export async function getAllUsers() {
  const { data, error } = await getSupabase()
    .from("profiles")
    .select("*")
    .eq("is_active", true)
    .order("created_at", { ascending: false });
  if (error) throwDatabaseError(error);
  return (data ?? []).map(profileResponse);
}
export async function updateProfile(id: string, body: unknown) {
  const input = objectBody(body);
  const update: { name?: string; avatar?: string } = {};
  if (input.name !== undefined)
    update.name = textField(input.name, "name", true, 80);
  if (input.avatar !== undefined)
    update.avatar = textField(input.avatar, "avatar");
  if (!Object.keys(update).length)
    throw new HttpError(400, "수정할 이름 또는 아바타를 입력하세요.");
  const { data, error } = await getSupabase()
    .from("profiles")
    .update(update)
    .eq("id", id)
    .select("*")
    .single();
  if (error) throwDatabaseError(error);
  return profileResponse(data!);
}
export async function changeUserType(id: string, value: unknown) {
  const { userType } = objectBody(value);
  if (userType !== "user" && userType !== "admin")
    throw new HttpError(400, "userType은 user 또는 admin이어야 합니다.");
  const { data, error } = await getSupabase().rpc("set_foodmap_user_type", {
    p_user_id: uuid(id),
    p_user_type: userType,
  });
  if (error) throwDatabaseError(error);
  return profileResponse(data![0]);
}
export async function deactivateAccount(id: string) {
  const { error } = await getSupabase().rpc("deactivate_foodmap_account", {
    p_user_id: id,
  });
  if (error) throwDatabaseError(error);
}

// 공개 프로필(SPEC F6·F20). 비회원도 조회합니다.
// 공개 계정(is_public=true, 활성)만 돌려주고, 비공개·비활성·없는 계정은 404입니다. 단 본인은 비공개여도 봅니다.
// email·user_type·is_active·provider 같은 비공개 열은 아예 읽지 않습니다.
const publicProfileColumns = "id,name,avatar,main_rule,play_role,platforms,bio";
export async function getPublicProfile(id: string, viewerId?: string) {
  const userId = uuid(id);
  let request = getSupabase().from("profiles").select(publicProfileColumns).eq("id", userId);
  // 본인이 아니면 공개·활성 계정만 찾습니다. (본인은 isAuthenticated를 통과했으므로 활성 계정입니다)
  if (viewerId !== userId) request = request.eq("is_public", true).eq("is_active", true);
  const { data, error } = await request.maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "사용자를 찾을 수 없습니다.");
  return {
    id: data.id,
    name: data.name,
    avatar: data.avatar,
    mainRule: data.main_rule,
    playRole: data.play_role,
    platforms: data.platforms,
    bio: data.bio,
  };
}

/**
 * 관리자가 계정을 활성화·비활성화합니다.
 * 비활성화는 deactivate_foodmap_account RPC가 마지막 활성 관리자인지 잠금 후 검사합니다(LAST_ADMIN → 409).
 */
export async function setUserActive(id: string, body: unknown) {
  const userId = uuid(id);
  const isActive = booleanField(objectBody(body).isActive, "isActive", true);
  const db = getSupabase();
  if (!isActive) {
    const { error } = await db.rpc("deactivate_foodmap_account", { p_user_id: userId });
    if (error) throwDatabaseError(error);
  }
  const request = isActive
    ? db.from("profiles").update({ is_active: true }).eq("id", userId).select("*")
    : db.from("profiles").select("*").eq("id", userId);
  const { data, error } = await request.maybeSingle();
  if (error) throwDatabaseError(error);
  if (!data) throw new HttpError(404, "사용자를 찾을 수 없습니다.");
  return profileResponse(data);
}
