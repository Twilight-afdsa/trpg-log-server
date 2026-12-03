import type { RequestHandler } from "express";

// 응답 형식은 오류 미들웨어와 같습니다: { success: false, message, error: { message } }
const notFound: RequestHandler = (_req, res) => {
  const message = "Resource not found";
  res.status(404).json({ success: false, message, error: { message } });
};

export default notFound;
