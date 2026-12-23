import { describe, expect, it } from "vitest";
import { StorableTextPipe } from "./storable-text.pipe";

const pipe = new StorableTextPipe();
const body = (value: unknown) => pipe.transform(value, { type: "body" });

describe("StorableTextPipe", () => {
  it("본문 안 글을 어디에 있든 고친다", () => {
    expect(
      body({
        name: "가\ud83d",
        tags: ["나\u0000", 1, null],
        items: [{ memo: "\u0000다" }],
        on: true,
      }),
    ).toEqual({ name: "가", tags: ["나", 1, null], items: [{ memo: "다" }], on: true });
  });

  it("주소·쿼리의 글도", () => {
    expect(pipe.transform("\u0000", { type: "param" })).toBe("");
    expect(pipe.transform({ search: "케이크\u0000" }, { type: "query" })).toEqual({
      search: "케이크",
    });
  });

  it("서버가 만든 값(올린 파일·로그인한 사람)은 손대지 않는다", () => {
    const file = { originalname: "a\u0000.jpg", buffer: Buffer.from("a") };
    expect(pipe.transform(file, { type: "custom" })).toBe(file);
    expect(file.originalname).toBe("a\u0000.jpg");
  });

  it("없는 값·아주 깊은 본문에도 멈추지 않는다", () => {
    expect(body(undefined)).toBeUndefined();
    expect(body(null)).toBeNull();
    let deep: unknown = "끝\u0000";
    for (let i = 0; i < 20_000; i += 1) deep = [deep];
    expect(() => body(deep)).not.toThrow();
  });
});
