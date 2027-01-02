import { describe, expect, it } from "vitest";
import { buildNewQuoteRequestDiscordMessage } from "@apps/backend/modules/quote-request/utils/quote-request-ops-message.util";
import type { QuoteRequestRow } from "@apps/backend/modules/quote-request/utils/quote-request-mapper.util";

const kst = (s: string) => new Date(`${s}+09:00`);

const row: QuoteRequestRow = {
  id: "req_1",
  status: "OPEN",
  closeReason: null,
  closedAt: null,
  pickupDate: "2026-12-24",
  pickupHourFrom: 14,
  pickupHourTo: 17,
  pickupStartAt: kst("2026-12-24T14:00:00"),
  deadlineAt: kst("2026-12-24T13:00:00"),
  areaName: "연남동",
  areaSido: "서울",
  areaFullName: "서울 마포구 연남동",
  areaLatitude: 37.5,
  areaLongitude: 126.9,
  distanceKm: 3,
  onlyDesignatedStores: false,
  description: "하늘색 곰돌이\n레터링 '생일 축하해'",
  photoUrls: ["https://cdn.example.com/a.jpg"],
  // 이 칸이 생기기 전 요청처럼 비어 있다(손님 사진으로 본다)
  photoDetails: [],
  designIds: [],
  productName: null,
  size: "NO1",
  productSizeLabel: null,
  sizeText: null,
  quantity: 1,
  creams: ["FRESH_CREAM"],
  flavorNote: null,
  budgetMin: 30000,
  budgetMax: 50000,
  requestNote: "견과류 알레르기",
  entry: "HOME",
  createdAt: kst("2026-12-20T10:00:00"),
  chosenTargetId: null,
  quotes: [],
  stores: [
    {
      id: "s1",
      storeId: null,
      kakaoPlaceId: "123",
      name: "구름베이커리",
      address: null,
      addedBy: "CONSUMER",
      phone: null,
      placeUrl: null,
      latitude: null,
      longitude: null,
    },
  ],
};

