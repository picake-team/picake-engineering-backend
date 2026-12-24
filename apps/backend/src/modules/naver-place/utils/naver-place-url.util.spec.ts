import { describe, expect, it } from "vitest";

import { extractNaverPlaceId, extractNaverShortCode, pickNaverLink } from "./naver-place-url.util";

describe("extractNaverPlaceId", () => {
  it.each([
    ["1234567890", "1234567890"],
    [
      "https://map.naver.com/p/entry/place/1234567890?lng=126.92&lat=37.55&placePath=%2Fhome",
      "1234567890",
    ],
    ["https://map.naver.com/p/search/케이크/place/1234567890?c=15.00", "1234567890"],
    ["https://m.place.naver.com/restaurant/1234567890/home", "1234567890"],
    ["https://pcmap.place.naver.com/place/1234567890", "1234567890"],
    ["m.place.naver.com/restaurant/1234567890", "1234567890"],
    ["https://m.map.naver.com/siteview.naver?code=1234567890", "1234567890"],
    [
      "https://map.naver.com/?app=Y&pinType=site&appname=com.nhn.android.nmap&appMenu=location&pinId=1234567890&menu=location&version=2",
      "1234567890",
    ],
  ])("%s → %s", (input, expected) => {
    expect(extractNaverPlaceId(input)).toBe(expected);
  });

  it.each([
    "",
    "아네모네시 케이크 연남",
    "https://search.naver.com/search.naver?query=아네모네시",
    "https://naver.me/xAbCdEf",
    "https://evil.example.com/place/1234567890",
  ])("플레이스 ID를 찾을 수 없으면 null: %s", (input) => {
    expect(extractNaverPlaceId(input)).toBeNull();
  });
});

describe("extractNaverShortCode", () => {
  it("naver.me 링크에서만 코드를 꺼낸다", () => {
    expect(extractNaverShortCode("https://naver.me/xAbCdEf")).toBe("xAbCdEf");
    expect(extractNaverShortCode("naver.me/xAbCdEf")).toBe("xAbCdEf");
    expect(extractNaverShortCode("https://map.naver.com/p/entry/place/1234567890")).toBeNull();
  });

  it("다른 호스트나 이상한 코드는 받지 않는다", () => {
    expect(extractNaverShortCode("https://naver.me.evil.example.com/xAbCdEf")).toBeNull();
    expect(extractNaverShortCode("https://evil.example.com/naver.me/xAbCdEf")).toBeNull();
    expect(extractNaverShortCode("https://naver.me/abc%2F..%2Fx")).toBeNull();
    expect(extractNaverShortCode("https://naver.me/")).toBeNull();
  });
});

describe("pickNaverLink (지도 앱 공유로 복사한 글)", () => {
  it.each([
    [
      "[네이버 지도]\n달콤케이크\n전북 전주시 덕진구 백제대로 1\nhttps://naver.me/xAbCdEf",
      "https://naver.me/xAbCdEf",
    ],
    // 한 줄 칸에 붙여 넣으면 줄바꿈이 사라진다
    [
      "[네이버 지도]달콤케이크전북 전주시 덕진구 백제대로 1https://naver.me/xAbCdEf",
      "https://naver.me/xAbCdEf",
    ],
    ["https://naver.me/xAbCdEf 우리 가게예요", "https://naver.me/xAbCdEf"],
    [
      "https://map.naver.com/p/search/케이크/place/1234567890?c=15.00",
      "https://map.naver.com/p/search/케이크/place/1234567890?c=15.00",
    ],
    [" naver.me/xAbCdEf ", "naver.me/xAbCdEf"],
    ["1234567890", "1234567890"],
    ["달콤케이크", "달콤케이크"],
  ])("%s → %s", (text, expected) => {
    expect(pickNaverLink(text)).toBe(expected);
  });

  it("다른 사이트 주소는 꺼내도 네이버로 읽지 않는다", () => {
    const link = pickNaverLink("가게 https://evil.example.com/naver.me/xAbCdEf");
    expect(extractNaverPlaceId(link)).toBeNull();
    expect(extractNaverShortCode(link)).toBeNull();
  });
});
