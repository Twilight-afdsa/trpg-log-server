import { Router } from "express";
import { isAuthenticated } from "../middleware/auth.middleware";
import * as controller from "../controllers/users.controller";
const router = Router();
// 다른 사용자의 프로필(id·이름·이미지)을 봅니다. 로그인이 필요합니다.
router.use(isAuthenticated);
router.get("/:id", controller.publicProfile);
export default router;
