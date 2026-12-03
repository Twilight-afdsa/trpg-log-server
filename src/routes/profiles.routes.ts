import { Router } from "express";
import { optionalAuth } from "../middleware/optionalAuth.middleware";
import { rateLimit } from "../middleware/rateLimit.middleware";
import * as controller from "../controllers/users.controller";

// 공개 프로필은 비회원도 봅니다(SPEC F6). 로그인했다면 optionalAuth가 req.auth를 채워 본인 여부를 알 수 있습니다.
// 로그인 없이 열리므로 공유 링크 조회와 같은 읽기 한도(IP당 1분 60번)를 겁니다.
// 본인이 볼 때와 남이 볼 때 결과가 달라지므로 응답을 캐시하지 않습니다.
const viewLimit = rateLimit("profiles-view", 60);
const router = Router();
router.get(
  "/:id",
  (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  },
  viewLimit,
  optionalAuth,
  controller.publicProfile,
);
export default router;
