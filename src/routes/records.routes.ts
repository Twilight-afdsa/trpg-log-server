import { Router } from "express";
import { isAuthenticated } from "../middleware/auth.middleware";
import * as controller from "../controllers/records.controller";
const router = Router();
// 기록 관리는 본인 것만 다루므로 모든 요청에 로그인이 필요합니다.
// 공개 열람·보호글 비밀번호 해제 API는 아직 만들지 않았습니다.
router.use(isAuthenticated);
router.get("/", controller.list);
router.post("/", controller.create);
router.get("/:id", controller.get);
router.patch("/:id", controller.update);
router.delete("/:id", controller.remove);
export default router;
