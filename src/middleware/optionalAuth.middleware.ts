import { isAuthenticated } from "./auth.middleware";

/**
 * 로그인하지 않아도 쓸 수 있는 주소(공유 링크)에서 씁니다.
 * Authorization 헤더가 있으면 isAuthenticated와 똑같이 검증해 req.auth를 채우고
 * (잘못된 토큰이면 401), 헤더가 없으면 req.auth 없이 그대로 통과합니다.
 */
export const optionalAuth: typeof isAuthenticated = (req, res, next) => {
  if (!req.get("authorization")) return next();
  return isAuthenticated(req, res, next);
};
