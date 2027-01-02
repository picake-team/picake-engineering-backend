import { BadRequestException, ForbiddenException, Injectable } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import {
  productCategorySqlConditions,
  productCategoryWhereConditions,
} from "@apps/backend/modules/product/utils/product-category.util";
import {
  GetProductsRequestDto,
  GetSellerProductsRequestDto,
} from "@apps/backend/modules/product/dto/product-list.dto";
import {
  EnableStatus,
  ProductType,
  ProductOrderMethod,
  ProductCategoryType,
  SortBy,
  PRODUCT_ERROR_MESSAGES,
} from "@apps/backend/modules/product/constants/product.constants";
import { Prisma, StoreVisitKind } from "@apps/backend/infra/database/prisma/generated/client";
import { koreaCalendarDayStartUtc } from "@apps/backend/modules/order/utils/order-list-query.util";
import { getSeoulYmdDaysAgo } from "@apps/backend/modules/statistics/common/utils/statistics-datetime.util";
import { applyCustomerSalesStatus } from "@apps/backend/modules/product/utils/customer-sales-status.util";
import { ProductMapperUtil } from "@apps/backend/modules/product/utils/product-mapper.util";
import { calculatePaginationMeta } from "@apps/backend/common/utils/pagination.util";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import {
  parseRegionsParam,
  buildStoreWhereInputForRegions,
} from "@apps/backend/modules/store/utils/region-filter.util";
import {
  buildProductKeywordOrConditions,
  buildProductKeywordSearchSqlCondition,
  type ProductSearchStores,
} from "@apps/backend/modules/product/utils/product-search.util";
import { findSearchStores } from "@apps/backend/modules/product/utils/product-search-stores.util";
import {
  CUSTOMER_LISTED_STORE_WHERE,
  SAMPLE_STORE_BUSINESS_NOS,
} from "@apps/backend/modules/store/constants/store.constants";
import { actAsStoreWhere } from "@apps/backend/modules/act-as/utils/act-as-scope.util";
import { productHasSizeSql } from "@apps/backend/modules/product/utils/product-size-filter.util";

/** 판매자 상품 목록에 보이는 조회 수 기간(일, 오늘 포함) */
const RECENT_VIEW_DAYS = 30;

@Injectable()
export class ProductListService {
  constructor(private readonly prisma: PrismaService) {}

  /** 상품마다 최근 30일 조회 수(기획 I-119). 조회가 없는 상품은 줄이 없다 */
  private async countRecentViews(
    storeIds: string[],
    productIds: string[],
  ): Promise<Map<string, number>> {
    if (productIds.length === 0) return new Map();
    const firstDay = getSeoulYmdDaysAgo(new Date(), RECENT_VIEW_DAYS - 1);
    const groups = await this.prisma.storeVisit.groupBy({
      by: ["productId"],
      where: {
        storeId: { in: storeIds },
        productId: { in: productIds },
        kind: StoreVisitKind.PRODUCT_VIEW,
        createdAt: { gte: koreaCalendarDayStartUtc(firstDay) },
      },
      _count: { _all: true },
    });
    return new Map(groups.map((group) => [group.productId, group._count._all]));
  }

  /**
   * 여러 상품에 대한 좋아요 여부를 한 번에 조회 (N+1 문제 방지)
   * @param userId - 사용자 ID
   * @param productIds - 상품 ID 목록
   * @returns 좋아요한 상품 ID Set
   */
  private async getLikedProductIds(userId: string, productIds: string[]): Promise<Set<string>> {
    if (productIds.length === 0) {
      return new Set<string>();
    }

    const likes = await this.prisma.productLike.findMany({
      where: {
        consumerId: userId,
        productId: {
          in: productIds,
        },
      },
      select: {
        productId: true,
      },
    });

    return new Set(likes.map((like) => like.productId));
  }

