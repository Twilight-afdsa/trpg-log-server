import express, { type Express } from "express";
import cors from "cors";
import usersRouter from "./routes/users.routes";
import profilesRouter from "./routes/profiles.routes";
import categoriesRouter from "./routes/categories.routes";
import sessionsRouter from "./routes/sessions.routes";
import eventsRouter from "./routes/events.routes";
import pollsRouter from "./routes/polls.routes";
import recordsRouter from "./routes/records.routes";
import sharedRouter from "./routes/shared.routes";
import createAuthRouter from "./routes/auth.routes";
import notFound from "./middleware/notFound.middleware";
import errorHandler from "./middleware/error.middleware";
import robotsTag from "./middleware/robots.middleware";

export default function createApp(): Express {
  const app = express();
  // Render 같은 배포 환경은 프록시 1단 뒤에서 실행됩니다. 요청 횟수 제한이 실제 접속자 IP(req.ip)로 세도록 합니다.
  app.set("trust proxy", 1);
  const origins = (
    process.env.CLIENT_URL ?? "http://localhost:5173,http://127.0.0.1:5173"
  )
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  // 검색·AI 수집 거부 헤더(CORS 앞: CORS 동작은 그대로이고 사전 요청 응답에도 헤더가 붙음)
  app.use(robotsTag);
  app.use(
    cors({
      origin: origins,
      allowedHeaders: ["Content-Type", "Authorization"],
      credentials: false,
    }),
  );
  app.use(express.json({ limit: "100kb" }));
  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });
  app.use("/api/auth", createAuthRouter());
  app.use("/api/users", usersRouter);
  app.use("/api/profiles", profilesRouter);
  app.use("/api/categories", categoriesRouter);
  app.use("/api/sessions", sessionsRouter);
  app.use("/api/events", eventsRouter);
  app.use("/api/polls", pollsRouter);
  app.use("/api/records", recordsRouter);
  app.use("/api/shared", sharedRouter);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
