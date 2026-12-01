import type { RequestHandler } from "express";
import HttpError from "../utils/httpError";

/**
 * 메모리 기반 요청 횟수 제한입니다(새 패키지 없음).
 * 같은 IP가 windowMs 안에 max번을 넘게 요청하면 429로 응답합니다.
 * 한계: 서버가 재시작되면 기록이 초기화되고, 서버를 여러 대 띄우면 서버마다 따로 셉니다.
 */
type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();

export function rateLimit(name: string, max: number, windowMs = 60_000): RequestHandler {
  return (req, res, next) => {
    const now = Date.now();
    // 오래된 기록이 쌓이지 않도록 가끔 만료된 항목을 지웁니다.
    if (buckets.size > 10_000)
      for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
    const key = `${name}:${req.ip}`;
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    if (bucket.count > max) {
      res.set("Retry-After", String(Math.ceil((bucket.resetAt - now) / 1000)));
      return next(new HttpError(429, "요청이 너무 많습니다. 잠시 후 다시 시도하세요."));
    }
    next();
  };
}

/** 테스트에서 요청 기록을 비울 때 씁니다. */
export function resetRateLimits() {
  buckets.clear();
}
