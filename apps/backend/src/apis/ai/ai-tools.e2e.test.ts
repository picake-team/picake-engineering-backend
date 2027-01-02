import type { INestApplication } from "@nestjs/common";
import { afterEach, describe, expect, it } from "vitest";

import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { OrderStatus } from "@apps/backend/infra/database/prisma/generated/client";
import { AiMcpService } from "@apps/backend/modules/ai-connect/mcp/ai-mcp.service";
import { CHAT_RULES_VERSION } from "@apps/backend/modules/chat/constants/chat.constants";
import { ChatService } from "@apps/backend/modules/chat/services/chat.service";
import { getSeoulTodayYmd } from "@apps/backend/modules/seller-home/utils/seller-home-date.util";
import { callTool, connectAi } from "@apps/backend/test/e2e/ai-connect.helper";
import { getTestApp } from "@apps/backend/test/e2e/app";
import {
  createTestConsumer,
  createTestOrder,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";
import { testUploadUrl } from "@apps/backend/test/integration/upload-url";

const DAY_MS = 24 * 60 * 60_000;
/** AI로 가면 안 되는 값. 아래 시험에서 받은 글 전부에 없어야 한다 */
const SECRETS = {
  customerName: "김비밀손님",
  customerPhone: "01098761234",
  bankAccount: "3333019876543",
  bankHolder: "박비밀예금주",
};

/**
 * AI가 부르는 도구 전부를 실제 앱에서 한 번씩 불러 본다(기획 I-110).
 * 손님의 AI와 사장님의 AI가 서로 주고받으며 견적·예약·채팅이 화면과 같은 규칙으로 이어지는지 본다
 */
describe("AI 도구 (e2e)", () => {
  const called = new Set<string>();
  let heard: string[] = [];

  /** 이 사람의 AI. 실패하면 글을 보이고 멈춘다 */
  async function aiOf(app: INestApplication, audience: "seller" | "consumer", id: string) {
    const { access } = await connectAi(app, audience, id);
    const call = async (name: string, args: object = {}) => {
      const answer = await callTool(app, audience, access, name, args);
      called.add(`${audience}.${name}`);
      heard.push(answer.text);
      return answer;
    };
    return {
      do: async (name: string, args: object = {}) => {
        const { text, isError } = await call(name, args);
        expect(isError, `${name}: ${text}`).toBe(false);
        return text;
      },
      fail: async (name: string, args: object = {}) => {
        const { text, isError } = await call(name, args);
        expect(isError, `${name}이(가) 막히지 않음: ${text}`).toBe(true);
        return text;
      },
    };
  }

  async function setup() {
    const app = getTestApp();
    const prisma = app.get(PrismaService);
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id, {
      name: "구름 케이크",
      phoneNumber: "0212345678",
      phoneVisible: true,
      roadAddress: "서울특별시 마포구 와우산로 1",
      address: "서울특별시 마포구 서교동 1",
      bankName: "KAKAO_BANK",
      bankAccountNumber: SECRETS.bankAccount,
      accountHolderName: SECRETS.bankHolder,
      refundCancellationPolicy: {
        rules: [{ daysBeforePickup: 1, refundDescription: "재료를 산 뒤라 50% 환불" }],
      },
    });
    const consumer = await createTestConsumer(prisma, {
      name: SECRETS.customerName,
      phone: SECRETS.customerPhone,
    });
    await app.get(ChatService).agreeRules("SELLER", seller.id, CHAT_RULES_VERSION);
    return {
      app,
      prisma,
      store,
      consumer,
      owner: await aiOf(app, "seller", seller.id),
      customer: await aiOf(app, "consumer", consumer.id),
    };
  }

  /** 글에서 "(id)" 꼴의 번호 */
  const idIn = (text: string, before = "") => {
    const id = new RegExp(`${before}\\(([a-z0-9]{20,})\\)`).exec(text)?.[1];
    expect(id, text).toBeTruthy();
    return id!;
  };
  /** 오늘부터 며칠 뒤, 한국 시간 14시 */
  const pickupAt = (days: number) =>
    `${getSeoulTodayYmd(new Date(Date.now() + days * DAY_MS))}T14:00`;

  afterEach(() => {
    const all = heard.join("\n");
    heard = [];
    for (const [kind, value] of Object.entries(SECRETS)) {
      expect(all.includes(value), `${kind}이(가) AI로 갔다`).toBe(false);
    }
  });

  it("상품: 숨김으로 올리고, 고치면 전과 지금을 보여 주고, 지운다", async () => {
    const { prisma, owner } = await setup();
    const added = await owner.do("create_product", {
      name: "딸기 레터링 케이크",
      kind: "custom",
      origin: "밀가루(미국산), 딸기(국내산)",
      description: "생딸기를 올려요\n<b>굵게</b>는 글자 그대로",
      sizes: [
        { size: "미니", price: 32_000, diameter_cm: 11 },
        { size: "1호", price: 45_000, min_people: 2, max_people: 4 },
      ],
      options: [
        {
          name: "맛",
          kind: "choose_one",
          required: true,
          choices: [
            { label: "바닐라" },
            {
              label: "초코",
              extra_price_by_size: [
                { size: "미니", extra_price: 2_000 },
                { size: "1호", extra_price: 3_000 },
              ],
            },
          ],
        },
        { name: "레터링 문구", kind: "text", required: false, max_length: 20 },
      ],
    });
    expect(added).toContain("숨김");
    expect(added).toContain("1호: 45,000원 · 지름 15cm");
    expect(added).toContain("초코: 미니 +2,000원, 1호 +3,000원");
    expect(added).toContain("<b>굵게</b>는 글자 그대로");
    const id = idIn(added);

    expect(await owner.do("list_products", { search: "레터링" })).toContain(`(${id})`);
    expect(await owner.fail("update_product", { product_id: id, visible: true })).toContain(
      "사진이 없으면",
    );
    await prisma.product.update({
      where: { id },
      data: { images: [testUploadUrl("cake.jpg")] },
    });
    const opened = await owner.do("update_product", { product_id: id, visible: true });
    expect(opened).toContain("지금: - 상태: 손님에게 보임, 판매 중");

    // 크기를 더하면서 크기마다 다른 추가금을 빠뜨리면 화면과 같은 글로 막힌다
    const sizes = [
      { size: "미니", price: 35_000 },
      { size: "1호", price: 45_000 },
    ];
    expect(
      await owner.fail("update_product", {
        product_id: id,
        sizes: [...sizes, { size: "2호", price: 60_000 }],
      }),
    ).toContain("추가금");
    const raised = await owner.do("update_product", { product_id: id, sizes });
    expect(raised).toContain("전: - 미니: 32,000원");
    expect(raised).toContain("지금: - 미니: 35,000원 · 지름 11cm");
    const detail = await owner.do("get_product", { product_id: id });
    expect(detail).toContain("초코: 미니 +2,000원, 1호 +3,000원");

    expect(
      await owner.fail("update_product", {
        product_id: id,
        photo_urls: ["https://example.com/other.jpg"],
      }),
    ).toContain("픽케이크에 올라온 사진만");
    expect(await owner.do("delete_product", { product_id: id })).toContain("지웠어요");
    expect(await prisma.product.count({ where: { id } })).toBe(0);
  });

  it("가게 정보와 영업시간: 보낸 칸만 바꾸고, 잡힌 예약과 부딪히면 막는다", async () => {
    const { prisma, owner, store, consumer } = await setup();
    const info = await owner.do("get_shop");
    expect(info).toContain("정산 계좌: 등록함");
    const changed = await owner.do("update_shop", {
      intro: "수제 레터링 케이크",
      product_notice: "받은 날 드세요",
      refund_text: "픽업 3일 전까지 모두 돌려 드려요. 그 뒤에는 재료를 사서 절반만 돌려 드려요.",
    });
    expect(changed).toContain("지금: - 소개: 수제 레터링 케이크");
    expect(changed).toContain("지금: - 모든 상품에 보이는 안내: 받은 날 드세요");
    const saved = await prisma.store.findUniqueOrThrow({ where: { id: store.id } });
    expect(saved).toMatchObject({ name: "구름 케이크", phoneNumber: "0212345678" });
    expect(saved.bankAccountNumber).toBe(SECRETS.bankAccount);
    await owner.fail("update_shop", { bank_account_number: "1" });

    const hours = await owner.do("update_business_hours", {
      open: "10:00",
      close: "19:30",
      closed_weekdays: ["월"],
      dates: [{ date: getSeoulTodayYmd(new Date(Date.now() + 3 * DAY_MS)), day: "closed" }],
    });
    expect(hours).toContain("지금: - 영업시간: 10:00~19:30");
    expect(hours).toContain("지금: - 쉬는 요일: 월");
    expect(hours).toContain("만: 쉼");

    const product = await createTestProduct(prisma, store.id);
    const day = getSeoulTodayYmd(new Date(Date.now() + 5 * DAY_MS));
    await createTestOrder(
      prisma,
      { consumerId: consumer.id, productId: product.id, storeId: store.id },
      { orderStatus: OrderStatus.CONFIRMED, pickupDate: new Date(`${day}T14:00:00+09:00`) },
    );
    const refused = await owner.fail("update_business_hours", {
      dates: [{ date: day, day: "closed" }],
    });
    expect(refused).toContain("예약");
  });

  it("견적부터 예약까지: 손님의 AI와 사장님의 AI가 주고받는다", async () => {
    const { prisma, owner, customer, store, consumer, app } = await setup();
    const day = pickupAt(4).slice(0, 10);
    const body = {
      pickupDate: day,
      pickupHourFrom: 13,
      pickupHourTo: 17,
      onlyDesignatedStores: true,
      shareContact: true,
      stores: [{ storeId: store.id }],
      description: "하늘색 바탕에 곰돌이. 문의는 010-5555-6666",
      size: "NO1",
      quantity: 1,
    };
    const sent = await customer.do("send_quote_request", {
      body,
      photos: [{ url: testUploadUrl("bear.jpg") }],
    });
    expect(sent).toContain("견적 요청을 보냈어요");
    const requestId = idIn(sent, "견적 요청 ");
    // AI가 답을 못 받아 또 보내도 요청은 하나다
    const again = await customer.do("send_quote_request", {
      body,
      photos: [{ url: testUploadUrl("bear.jpg") }],
    });
    expect(idIn(again, "견적 요청 ")).toBe(requestId);
    expect(await prisma.quoteRequest.findMany({ select: { entry: true } })).toEqual([
      { entry: "AI" },
    ]);

    const asked = await owner.do("list_quote_requests");
    expect(asked).toContain("답할 견적 요청 1건");
    expect(asked).toContain("<손님 글>하늘색 바탕에 곰돌이. 문의는 [번호]</손님 글>");
    expect(await owner.do("get_today")).toContain("답할 견적 요청 1건");
    const quote = { request_id: requestId, price: 48_000, similarity: "SIMILAR" };
    expect(await owner.do("send_quote", { ...quote, memo: "곰돌이는 입체로 올려요" })).toContain(
      "1개 48,000원",
    );
    expect(await owner.do("get_quote_request", { request_id: requestId })).toContain("견적 보냄");

    expect(await customer.do("list_my_quote_requests")).toContain("견적 1개(새 견적 1개)");
    const quotes = await customer.do("list_my_quote_requests", { request_id: requestId });
    expect(quotes).toContain("<가게 글>곰돌이는 입체로 올려요</가게 글>");
    expect(quotes).not.toContain("예약 전에 알려 드릴 것");
    const quoteId = /\(quote ([a-z0-9]+)\)/.exec(quotes)![1];

    // 본 금액이 그사이 바뀌면 고르지 않는다
    const pick = { request_id: requestId, quote_id: quoteId };
    expect(await customer.fail("choose_quote", { ...pick, agreed_total: 40_000 })).toContain(
      "견적을 고쳤어요",
    );
    const chosen = await customer.do("choose_quote", { ...pick, agreed_total: 48_000 });
    expect(chosen).toContain("book_with_quote");
    expect(chosen).toContain("통신판매중개자");
    expect(chosen).toContain("재료를 산 뒤라 50% 환불");

    const booking = { ...pick, pickup_at: pickupAt(4), agreed_total: 48_000 };
    expect(await customer.fail("book_with_quote", { ...booking, user_agreed: false })).toBeTruthy();
    const booked = await customer.do("book_with_quote", { ...booking, user_agreed: true });
    const orderId = /\/order\/([a-z0-9]+)/.exec(booked)![1];
    const order = await prisma.order.findUniqueOrThrow({ where: { id: orderId } });
    expect(order).toMatchObject({
      consumerId: consumer.id,
      reservationContactName: SECRETS.customerName,
      reservationPhone: SECRETS.customerPhone,
      totalPrice: 48_000,
    });

    // 채팅: 규칙에 동의하기 전에는 동의할 화면을 알려 준다
    const hello = { shop_id: store.id, text: "초는 몇 개 주시나요?" };
    expect(await customer.fail("send_message_to_shop", hello)).toContain("/chat/store/");
    await app.get(ChatService).agreeRules("CONSUMER", consumer.id, CHAT_RULES_VERSION);
    await customer.do("send_message_to_shop", hello);
    await customer.do("send_message_to_shop", hello);
    expect(await prisma.chatMessage.count({ where: { text: hello.text } })).toBe(1);

    const chats = await owner.do("list_chats");
    const chatId = idIn(chats, "</손님 글> ");
    expect(await owner.do("read_chat", { chat_id: chatId })).toContain(
      "손님: <손님 글>초는 몇 개 주시나요?</손님 글>",
    );
    await owner.do("send_chat_message", { chat_id: chatId, text: "숫자만큼 드려요" });
    expect(await customer.do("list_my_chats")).toContain("구름 케이크");
    expect(await customer.do("read_my_chat", { chat_id: chatId })).toContain(
      "가게: <가게 글>숫자만큼 드려요</가게 글>",
    );

    // 다른 요청: 가게는 어렵다고 답하고 손님은 닫는다
    const other = await customer.do("send_quote_request", {
      body: { ...body, description: "초코 2단 케이크" },
      photos: [],
    });
    const otherId = idIn(other, "견적 요청 ");
    await owner.do("decline_quote_request", { request_id: otherId, reason: "FULLY_BOOKED" });
    await customer.do("close_my_quote_request", { request_id: otherId });
    expect(await customer.do("list_my_quote_requests", { past: true })).toContain("내가 닫음");
  });

  it("상품 예약: 손님이 보내고 바꾸고, 사장님이 처리한다", async () => {
    const { prisma, owner, customer, store } = await setup();
    const product = await createTestProduct(prisma, store.id);
    const order = (days: number) => ({
      body: {
        pickupDate: new Date(`${pickupAt(days)}:00+09:00`).toISOString(),
        productId: product.id,
        productName: product.name,
        productImages: [],
        totalQuantity: 1,
        totalPrice: 30_000,
        storeName: store.name,
        pickupAddress: "서울특별시 마포구 서교동 1",
        pickupRoadAddress: "서울특별시 마포구 와우산로 1",
        pickupZonecode: "04000",
        pickupLatitude: 37.55,
        pickupLongitude: 126.92,
        items: [{ quantity: 1, options: [] }],
      },
    });
    const sent = await customer.do("book_cake", order(3));
    expect(sent).toContain("상태: 예약신청");
    const id = idIn(sent, "예약 \\S+ ");
    expect(idIn(await customer.do("book_cake", order(3)), "예약 \\S+ ")).toBe(id);
    expect(await prisma.order.findUniqueOrThrow({ where: { id } })).toMatchObject({
      entrySource: "AI",
      reservationContactName: SECRETS.customerName,
      reservationPhone: SECRETS.customerPhone,
    });

    /** 사장님 AI가 예약을 보고 나서 받는 것 */
    const look = async (order_id: string) =>
      /last_changed_at\): (\S+)/.exec(await owner.do("get_order", { order_id }))![1];
    const accept = (order_id: string, last_changed_at?: string, extra = {}) => ({
      order_id,
      action: "accept",
      last_changed_at,
      ...extra,
    });
    const seenBeforeMove = await look(id);

    expect(await customer.do("list_my_bookings")).toContain(`(${id})`);
    const moved = await customer.do("change_my_booking_pickup", {
      booking_id: id,
      pickup_at: pickupAt(5),
    });
    expect(moved).toContain(`${pickupAt(5).slice(0, 10)}`);

    expect(await owner.do("get_today")).toContain(
      "### 새 예약신청(get_order로 본 뒤 accept나 cancel로 답하기) 1건",
    );
    expect(await owner.do("list_orders", { status: "RESERVATION_REQUESTED" })).toContain(id);
    // 안내 글에는 주문번호만 보여 AI가 그것으로도 찾는다
    const orderNumber = /ORD-\S+/.exec(sent)![0];
    const detail = await owner.do("get_order", { order_id: orderNumber });
    expect(detail).toContain("지금 할 수 있는 일(update_order_status): accept, cancel");
    expect(await customer.do("list_my_bookings", { booking_id: orderNumber })).toContain(`(${id})`);
    expect(
      await owner.fail("update_order_status", { order_id: id, action: "complete_pickup" }),
    ).toContain("할 수 있는 일");
    // 보지 않고 받거나, 본 뒤에 손님이 바꾼 예약은 받지 않는다
    expect(await owner.fail("update_order_status", accept(id))).toContain("먼저 get_order로");
    expect(await owner.fail("update_order_status", accept(id, seenBeforeMove))).toContain(
      "손님이 방금 예약을 바꿨어요",
    );
    const flowers = { extra_price: 8_000, extra_price_reason: "꽃 추가" };
    expect(
      await owner.fail("update_order_status", accept(id, await look(id), { extra_price: 8_000 })),
    ).toContain("추가 금액과 추가 내용을 함께");
    const accepted = await owner.do("update_order_status", accept(id, await look(id), flowers));
    expect(accepted).toContain("예약신청 → 입금대기");
    expect(accepted).toContain("38,000원");
    expect(await owner.do("get_order", { order_id: id })).toContain(
      "합계에 든 추가 금액: 8,000원 (꽃 추가)",
    );
    const waiting = await customer.do("list_my_bookings", { booking_id: id });
    expect(waiting).toContain("까지 예약 화면에 나온 가게 계좌로 입금하고");
    expect(waiting).toContain("합계: 38,000원");
    expect(waiting).toContain("8,000원 <가게 글>꽃 추가</가게 글>");
    await customer.fail("change_my_booking_pickup", { booking_id: id, pickup_at: pickupAt(6) });

    // 이미 입금했다면 환불 계좌가 필요해 화면으로 보낸다
    const cancel = { booking_id: id, reason: "날짜가 바뀌었어요" };
    expect(await customer.fail("cancel_my_booking", { ...cancel, already_paid: true })).toContain(
      `/order/${id}/cancel`,
    );
    await customer.do("cancel_my_booking", { ...cancel, already_paid: false });
    expect(await owner.do("get_order", { order_id: id })).toContain(
      "손님이 취소한 까닭: <손님 글>날짜가 바뀌었어요</손님 글>",
    );
    expect(await customer.do("list_my_bookings", { past: true })).toContain("취소완료");

    // 입금을 받은 예약을 가게가 취소하면 환불을 기다린다
    const next = idIn(await customer.do("book_cake", order(7)), "예약 \\S+ ");
    await owner.do("update_order_status", accept(next, await look(next)));
    expect(
      await owner.fail("update_order_status", { order_id: next, action: "confirm", ...flowers }),
    ).toContain("예약을 확인할 때만");
    await owner.do("update_order_status", { order_id: next, action: "confirm" });
    expect(
      await owner.fail("update_order_status", { order_id: next, action: "cancel" }),
    ).toBeTruthy();
    const canceled = await owner.do("update_order_status", {
      order_id: next,
      action: "cancel",
      reason: "가게 사정으로 쉬어요",
    });
    expect(canceled).toContain("취소환불대기");
    expect(await customer.do("list_my_bookings", { booking_id: next })).toContain(
      "예약 화면에서 환불받을 계좌를 적어 주세요",
    );
  });

  it("직접 적은 주문·매출·소식", async () => {
    const { prisma, owner } = await setup();
    // 오늘 직접 적은 주문은 픽업 시각이 지나야 매출에 들어가서(I-119), 어느 시각에 돌려도 같게 어제 것으로
    const today = getSeoulTodayYmd(new Date(Date.now() - DAY_MS));
    const added = await owner.do("add_calendar_order", {
      pickup_date: today,
      cake: "2호 초코 리스",
      price: 55_000,
      paid: true,
      customer_name: SECRETS.customerName,
      source: "kakao",
      memo: "연락은 010-1234-5678",
    });
    expect(added).toContain("메모 <손님 글>연락은 [번호]</손님 글>");
    const id = idIn(added);
    const edit = (changes: object) => ({ entry_id: id, ...changes });
    expect(
      await owner.fail("update_calendar_order", edit({ memo: "연락은 [번호], 초 2개" })),
    ).toContain("화면에서 고쳐 주세요");
    expect(await owner.do("update_calendar_order", edit({ pickup_time: "15:30" }))).toContain(
      "15:30",
    );
    expect(await prisma.manualOrder.findUniqueOrThrow({ where: { id } })).toMatchObject({
      customerName: SECRETS.customerName,
      memo: "연락은 010-1234-5678",
      price: 55_000,
    });
    // 이름으로 찾되 이름은 답에 없다
    expect(
      await owner.do("get_calendar", { from: today, to: today, search: SECRETS.customerName }),
    ).toContain("직접 적은 주문 1건");
    expect(await owner.do("get_sales", { from: today, to: today })).toContain(
      "모두: 55,000원, 1건",
    );
    await owner.do("delete_calendar_order", { entry_id: id });

    await owner.do("post_news", { title: "설날 쉬어요", content: "2월 6일\n하루 쉬어요" });
    const news = await owner.do("list_news");
    expect(news).toContain("2월 6일\n하루 쉬어요");
    const newsId = idIn(news);
    expect(await owner.do("update_news", { news_id: newsId, title: "설날 이틀 쉬어요" })).toContain(
      "지금: ## 설날 이틀 쉬어요",
    );
    await owner.do("delete_news", { news_id: newsId });
  });

  it("남의 가게·예약·대화는 보지도 바꾸지도 못한다", async () => {
    const mine = await setup();
    const { app, prisma, store, consumer } = mine;
    const product = await createTestProduct(prisma, store.id);
    const order = await createTestOrder(prisma, {
      consumerId: consumer.id,
      productId: product.id,
      storeId: store.id,
    });
    const rival = await createTestSeller(prisma);
    const rivalStore = await createTestStore(prisma, rival.id, { name: "옆 가게" });
    const other = await aiOf(app, "seller", rival.id);
    const stranger = await aiOf(app, "consumer", (await createTestConsumer(prisma)).id);

    await other.fail("get_shop", { store_id: store.id });
    await other.fail("update_shop", { store_id: store.id, intro: "x" });
    await other.fail("get_product", { product_id: product.id });
    await other.fail("update_product", { product_id: product.id, name: "x" });
    await other.fail("delete_product", { product_id: product.id });
    await other.fail("get_order", { order_id: order.id });
    await other.fail("get_order", { order_id: order.orderNumber });
    await other.fail("update_order_status", { order_id: order.id, action: "accept" });
    await stranger.fail("list_my_bookings", { booking_id: order.id });
    await stranger.fail("list_my_bookings", { booking_id: order.orderNumber });
    await stranger.fail("cancel_my_booking", {
      booking_id: order.id,
      reason: "x",
      already_paid: false,
    });
    expect(await stranger.do("list_my_bookings")).toContain("0건");
    expect(await other.do("list_products")).toContain(`${rivalStore.name} 상품 0개`);
  });

  it("가게가 여럿이면 어느 가게인지 묻고, 없으면 만드는 곳을 알려 준다", async () => {
    const { app, prisma, owner, store } = await setup();
    await createTestStore(prisma, store.sellerId, {
      name: "둘째 가게",
      businessNo: "111-11-11111",
    });
    const ask = await owner.fail("get_shop");
    expect(ask).toContain("store_id");
    expect(ask).toContain("둘째 가게");
    expect(await owner.do("get_shop", { store_id: store.id })).toContain("구름 케이크");
    const newcomer = await aiOf(app, "seller", (await createTestSeller(prisma)).id);
    expect(await newcomer.fail("get_shop")).toContain("/store/create");
  });

  it("도구마다 위에서 한 번은 불러 봤다", () => {
    const mcp = getTestApp().get(AiMcpService);
    const all = (["seller", "consumer"] as const).flatMap((audience) =>
      mcp.listTools(audience).map((tool) => `${audience}.${tool.name}`),
    );
    // 웹이 보여 주는 둘(send_quote_request·book_cake)은 목록에 없지만 위에서 불렀다
    expect(all).not.toContain("consumer.book_cake");
    expect([...called].sort()).toEqual(
      [...all, "consumer.book_cake", "consumer.send_quote_request"].sort(),
    );
  });
});