describe("새 견적 요청 디스코드 알림", () => {
  it("요약·관리자 링크를 담고, 사진 주소는 넣지 않는다", () => {
    const msg = buildNewQuoteRequestDiscordMessage(row, {
      adminDomain: "https://admin.picakes.com/",
      environmentLabel: null,
    });
    const embed = msg.embeds[0];
    expect(embed.title).toBe("새 견적 요청");
    expect(embed.url).toBe("https://admin.picakes.com/consumer/quote-requests/req_1");
    const fields = Object.fromEntries(embed.fields.map((f) => [f.name, f.value]));
    expect(fields).toMatchObject({
      픽업: "12월 24일(목) 오후 2시~5시",
      "받을 동네":
        "서울 마포구 연남동 3km 안 · [지도](https://map.kakao.com/link/map/%EB%B0%9B%EC%9D%84%20%EB%8F%99%EB%84%A4,37.5,126.9)",
      케이크: "1호 케이크 · 생크림",
      예산: "3만~5만원",
      "견적 마감": "12월 24일(목) 오후 1시",
      "들어온 곳": "홈",
      디자인: "참고 사진 1장 · 설명 있음 · 요청 사항 있음",
      "꼭 물어볼 가게": "구름베이커리(입점 전)",
    });
    expect(JSON.stringify(msg)).not.toContain("cdn.example.com");
    expect(JSON.stringify(msg)).not.toContain("생일 축하해");
    expect(JSON.stringify(msg)).not.toContain("견과류");
  });

  it("손님이 쓴 맛 메모는 '케이크' 칸에 넣지 않는다(설명·요청 사항과 같게, 12-22 검토)", () => {
    const msg = buildNewQuoteRequestDiscordMessage(
      { ...row, flavorNote: "엄마 김영희 님 칠순 — 녹차 맛" },
      { adminDomain: null, environmentLabel: null },
    );
    const fields = Object.fromEntries(msg.embeds[0].fields.map((f) => [f.name, f.value]));
    expect(fields["케이크"]).toBe("1호 케이크 · 생크림");
    expect(JSON.stringify(msg)).not.toContain("김영희");
  });

  it("상품에서 온 요청은 상품 이름·크기를 보이고, 손님이 직접 적은 크기 글은 보내지 않는다(2027-01-02)", () => {
    const fieldsOf = (over: Partial<QuoteRequestRow>) => {
      const msg = buildNewQuoteRequestDiscordMessage(
        { ...row, entry: "PRODUCT", creams: [], size: null, ...over },
        { adminDomain: null },
      );
      return {
        text: JSON.stringify(msg),
        ...Object.fromEntries(msg.embeds[0].fields.map((f) => [f.name, f.value])),
      } as Record<string, string>;
    };
    const sized = fieldsOf({
      productName: "[특가] 달력 레터링 케이크",
      productSizeLabel: "1호",
      budgetMin: null,
      budgetMax: null,
    });
    // 상품 이름의 기호가 디스코드 링크가 되지 않게 뺀다
    expect(sized["케이크"]).toBe("특가 달력 레터링 케이크 · 1호");
    expect(sized["예산"]).toBe("안 정했어요");

    const other = fieldsOf({
      productName: "달력 레터링 케이크",
      sizeText: "3호쯤, 김영희 님 칠순이라 15명",
      budgetMin: null,
      budgetMax: 50000,
    });
    expect(other["케이크"]).toBe("달력 레터링 케이크 · 다른 크기");
    expect(other["예산"]).toBe("5만원까지");
    expect(other.text).not.toContain("김영희");
  });

  it("디자인 모음에서 고른 사진은 장수만 덧붙이고, 디자인 ID·사진 주소는 보내지 않는다(I-112)", () => {
    const msg = buildNewQuoteRequestDiscordMessage(
      {
        ...row,
        description: null,
        requestNote: null,
        entry: "DESIGN",
        photoUrls: [
          "https://cdn.example.com/a.jpg",
          "https://cdn.example.com/b.jpg",
          "https://cdn.example.com/c.jpg",
        ],
        photoDetails: [
          { designId: "bento-heart-lettering", parts: ["DECORATION"] },
          { designId: null, parts: ["ALL"] },
          { designId: "mini-ribbon", parts: ["SHAPE", "COLOR"] },
        ],
        designIds: ["bento-heart-lettering", "mini-ribbon"],
      },
      { adminDomain: null },
    );
    const fields = Object.fromEntries(msg.embeds[0].fields.map((f) => [f.name, f.value]));
    expect(fields["디자인"]).toBe("참고 사진 3장 (디자인 모음 2장)");
    expect(fields["들어온 곳"]).toBe("디자인 모음");
    const text = JSON.stringify(msg);
    expect(text).not.toContain("bento-heart-lettering");
    expect(text).not.toContain("cdn.example.com");
  });

  it("Picake 가게는 판매자 앱으로 보냈다고, 입점 전 가게는 링크로 물어보라고 안내한다(견적 ②)", () => {
    const picake = { ...row.stores[0], storeId: "store_1", name: "달콤스토어" };
    const onlyPicake = buildNewQuoteRequestDiscordMessage(
      { ...row, onlyDesignatedStores: true, stores: [picake] },
      { adminDomain: null },
    );
    expect(onlyPicake.embeds[0].description).toBe(
      "손님이 지정한 Picake 가게에 판매자 앱으로 보냈어요.",
    );
    const fields = Object.fromEntries(onlyPicake.embeds[0].fields.map((f) => [f.name, f.value]));
    expect(fields["꼭 물어볼 가게"]).toBe("달콤스토어(Picake·판매자 앱으로 보냄)");
    const mixed = buildNewQuoteRequestDiscordMessage(row, { adminDomain: null });
    expect(mixed.embeds[0].description).toContain("견적 링크를 만들어 DM으로");
  });

  it("staging이면 제목에 환경을 붙이고, 관리자 주소가 없으면 링크를 뺀다", () => {
    const msg = buildNewQuoteRequestDiscordMessage(
      { ...row, stores: [] },
      { adminDomain: null, environmentLabel: "staging" },
    );
    expect(msg.embeds[0].title).toBe("[staging] 새 견적 요청");
    expect(msg.embeds[0].url).toBeUndefined();
    expect(msg.embeds[0].fields.find((f) => f.name === "꼭 물어볼 가게")?.value).toBe(
      "없음(근처 가게를 찾아 물어보기)",
    );
  });
  it("전체 동네 이름이 없는 예전 요청은 시·도 + 동, 이 가게에만이면 지도 링크를 뺀다", () => {
    const old = buildNewQuoteRequestDiscordMessage(
      { ...row, areaFullName: null },
      { adminDomain: null },
    );
    expect(old.embeds[0].fields.find((f) => f.name === "받을 동네")?.value).toMatch(
      /^서울 연남동 3km 안 · \[지도\]\(https:\/\/map\.kakao\.com\/link\/map\//,
    );
    const only = buildNewQuoteRequestDiscordMessage(
      {
        ...row,
        onlyDesignatedStores: true,
        areaName: null,
        areaSido: null,
        areaFullName: null,
        areaLatitude: null,
        areaLongitude: null,
      },
      { adminDomain: null },
    );
    expect(only.embeds[0].fields.find((f) => f.name === "받을 동네")?.value).toBe(
      "구름베이커리에만",
    );
  });

  it("손님 화면에서 온 가게·동네 이름의 서식 기호는 뺀다", () => {
    const msg = buildNewQuoteRequestDiscordMessage(
      {
        ...row,
        areaName: "[연남동](https://evil.example)",
        areaFullName: "[서울 마포구 연남동](https://evil.example)",
        stores: [{ ...row.stores[0], name: "**구름**@everyone" }],
      },
      { adminDomain: null, environmentLabel: null },
    );
    const text = JSON.stringify(msg.embeds[0].fields);
    expect(text).not.toContain("evil.example)");
    expect(text).not.toContain("@everyone");
    expect(text).toContain("구름everyone(입점 전)");
  });
});
