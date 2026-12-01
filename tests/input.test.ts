import {
  booleanField,
  colorField,
  dateField,
  enumField,
  optionalId,
  timeField,
  tokenField,
} from "../src/utils/input";

const bad = (fn: () => unknown, statusCode = 400) =>
  expect(fn).toThrow(expect.objectContaining({ statusCode }));

test("dateField는 달력에 실제로 있는 YYYY-MM-DD만 받는다", () => {
  expect(dateField("2026-12-01", "date")).toBe("2026-12-01");
  expect(dateField("2028-02-29", "date")).toBe("2028-02-29"); // 윤년
  expect(dateField(undefined, "date")).toBeUndefined();
  for (const value of ["2026-02-29", "2026-13-01", "2026-04-31", "2026-1-5", "20261201", null, 20261201])
    bad(() => dateField(value, "date"));
  bad(() => dateField(undefined, "date", true));
});

test("timeField는 HH:MM만 받고, 선택 항목의 null은 '시각 없음'으로 둔다", () => {
  expect(timeField("00:00", "t")).toBe("00:00");
  expect(timeField("23:59", "t")).toBe("23:59");
  expect(timeField(null, "t")).toBeNull();
  expect(timeField(undefined, "t")).toBeUndefined();
  for (const value of ["24:00", "9:00", "12:60", "12:00:00", 1200])
    bad(() => timeField(value, "t"));
  bad(() => timeField(null, "t", true));
});

test("enumField는 정해진 값만 받는다", () => {
  const statuses = ["planned", "in_progress", "done"] as const;
  expect(enumField("done", "status", statuses)).toBe("done");
  expect(enumField(undefined, "status", statuses)).toBeUndefined();
  bad(() => enumField("cancelled", "status", statuses));
  bad(() => enumField("DONE", "status", statuses));
  bad(() => enumField(undefined, "status", statuses, true));
});

test("optionalId는 생략·연결 해제·양의 정수를 구분한다", () => {
  expect(optionalId(undefined, "sessionId")).toBeUndefined();
  expect(optionalId(null, "sessionId")).toBeNull();
  expect(optionalId(7, "sessionId")).toBe(7);
  expect(optionalId("7", "sessionId")).toBe(7);
  for (const value of [0, -1, 1.5, "abc", "07", "", 2 ** 60, true])
    bad(() => optionalId(value, "sessionId"));
});

test("colorField는 #RRGGBB만 받고 소문자로 맞춘다", () => {
  expect(colorField("#FFAA00", "color")).toBe("#ffaa00");
  for (const value of ["red", "#fff", "#GGGGGG", "ffaa00", 0xffaa00])
    bad(() => colorField(value, "color"));
  bad(() => colorField(undefined, "color", true));
});

test("booleanField는 true/false만 받는다", () => {
  expect(booleanField(true, "isPublic")).toBe(true);
  expect(booleanField(false, "isPublic")).toBe(false);
  expect(booleanField(undefined, "isPublic")).toBeUndefined();
  for (const value of ["true", 1, 0, null]) bad(() => booleanField(value, "isPublic"));
});

test("tokenField는 uuid가 아니면 DB 조회 없이 404로 응답한다", () => {
  expect(tokenField("0E0C8A5B-1C1D-4E7F-9A0B-123456789ABC")).toBe(
    "0e0c8a5b-1c1d-4e7f-9a0b-123456789abc",
  );
  for (const value of ["", "abc", "1", "../polls", undefined, 123])
    bad(() => tokenField(value), 404);
});
