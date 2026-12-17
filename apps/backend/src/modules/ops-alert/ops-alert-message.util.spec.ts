import { describe, expect, it } from "vitest";
import {
  buildActAsStartedMessage,
  buildAlimtalkFailureMessage,
  buildChatReportMessage,
  buildNewOrderMessage,
  buildNewSellerMessage,
  buildNewStoreEntryRequestMessage,
  buildNewStoreMessage,
  buildOrderAutoCanceledMessage,
  buildOrderUnconfirmedMessage,
  describeAlimtalkError,
  formatDuration,
  OPS_ALERT_USERNAME,
  OpsAlertThrottle,
  type OrderOpsAlert,
  regionOf,
} from "@apps/backend/modules/ops-alert/ops-alert-message.util";

const ctx = { adminDomain: "https://admin.picakes.com/", environmentLabel: null };
const at = new Date("2026-11-11T03:00:00.000Z");

describe("운영자 실시간 알림 문구 (I-56)", () => {
  it("주소는 시·구까지만", () => {
    expect(regionOf("서울 마포구 와우산로 1")).toBe("서울 마포구");
    expect(regionOf(null)).toBe("-");
  });

  it("새 사장님 가입: 이름·연락처 없이 가입 방법과 관리자 링크", () => {
    const m = buildNewSellerMessage({ id: "s1", method: "KAKAO", createdAt: at }, ctx);
    const e = m.embeds[0];
    expect(e.title).toBe("새 사장님 가입");
    expect(e.url).toBe("https://admin.picakes.com/seller/members");
    expect(e.fields).toEqual([{ name: "가입 방법", value: "카카오", inline: true }]);
    expect(JSON.stringify(m)).not.toMatch(/010|phone/);
  });

  it("새 스토어 등록: 가게 이름의 디스코드 서식 기호를 뺀다", () => {
    const m = buildNewStoreMessage(
      {
        id: "st1",
        name: "**달콤** [케이크](x)",
        roadAddress: "서울 마포구 와우산로 1",
        createdAt: at,
      },
      { ...ctx, environmentLabel: "staging" },
    );
    const e = m.embeds[0];
    expect(e.title).toBe("[staging] 새 스토어 등록");
    expect(e.fields[0].value).toBe("달콤 케이크x");
    expect(e.fields[1].value).toBe("서울 마포구");
  });

  it("새 스토어 등록: 예시 스토어를 둘러본 뒤 만들었으면 한 줄 더, 아니면 없음", () => {
    const base = { id: "st1", name: "달콤", createdAt: at };
    const fromDemo = buildNewStoreMessage({ ...base, fromDemo: true }, ctx).embeds[0];
    expect(fromDemo.fields.map((f: { name: string }) => f.name)).toContain("먼저 본 것");
    const direct = buildNewStoreMessage({ ...base, fromDemo: false }, ctx).embeds[0];
    expect(direct.fields.map((f: { name: string }) => f.name)).not.toContain("먼저 본 것");
  });

  it("새 스토어 등록: 국세청 확인 못 함·휴업은 운영자가 할 일을 같이, 상용이 아니면 줄 없음", () => {
    const base = { id: "st1", name: "달콤", roadAddress: "서울 마포구 와우산로 1", createdAt: at };
    const field = (check?: "verified" | "suspended" | "unverified" | "skipped") =>
      buildNewStoreMessage({ ...base, businessCheck: check }, ctx).embeds[0].fields.find(
        (f: { name: string }) => f.name === "국세청 확인",
      );
    expect(field("unverified")?.value).toMatch(/확인 못 함.*직접 확인/);
    expect(field("suspended")?.value).toMatch(/휴업/);
    expect(field("verified")?.value).toMatch(/정상 영업/);
    expect(field("skipped")).toBeUndefined();
    expect(field(undefined)).toBeUndefined();
  });

  it("입점 요청: 업종 끝 단계와 이 가게 요청 수", () => {
    const m = buildNewStoreEntryRequestMessage(
      {
        placeName: "구름케이크",
        address: "서울 마포구 서교동 1",
        categoryName: "음식 > 간식 > 제과,베이커리",
        requestCount: 3,
        createdAt: at,
      },
      { adminDomain: null },
    );
    const e = m.embeds[0];
    expect(e.url).toBeUndefined();
    expect(e.fields.map((f) => f.value)).toEqual([
      "구름케이크",
      "서울 마포구",
      "제과,베이커리",
      "3명",
    ]);
  });

  it("채팅 신고는 대화 내용 없이 사유·신고한 쪽과 관리자 신고 화면 링크만(I-11)", () => {
    const m = buildChatReportMessage(
      { id: "rep_1", reason: "FRAUD", reporter: "CONSUMER", createdAt: at },
      ctx,
    );
    const e = m.embeds[0];
    expect(e.title).toBe("채팅 신고 — 사기 의심");
    expect(e.url).toBe("https://admin.picakes.com/chat-reports/rep_1");
    expect(e.fields.map((f) => f.value)).toEqual(["사기가 의심돼요", "손님"]);
  });

  it("가게 대신 입력 시작(I-41): 가게·관리자·사유(서식 기호 뺌)·끝나는 한국 시각", () => {
    const m = buildActAsStartedMessage(
      {
        storeId: "st1",
        storeName: "구름케이크",
        adminUsername: "ops_admin",
        reason: "카톡 요청 — **첫 상품** 3개",
        startedAt: at,
        expiresAt: new Date("2026-11-11T04:00:00.000Z"),
      },
      ctx,
    );
    const e = m.embeds[0];
    expect(e.title).toBe("운영자가 가게 대신 입력을 시작했어요");
    expect(e.description).toContain("13:00에 저절로 끝나요.");
    expect(e.fields.map((f) => f.value)).toEqual([
      "구름케이크",
      "`ops_admin`",
      "카톡 요청 — 첫 상품 3개",
    ]);
    expect(e.footer.text).toBe("스토어 st1");
  });
});

