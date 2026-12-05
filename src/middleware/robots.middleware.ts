import type { RequestHandler } from "express";

// 모든 응답에 검색 엔진·AI 수집 거부 헤더를 붙입니다. 응답 본문·상태 코드는 바꾸지 않습니다.
// CORS보다 먼저 두어, CORS가 바로 끝내는 사전 요청(OPTIONS 204)과 404·오류 응답에도 붙습니다.
export const ROBOTS_HEADER = "noindex, nofollow, noai, noimageai";
const robotsTag: RequestHandler = (_req, res, next) => {
  res.setHeader("X-Robots-Tag", ROBOTS_HEADER);
  next();
};

export default robotsTag;
