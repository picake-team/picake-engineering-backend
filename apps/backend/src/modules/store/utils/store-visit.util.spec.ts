import { describe, expect, it } from "vitest";

import {
  isCrawlerUserAgent,
  isSamePerson,
  storeVisitSlot,
  storeVisitorKey,
  type PersonIdentity,
} from "@apps/backend/modules/store/utils/store-visit.util";

const DEVICE = "3f1c2b9a-6d4e-4f8a-9b7c-1e2d3c4b5a69";

describe("storeVisitorKey", () => {
  it("같은 기기라도 스토어마다 값이 달라 오간 길을 이을 수 없고, 기기 값은 그대로 남지 않는다", () => {
    const key = storeVisitorKey("store-1", DEVICE);
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(key).toBe(storeVisitorKey("store-1", DEVICE.toUpperCase()));
    expect(key).not.toBe(storeVisitorKey("store-2", DEVICE));
  });
});

describe("storeVisitSlot", () => {
  it("30분마다 칸이 바뀐다", () => {
    const at = (time: string) => storeVisitSlot(new Date(`2027-01-05T${time}+09:00`));
    expect(at("10:29:59")).toBe(at("10:00:00"));
    expect(at("10:30:00")).toBe(at("10:00:00") + 1);
  });
});

describe("isCrawlerUserAgent", () => {
  it.each([
    "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
    "Mozilla/5.0 (compatible; Yeti/1.1; +https://naver.me/spd)",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/116.0.1938.76 Safari/537.36",
    "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2; +https://openai.com/gptbot)",
    "facebookexternalhit/1.1; kakaotalk-scrap/1.0; +https://devtalk.kakao.com/t/scrap/33984",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
  ])("로봇: %s", (userAgent) => {
    expect(isCrawlerUserAgent(userAgent)).toBe(true);
  });

  it.each([
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (Linux; Android 14; SM-F741N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 KAKAOTALK/2510900",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 NAVER(inapp; search; 2000; 12.9.1; 15PRO)",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0.28.109",
    "Mozilla/5.0 (Linux; Android 11; CUBOT P50) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
    undefined,
  ])("사람: %s", (userAgent) => {
    expect(isCrawlerUserAgent(userAgent)).toBe(false);
  });
});

describe("isSamePerson", () => {
  const nobody: PersonIdentity = {
    phone: null,
    kakaoId: null,
    naverId: null,
    googleId: null,
    appleId: null,
  };

  it("전화번호나 로그인 계정 하나만 같아도 같은 사람이다", () => {
    expect(
      isSamePerson({ ...nobody, phone: "01011112222" }, { ...nobody, phone: "01011112222" }),
    ).toBe(true);
    expect(
      isSamePerson(
        { ...nobody, phone: "01011112222", kakaoId: "k1" },
        { ...nobody, phone: "01099998888", kakaoId: "k1" },
      ),
    ).toBe(true);
  });

  it("둘 다 비어 있는 칸은 같다고 보지 않는다", () => {
    expect(isSamePerson(nobody, nobody)).toBe(false);
    expect(isSamePerson({ ...nobody, naverId: "n1" }, { ...nobody, kakaoId: "n1" })).toBe(false);
  });
});
