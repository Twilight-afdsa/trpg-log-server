import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/polls.service";

// req.auth는 isAuthenticated가 검증한 프로필입니다. 주인 ID는 여기서만 꺼냅니다.
export const list = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.listPolls(req.auth!.id) });
});
export const get = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: await service.getPoll(req.auth!.id, req.params.id),
  });
});
export const create = asyncHandler(async (req, res) => {
  res.status(201).json({
    success: true,
    data: await service.createPoll(req.auth!.id, req.body),
  });
});
export const update = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: await service.updatePoll(req.auth!.id, req.params.id, req.body),
  });
});
export const remove = asyncHandler(async (req, res) => {
  await service.deletePoll(req.auth!.id, req.params.id);
  res.status(204).send();
});
export const confirm = asyncHandler(async (req, res) => {
  res.status(201).json({
    success: true,
    data: await service.confirmPoll(req.auth!.id, req.params.id, req.body),
  });
});
