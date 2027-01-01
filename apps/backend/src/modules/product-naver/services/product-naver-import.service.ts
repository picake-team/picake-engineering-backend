import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import { cutText } from "@apps/backend/common/utils/storable-text.util";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { StoreOwnershipUtil } from "@apps/backend/modules/store/utils/store-ownership.util";
import { NaverPlaceService } from "@apps/backend/modules/naver-place/naver-place.service";
import { NaverBookingService } from "@apps/backend/modules/naver-place/naver-booking.service";
import { UploadService } from "@apps/backend/modules/upload/upload.service";
import {
  NAVER_BOOKING_ERROR_MESSAGES,
  NAVER_PRODUCT_WARNINGS,
} from "@apps/backend/modules/naver-place/constants/naver-booking.constants";
import {
  NaverBookingItem,
  NaverBookingOption,
  toNaverImageUrl,
  toSmartstoreImageUrl,
} from "@apps/backend/modules/naver-place/utils/naver-booking-parser.util";
import {
  detectSizeHint,
  NaverProductSuggestion,
  toNaverOptionProductSuggestion,
  toNaverProductSuggestion,
} from "@apps/backend/modules/naver-place/utils/naver-product-suggestion.util";
import type { NaverPlaceInfo } from "@apps/backend/modules/naver-place/utils/naver-place-parser.util";
import {
  NAVER_OPTION_ITEM_KEY_REGEX,
  NAVER_PRODUCT_ITEM_KEY_REGEX,
  NAVER_PRODUCT_SUMMARY_LENGTH,
  PRODUCT_NAVER_ERROR_MESSAGES,
} from "@apps/backend/modules/product-naver/constants/product-naver.constants";
import {
  ImportNaverImagesResponseDto,
  NaverProductDetailResponseDto,
  NaverProductListItemDto,
  NaverProductListResponseDto,
  NaverProductSource,
} from "@apps/backend/modules/product-naver/dto/product-naver.dto";
import { parseMenuPrice } from "@apps/backend/modules/product-naver/utils/naver-menu-price.util";

const IMAGE_EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
};

/** 스마트스토어 상품의 목록 키. 상품을 만들면 이 키로 연결해 같은 상품을 다시 가져오지 않게 한다 */
const shopItemKey = (productNo: string): string => `shop-${productNo}`;

type ResolvedItem = {
  source: NaverProductSource;
  item: NaverBookingItem;
  /** 옵션 하나를 상품으로 가져올 때의 옵션 (itemKey가 "상품ID-o옵션ID") */
  option: NaverBookingOption | null;
  /** 이 상품(또는 옵션)으로 가져올 수 있는 사진 */
  imageUrls: string[];
  fetchedAt: Date;
  businessId: string | null;
  businessTypeId: number | null;
};

/**
 * 네이버 상품 가져오기 서비스
 *
 * 스토어에 연결한 네이버 매장에서 상품을 읽어 상품 등록·수정 화면에 채울 제안값을 만든다.
 * 저장은 하지 않는다(판매자가 고른 값을 상품 등록·수정 버튼으로 저장한다).
 * 네이버 예약을 쓰는 매장은 예약 상품·옵션을, 아니면 플레이스 메뉴(이름·가격·설명·사진)를 읽는다.
 * 매장에 스마트스토어가 연결돼 있으면 매장 페이지에 같이 온 상품(이름·대표 사진·가격)도 보인다.
 */
