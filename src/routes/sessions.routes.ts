import { Router } from "express";
import { isAuthenticated } from "../middleware/auth.middleware";
import * as controller from "../controllers/sessions.controller";
const router = Router();
// 세션은 본인 것만 다루므로 모든 요청에 로그인이 필요합니다.
// 공유 링크 조회(/api/shared/sessions/:token)는 별도 라우터에서 다룹니다.
router.use(isAuthenticated);
router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:id", controller.get);
router.patch("/:id", controller.update);
router.delete("/:id", controller.remove);
router.post("/:id/end", controller.end);
export default router;
