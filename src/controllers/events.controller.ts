import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/events.service";

// req.auth는 isAuthenticated가 검증한 프로필입니다. 주인 ID는 여기서만 꺼냅니다.
export const list = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: await service.listEvents(req.auth!.id, req.query),
  });
});
export const create = asyncHandler(async (req, res) => {
  res.status(201).json({
    success: true,
    data: await service.createEvent(req.auth!.id, req.body),
  });
});
export const update = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: await service.updateEvent(
      req.auth!.id,
      req.params.id,
      req.body,
      req.query.scope,
    ),
  });
});
export const bulkCreate = asyncHandler(async (req, res) => {
  res.status(201).json({
    success: true,
    data: await service.bulkCreateEvents(req.auth!.id, req.body),
  });
});
export const createRecurring = asyncHandler(async (req, res) => {
  res.status(201).json({
    success: true,
    data: await service.createRecurringEvents(req.auth!.id, req.body),
  });
});
export const changeStatus = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: await service.changeEventStatus(req.auth!.id, req.params.id, req.body),
  });
});
export const remove = asyncHandler(async (req, res) => {
  await service.deleteEvent(req.auth!.id, req.params.id);
  res.status(204).send();
});