  private buildReviewSortFilterSql(params: {
    onlyVisible?: boolean;
    /** 심사용 가게·정지·탈퇴한 사장님 가게 상품 빼기 (손님 목록에서 가게를 정하지 않았을 때) */
    onlyListedStores?: boolean;
    userStoreIds?: string[];
    storeIds?: string[];
    storeId?: string;
    salesStatus?: EnableStatus;
    visibilityStatus?: EnableStatus;
    search?: string;
    /** 검색어가 가게 이름·동네를 뜻할 때 찾아 둔 가게 (손님 목록만) */
    searchStores?: ProductSearchStores;
    minPrice?: number;
    maxPrice?: number;
    productType?: ProductType;
    orderMethod?: ProductOrderMethod;
    productCategoryTypes?: ProductCategoryType[];
    sizes?: string[];
    /** 손님 목록이면 당일픽업에서 견적 받기 상품을 뺀다(사장님 자기 목록은 그대로) */
    customerList?: boolean;
  }): Prisma.Sql {
    const conditions: Prisma.Sql[] = [];

    if (params.onlyVisible) {
      conditions.push(Prisma.sql`p.visibility_status::text = ${EnableStatus.ENABLE}`);
    }

    if (params.onlyListedStores) {
      conditions.push(
        Prisma.sql`p.store_id NOT IN (SELECT st.id FROM stores st JOIN sellers se ON se.id = st.seller_id WHERE st.business_no IN (${Prisma.join(SAMPLE_STORE_BUSINESS_NOS)}) OR se.is_active = FALSE)`,
      );
    }

    if (params.userStoreIds && params.userStoreIds.length > 0) {
      conditions.push(Prisma.sql`p.store_id IN (${Prisma.join(params.userStoreIds)})`);
    }

    if (params.storeIds !== undefined) {
      if (params.storeIds.length === 0) {
        conditions.push(Prisma.sql`FALSE`);
      } else {
        conditions.push(Prisma.sql`p.store_id IN (${Prisma.join(params.storeIds)})`);
      }
    } else if (params.storeId) {
      conditions.push(Prisma.sql`p.store_id = ${params.storeId}`);
    }

    if (params.salesStatus !== undefined) {
      conditions.push(Prisma.sql`p.sales_status::text = ${params.salesStatus}`);
    }

    if (params.visibilityStatus !== undefined) {
      conditions.push(Prisma.sql`p.visibility_status::text = ${params.visibilityStatus}`);
    }

    if (params.search) {
      conditions.push(
        buildProductKeywordSearchSqlCondition(params.search, "p", {
          customerList: params.customerList,
          stores: params.searchStores,
        }),
      );
    }

    if (params.minPrice !== undefined) {
      conditions.push(Prisma.sql`p.sale_price >= ${params.minPrice}`);
    }

    if (params.maxPrice !== undefined) {
      conditions.push(Prisma.sql`p.sale_price <= ${params.maxPrice}`);
    }

    if (params.productType) {
      conditions.push(Prisma.sql`p.product_type::text = ${params.productType}`);
    }

    if (params.orderMethod) {
      conditions.push(Prisma.sql`p.order_method::text = ${params.orderMethod}`);
    }

    // 카테고리: 묶음(상황·디자인·서비스) 안은 또는, 묶음끼리는 그리고
    conditions.push(
      ...productCategorySqlConditions(params.productCategoryTypes, "p", {
        customerList: params.customerList,
      }),
    );

    if (params.sizes && params.sizes.length > 0) {
      conditions.push(productHasSizeSql(params.sizes, !params.customerList));
    }

    if (conditions.length === 0) {
      return Prisma.sql`TRUE`;
    }

    return Prisma.sql`${Prisma.join(conditions, " AND ")}`;
  }

  /**
   * 지정된 사이즈 중 하나를 파는 상품 ID 목록 (스토어 목록의 사이즈 필터와 같은 조건 — productHasSizeSql)
   */
  private async getProductIdsMatchingCakeSizes(
    sizes: string[],
    includeHidden = false,
  ): Promise<string[]> {
    if (sizes.length === 0) return [];
    const result = await this.prisma.$queryRaw<Array<{ id: string }>>(
      Prisma.sql`SELECT p.id FROM products p WHERE ${productHasSizeSql(sizes, includeHidden)}`,
    );
    return result.map((r) => r.id);
  }

