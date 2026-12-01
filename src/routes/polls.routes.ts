import { Router } from "express";
import { isAuthenticated } from "../middleware/auth.middleware";
import * as controller from "../controllers/polls.controller";
const router = Router();
// 주최자 본인용 조율 API입니다. 공유 링크 응답(/api/shared/polls/:token)은 별도 라우터에서 다룹니다.
router.use(isAuthenticated);
router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:id", controller.get);
router.patch("/:id", controller.update);
router.delete("/:id", controller.remove);
router.post("/:id/confirm", controller.confirm);
export default router;
