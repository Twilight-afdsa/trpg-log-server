import { Router } from "express";
import { isAuthenticated } from "../middleware/auth.middleware";
import { optionalAuth } from "../middleware/optionalAuth.middleware";
import { rateLimit } from "../middleware/rateLimit.middleware";
import * as controller from "../controllers/events.controller";

// 공개 일정 조회는 비회원도 쓰므로 IP당 읽기 한도(1분 60번)를 겁니다.
const viewLimit = rateLimit("events-view", 60);
const router = Router();

// 공개 조회 주소는 isAuthenticated와 /:id보다 먼저 등록합니다("public"이 :id로 잡히지 않도록).
router.get(
  "/public",
  (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  },
  viewLimit,
  optionalAuth,
  controller.listPublic,
);
router.get(
  "/public/:id",
  (_req, res, next) => {
    res.set("Cache-Control", "no-store");
    next();
  },
  viewLimit,
  optionalAuth,
  controller.getPublic,
);

// 나머지는 본인 일정만 다루므로 로그인이 필요합니다(공개·비공개 모두 조회).
router.use(isAuthenticated);
router.get("/", controller.list);
router.post("/", controller.create);
router.post("/bulk", controller.bulkCreate);
router.post("/recurring", controller.createRecurring);
router.get("/:id", controller.get);
router.patch("/:id/status", controller.changeStatus);
router.patch("/:id", controller.update);
router.delete("/:id", controller.remove);
export default router;
