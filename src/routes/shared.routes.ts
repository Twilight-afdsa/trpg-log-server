import { Router } from "express";
import { isAuthenticated } from "../middleware/auth.middleware";
import { optionalAuth } from "../middleware/optionalAuth.middleware";
import { rateLimit } from "../middleware/rateLimit.middleware";
import * as controller from "../controllers/shared.controller";

// 공유 링크 주소입니다. 로그인 없이 열 수 있으므로 IP당 요청 횟수를 제한합니다.
// 횟수 제한을 인증보다 먼저 두어, 제한을 넘은 요청은 인증 서버에도 보내지 않습니다.
const viewLimit = rateLimit("shared-view", 60);
const writeLimit = rateLimit("shared-write", 20);

const router = Router();
router.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
router.get("/polls/:token", viewLimit, controller.getPoll);
router.put("/polls/:token/responses", writeLimit, optionalAuth, controller.respond);
router.post("/polls/:token/claim", writeLimit, isAuthenticated, controller.claim);
export default router;
