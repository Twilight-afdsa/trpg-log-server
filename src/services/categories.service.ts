import { getSupabase, throwDatabaseError } from "../config/supabase";
import { categoryResponse } from "../models/category.model";
import type { CategoryInsert } from "../types/database.types";
import HttpError from "../utils/httpError";
import { colorField, numericId, objectBody, textField } from "../utils/input";
import { requireOwned } from "./ownership.service";

// owner_id는 항상 인증 사용자(ownerId)에서 가져옵니다. 요청 본문의 ownerId·owner_id는 읽지 않습니다.
export async function listCategories(ownerId: string) {
  const { data, error } = await getSupabase()
    .from("categories")
    .select("*")
    .eq("owner_id", ownerId)
    .order("created_at", { ascending: true });
  if (error) throwDatabaseError(error);
  return (data ?? []).map(categoryResponse);
}

export async function createCategory(ownerId: string, body: unknown) {
  const input = objectBody(body);
  const row: CategoryInsert = {
    owner_id: ownerId,
    name: textField(input.name, "name", true, 40),
    color: colorField(input.color, "color", true),
  };
  const { data, error } = await getSupabase()
    .from("categories")
    .insert(row)
    .select("*")
    .single();
  if (error) throwDatabaseError(error);
  return categoryResponse(data!);
}

export async function updateCategory(ownerId: string, id: string, body: unknown) {
  const input = objectBody(body);
  const update: Partial<CategoryInsert> = {};
  if (input.name !== undefined) update.name = textField(input.name, "name", true, 40);
  if (input.color !== undefined) update.color = colorField(input.color, "color", true);
  if (!Object.keys(update).length)
    throw new HttpError(400, "수정할 이름 또는 색을 입력하세요.");
  const categoryId = numericId(id);
  await requireOwned("categories", categoryId, ownerId);
  const { data, error } = await getSupabase()
    .from("categories")
    .update(update)
    .eq("id", categoryId)
    .eq("owner_id", ownerId)
    .select("*")
    .single();
  if (error) throwDatabaseError(error);
  return categoryResponse(data!);
}

// 삭제하면 이 카테고리를 쓰던 일정·세션은 카테고리 없음(null)이 됩니다(DB의 on delete set null).
export async function deleteCategory(ownerId: string, id: string) {
  const categoryId = numericId(id);
  await requireOwned("categories", categoryId, ownerId);
  const { error } = await getSupabase()
    .from("categories")
    .delete()
    .eq("id", categoryId)
    .eq("owner_id", ownerId);
  if (error) throwDatabaseError(error);
}
