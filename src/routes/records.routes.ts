import { Router, type RequestHandler } from "express";
import { isAuthenticated } from "../middleware/auth.middleware";
import { optionalAuth } from "../middleware/optionalAuth.middleware";
import { rateLimit } from "../middleware/rateLimit.middleware";
import * as controller from "../controllers/records.controller";

// 공개 열람·비밀번호 해제는 로그인 없이 열 수 있으므로 IP당 요청 횟수를 제한합니다(공유 링크와 같은 한도).
// 해제(unlock)에는 쓰기 한도를 걸어 비밀번호 무작위 대입을 막습니다.
const viewLimit = rateLimit("records-view", 60);
const unlockLimit = rateLimit("records-unlock", 20);
const noStore: RequestHandler = (_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
};

const router = Router();
// 아래 세 주소는 isAuthenticated보다 먼저 등록해 비회원도 쓸 수 있게 합니다.
router.get("/public", noStore, viewLimit, optionalAuth, controller.listPublic);
router.get("/public/:id", noStore, viewLimit, optionalAuth, controller.getPublic);
router.post("/:id/unlock", noStore, unlockLimit, optionalAuth, controller.unlock);

// 나머지(기록 관리)는 본인 것만 다루므로 로그인이 필요합니다.
router.use(isAuthenticated);
router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:id", controller.get);
router.patch("/:id", controller.update);
router.delete("/:id", controller.remove);
export default router;
