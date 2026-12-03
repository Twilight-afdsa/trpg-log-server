import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/records.service";

// req.auth는 isAuthenticated가 검증한 프로필입니다. 주인 ID는 여기서만 꺼냅니다.
export const list = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: await service.listRecords(req.auth!.id, req.query),
  });
});
export const get = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: await service.getRecord(req.auth!.id, req.params.id),
  });
});
export const create = asyncHandler(async (req, res) => {
  res.status(201).json({
    success: true,
    data: await service.createRecord(req.auth!.id, req.body),
  });
});
export const update = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: await service.updateRecord(req.auth!.id, req.params.id, req.body),
  });
});
export const remove = asyncHandler(async (req, res) => {
  await service.deleteRecord(req.auth!.id, req.params.id);
  res.status(204).send();
});
