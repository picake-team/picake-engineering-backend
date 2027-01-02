import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  Prisma,
  QuoteRequestCloseReason,
  QuoteRequestEntry,
  QuoteRequestStatus,
  QuoteRequestStoreAddedBy,
} from "@apps/backend/infra/database/prisma/generated/client";
import { DB_INT_MAX } from "@apps/backend/common/constants/db-limit.constants";
import { EnableStatus } from "@apps/backend/modules/product/constants/product.constants";
import {
  parseSizeOptions,
  sizeOptionLabel,
} from "@apps/backend/modules/product/utils/product-size-option.util";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { isAllowedUploadUrl } from "@apps/backend/modules/upload/utils/upload-url.util";
import {
  QUOTE_REQUEST_ERROR_MESSAGES,
  QUOTE_REQUEST_LIMITS,
} from "@apps/backend/modules/quote-request/constants/quote-request.constants";
import {
  CreateQuoteRequestDto,
  CreateQuoteRequestResponseDto,
  QuoteRequestStoreInputDto,
} from "@apps/backend/modules/quote-request/dto/quote-request.dto";
import { resolvePickupWindow } from "@apps/backend/modules/quote-request/utils/quote-request-time.util";
import { buildPhotoDetailsForCreate } from "@apps/backend/modules/quote-request/utils/quote-photo-detail.util";
import {
  QUOTE_REQUEST_SELECT,
  effectiveStatus,
  ongoingWhere,
  type QuoteRequestRow,
} from "@apps/backend/modules/quote-request/utils/quote-request-mapper.util";
import { OpsAlertService } from "@apps/backend/modules/ops-alert/ops-alert.service";
import { buildNewQuoteRequestDiscordMessage } from "@apps/backend/modules/quote-request/utils/quote-request-ops-message.util";
import { QuoteService } from "@apps/backend/modules/quote-request/services/quote.service";
import { CUSTOMER_ORDERABLE_STORE_WHERE } from "@apps/backend/modules/store/constants/store.constants";
import { isAnyShopBlockedByConsumer } from "@apps/backend/modules/quote-request/utils/blocked-shop.util";

type StoreSnapshot = Omit<Prisma.QuoteRequestStoreCreateManyQuoteRequestInput, "id" | "createdAt">;

/** 상품 화면에서 연 요청의 상품 */
const REQUEST_PRODUCT_SELECT = {
  id: true,
  name: true,
  salePrice: true,
  images: true,
  cakeSizeOptions: true,
  optionsVersion: true,
} satisfies Prisma.ProductSelect;
type RequestProduct = Prisma.ProductGetPayload<{ select: typeof REQUEST_PRODUCT_SELECT }>;

/** 금액을 정수 칸에 넣을 수 있게(사이즈 추가금은 소수·아주 큰 수도 저장될 수 있다) */
const toIntPrice = (won: number) => Math.min(Math.round(won), DB_INT_MAX);

/**
 * 저장할 들어온 곳. 상품이 있으면 상품 상세, 상품 없이 상품 상세로만 오면 비운다(숫자가 섞이지 않게).
 * AI가 채워 준 주소(기획 I-110)는 상품이 있어도 AI로 남긴다
 */
function resolveEntry(
  entry: QuoteRequestEntry | undefined,
  hasProduct: boolean,
): QuoteRequestEntry | null {
  if (entry === QuoteRequestEntry.AI) return entry;
  if (hasProduct) return QuoteRequestEntry.PRODUCT;
  return entry === QuoteRequestEntry.PRODUCT ? null : (entry ?? null);
}

/**
 * 견적 요청 쓰기(손님): 요청서 보내기, 요청 닫기
 */