describe("보내는 이름(12-11 디스코드 검토: 웹후크 기본 이름 Captain Hook)", () => {
  it("모든 운영 알림은 Picake 서버 이름으로 보낸다", () => {
    expect(OPS_ALERT_USERNAME).toBe("Picake 서버");
    expect(buildNewSellerMessage({ id: "s1", method: "KAKAO", createdAt: at }, ctx).username).toBe(
      OPS_ALERT_USERNAME,
    );
  });
});

describe("주문 알림(예약 신청·사장님 미확인·자동 취소)", () => {
  const order: OrderOpsAlert = {
    orderId: "o1",
    orderNumber: "ORD-20261224-001",
    storeId: "st1",
    storeName: "**구름**케이크",
    productName: "딸기 생크림 케이크",
    totalQuantity: 1,
    totalPrice: 45000,
    // 한국 시각 12월 24일(목) 14:00
    pickupDate: new Date("2026-12-24T05:00:00.000Z"),
    fromQuote: false,
    createdAt: new Date("2026-12-20T01:00:00.000Z"),
  };

  // 사장님 미확인으로 다시 알리는 시각 = 픽업 24시간 전, 한국 시각 12월 23일(수) 14:00
  const followUpAt = new Date("2026-12-23T05:00:00.000Z");

  it("예약 신청: 가게·상품·픽업(한국 시각)·금액, 손님 정보 없이 관리자 스토어 목록 링크", () => {
    const m = buildNewOrderMessage(order, ctx, followUpAt);
    const e = m.embeds[0];
    expect(m.username).toBe("Picake 서버");
    expect(e.title).toBe("🛎️ 예약 신청이 들어왔어요");
    expect(e.url).toBe("https://admin.picakes.com/seller/stores");
    expect(e.fields.map((f) => [f.name, f.value])).toEqual([
      ["가게", "구름케이크"],
      ["상품", "딸기 생크림 케이크"],
      ["픽업", "12월 24일(목) 14:00"],
      ["금액", "45,000원"],
    ]);
    expect(e.footer.text).toBe("주문 ORD-20261224-001");
    expect(e.description).toContain("12월 23일(수) 14:00까지 확인하지 않으면 다시 알려 드려요.");
    expect(e.color).toBe(0xff653e);
    expect(JSON.stringify(m)).not.toMatch(/010|phone|consumer/i);
  });

  it("예약 신청: 픽업이 1시간 안이라 다시 알릴 수 없으면 그렇게 적고 빨간색(12-12 검토: 늘 다시 알린다고 적혀 있었다)", () => {
    const e = buildNewOrderMessage(order, ctx, null).embeds[0];
    expect(e.description).toContain("픽업이 1시간 안이라 다시 알려 드리지 못해요");
    expect(e.description).not.toContain("다시 알려 드려요.");
    expect(e.color).toBe(0xed4245);
    const noPickup = buildNewOrderMessage({ ...order, pickupDate: null }, ctx, null).embeds[0];
    expect(noPickup.description).not.toContain("다시 알려");
  });

  it("견적으로 만든 예약은 제목·칸 이름이 다르고, 2개 이상이면 개수를 붙인다", () => {
    const e = buildNewOrderMessage({ ...order, fromQuote: true, totalQuantity: 2 }, ctx, followUpAt)
      .embeds[0];
    expect(e.title).toBe("🛎️ 견적으로 예약 신청이 들어왔어요");
    expect(e.fields[1]).toEqual({
      name: "견적 예약",
      value: "딸기 생크림 케이크 2개",
      inline: true,
    });
  });

  it("사장님 미확인: 남은 시간·신청한 때와 운영자가 할 일, 빨간색", () => {
    const now = new Date("2026-12-23T05:00:00.000Z"); // 픽업 24시간 전
    const e = buildOrderUnconfirmedMessage(order, ctx, now).embeds[0];
    expect(e.title).toBe("⏰ 사장님이 아직 예약을 확인하지 않았어요");
    expect(e.description).toContain("픽업까지 24시간 남았어요.");
    expect(e.description).toContain("사장님께 연락해 주세요");
    expect(e.fields.at(-1)).toEqual({ name: "신청", value: "3일 4시간 전", inline: true });
    expect(e.color).toBe(0xed4245);
  });

  it("자동 취소: 이유마다 제목·할 일이 다르고, 마감 뒤 입금 완료는 빨간색", () => {
    const title = (reason: "SELLER_UNCONFIRMED" | "PAYMENT_EXPIRED" | "PAYMENT_CLAIMED_LATE") =>
      buildOrderAutoCanceledMessage(order, reason, ctx, at).embeds[0];
    expect(title("SELLER_UNCONFIRMED").title).toBe(
      "↩️ 사장님이 확인하지 않아 예약이 자동 취소됐어요",
    );
    expect(title("PAYMENT_EXPIRED").title).toBe("↩️ 입금 마감이 지나 예약이 자동 취소됐어요");
    expect(title("PAYMENT_EXPIRED").color).toBe(0x95a5a6);
    expect(title("PAYMENT_EXPIRED").description).toContain(
      "마감까지 손님이 입금 완료를 누르지 않았어요",
    );
    expect(title("PAYMENT_EXPIRED").description).toContain("손님이 뒤늦게 누르면 따로 알려 드려요");
    // 먼저 취소된 주문에 뒤늦게 누른 때도 맞게(눌러서 취소됐다고 하지 않는다)
    expect(title("PAYMENT_CLAIMED_LATE").title).toBe(
      "↩️ 손님이 입금 마감 뒤에 입금 완료를 눌렀어요(예약은 취소됨)",
    );
    expect(title("PAYMENT_CLAIMED_LATE").description).toContain("실제로 입금했을 수 있어요");
    expect(title("PAYMENT_CLAIMED_LATE").color).toBe(0xed4245);
  });

  it("시간 글: 이틀 안은 시간으로, 분은 반올림", () => {
    expect(formatDuration(40 * 60_000)).toBe("40분");
    expect(formatDuration((3 * 60 + 20) * 60_000)).toBe("3시간 20분");
    expect(formatDuration(24 * 3_600_000 - 100)).toBe("24시간");
    expect(formatDuration(47 * 3_600_000)).toBe("47시간");
    expect(formatDuration(53 * 3_600_000)).toBe("2일 5시간");
    expect(formatDuration(72 * 3_600_000)).toBe("3일");
  });
});

