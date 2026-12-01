import { Router } from "express";
import { isAuthenticated } from "../middleware/auth.middleware";
import * as controller from "../controllers/events.controller";
const router = Router();
// 일정은 본인 것만 다루므로 모든 요청에 로그인이 필요합니다.
router.use(isAuthenticated);
router.get("/", controller.list);
router.post("/", controller.create);
router.post("/bulk", controller.bulkCreate);
router.post("/recurring", controller.createRecurring);
router.patch("/:id/status", controller.changeStatus);
router.patch("/:id", controller.update);
router.delete("/:id", controller.remove);
export default router;