@Injectable()
export class ProductNaverImportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly naverPlaceService: NaverPlaceService,
    private readonly naverBookingService: NaverBookingService,
    private readonly uploadService: UploadService,
  ) {}

  /**
   * 연결한 네이버 매장의 상품 목록: 예약 상품 → 스마트스토어 상품 → 메뉴.
   * 예약을 쓰는 매장의 메뉴는 예약 상품과 겹쳐서 넣지 않는다.
   */
  async listForSeller(
    storeId: string,
    user: JwtVerifiedPayload,
  ): Promise<NaverProductListResponseDto> {
    const place = await this.getConnectedPlace(storeId, user);
    const { bookingBusinessId, shop, menus } = place.info;

    const booking = bookingBusinessId
      ? await this.naverBookingService.listItems(bookingBusinessId)
      : null;
    const linked = await this.findLinkedProducts(storeId, [
      ...(booking?.items ?? []).map((i) => i.bizItemId),
      ...shop.items.map((i) => shopItemKey(i.productNo)),
    ]);

    const items: NaverProductListItemDto[] = [
      ...(booking?.items ?? []).map((i) => ({
        itemKey: i.bizItemId,
        source: NaverProductSource.BOOKING,
        name: i.name,
        summary: this.summarize(i.desc),
        priceText: null,
        price: null,
        sizeHint: null,
        imageUrl: i.imageUrls[0] ?? null,
        isClosed: i.isClosed,
        linkedProduct: linked.get(i.bizItemId) ?? null,
      })),
      ...shop.items.map((i) => ({
        itemKey: shopItemKey(i.productNo),
        source: NaverProductSource.SMARTSTORE,
        name: i.name,
        summary: null,
        priceText: i.price === null ? null : `${i.price.toLocaleString("ko-KR")}원`,
        price: i.price,
        sizeHint: detectSizeHint(i.name),
        imageUrl: toNaverImageUrl(i.imageUrl),
        isClosed: false,
        linkedProduct: linked.get(shopItemKey(i.productNo)) ?? null,
      })),
      ...(booking ? [] : menus).map((m, index) => ({
        itemKey: `menu-${index}`,
        source: NaverProductSource.MENU,
        name: m.name,
        summary: this.summarize(m.description),
        priceText: m.price,
        price: parseMenuPrice(m.price),
        sizeHint: detectSizeHint(m.name),
        imageUrl: toNaverImageUrl(m.imageUrl),
        isClosed: false,
        linkedProduct: null,
      })),
    ];

    const warnings: string[] = [];
    if (shop.items.length > 0) {
      warnings.push(NAVER_PRODUCT_WARNINGS.SMARTSTORE_BASIC);
      if (shop.total > shop.items.length) {
        warnings.push(NAVER_PRODUCT_WARNINGS.SMARTSTORE_PARTIAL(shop.items.length, shop.total));
      }
    } else if (!booking) {
      warnings.push(NAVER_PRODUCT_WARNINGS.NO_BOOKING);
    }

    return {
      source: items[0]?.source ?? NaverProductSource.MENU,
      fetchedAt: (booking?.fetchedAt ?? place.fetchedAt).toISOString(),
      items,
      warnings,
    };
  }

  /** 상품 1개의 등록 제안값 (예약 상품은 옵션까지) */
  async detailForSeller(
    storeId: string,
    itemKey: string,
    user: JwtVerifiedPayload,
  ): Promise<NaverProductDetailResponseDto> {
    const resolved = await this.resolveItem(storeId, itemKey, user);
    const { item, source } = resolved;

    let suggestion: NaverProductSuggestion;
    if (resolved.option) {
      suggestion = toNaverOptionProductSuggestion(item, resolved.option);
    } else if (source === NaverProductSource.BOOKING) {
      const result = await this.naverBookingService.getItemOptions(
        resolved.businessId as string,
        item.bizItemId,
        resolved.businessTypeId,
      );
      suggestion = toNaverProductSuggestion(item, result.options, result.status);
    } else {
      const base = toNaverProductSuggestion(item, []);
      suggestion = {
        ...base,
        warnings: [
          source === NaverProductSource.SMARTSTORE
            ? NAVER_PRODUCT_WARNINGS.SMARTSTORE_BASIC
            : NAVER_PRODUCT_WARNINGS.NO_BOOKING,
          ...base.warnings.filter((w) => w !== NAVER_PRODUCT_WARNINGS.NO_OPTIONS),
        ],
      };
    }

    // 이미 연결한 Picake 상품 (이 상품, 그리고 옵션을 하나씩 가져온 상품)
    const optionKeys = suggestion.options.map((o) => `${item.bizItemId}-o${o.optionId}`);
    const linkedMap =
      source === NaverProductSource.MENU
        ? new Map<string, { id: string; name: string }>()
        : await this.findLinkedProducts(storeId, [itemKey, ...optionKeys]);

    return {
      itemKey,
      source,
      fetchedAt: resolved.fetchedAt.toISOString(),
      name: suggestion.name,
      description: suggestion.description,
      precautions: suggestion.precautions,
      imageUrls: suggestion.imageUrls,
      options: suggestion.options.map((o, i) => ({
        ...o,
        linkedProduct: linkedMap.get(optionKeys[i]) ?? null,
      })),
      menuLike: suggestion.menuLike,
      suggestedSalePrice: suggestion.suggestedSalePrice,
      sizeHint: source === NaverProductSource.BOOKING ? null : detectSizeHint(item.name),
      isClosed: suggestion.isClosed,
      soldOutOptionNames: suggestion.soldOutOptionNames,
      linkedProduct: linkedMap.get(itemKey) ?? null,
      warnings: suggestion.warnings,
    };
  }

  /**
   * 판매자가 고른 네이버 사진을 Picake 저장소로 옮긴다.
   * 사진 주소는 판매자가 보내지 않고, 서버가 네이버에서 다시 읽은 상품 사진 중 순번으로 고른다.
   */
  async importImagesForSeller(
    storeId: string,
    itemKey: string,
    indexes: number[],
    user: JwtVerifiedPayload,
  ): Promise<ImportNaverImagesResponseDto> {
    const { imageUrls } = await this.resolveItem(storeId, itemKey, user);
    return await this.copyImages(imageUrls, [...new Set(indexes)]);
  }

  /**
   * 사장님이 올린 스마트스토어 엑셀에 적힌 사진을 Picake 저장소로 옮긴다(네이버 매장 연결 없이).
   * 주소를 화면에서 받으므로 스마트스토어 사진 서버 것만 통과시킨다(다른 주소로 넘기는 응답은 `downloadImage`가 따라가지 않음).
   */
  async importSmartstoreFileImagesForSeller(
    storeId: string,
    imageUrls: string[],
    user: JwtVerifiedPayload,
  ): Promise<ImportNaverImagesResponseDto> {
    await StoreOwnershipUtil.verifyStoreOwnership(this.prisma, storeId, user.sub);
    return await this.copyImages(
      imageUrls.map(toSmartstoreImageUrl),
      imageUrls.map((_, index) => index),
    );
  }

  private async copyImages(
    imageUrls: (string | null)[],
    indexes: number[],
  ): Promise<ImportNaverImagesResponseDto> {
    const urls: string[] = [];
    const failedIndexes: number[] = [];
    for (const index of indexes) {
      const imageUrl = imageUrls[index];
      if (!imageUrl) {
        failedIndexes.push(index);
        continue;
      }
      try {
        const { buffer, mimetype } = await this.naverBookingService.downloadImage(imageUrl);
        const ext = IMAGE_EXTENSIONS[mimetype];
        if (!ext) {
          failedIndexes.push(index);
          continue;
        }
        const url = await this.uploadService.uploadFile({
          originalname: `naver-product-${index + 1}.${ext}`,
          mimetype,
          buffer,
        });
        urls.push(url);
      } catch {
        failedIndexes.push(index);
      }
    }

    if (urls.length === 0) {
      throw new BadRequestException(NAVER_BOOKING_ERROR_MESSAGES.IMAGE_FAILED);
    }
    return { urls, failedIndexes };
  }

  /** itemKey로 네이버 상품 1개를 찾는다 (목록은 캐시를 쓴다) */
  async resolveItem(
    storeId: string,
    itemKey: string,
    user: JwtVerifiedPayload,
  ): Promise<ResolvedItem> {
    if (!NAVER_PRODUCT_ITEM_KEY_REGEX.test(itemKey)) {
      throw new BadRequestException(PRODUCT_NAVER_ERROR_MESSAGES.ITEM_KEY_INVALID);
    }
    const place = await this.getConnectedPlace(storeId, user);

    if (itemKey.startsWith("menu-")) {
      const menu = place.info.menus[Number(itemKey.slice("menu-".length))];
      if (!menu) throw new NotFoundException(NAVER_BOOKING_ERROR_MESSAGES.ITEM_NOT_FOUND);
      return this.simpleItem(NaverProductSource.MENU, itemKey, place.fetchedAt, {
        name: menu.name,
        description: menu.description,
        price: parseMenuPrice(menu.price),
        imageUrl: menu.imageUrl,
      });
    }

    if (itemKey.startsWith("shop-")) {
      const item = place.info.shop.items.find((i) => shopItemKey(i.productNo) === itemKey);
      if (!item) throw new NotFoundException(NAVER_BOOKING_ERROR_MESSAGES.ITEM_NOT_FOUND);
      return this.simpleItem(NaverProductSource.SMARTSTORE, itemKey, place.fetchedAt, {
        name: item.name,
        description: null,
        price: item.price,
        imageUrl: item.imageUrl,
      });
    }

    const businessId = place.info.bookingBusinessId;
    if (!businessId) throw new NotFoundException(NAVER_BOOKING_ERROR_MESSAGES.ITEM_NOT_FOUND);
    const optionKey = itemKey.match(NAVER_OPTION_ITEM_KEY_REGEX);
    const bizItemId = optionKey ? optionKey[1] : itemKey;
    const { items, fetchedAt } = await this.naverBookingService.listItems(businessId);
    const item = items.find((i) => i.bizItemId === bizItemId);
    if (!item) throw new NotFoundException(NAVER_BOOKING_ERROR_MESSAGES.ITEM_NOT_FOUND);

    let option: NaverBookingOption | null = null;
    if (optionKey) {
      const result = await this.naverBookingService.getItemOptions(
        businessId,
        bizItemId,
        place.info.bookingBusinessTypeId,
      );
      option = result.options?.find((o) => o.optionId === optionKey[2]) ?? null;
      if (!option) throw new NotFoundException(NAVER_BOOKING_ERROR_MESSAGES.ITEM_NOT_FOUND);
    }
    return {
      source: NaverProductSource.BOOKING,
      item,
      option,
      imageUrls: option?.imageUrl ? [option.imageUrl] : item.imageUrls,
      fetchedAt,
      businessId,
      businessTypeId: place.info.bookingBusinessTypeId,
    };
  }

  /** 옵션이 없는 네이버 상품(스마트스토어·메뉴)을 예약 상품과 같은 모양으로 */
  private simpleItem(
    source: NaverProductSource,
    itemKey: string,
    fetchedAt: Date,
    value: {
      name: string;
      description: string | null;
      price: number | null;
      imageUrl: string | null;
    },
  ): ResolvedItem {
    const imageUrl = toNaverImageUrl(value.imageUrl);
    const imageUrls = imageUrl ? [imageUrl] : [];
    return {
      source,
      option: null,
      imageUrls,
      fetchedAt,
      businessId: null,
      businessTypeId: null,
      item: {
        bizItemId: itemKey,
        name: value.name,
        desc: value.description,
        price: value.price,
        subType: null,
        requiresOption: false,
        isClosed: false,
        precautions: [],
        imageUrls,
      },
    };
  }

  private async getConnectedPlace(
    storeId: string,
    user: JwtVerifiedPayload,
  ): Promise<{ info: NaverPlaceInfo; fetchedAt: Date }> {
    const store = await StoreOwnershipUtil.verifyStoreOwnership(this.prisma, storeId, user.sub, {
      naverPlaceId: true,
    });
    if (!store.naverPlaceId) {
      throw new BadRequestException(NAVER_BOOKING_ERROR_MESSAGES.NOT_CONNECTED);
    }
    return await this.naverPlaceService.getPlace(store.naverPlaceId);
  }

  private async findLinkedProducts(
    storeId: string,
    bizItemIds: string[],
  ): Promise<Map<string, { id: string; name: string }>> {
    if (bizItemIds.length === 0) return new Map();
    const products = await this.prisma.product.findMany({
      where: { storeId, naverBizItemId: { in: bizItemIds } },
      select: { id: true, name: true, naverBizItemId: true },
    });
    return new Map(
      products
        .filter((p) => p.naverBizItemId)
        .map((p) => [p.naverBizItemId as string, { id: p.id, name: p.name }]),
    );
  }

  private summarize(text: string | null): string | null {
    if (!text) return null;
    const oneLine = text.replace(/\s+/g, " ").trim();
    return oneLine.length > NAVER_PRODUCT_SUMMARY_LENGTH
      ? `${cutText(oneLine, NAVER_PRODUCT_SUMMARY_LENGTH)}…`
      : oneLine;
  }
}