describe("알림톡 실패", () => {
  it("이유: 솔라피 실패 목록 → 오류 코드 → 오류 이름 순, 전화번호 같은 긴 숫자는 가린다", () => {
    expect(
      describeAlimtalkError({
        _tag: "MessageNotReceivedError",
        failedMessageList: [
          {
            to: "01012345678",
            statusCode: "3104",
            statusMessage: "카카오톡 미사용자 010-1234-5678",
          },
        ],
      }),
    ).toBe("3104 카카오톡 미사용자 (번호 가림)");
    expect(
      describeAlimtalkError({ errorCode: "ValidationError", errorMessage: "변수 #{고객명} 없음" }),
    ).toBe("ValidationError 변수 {고객명} 없음");
    expect(describeAlimtalkError(new Error("fetch failed"))).toBe("Error: fetch failed");
  });

  it("템플릿은 코드 칸, 참은 실패 수는 있을 때만, 관리자 링크 없음", () => {
    const alert = {
      purpose: "주문 알림(손님)",
      templateId: "KA01TP_abc`*",
      reason: "3104 카카오톡 미사용자",
      at,
    };
    const first = buildAlimtalkFailureMessage({ ...alert, suppressed: 0 }, ctx).embeds[0];
    expect(first.title).toBe("⚠️ 알림톡을 보내지 못했어요");
    expect(first.url).toBeUndefined();
    expect(first.fields.map((f) => f.value)).toEqual([
      "주문 알림(손님)",
      "`KA01TP_abc`",
      "3104 카카오톡 미사용자",
    ]);
    const later = buildAlimtalkFailureMessage({ ...alert, suppressed: 4 }, ctx).embeds[0];
    expect(later.fields.at(-1)?.value).toBe("4번(10분 안)");
  });

  it("같은 일은 창(10분)에 한 번: 창 안은 세기만 하고, 창이 끝나면 센 수를 돌려준다", () => {
    const t = new OpsAlertThrottle(10 * 60_000);
    const t0 = 1_000_000;
    expect(t.take("A", t0)).toBe(0);
    expect(t.take("A", t0 + 60_000)).toBeNull();
    expect(t.take("A", t0 + 120_000)).toBeNull();
    expect(t.take("B", t0 + 120_000)).toBe(0); // 다른 템플릿은 따로
    expect(t.windowEndsAt("A")).toBe(t0 + 10 * 60_000);
    expect(t.flush("A", t0 + 10 * 60_000)).toBe(2);
    expect(t.flush("A", t0 + 10 * 60_000)).toBe(0);
    // flush한 때부터 새 창
    expect(t.take("A", t0 + 15 * 60_000)).toBeNull();
    expect(t.take("A", t0 + 21 * 60_000)).toBe(1);
    expect(t.windowEndsAt("없음")).toBeNull();
  });
});