@Injectable()
export class QuoteRequestWriteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly opsAlert: OpsAlertService,
    private readonly quoteService: QuoteService,
  ) {}

  async createForConsumer(
    consumerId: string,
    dto: CreateQuoteRequestDto,
    now: Date = new Date(),
  ): Promise<CreateQuoteRequestResponseDto> {
    // 응답을 놓치고 다시 누른 것이면 앞에 만든 요청을 돌려준다
    const already = await this.findByClientRequestId(consumerId, dto.clientRequestId);
    if (already) return already;

    const window = resolvePickupWindow(dto, now);
    if (!window.ok) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES[window.error]);
    }

    const description = dto.description?.trim() || null;
    const photoUrls = dto.photoUrls ?? [];
    if (!description && photoUrls.length === 0) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.PHOTO_OR_DESCRIPTION_REQUIRED);
    }
    // 상품 화면에서 연 요청(기획 I-01): 그 상품 사진은 업로드 주소가 아니어도(네이버에서 가져온 사진 등) 넣을 수 있다.
    // 사진 파일은 복사하지 않고 같은 주소를 쓴다 — 탈퇴로 요청 사진을 지울 때 상품이 쓰는 파일은 남긴다(UploadService.filterUnreferencedUrls)
    const product = dto.productId ? await this.resolveProduct(dto) : null;
    const productImages = new Set(product?.images ?? []);
    const foreignPhotos = photoUrls.filter(
      (url) => !productImages.has(url) && !isAllowedUploadUrl(url),
    );
    if (
      foreignPhotos.length > 0 &&
      !(await this.areDesignatedStoreProductPhotos(dto, foreignPhotos))
    ) {
      throw new BadRequestException("참고 사진은 업로드한 사진만 넣을 수 있어요.");
    }
    // 사진마다 디자인 모음에서 왔는지·무엇을 따를지(기획 I-112). 사진과 개수가 다르면 어느 사진의 정보인지 알 수 없다
    const photo = buildPhotoDetailsForCreate(photoUrls.length, dto.photoDetails);
    if (!photo) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.PHOTO_DETAILS_MISMATCH);
    }

    const size = this.resolveSize(dto, product);
    const { budgetMin, budgetMax } = this.normalizeBudget(dto.budgetMin, dto.budgetMax);
    const area = this.resolveArea(dto);
    const stores = await this.resolveStores(dto.stores ?? []);
    if (area.onlyDesignatedStores && stores.length !== 1) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.ONLY_STORE_NEEDS_ONE);
    }
    // 채팅에서 차단한 가게는 넣지 않는다 — 그 가게는 견적을 보낼 수 없는데(P-81) 요청서·연락처만 가던 것(12-22 검토).
    // 입점 전 가게(카카오 장소)도 같다 — 같은 장소는 같은 방을 쓴다(12-23 검토)
    if (
      await isAnyShopBlockedByConsumer(this.prisma, consumerId, {
        storeIds: stores.map((s) => s.storeId).filter((id): id is string => !!id),
        kakaoPlaceIds: stores.map((s) => s.kakaoPlaceId).filter((id): id is string => !!id),
      })
    ) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.BLOCKED_STORE);
    }

    const openCount = await this.prisma.quoteRequest.count({
      where: { consumerId, ...ongoingWhere(now) },
    });
    if (openCount >= QUOTE_REQUEST_LIMITS.MAX_OPEN_PER_CONSUMER) {
      throw new ConflictException(QUOTE_REQUEST_ERROR_MESSAGES.TOO_MANY_OPEN);
    }

    const data: Prisma.QuoteRequestUncheckedCreateInput = {
      consumerId,
      clientRequestId: dto.clientRequestId ?? null,
      pickupDate: dto.pickupDate,
      pickupHourFrom: dto.pickupHourFrom ?? null,
      pickupHourTo: dto.pickupHourTo ?? null,
      pickupStartAt: window.pickupStartAt,
      deadlineAt: window.deadlineAt,
      ...area,
      description,
      photoUrls,
      photoDetails: photo.photoDetails as unknown as Prisma.InputJsonValue,
      designIds: photo.designIds,
      ...size,
      quantity: dto.quantity,
      creams: [...new Set(dto.creams ?? [])],
      flavorNote: dto.flavorNote?.trim() || null,
      budgetMin,
      budgetMax,
      requestNote: dto.requestNote?.trim() || null,
      shareContact: dto.shareContact === true,
      entry: resolveEntry(dto.entry, product !== null),
      productId: product?.id ?? null,
      productName: product?.name ?? null,
      productPrice: product ? toIntPrice(product.salePrice) : null,
      stores: { createMany: { data: stores } },
    };
    let created: QuoteRequestRow;
    try {
      created = await this.prisma.quoteRequest.create({ data, select: QUOTE_REQUEST_SELECT });
    } catch (e) {
      // 같은 보내기 번호가 동시에 들어와 다른 쪽이 먼저 만들었다
      const sameRequest =
        e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002"
          ? await this.findByClientRequestId(consumerId, dto.clientRequestId)
          : null;
      if (sameRequest) return sameRequest;
      throw e;
    }

    // 운영자 알림·판매자 앱으로 보내기는 기다리지 않는다(실패해도 요청은 저장됨)
    void this.opsAlert.notifyWith("quote-request-new", (ctx) =>
      buildNewQuoteRequestDiscordMessage(created, ctx),
    );
    // 손님이 지정한 입점 가게에는 판매자 앱 채팅으로 요청서가 바로 간다(운영자 결정 2026-11-12)
    void this.quoteService.sendNewRequestToApps(created.id);

    return { id: created.id, pickupStartAt: created.pickupStartAt, deadlineAt: created.deadlineAt };
  }

  /** 이 손님이 같은 보내기 번호로 이미 만든 요청(다시 누름). 번호가 없으면(예전 화면) null */
  private async findByClientRequestId(
    consumerId: string,
    clientRequestId: string | undefined,
  ): Promise<CreateQuoteRequestResponseDto | null> {
    if (!clientRequestId) return null;
    return this.prisma.quoteRequest.findUnique({
      where: { consumerId_clientRequestId: { consumerId, clientRequestId } },
      select: { id: true, pickupStartAt: true, deadlineAt: true },
    });
  }

  /** 손님이 "요청 닫기"(되돌릴 수 없음). 견적 받는 중일 때만 */
  async closeForConsumer(
    consumerId: string,
    requestId: string,
    now: Date = new Date(),
  ): Promise<void> {
    const row = await this.prisma.quoteRequest.findFirst({
      where: { id: requestId, consumerId },
      select: { id: true, status: true, closeReason: true, deadlineAt: true },
    });
    if (!row) {
      throw new NotFoundException(QUOTE_REQUEST_ERROR_MESSAGES.NOT_FOUND);
    }
    if (effectiveStatus(row, now).status !== QuoteRequestStatus.OPEN) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.NOT_OPEN);
    }

    // 동시에 마감 처리된 경우를 막으려고 OPEN일 때만 바꾼다
    const { count } = await this.prisma.quoteRequest.updateMany({
      where: { id: requestId, consumerId, status: QuoteRequestStatus.OPEN },
      data: {
        status: QuoteRequestStatus.CLOSED,
        closeReason: QuoteRequestCloseReason.CONSUMER,
        closedAt: now,
      },
    });
    if (count === 0) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.NOT_OPEN);
    }
    await this.quoteService.retireRequestCards(requestId);
  }

  /**
   * 업로드 주소가 아닌 사진이 모두 이 요청을 받는 가게의 노출 중인 상품 사진인지.
   * 상품 화면에서 쓰던 요청서를 다른 가게 화면에서 이어 쓰면 가게가 늘어 productId는 보내지 않지만
   * 그 상품 사진은 남는다(기획 I-01) — 그때도 보낼 수 있게 한다
   */
  private async areDesignatedStoreProductPhotos(
    dto: CreateQuoteRequestDto,
    urls: string[],
  ): Promise<boolean> {
    const storeIds = [
      ...new Set((dto.stores ?? []).map((s) => s.storeId).filter((id): id is string => !!id)),
    ];
    if (storeIds.length === 0) return false;
    const products = await this.prisma.product.findMany({
      where: {
        storeId: { in: storeIds },
        visibilityStatus: EnableStatus.ENABLE,
        images: { hasSome: urls },
      },
      select: { images: true },
    });
    const known = new Set(products.flatMap((p) => p.images));
    return urls.every((url) => known.has(url));
  }

  /**
   * 상품 화면에서 연 요청의 상품: 손님에게 보이는 상품이고, "이 가게에만"으로 넣은 가게 하나의 상품이어야 한다.
   * 주문 받는 방법(예약/견적)은 보지 않는다 — 화면을 연 사이 사장님이 바꿔도 요청은 보낼 수 있게
   */
  private async resolveProduct(dto: CreateQuoteRequestDto): Promise<RequestProduct> {
    const stores = dto.stores ?? [];
    const storeId = stores.length === 1 ? stores[0].storeId : undefined;
    if (!dto.onlyDesignatedStores || !storeId) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.PRODUCT_MISMATCH);
    }
    const product = await this.prisma.product.findFirst({
      where: { id: dto.productId, storeId, visibilityStatus: EnableStatus.ENABLE },
      select: REQUEST_PRODUCT_SELECT,
    });
    if (!product) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.PRODUCT_MISMATCH);
    }
    // 사장님이 크기 ID는 그대로 두고 이름·값만 바꿀 수 있어 상품 예약처럼 버전을 견준다
    if ((dto.productOptionsVersion ?? product.optionsVersion) !== product.optionsVersion) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.PRODUCT_CHANGED);
    }
    return product;
  }

  /**
   * 크기는 셋 중 꼭 하나: 정해 둔 여섯 칸(size) · 그 상품에 사장님이 적은 크기(productSizeId) · 직접 적은 크기(sizeText).
   * 사장님이 적은 크기는 지금 손님에게 보이는 것만 받고, 이름과 값을 보낼 때 그대로 남긴다(뒤에 상품을 고쳐도 요청서는 그대로)
   */
  private resolveSize(
    dto: CreateQuoteRequestDto,
    product: RequestProduct | null,
  ): Pick<
    Prisma.QuoteRequestUncheckedCreateInput,
    "size" | "productSizeId" | "productSizeLabel" | "productSizePrice" | "sizeText"
  > {
    // 한 줄로 보이는 글이라 줄바꿈·이어진 빈칸은 빈칸 하나로
    const sizeText = dto.sizeText?.replace(/\s+/g, " ").trim() || null;
    if ([dto.size, dto.productSizeId, sizeText].filter(Boolean).length !== 1) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.SIZE_REQUIRED);
    }
    if (!dto.productSizeId) return { size: dto.size ?? null, sizeText };
    if (!product) throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.PRODUCT_MISMATCH);

    const option = parseSizeOptions(product.cakeSizeOptions).find(
      (o) => o.id === dto.productSizeId && o.visible === EnableStatus.ENABLE,
    );
    if (!option) throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.SIZE_CHANGED);
    return {
      productSizeId: option.id,
      productSizeLabel: sizeOptionLabel(option),
      productSizePrice: toIntPrice(product.salePrice + option.price),
    };
  }

  /** 예산: 1만원 단위. 둘 다 없으면 안 정함, 최소만 있으면 "N만원 이상", 최대만 있으면 "N만원까지" */
  private normalizeBudget(min?: number | null, max?: number | null) {
    const { BUDGET_MIN, BUDGET_MAX, BUDGET_STEP } = QUOTE_REQUEST_LIMITS;
    const ends = [min, max].filter((v): v is number => v !== undefined && v !== null);
    const valid =
      ends.every((v) => v % BUDGET_STEP === 0 && v >= BUDGET_MIN && v <= BUDGET_MAX) &&
      (ends.length < 2 || ends[0] <= ends[1]);
    if (!valid) throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.BUDGET_INVALID);
    return { budgetMin: min ?? null, budgetMax: max ?? null };
  }

  /** 받을 동네와 거리. "이 가게에만"이면 저장하지 않는다 */
  private resolveArea(dto: CreateQuoteRequestDto) {
    if (dto.onlyDesignatedStores) {
      return {
        onlyDesignatedStores: true,
        areaName: null,
        areaSido: null,
        areaFullName: null,
        areaLatitude: null,
        areaLongitude: null,
        distanceKm: null,
      };
    }

    const areaName = dto.areaName?.trim();
    if (!areaName || dto.areaLatitude == null || dto.areaLongitude == null) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.AREA_REQUIRED);
    }
    const hasKm = dto.distanceKm !== undefined && dto.distanceKm !== null;
    if (hasKm === Boolean(dto.wholeSido)) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.DISTANCE_REQUIRED);
    }
    const areaSido = dto.areaSido?.trim() || null;
    if (dto.wholeSido && !areaSido) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.SIDO_REQUIRED);
    }

    return {
      onlyDesignatedStores: false,
      areaName,
      areaSido,
      // 예전 화면은 보내지 않는다(그때는 시·도 + 동 이름으로 보인다)
      areaFullName: dto.areaFullName?.trim() || null,
      areaLatitude: dto.areaLatitude!,
      areaLongitude: dto.areaLongitude!,
      distanceKm: hasKm ? dto.distanceKm! : null,
    };
  }

  /** 넣은 가게를 저장할 모양으로. Picake 가게는 지금 가게 정보로 이름·주소를 채운다 */
  private async resolveStores(inputs: QuoteRequestStoreInputDto[]): Promise<StoreSnapshot[]> {
    const storeIds: string[] = [];
    const placeIds: string[] = [];
    for (const input of inputs) {
      const hasStore = Boolean(input.storeId);
      const hasPlace = Boolean(input.kakaoPlaceId);
      if (hasStore === hasPlace || (hasPlace && !input.name?.trim())) {
        throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.STORE_TARGET_INVALID);
      }
      if (hasStore) storeIds.push(input.storeId!);
      else placeIds.push(input.kakaoPlaceId!);
    }
    if (new Set(storeIds).size !== storeIds.length || new Set(placeIds).size !== placeIds.length) {
      throw new BadRequestException(QUOTE_REQUEST_ERROR_MESSAGES.DUPLICATE_STORE);
    }

    const found = storeIds.length
      ? await this.prisma.store.findMany({
          // 정지·탈퇴한 사장님 가게와 예시 스토어는 견적을 물을 수 없다(손님 목록에서도 빠짐)
          where: { id: { in: storeIds }, ...CUSTOMER_ORDERABLE_STORE_WHERE },
          select: {
            id: true,
            name: true,
            roadAddress: true,
            address: true,
            latitude: true,
            longitude: true,
            phoneNumber: true,
          },
        })
      : [];
    if (found.length !== storeIds.length) {
      // 있는데 예약을 받지 않는 가게(정지·탈퇴·예시)면 P-91 글로, 아예 없는 가게면 찾을 수 없다고
      const foundIds = new Set(found.map((s) => s.id));
      const missing = storeIds.filter((id) => !foundIds.has(id));
      const existing = await this.prisma.store.count({ where: { id: { in: missing } } });
      throw new BadRequestException(
        existing === missing.length
          ? QUOTE_REQUEST_ERROR_MESSAGES.STORE_NOT_ORDERABLE
          : QUOTE_REQUEST_ERROR_MESSAGES.STORE_NOT_FOUND,
      );
    }
    const byId = new Map(found.map((s) => [s.id, s]));

    return inputs.map((input, sortOrder) => {
      if (input.storeId) {
        const s = byId.get(input.storeId)!;
        return {
          addedBy: QuoteRequestStoreAddedBy.CONSUMER,
          sortOrder,
          storeId: s.id,
          kakaoPlaceId: null,
          name: s.name,
          address: s.roadAddress ?? s.address,
          latitude: s.latitude,
          longitude: s.longitude,
          phone: s.phoneNumber,
          placeUrl: null,
        };
      }
      return {
        addedBy: QuoteRequestStoreAddedBy.CONSUMER,
        sortOrder,
        storeId: null,
        kakaoPlaceId: input.kakaoPlaceId!,
        name: input.name!.trim(),
        address: input.address ?? null,
        latitude: input.latitude ?? null,
        longitude: input.longitude ?? null,
        phone: input.phone ?? null,
        placeUrl: input.placeUrl ?? null,
      };
    });
  }
}
