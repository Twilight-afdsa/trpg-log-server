import asyncHandler from "../utils/asyncHandler";
import * as service from "../services/shared.service";

export const getPoll = asyncHandler(async (req, res) => {
  res.json({ success: true, data: await service.getSharedPoll(req.params.token) });
});
// req.auth는 optionalAuth가 채운 값입니다(비회원이면 없음).
export const respond = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: await service.respondToPoll(req.params.token, req.body, req.auth),
  });
});
export const claim = asyncHandler(async (req, res) => {
  res.json({
    success: true,
    data: await service.claimMember(req.params.token, req.body, req.auth!),
  });
});
