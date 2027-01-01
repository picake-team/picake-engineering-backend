import { ForbiddenException } from "@nestjs/common";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { describe, expect, it } from "vitest";

import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import type { LikeProductDetailService } from "@apps/backend/modules/like/services/like-product-detail.service";
import type { SellerStoreNoticeService } from "@apps/backend/modules/notification/services/seller-store-notice.service";
import { ProductDetailService } from "@apps/backend/modules/product/services/product-detail.service";
import { STORE_PRODUCT_GUIDE_MAX_LENGTH } from "@apps/backend/modules/store/constants/store.constants";
import { UpdateStoreProductGuideRequestDto } from "@apps/backend/modules/store/dto/store-product-guide.dto";
import type { StoreResponseDto } from "@apps/backend/modules/store/dto/store-detail.dto";
import { StoreUpdateService } from "@apps/backend/modules/store/services/store-update.service";
import { StoreMapperUtil } from "@apps/backend/modules/store/utils/store-mapper.util";
import { getTestPrisma } from "@apps/backend/test/integration/db";
import {
  createTestProduct,
  createTestSeller,
  createTestStore,
} from "@apps/backend/test/integration/factories";

/** 모든 상품에 같은 안내: 스토어에 한 번 적으면 그 스토어 모든 상품 상세에 보인다 */
describe("모든 상품에 같은 안내 (integration)", () => {
  async function setup() {
    const prisma = getTestPrisma();
    const seller = await createTestSeller(prisma);
    const store = await createTestStore(prisma, seller.id);
    const products = [
      await createTestProduct(prisma, store.id),
      await createTestProduct(prisma, store.id),
    ];
    const service = new StoreUpdateService(prisma, {} as SellerStoreNoticeService);
    const details = new ProductDetailService(prisma, {} as LikeProductDetailService);
    const user = { sub: seller.id } as JwtVerifiedPayload;
    return { prisma, seller, store, products, service, details, user };
  }

  const toDto = (productGuide: unknown) =>
    plainToInstance(UpdateStoreProductGuideRequestDto, { productGuide });

  it("저장하면 모든 상품 상세에 줄바꿈 그대로 보이고, 비우면 사라진다", async () => {
    const t = await setup();
    await t.service.updateProductGuideForSeller(
      t.store.id,
      toDto("  받으신 날 드세요.\r\n오래 두실 때는 냉동 보관해 주세요.\n"),
      t.user,
    );
    const guide = "받으신 날 드세요.\n오래 두실 때는 냉동 보관해 주세요.";
    for (const p of t.products) {
      expect((await t.details.getProductDetailForUser(p.id)).storeProductGuide).toBe(guide);
    }

    expect(await t.service.updateProductGuideForSeller(t.store.id, toDto("   "), t.user)).toEqual({
      productGuide: null,
    });
    expect(
      (await t.details.getProductDetailForUser(t.products[0].id)).storeProductGuide,
    ).toBeNull();
  });

  it("사장님 본인 스토어 응답에만 넣고 손님 스토어 응답에는 넣지 않는다", async () => {
    const t = await setup();
    await t.service.updateProductGuideForSeller(t.store.id, toDto("안내"), t.user);
    const row = await t.prisma.store.findUniqueOrThrow({ where: { id: t.store.id } });
    const seller = (await StoreMapperUtil.mapToStoreResponse(row, t.prisma, {
      sellerView: true,
    })) as StoreResponseDto;
    const customer = (await StoreMapperUtil.mapToStoreResponse(row, t.prisma)) as StoreResponseDto;
    expect(seller.productGuide).toBe("안내");
    expect("productGuide" in customer).toBe(false);
  });

  it("다른 사장님은 고칠 수 없다", async () => {
    const t = await setup();
    const other = await createTestSeller(t.prisma);
    await expect(
      t.service.updateProductGuideForSeller(t.store.id, toDto("안내"), {
        sub: other.id,
      } as JwtVerifiedPayload),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("1,000자까지, 글자만 받는다", async () => {
    expect(await validate(toDto("가".repeat(STORE_PRODUCT_GUIDE_MAX_LENGTH)))).toHaveLength(0);
    expect(await validate(toDto("가".repeat(STORE_PRODUCT_GUIDE_MAX_LENGTH + 1)))).toHaveLength(1);
    expect(await validate(toDto(null))).toHaveLength(1);
    expect(await validate(toDto(undefined))).toHaveLength(1);
  });
});
