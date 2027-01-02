import { describe, expect, it, vi } from "vitest";

import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";

import { ORDER_ERROR_MESSAGES } from "@apps/backend/modules/order/constants/order.constants";
import { CreateOrderRequestDto } from "@apps/backend/modules/order/dto/order-create.dto";
import { OrderCreateService } from "@apps/backend/modules/order/services/order-create.service";
import { OrderMapperUtil } from "@apps/backend/modules/order/utils/order-mapper.util";
import type { OrderLifecycleHookService } from "@apps/backend/modules/order/services/order-lifecycle-hook.service";
import { StoreDemoService } from "@apps/backend/modules/store/services/store-demo.service";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestConsumer,
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/**
 * 유닛테스트(order-create.service.spec.ts)는 Prisma를 전부 mock 처리해서
 * "재고/상태에 따라 어떤 예외를 던지는가" 같은 순수 로직만 검증합니다.
 * 여기서는 실제 Postgres에 붙여서, mock으로는 절대 못 잡는
 * "DB 제약과 트랜잭션이 실제로 우리가 기대한 대로 동작하는가"만 검증합니다.
 */
describe("OrderCreateService (integration)", () => {
  function buildDto(productId: string, overrides: Partial<CreateOrderRequestDto> = {}) {
    return {
      pickupDate: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
      productId,
      productName: "테스트 케이크",
      productImages: [],
      totalQuantity: 1,
      totalPrice: 30000,
      storeName: "테스트 스토어",
      pickupAddress: "서울특별시 강남구 역삼동",
      pickupRoadAddress: "서울특별시 강남구 테헤란로 1",
      pickupZonecode: "06234",
      pickupLatitude: 37.5,
      pickupLongitude: 127.03,
      items: [{ quantity: 1 }],
      ...overrides,
    } as CreateOrderRequestDto;
  }

  async function setupProduct() {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const product = await createTestProduct(prisma, store.id);
    const consumer = await createTestConsumer(prisma);
    return { prisma, product, consumer };
  }

  function buildService(prisma = getTestPrisma()) {
    const lifecycleHook = {
      afterOrderStatusTransition: vi.fn(),
    } as unknown as OrderLifecycleHookService;
    return new OrderCreateService(prisma, lifecycleHook);
  }

  it("주문번호 순번은 예시 가게(예시 스토어·심사용 가게)의 예시 주문을 세지 않는다", async () => {
    const { prisma, product, consumer } = await setupProduct();
    // 예시 스토어를 열면 오늘 날짜 예시 주문이 생긴다. 지워지면 수가 줄어 순번이 겹치므로 세지 않는다
    const demoSeller = await createTestSeller(prisma);
    await new StoreDemoService(prisma).openForSeller(demoSeller.id);

    await buildService(prisma).createOrderForUser(consumer.id, buildDto(product.id));
    const order = await prisma.order.findFirstOrThrow({ where: { productId: product.id } });
    expect(order.orderNumber).toMatch(/^ORD-\d{8}-001$/);
  });

  it("견적 받기 상품은 예약신청을 받지 않는다(기획 I-01 2026-11-19)", async () => {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const product = await createTestProduct(prisma, store.id, {
      productType: "CUSTOM_CAKE",
      orderMethod: "QUOTE",
    });
    const consumer = await createTestConsumer(prisma);
    const service = buildService(prisma);

    await expect(service.createOrderForUser(consumer.id, buildDto(product.id))).rejects.toThrow(
      ORDER_ERROR_MESSAGES.PRODUCT_QUOTE_ONLY,
    );
    expect(await prisma.order.count({ where: { productId: product.id } })).toBe(0);
  });

  it("주문을 생성하면 orderItems까지 실제 DB에 함께 저장된다", async () => {
    const { prisma, product, consumer } = await setupProduct();
    const service = buildService(prisma);

    const result = await service.createOrderForUser(consumer.id, buildDto(product.id));

    const saved = await prisma.order.findUnique({
      where: { id: result.id },
      include: { orderItems: true },
    });

    expect(saved).not.toBeNull();
    expect(saved?.orderNumber).toMatch(/^ORD-\d{8}-\d{3}$/);
    expect(saved?.orderItems).toHaveLength(1);
    expect(saved?.orderItems[0].itemPrice).toBe(30000);
  });

  it("지름이 소수(15.5cm)인 사이즈로도 예약된다(11-16 검토 — 주문 칸이 정수라 500이던 것)", async () => {
    const { prisma, product, consumer } = await setupProduct();
    await prisma.product.update({
      where: { id: product.id },
      data: {
        cakeSizeOptions: [
          { id: "size-1", visible: "ENABLE", displayName: "1호", lengthCm: 15.5, price: 2000 },
        ],
      },
    });
    const service = buildService(prisma);

    const result = await service.createOrderForUser(
      consumer.id,
      buildDto(product.id, { totalPrice: 32000, items: [{ quantity: 1, sizeId: "size-1" }] }),
    );

    const item = await prisma.orderItem.findFirstOrThrow({ where: { orderId: result.id } });
    expect(item.sizeLengthCm).toBe(15.5);
    expect(item.sizeDisplayName).toBe("1호");
  });

  it("지난 픽업 시각으로는 예약을 만들지 않는다(로그인 다녀온 초안 복원 등, 11-16 검토)", async () => {
    const { prisma, product, consumer } = await setupProduct();
    const service = buildService(prisma);
    const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

    await expect(
      service.createOrderForUser(consumer.id, buildDto(product.id, { pickupDate: yesterday })),
    ).rejects.toThrow(ORDER_ERROR_MESSAGES.PICKUP_IN_PAST);
    expect(await prisma.order.count({ where: { consumerId: consumer.id } })).toBe(0);
  });

  it("같은 날짜에 동시에 여러 건이 들어와도 주문번호 unique 제약을 재시도로 통과해 전부 성공한다", async () => {
    const { prisma, product, consumer } = await setupProduct();
    const service = buildService(prisma);

    // order-create.service.ts는 주문번호를 "당일 주문 수 + 1"로 계산하고,
    // unique 제약(P2002) 충돌 시 재시도한다. 동시 요청에서 이 재시도가 실제로
    // 동작해 주문번호가 겹치지 않는지는 mock으로는 검증할 수 없다.
    const concurrentRequests = 5;
    const results = await Promise.all(
      Array.from({ length: concurrentRequests }, () =>
        service.createOrderForUser(consumer.id, buildDto(product.id)),
      ),
    );

    const orders = await prisma.order.findMany({
      where: { id: { in: results.map((r) => r.id) } },
    });

    const orderNumbers = orders.map((o) => o.orderNumber);
    expect(orderNumbers).toHaveLength(concurrentRequests);
    expect(new Set(orderNumbers).size).toBe(concurrentRequests);
  });

  it("하루 예약 수: 손님 한 명 10건, 가입한 번호가 아닌 같은 번호로는 여러 계정을 합쳐 3건", async () => {
    const { prisma, product, consumer } = await setupProduct();
    const service = buildService(prisma);
    const reserve = (consumerId: string, reservationPhone?: string) =>
      service.createOrderForUser(consumerId, buildDto(product.id, { reservationPhone }));
    const other = await createTestConsumer(prisma);
    const stranger = "01099990000";

    await reserve(consumer.id, stranger);
    await reserve(consumer.id, stranger);
    await reserve(other.id, stranger);
    await expect(reserve(other.id, stranger)).rejects.toThrow(
      ORDER_ERROR_MESSAGES.TOO_MANY_ORDERS_FOR_PHONE,
    );
    // 그 번호로 가입한 사람은 남이 적은 수와 상관없이 예약할 수 있다
    const owner = await createTestConsumer(prisma, { phone: stranger });
    await reserve(owner.id, stranger);

    for (let i = 0; i < 8; i++) await reserve(consumer.id, consumer.phone);
    await expect(reserve(consumer.id)).rejects.toThrow(ORDER_ERROR_MESSAGES.TOO_MANY_ORDERS);
    // 하루가 지나면 다시 된다(주문번호도 어제 것으로 — 오늘 순번과 겹치지 않게)
    const createdAt = new Date(Date.now() - 25 * 60 * 60 * 1000);
    for (const { id } of await prisma.order.findMany({ where: { consumerId: consumer.id } })) {
      await prisma.order.update({ where: { id }, data: { createdAt, orderNumber: `OLD-${id}` } });
    }
    await reserve(consumer.id, stranger);
  });

  it("정지·탈퇴한 사장님 가게 상품은 예약을 만들 수 없다(11-15 운영자)", async () => {
    const { prisma, product, consumer } = await setupProduct();
    const store = await prisma.store.findUniqueOrThrow({ where: { id: product.storeId } });
    await prisma.seller.update({ where: { id: store.sellerId }, data: { isActive: false } });
    const service = buildService(prisma);

    await expect(service.createOrderForUser(consumer.id, buildDto(product.id))).rejects.toThrow(
      ORDER_ERROR_MESSAGES.STORE_NOT_ORDERABLE,
    );
    expect(await prisma.order.count({ where: { storeId: product.storeId } })).toBe(0);
  });

  it("예약할 때의 환불·취소 규정을 주문에 남겨, 예약 뒤 가게가 규정을 바꿔도 그 예약에는 예약 때 규정이 보인다(2026-11-18)", async () => {
    const { prisma, product, consumer } = await setupProduct();
    const before = {
      rules: [
        { daysBeforePickup: 7, refundDescription: "100% 환불" },
        { daysBeforePickup: 0, refundDescription: "환불 불가" },
      ],
    };
    await prisma.store.update({
      where: { id: product.storeId },
      data: { refundCancellationPolicy: before },
    });

    const { id } = await buildService(prisma).createOrderForUser(consumer.id, buildDto(product.id));
    await prisma.store.update({
      where: { id: product.storeId },
      data: {
        refundCancellationPolicy: {
          rules: [{ daysBeforePickup: 0, refundDescription: "환불 불가" }],
        },
      },
    });

    const load = () =>
      prisma.order.findUniqueOrThrow({
        where: { id },
        include: OrderMapperUtil.ORDER_ITEMS_INCLUDE,
      });
    expect(OrderMapperUtil.mapToOrderResponse(await load()).storeRefundCancellationPolicy).toEqual(
      before,
    );

    // 이 칸이 생기기 전 예약(비어 있음)은 가게의 지금 규정
    await prisma.order.update({ where: { id }, data: { refundCancellationPolicy: Prisma.DbNull } });
    expect(
      OrderMapperUtil.mapToOrderResponse(await load()).storeRefundCancellationPolicy.rules,
    ).toEqual([{ daysBeforePickup: 0, refundDescription: "환불 불가" }]);
  });

  it("글로 적은 환불·취소 규정도 예약에 그대로 남고, 가게가 카드로 바꿔도 그 예약은 글 그대로다(2027-01-02)", async () => {
    const { prisma, product, consumer } = await setupProduct();
    const written = { rules: [], text: "픽업 7일 전까지 전액 환불\n그 뒤로는 환불이 어려워요" };
    await prisma.store.update({
      where: { id: product.storeId },
      data: { refundCancellationPolicy: written },
    });

    const { id } = await buildService(prisma).createOrderForUser(consumer.id, buildDto(product.id));
    await prisma.store.update({
      where: { id: product.storeId },
      data: {
        refundCancellationPolicy: {
          rules: [{ daysBeforePickup: 3, refundDescription: "이날까지 취소하면 전액 환불" }],
        },
      },
    });

    const order = await prisma.order.findUniqueOrThrow({
      where: { id },
      include: OrderMapperUtil.ORDER_ITEMS_INCLUDE,
    });
    expect(OrderMapperUtil.mapToOrderResponse(order).storeRefundCancellationPolicy).toEqual(
      written,
    );
  });

  it("응답을 놓치고 같은 보내기 번호로 다시 누르면 앞에 만든 예약을 돌려준다(12-23 검토)", async () => {
    const { prisma, product, consumer } = await setupProduct();
    const service = buildService(prisma);
    const dto = buildDto(product.id, { clientRequestId: "r1797984575510abcd" });

    const first = await service.createOrderForUser(consumer.id, dto);
    // 그사이 가게가 판매를 멈춰도 이미 만든 예약은 그대로 돌려준다
    await prisma.product.update({ where: { id: product.id }, data: { salesStatus: "DISABLE" } });
    expect(await service.createOrderForUser(consumer.id, dto)).toEqual({ id: first.id });
    await prisma.product.update({ where: { id: product.id }, data: { salesStatus: "ENABLE" } });
    expect(await prisma.order.count({ where: { consumerId: consumer.id } })).toBe(1);

    // 동시에 세 번 눌려도 하나
    const same = buildDto(product.id, { clientRequestId: "r1797984575511abcd" });
    const ids = await Promise.all(
      [1, 2, 3].map(() => service.createOrderForUser(consumer.id, same).then((r) => r.id)),
    );
    expect(new Set(ids).size).toBe(1);

    // 새 번호면 같은 내용이라도 새 예약(일부러 두 번 주문)
    const next = await service.createOrderForUser(
      consumer.id,
      buildDto(product.id, { clientRequestId: "r1797984575512abcd" }),
    );
    expect(next.id).not.toBe(first.id);
    expect(await prisma.order.count({ where: { consumerId: consumer.id } })).toBe(3);
  });
});