  private async getProductIdsByReviewSort(
    filterSql: Prisma.Sql,
    sortBy: SortBy.REVIEW_COUNT | SortBy.RATING_AVG,
    page: number,
    limit: number,
  ): Promise<string[]> {
    const skip = (page - 1) * limit;
    const orderBySql =
      sortBy === SortBy.REVIEW_COUNT
        ? Prisma.sql`COUNT(pr.id) DESC, p.created_at DESC`
        : Prisma.sql`COALESCE(AVG(pr.rating), 0) DESC, p.created_at DESC`;

    const rows = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT p.id
      FROM products p
      LEFT JOIN product_reviews pr ON pr.product_id = p.id AND pr.deleted_at IS NULL
      WHERE ${filterSql}
      GROUP BY p.id, p.created_at
      ORDER BY ${orderBySql}
      LIMIT ${limit}
      OFFSET ${skip}
    `);

    return rows.map((row) => row.id);
  }

  private async getProductIdsByDistanceSort(
    filterSql: Prisma.Sql,
    userLat: number,
    userLng: number,
    page: number,
    limit: number,
  ): Promise<string[]> {
    const skip = (page - 1) * limit;
    const rows = await this.prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
      SELECT p.id
      FROM products p
      INNER JOIN stores st ON st.id = p.store_id
      WHERE ${filterSql}
      ORDER BY
        CASE WHEN st.latitude IS NULL OR st.longitude IS NULL THEN 1 ELSE 0 END ASC,
        (
          6371000 * acos(
            LEAST(
              1::double precision,
              GREATEST(
                -1::double precision,
                cos(radians(${userLat})) * cos(radians(st.latitude)) * cos(radians(st.longitude) - radians(${userLng})) +
                sin(radians(${userLat})) * sin(radians(st.latitude))
              )
            )
          )
        ) ASC NULLS LAST,
        p.created_at DESC
      LIMIT ${limit}
      OFFSET ${skip}
    `);
    return rows.map((row) => row.id);
  }

  /**
   * 공통 필터 조건 추가 (검색어, 가격, 상품 타입, 상품 카테고리 타입)
   */
  private addCommonFilters(
    where: Prisma.ProductWhereInput & { AND?: Prisma.ProductWhereInput[] },
    search?: string,
    minPrice?: number,
    maxPrice?: number,
    productType?: ProductType,
    productCategoryTypes?: ProductCategoryType[],
    customerList = false,
    searchStores?: ProductSearchStores,
  ): void {
    const searchConditions = search
      ? buildProductKeywordOrConditions(search, { customerList, stores: searchStores })
      : [];

    if (minPrice !== undefined || maxPrice !== undefined) {
      where.salePrice = {};
      if (minPrice !== undefined) where.salePrice.gte = minPrice;
      if (maxPrice !== undefined) where.salePrice.lte = maxPrice;
    }

    if (productType) {
      where.productType = productType;
    }

    // 카테고리: 묶음(상황·디자인·서비스) 안은 또는, 묶음끼리는 그리고
    const categoryConditions = productCategoryWhereConditions(productCategoryTypes, {
      customerList,
    });
    if (categoryConditions.length > 0) {
      where.AND = where.AND || [];
      where.AND.push(...categoryConditions);
    }

    if (searchConditions.length > 0) {
      where.AND = where.AND || [];
      where.AND.push({ OR: searchConditions });
    }
  }

  /**
   * 상품 목록 조회 (사용자용)
   * 필터링, 정렬, 무한스크롤을 지원합니다.
   */
  async getProductsForUser(query: GetProductsRequestDto, user?: JwtVerifiedPayload) {
    const {
      search,
      page,
      limit,
      sortBy,
      minPrice,
      maxPrice,
      storeId,
      productType,
      orderMethod,
      productCategoryTypes,
      regions,
      sizes,
      latitude,
      longitude,
    } = query;

    let storeIdsFromRegion: string[] | undefined;
    const parsedRegions = parseRegionsParam(regions);
    if (parsedRegions) {
      const regionWhere = buildStoreWhereInputForRegions(parsedRegions);
      if (!regionWhere) {
        storeIdsFromRegion = [];
      } else {
        const stores = await this.prisma.store.findMany({
          where: regionWhere,
          select: { id: true },
        });
        const ids = stores.map((s) => s.id);
        storeIdsFromRegion = storeId ? (ids.includes(storeId) ? [storeId] : []) : ids;
      }
    }

    const where: Prisma.ProductWhereInput & { AND?: Prisma.ProductWhereInput[] } = {
      visibilityStatus: EnableStatus.ENABLE,
    };

    // 판매자 앱 심사용 가게(I-48)와 정지·탈퇴한 사장님 가게 상품은 손님 목록·검색·사이트맵에 보이지 않게 한다.
    // 가게를 정해 연 목록(스토어 상세의 상품)은 링크로 연 경우라 그대로 보여 준다.
    const onlyListedStores = !storeId;
    if (onlyListedStores) {
      where.store = CUSTOMER_LISTED_STORE_WHERE;
    }

    if (storeIdsFromRegion !== undefined) {
      where.storeId = { in: storeIdsFromRegion };
    } else if (storeId) {
      where.storeId = storeId;
    }

    const searchStores = search?.trim() ? await findSearchStores(this.prisma, search) : undefined;
    this.addCommonFilters(
      where,
      search,
      minPrice,
      maxPrice,
      productType,
      productCategoryTypes,
      true,
      searchStores,
    );
    // 홈 "바로 예약할 수 있는 케이크"는 예약 받기 상품만(견적 받기 상품은 바로 예약이 안 됨, 기획 I-01 2026-11-19)
    if (orderMethod) {
      where.orderMethod = orderMethod;
    }

    if (sizes?.length) {
      const sizeIds = await this.getProductIdsMatchingCakeSizes(sizes);
      where.AND = where.AND || [];
      if (sizeIds.length === 0) {
        where.AND.push({ id: "never" });
      } else {
        where.AND.push({ id: { in: sizeIds } });
      }
    }

    const totalItems = await this.prisma.product.count({ where });

    const needsReviewData = sortBy === SortBy.REVIEW_COUNT || sortBy === SortBy.RATING_AVG;
    const needsDistanceSort = sortBy === SortBy.DISTANCE;

    if (needsDistanceSort && (latitude === undefined || longitude === undefined)) {
      throw new BadRequestException(PRODUCT_ERROR_MESSAGES.DISTANCE_SORT_REQUIRES_COORDINATES);
    }

    let orderBy: Prisma.ProductOrderByWithRelationInput[] = [];
    let products;

    if (needsReviewData || needsDistanceSort) {
      const filterSql = this.buildReviewSortFilterSql({
        customerList: true,
        onlyVisible: true,
        onlyListedStores,
        storeIds: storeIdsFromRegion,
        storeId: storeIdsFromRegion === undefined ? storeId : undefined,
        search,
        searchStores,
        minPrice,
        maxPrice,
        productType,
        orderMethod,
        productCategoryTypes,
        sizes,
      });

      const productIds = needsDistanceSort
        ? await this.getProductIdsByDistanceSort(filterSql, latitude!, longitude!, page, limit)
        : await this.getProductIdsByReviewSort(
            filterSql,
            sortBy as SortBy.REVIEW_COUNT | SortBy.RATING_AVG,
            page,
            limit,
          );

      const productsWithStore = await this.prisma.product.findMany({
        where: {
          id: { in: productIds },
        },
        include: {
          reviews: ProductMapperUtil.REVIEWS_INCLUDE_FOR_STATS,
          store: {
            select: ProductMapperUtil.STORE_INFO_SELECT,
          },
        },
      });

      const productsById = new Map(productsWithStore.map((product) => [product.id, product]));
      const orderedProducts = productIds
        .map((id) => productsById.get(id))
        .filter((product): product is NonNullable<typeof product> => Boolean(product));

      const likedProductIds = user?.sub
        ? await this.getLikedProductIds(user.sub, productIds)
        : new Set<string>();

      products = orderedProducts.map((product) =>
        ProductMapperUtil.mapToProductResponse(
          product,
          user?.sub ? likedProductIds.has(product.id) : null,
          "list",
        ),
      );
    } else {
      switch (sortBy) {
        case SortBy.LATEST:
          orderBy = [{ createdAt: "desc" }];
          break;
        case SortBy.PRICE_ASC:
          orderBy = [{ salePrice: "asc" }, { createdAt: "desc" }];
          break;
        case SortBy.PRICE_DESC:
          orderBy = [{ salePrice: "desc" }, { createdAt: "desc" }];
          break;
        case SortBy.POPULAR:
        default:
          orderBy = [{ likeCount: "desc" }, { createdAt: "desc" }];
          break;
      }

      const skip = (page - 1) * limit;

      const productsWithStore = await this.prisma.product.findMany({
        where,
        orderBy,
        skip,
        take: limit,
        include: {
          reviews: ProductMapperUtil.REVIEWS_INCLUDE_FOR_STATS,
          store: {
            select: ProductMapperUtil.STORE_INFO_SELECT,
          },
        },
      });

      const productIds = productsWithStore.map((p) => p.id);
      const likedProductIds = user?.sub
        ? await this.getLikedProductIds(user.sub, productIds)
        : new Set<string>();

      products = productsWithStore.map((product) =>
        ProductMapperUtil.mapToProductResponse(
          product,
          user?.sub ? likedProductIds.has(product.id) : null,
          "list",
        ),
      );
    }

    // 가게를 정해 연 목록(정지된 가게도 링크로 열림)은 손님 목록 조건을 건너뛰므로, 예약을 받지 않는 가게 상품은
    // 상품 상세처럼 판매중지로 보인다(P-91 — 카드는 "판매 중"인데 상세에서야 판매중지가 되던 것, 12-23)
    const data = onlyListedStores
      ? products
      : await applyCustomerSalesStatus(this.prisma, products);
    const meta = calculatePaginationMeta(page, limit, totalItems);

    return { data, meta };
  }

  /**
   * 판매자용 상품 목록 조회 (판매자용)
   * 자신이 소유한 스토어의 상품만 조회합니다.
   */
  async getProductsForSeller(query: GetSellerProductsRequestDto, user: JwtVerifiedPayload) {
    const {
      search,
      page,
      limit,
      sortBy,
      minPrice,
      maxPrice,
      storeId,
      salesStatus,
      visibilityStatus,
      productType,
      productCategoryTypes,
      sizes,
      latitude,
      longitude,
    } = query;

    const userStores = await this.prisma.store.findMany({
      where: {
        sellerId: user.sub,
        // 운영자 대신 입력 중(기획 I-41)이면 들어간 가게 상품만
        ...actAsStoreWhere(user),
      },
      select: {
        id: true,
      },
    });

    const userStoreIds = userStores.map((store) => store.id);

    if (userStoreIds.length === 0) {
      return {
        data: [],
        meta: calculatePaginationMeta(page, limit, 0),
      };
    }

    const where: Prisma.ProductWhereInput & { AND?: Prisma.ProductWhereInput[] } = {
      storeId: {
        in: userStoreIds,
      },
    };

    if (storeId) {
      if (!userStoreIds.includes(storeId)) {
        LoggerUtil.log(
          `상품 목록 조회 실패: 스토어 소유권 없음 - userId: ${user.sub}, storeId: ${storeId}`,
        );
        throw new ForbiddenException(PRODUCT_ERROR_MESSAGES.STORE_NOT_OWNED);
      }
      where.storeId = storeId;
    }

    if (salesStatus !== undefined) {
      where.salesStatus = salesStatus;
    }

    if (visibilityStatus !== undefined) {
      where.visibilityStatus = visibilityStatus;
    }

    this.addCommonFilters(where, search, minPrice, maxPrice, productType, productCategoryTypes);

    if (sizes?.length) {
      const sizeIds = await this.getProductIdsMatchingCakeSizes(sizes, true);
      where.AND = where.AND || [];
      if (sizeIds.length === 0) {
        where.AND.push({ id: "never" });
      } else {
        where.AND.push({ id: { in: sizeIds } });
      }
    }

    const totalItems = await this.prisma.product.count({ where });

    const needsReviewData = sortBy === SortBy.REVIEW_COUNT || sortBy === SortBy.RATING_AVG;
    const needsDistanceSort = sortBy === SortBy.DISTANCE;

    if (needsDistanceSort && (latitude === undefined || longitude === undefined)) {
      throw new BadRequestException(PRODUCT_ERROR_MESSAGES.DISTANCE_SORT_REQUIRES_COORDINATES);
    }

    let orderBy: Prisma.ProductOrderByWithRelationInput[] = [];
    let products;

    if (needsReviewData || needsDistanceSort) {
      const filterSql = this.buildReviewSortFilterSql({
        userStoreIds,
        storeId,
        salesStatus,
        visibilityStatus,
        search,
        minPrice,
        maxPrice,
        productType,
        productCategoryTypes,
        sizes,
      });

      const productIds = needsDistanceSort
        ? await this.getProductIdsByDistanceSort(filterSql, latitude!, longitude!, page, limit)
        : await this.getProductIdsByReviewSort(
            filterSql,
            sortBy as SortBy.REVIEW_COUNT | SortBy.RATING_AVG,
            page,
            limit,
          );

      const productsWithStore = await this.prisma.product.findMany({
        where: {
          id: { in: productIds },
        },
        include: {
          reviews: ProductMapperUtil.REVIEWS_INCLUDE_FOR_STATS,
          store: {
            select: ProductMapperUtil.STORE_INFO_SELECT,
          },
        },
      });

      const productsById = new Map(productsWithStore.map((product) => [product.id, product]));
      const orderedProducts = productIds
        .map((id) => productsById.get(id))
        .filter((product): product is NonNullable<typeof product> => Boolean(product));

      const likedProductIds = await this.getLikedProductIds(user.sub, productIds);

      products = orderedProducts.map((product) =>
        ProductMapperUtil.mapToProductResponse(
          product,
          likedProductIds.has(product.id),
          "list",
          "seller",
        ),
      );
    } else {
      switch (sortBy) {
        case SortBy.LATEST:
          orderBy = [{ createdAt: "desc" }];
          break;
        case SortBy.PRICE_ASC:
          orderBy = [{ salePrice: "asc" }, { createdAt: "desc" }];
          break;
        case SortBy.PRICE_DESC:
          orderBy = [{ salePrice: "desc" }, { createdAt: "desc" }];
          break;
        case SortBy.POPULAR:
        default:
          orderBy = [{ likeCount: "desc" }, { createdAt: "desc" }];
          break;
      }

      const skip = (page - 1) * limit;

      const productsWithStore = await this.prisma.product.findMany({
        where,
        orderBy,
        skip,
        take: limit,
        include: {
          reviews: ProductMapperUtil.REVIEWS_INCLUDE_FOR_STATS,
          store: {
            select: ProductMapperUtil.STORE_INFO_SELECT,
          },
        },
      });

      const productIds = productsWithStore.map((p) => p.id);
      const likedProductIds = await this.getLikedProductIds(user.sub, productIds);

      products = productsWithStore.map((product) =>
        ProductMapperUtil.mapToProductResponse(
          product,
          likedProductIds.has(product.id),
          "list",
          "seller",
        ),
      );
    }

    const views = await this.countRecentViews(
      userStoreIds,
      products.map((product) => product.id),
    );
    const data = products.map((product) => ({
      ...product,
      recentViewCount: views.get(product.id) ?? 0,
    }));
    const meta = calculatePaginationMeta(page, limit, totalItems);

    return { data, meta };
  }
}
