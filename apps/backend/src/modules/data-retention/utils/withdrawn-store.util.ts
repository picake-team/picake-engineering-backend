import { Prisma, QuoteRequestStatus } from "@apps/backend/infra/database/prisma/generated/client";
import {
  EMPTIED_STORE_BUSINESS_NO,
  EMPTIED_STORE_NAME,
} from "@apps/backend/modules/data-retention/constants/data-retention.constants";
import { NOT_DEMO_STORE_WHERE } from "@apps/backend/modules/store/constants/store.constants";

/** 거래 기록(스토어명·상호·대표자·사업자등록번호·개업일자·주소·상품)이 아닌 것은 탈퇴하면 바로 지운다 */
const NOT_ORDER_RECORD = {
  logoImageUrl: null,
  description: null,
  phoneNumber: null,
  bankAccountNumber: null,
  bankName: null,
  accountHolderName: null,
  kakaoChannelId: null,
  instagramId: null,
  permissionManagementNumber: null,
  naverPlaceId: null,
  naverPlaceConnectedAt: null,
  calendarFeedToken: null,
  likeCount: 0,
} satisfies Prisma.StoreUncheckedUpdateManyInput;

const NO_IDENTITY = {
  ...NOT_ORDER_RECORD,
  name: EMPTIED_STORE_NAME,
  businessNo: EMPTIED_STORE_BUSINESS_NO,
  representativeName: "",
  openingDate: "",
  businessName: "",
  address: null,
  roadAddress: null,
  detailAddress: null,
  zonecode: null,
  latitude: null,
  longitude: null,
} satisfies Prisma.StoreUncheckedUpdateManyInput;

/** 상품 설명(사장님 편집기 HTML)에 넣은 사진 주소 */
const photosInHtml = (html: string | null): string[] =>
  [...(html ?? "").matchAll(/<img[^>]+src="([^"]+)"/g)].map((match) => match[1]);

/**
 * 가게·사업자 정보와 상품까지 비운다 — 주문이 없던 스토어는 탈퇴할 때, 있던 스토어는 보관 기간(5년)이 지났을 때.
 * 스토어 줄은 남긴다: 지우면 주문까지 함께 지워지고(onDelete: Cascade), 견적·대화 화면은 가게 줄이 없으면 입점 전 가게로 읽는다.
 * 주문된 상품도 같은 까닭으로 판매자 표시(제조사·소재지·고객센터)만 비운다. @returns 지울 사진 주소
 */
export async function emptyWithdrawnStores(
  tx: Prisma.TransactionClient,
  storeIds: string[],
): Promise<string[]> {
  if (storeIds.length === 0) return [];
  const where = { storeId: { in: storeIds } };
  const unordered = await tx.product.findMany({
    where: { ...where, orders: { none: {} } },
    select: { id: true, images: true, detailDescription: true },
  });
  await tx.product.deleteMany({ where: { id: { in: unordered.map((p) => p.id) } } });
  await tx.product.updateMany({
    where,
    data: { productNoticeProducer: "", productNoticeAddress: "", productNoticeCustomerService: "" },
  });
  await tx.shop.updateMany({ where, data: { name: EMPTIED_STORE_NAME } });
  await tx.store.updateMany({ where: { id: { in: storeIds } }, data: NO_IDENTITY });
  return unordered.flatMap((p) => [...p.images, ...photosInHtml(p.detailDescription)]);
}

/**
 * 탈퇴한 사장님의 스토어 정리(판매자 처리방침 제5조 3항). 예시 스토어는 `removeDemoStores`가 따로 지운다.
 * - 정산 계좌·연락처·카카오채널·인스타그램·로고·소개·소식·하트·방문 기록을 바로 지운다. 견적에 적어 보낸 연락할 곳도 같다
 * - 주문이 있던 스토어의 이름·사업자 정보·주소·상품은 거래 기록이라 5년 남기고(손님에게는 없는 가게), 없던 스토어는 모두 비운다
 * - 아직 답하지 않은 견적 요청은 "어려워요"로 돌려, 손님이 답이 올 수 없는 가게를 기다리지 않게 한다
 * 사진 파일은 커밋 뒤 부르는 쪽이 지운다. @returns 지울 사진 주소
 */
export async function closeStoresOfWithdrawnSeller(
  tx: Prisma.TransactionClient,
  sellerId: string,
  now: Date,
): Promise<string[]> {
  const stores = await tx.store.findMany({
    where: { sellerId, ...NOT_DEMO_STORE_WHERE },
    select: { id: true, logoImageUrl: true, _count: { select: { orders: true } } },
  });
  if (stores.length === 0) return [];
  const where = { storeId: { in: stores.map((s) => s.id) } };

  const feeds = await tx.storeFeed.findMany({ where, select: { imageUrls: true } });
  await tx.storeFeed.deleteMany({ where });
  await tx.storeLike.deleteMany({ where });
  await tx.storeLinkVisit.deleteMany({ where });
  await tx.storeVisit.deleteMany({ where });
  await tx.quote.updateMany({ where: { target: where }, data: { contacts: [] } });
  await tx.quoteRequestStore.updateMany({ where, data: { phone: null, placeUrl: null } });
  await tx.quoteRequestStore.updateMany({
    where: {
      ...where,
      declinedAt: null,
      quote: { is: null },
      quoteRequest: { status: QuoteRequestStatus.OPEN },
    },
    data: { declinedAt: now },
  });
  await tx.store.updateMany({ where: { id: where.storeId }, data: NOT_ORDER_RECORD });
  const productPhotos = await emptyWithdrawnStores(
    tx,
    stores.filter((s) => s._count.orders === 0).map((s) => s.id),
  );
  return [
    ...stores.map((s) => s.logoImageUrl),
    ...feeds.flatMap((f) => f.imageUrls),
    ...productPhotos,
  ].filter((url): url is string => !!url);
}
