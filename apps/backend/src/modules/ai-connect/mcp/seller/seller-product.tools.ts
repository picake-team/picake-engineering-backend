import { BadRequestException, Injectable } from "@nestjs/common";
import { z } from "zod";
import { AI_EFFECT, defineAiTool } from "@apps/backend/modules/ai-connect/mcp/ai-tool";
import {
  changedLines,
  htmlToText,
  lines,
  pageText,
  textToHtml,
  toDto,
  won,
} from "@apps/backend/modules/ai-connect/mcp/ai-text.util";
import {
  OPTION_INPUT,
  SIZE_INPUT,
  toCustomOptions,
  toSizeOptions,
} from "@apps/backend/modules/ai-connect/mcp/seller/product-input.util";
import {
  SellerShopService,
  STORE_ID,
} from "@apps/backend/modules/ai-connect/mcp/seller/seller-shop.service";
import {
  CustomOptionType,
  EnableStatus,
  ProductCategoryType,
  ProductOrderMethod,
  ProductType,
  SortBy,
} from "@apps/backend/modules/product/constants/product.constants";
import {
  CreateProductRequestDto,
  type CustomOptionDto,
} from "@apps/backend/modules/product/dto/product-create.dto";
import type { ProductResponseDto } from "@apps/backend/modules/product/dto/product-detail.dto";
import { UpdateProductRequestDto } from "@apps/backend/modules/product/dto/product-update.dto";
import { ProductService } from "@apps/backend/modules/product/product.service";
import { sizeOptionLabel } from "@apps/backend/modules/product/utils/product-size-option.util";
import { isCanonicalUploadUrl } from "@apps/backend/modules/upload/utils/upload-url.util";

const PAGE_SIZE = 30;
/** 상품 고치는 화면과 같게 */
const MAX_PHOTOS = 8;
const PRODUCT_ID = z.string().describe("Product id from list_products.");
const IMAGE_TAG = /<img\b[^>]*>/gi;

/** 만들기·고치기가 같이 받는 칸 */
const PRODUCT_FIELDS = {
  name: z.string().min(1).max(100),
  description: z
    .string()
    .max(5000)
    .describe("Shown on the product page. Plain text with line breaks, no HTML or markdown."),
  kind: z
    .enum(["custom", "basic"])
    .describe("custom: made to the customer's wishes (레터링, 디자인). basic: a fixed cake."),
  order_by: z
    .enum(["reservation", "quote"])
    .describe(
      "reservation: customers book at the listed price. quote: customers send a request and the shop answers with a price (custom only).",
    ),
  sizes: z.array(SIZE_INPUT).min(1).max(30),
  options: z
    .array(OPTION_INPUT)
    .describe("Things customers choose or write when ordering, in the order shown."),
  price_before_discount: z
    .number()
    .int()
    .positive()
    .describe("Only for a discount: the struck-through price of the cheapest size."),
  categories: z
    .array(z.enum(ProductCategoryType))
    .describe("Where customers find it: occasions (BIRTHDAY …) and designs (LETTERING …)."),
  search_tags: z.array(z.string().max(30)).max(20),
  origin: z
    .string()
    .min(1)
    .describe("원산지 표시, required by law. Ask the owner; never guess or make it up."),
  ingredients: z.string().describe("원재료. Only what the owner said."),
  allergy_notice: z.string().describe("알레르기 등 주의할 점. Only what the owner said."),
  best_before: z.string().describe("소비기한. Only what the owner said."),
  photo_urls: z
    .array(z.string())
    .max(MAX_PHOTOS)
    .describe(
      "Only photo addresses that other Picake tools returned. Photos from this chat cannot be added here: the owner adds them on the edit page.",
    ),
};

@Injectable()
export class SellerProductTools {
  constructor(
    private readonly products: ProductService,
    private readonly shop: SellerShopService,
  ) {}

  tools() {
    return [
      defineAiTool({
        name: "list_products",
        title: "상품 목록",
        description:
          "List the shop's products with id, price, and whether customers can see and buy them.",
        input: {
          ...STORE_ID,
          search: z.string().max(50).optional().describe("Part of the product name."),
          page: z.number().int().min(1).optional(),
        },
        effect: AI_EFFECT.READ,
        run: async ({ store_id, search, page = 1 }, user) => {
          const store = await this.shop.pick(user, store_id);
          const { data, meta } = await this.products.getProductsForSeller(
            { storeId: store.id, search, page, limit: PAGE_SIZE, sortBy: SortBy.LATEST },
            user,
          );
          return lines(
            `${store.name} 상품 ${meta.totalItems}개${pageText(meta)}`,
            ...data.map(
              (p) =>
                `- ${p.name} (${p.id}) · ${won(p.salePrice)}부터 · ${orderMethodText(p)} · ${stateText(p)}`,
            ),
          );
        },
      }),

      defineAiTool({
        name: "get_product",
        title: "상품 자세히",
        description:
          "Everything saved for one product: sizes, prices, options, description, notices.",
        input: { product_id: PRODUCT_ID },
        effect: AI_EFFECT.READ,
        run: async ({ product_id }, user) => {
          const product = await this.products.getProductDetailForSeller(product_id, user);
          return { text: this.describe(product), targetId: product_id };
        },
      }),

      defineAiTool({
        name: "create_product",
        title: "상품 올리기",
        description:
          "Add a product. It is saved hidden from customers, because photos are added by the owner on the edit page (link in the result). Ask for anything you don't know instead of filling it in.",
        input: {
          ...STORE_ID,
          name: PRODUCT_FIELDS.name,
          kind: PRODUCT_FIELDS.kind,
          order_by: PRODUCT_FIELDS.order_by.optional().describe("Default reservation."),
          sizes: PRODUCT_FIELDS.sizes,
          origin: PRODUCT_FIELDS.origin,
          options: PRODUCT_FIELDS.options.optional(),
          description: PRODUCT_FIELDS.description.optional(),
          price_before_discount: PRODUCT_FIELDS.price_before_discount.optional(),
          categories: PRODUCT_FIELDS.categories.optional(),
          search_tags: PRODUCT_FIELDS.search_tags.optional(),
          ingredients: PRODUCT_FIELDS.ingredients.optional(),
          allergy_notice: PRODUCT_FIELDS.allergy_notice.optional(),
          best_before: PRODUCT_FIELDS.best_before.optional(),
          photo_urls: PRODUCT_FIELDS.photo_urls.optional(),
        },
        effect: AI_EFFECT.ADD,
        run: async (input, user) => {
          const store = await this.shop.pick(user, input.store_id);
          const { salePrice, cakeSizeOptions } = toSizeOptions(input.sizes);
          const dto = await toDto(CreateProductRequestDto, {
            storeId: store.id,
            name: input.name,
            images: ownPhotos(input.photo_urls),
            originalPrice: input.price_before_discount ?? salePrice,
            salePrice,
            salesStatus: EnableStatus.ENABLE,
            visibilityStatus: EnableStatus.DISABLE,
            productType: productTypeOf(input.kind),
            orderMethod: input.order_by && orderMethodOf(input.order_by),
            cakeSizeOptions,
            customOptions: toCustomOptions(input.options ?? [], cakeSizeOptions),
            detailDescription: input.description && textToHtml(input.description),
            productCategoryTypes: input.categories,
            searchTags: input.search_tags,
            productNoticeOrigin: input.origin,
            productNoticeIngredients: input.ingredients,
            productNoticeSafetyNotice: input.allergy_notice,
            productNoticeExpirationDate: input.best_before,
          });
          const { id } = await this.products.createProductForSeller(dto, user);
          const product = await this.products.getProductDetailForSeller(id, user);
          return {
            text: lines(
              "상품을 숨김으로 올렸어요. 고치는 화면에서 사진을 넣고 '손님에게 보이기'를 켜면 손님에게 보여요.",
              "",
              this.describe(product),
            ),
            targetId: id,
          };
        },
      }),

      defineAiTool({
        name: "update_product",
        title: "상품 고치기",
        description:
          "Change a product. Send only the fields to change. sizes and options replace the whole list, so call get_product first and send every row you want to keep.",
        input: {
          product_id: PRODUCT_ID,
          name: PRODUCT_FIELDS.name.optional(),
          visible: z.boolean().optional().describe("Whether customers can see it."),
          on_sale: z.boolean().optional().describe("false: shown, but customers cannot order it."),
          kind: PRODUCT_FIELDS.kind.optional(),
          order_by: PRODUCT_FIELDS.order_by.optional(),
          sizes: PRODUCT_FIELDS.sizes.optional(),
          options: PRODUCT_FIELDS.options.optional(),
          price_before_discount: PRODUCT_FIELDS.price_before_discount
            .nullable()
            .optional()
            .describe("Price of the cheapest size before the discount. null ends the discount."),
          description: PRODUCT_FIELDS.description
            .optional()
            .describe("New description as plain text. Photos in the old one are kept below it."),
          categories: PRODUCT_FIELDS.categories.optional(),
          search_tags: PRODUCT_FIELDS.search_tags.optional(),
          origin: PRODUCT_FIELDS.origin.optional(),
          ingredients: PRODUCT_FIELDS.ingredients.optional(),
          allergy_notice: PRODUCT_FIELDS.allergy_notice.optional(),
          best_before: PRODUCT_FIELDS.best_before.optional(),
          photo_urls: PRODUCT_FIELDS.photo_urls
            .optional()
            .describe(
              "Replaces the photos, first one is the main photo. Only addresses get_product returned, e.g. to change their order.",
            ),
        },
        effect: AI_EFFECT.CHANGE,
        run: async (input, user) => {
          const id = input.product_id;
          const saved = await this.products.getProductDetailForSeller(id, user);
          const images = input.photo_urls && ownPhotos(input.photo_urls);
          if (input.visible && (images ?? saved.images).length === 0) {
            throw new BadRequestException(
              `사진이 없으면 손님에게 보일 수 없어요. 먼저 사진을 넣어 주세요: ${this.editUrl(saved)}`,
            );
          }
          const sizes = input.sizes && toSizeOptions(input.sizes, saved.cakeSizeOptions ?? []);
          const dto = await toDto(UpdateProductRequestDto, {
            name: input.name,
            images,
            ...prices(input.price_before_discount, sizes?.salePrice, saved),
            cakeSizeOptions: sizes?.cakeSizeOptions,
            // 크기만 바꿔도 같이 보낸다 — 크기마다 추가금이 다른 항목에 새 크기의 값이 빠지면 서버가 막아 준다
            customOptions: input.options
              ? toCustomOptions(
                  input.options,
                  sizes?.cakeSizeOptions ?? saved.cakeSizeOptions ?? [],
                  saved.customOptions,
                )
              : sizes && saved.customOptions,
            visibilityStatus: enableStatus(input.visible),
            salesStatus: enableStatus(input.on_sale),
            productType: input.kind && productTypeOf(input.kind),
            orderMethod: input.order_by && orderMethodOf(input.order_by),
            detailDescription:
              input.description === undefined
                ? undefined
                : textToHtml(input.description) +
                  (saved.detailDescription?.match(IMAGE_TAG)?.join("") ?? ""),
            productCategoryTypes: input.categories,
            searchTags: input.search_tags,
            productNoticeOrigin: input.origin,
            productNoticeIngredients: input.ingredients,
            productNoticeSafetyNotice: input.allergy_notice,
            productNoticeExpirationDate: input.best_before,
          });
          await this.products.updateProductForSeller(id, dto, user);
          const now = await this.products.getProductDetailForSeller(id, user);
          return {
            text: lines(
              `상품 '${now.name}' 고쳤어요.`,
              changedLines(this.describe(saved), this.describe(now)),
              now.visibilityStatus === EnableStatus.ENABLE &&
                `손님 화면: ${this.shop.customerUrl(`/product/${id}`)}`,
            ),
            targetId: id,
          };
        },
      }),

      defineAiTool({
        name: "delete_product",
        title: "상품 지우기",
        description:
          "Delete a product for good. Products with orders cannot be deleted; hide them with update_product instead.",
        input: { product_id: PRODUCT_ID },
        effect: AI_EFFECT.CHANGE,
        run: async ({ product_id }, user) => {
          const { name } = await this.products.getProductDetailForSeller(product_id, user);
          await this.products.deleteProductForSeller(product_id, user);
          return { text: `상품 '${name}' 지웠어요. 되돌릴 수 없어요.`, targetId: product_id };
        },
      }),
    ];
  }

  private editUrl({ storeId, id }: ProductResponseDto): string {
    return this.shop.url(`/stores/${storeId}/products/${id}`);
  }

  private describe(product: ProductResponseDto): string {
    const sizes = product.cakeSizeOptions ?? [];
    return lines(
      `## ${product.name} (${product.id})`,
      `- 상태: ${stateText(product)}`,
      `- 종류: ${product.productType === ProductType.CUSTOM_CAKE ? "커스텀 케이크(custom)" : "기본 케이크(basic)"}`,
      `- 주문: ${orderMethodText(product)}`,
      product.originalPrice > product.salePrice &&
        `- 할인: ${won(product.originalPrice)} → ${won(product.salePrice)}`,
      "- 크기와 값",
      ...sizes.map((size) =>
        [
          `  - ${sizeOptionLabel(size)}: ${won(product.salePrice + size.price)}`,
          size.lengthCm > 0 && `지름 ${size.lengthCm}cm`,
          size.minPeople && `${peopleText(size.minPeople, size.maxPeople)}`,
          size.description,
          size.visible === EnableStatus.DISABLE && "숨김",
        ]
          .filter(Boolean)
          .join(" · "),
      ),
      product.customOptions.length > 0 && "- 고르기 항목",
      ...product.customOptions.flatMap((option) => optionLines(option, sizes)),
      `- 분류: ${product.productCategoryTypes.join(", ") || "없음"}`,
      `- 검색 태그: ${product.searchTags.join(", ") || "없음"}`,
      `- 원산지: ${product.productNoticeOrigin || "없음"}`,
      !!product.productNoticeIngredients && `- 원재료: ${product.productNoticeIngredients}`,
      !!product.productNoticeSafetyNotice && `- 주의: ${product.productNoticeSafetyNotice}`,
      !!product.productNoticeExpirationDate && `- 소비기한: ${product.productNoticeExpirationDate}`,
      `- 사진 ${product.images.length}장${product.images.map((url) => `\n  - ${url}`).join("")}`,
      `- 상세 설명: ${htmlToText(product.detailDescription ?? "").slice(0, 3000) || "없음"}`,
      `- 고치는 화면: ${this.editUrl(product)}`,
    );
  }
}

const enableStatus = (on?: boolean) =>
  on === undefined ? undefined : on ? EnableStatus.ENABLE : EnableStatus.DISABLE;

const productTypeOf = (kind: "custom" | "basic") =>
  kind === "custom" ? ProductType.CUSTOM_CAKE : ProductType.BASIC_CAKE;

const orderMethodOf = (by: "reservation" | "quote") =>
  by === "quote" ? ProductOrderMethod.QUOTE : ProductOrderMethod.RESERVATION;

const orderMethodText = ({ orderMethod }: ProductResponseDto) =>
  orderMethod === ProductOrderMethod.QUOTE ? "견적 받기(quote)" : "바로 예약(reservation)";

const stateText = ({ visibilityStatus, salesStatus }: ProductResponseDto) =>
  [
    visibilityStatus === EnableStatus.ENABLE ? "손님에게 보임" : "숨김",
    salesStatus === EnableStatus.ENABLE ? "판매 중" : "판매 멈춤",
  ].join(", ");

const peopleText = (min: number, max?: number | null) =>
  max && max !== min ? `${min}~${max}명` : `${min}명`;

function optionLines(
  option: CustomOptionDto,
  sizes: NonNullable<ProductResponseDto["cakeSizeOptions"]>,
): string[] {
  const kind = {
    [CustomOptionType.SINGLE_SELECT]: "하나 고르기(choose_one)",
    [CustomOptionType.MULTI_SELECT]: `여러 개 고르기(choose_many${option.maxSelect ? `, ${option.maxSelect}개까지` : ""})`,
    [CustomOptionType.TEXT]: `글 적기(text, ${option.maxLength}자까지)`,
    [CustomOptionType.IMAGE]: `사진 붙이기(photo, ${option.maxCount}장까지)`,
  }[option.type];
  const hidden = (visible: EnableStatus) => (visible === EnableStatus.DISABLE ? " · 숨김" : "");
  return [
    `  - ${option.name}: ${kind} · ${option.required ? "필수" : "선택"}${hidden(option.visible)}`,
    ...(option.choices ?? []).map(({ label, price, sizePrices, visible }) => {
      const extra = sizePrices?.length
        ? sizePrices
            .map(({ sizeId, price: p }) => {
              const size = sizes.find((s) => s.id === sizeId);
              return `${size ? sizeOptionLabel(size) : sizeId} +${won(p)}`;
            })
            .join(", ")
        : `+${won(price)}`;
      return `    - ${label}: ${extra}${hidden(visible)}`;
    }),
  ];
}

/** 크기 값이나 할인을 바꿀 때만 판매가·정가를 같이 보낸다. 할인 중이 아니었으면 정가는 판매가를 따라간다 */
function prices(
  beforeDiscount: number | null | undefined,
  salePrice: number | undefined,
  saved: Pick<ProductResponseDto, "salePrice" | "originalPrice">,
) {
  if (beforeDiscount === undefined && salePrice === undefined) return {};
  const sale = salePrice ?? saved.salePrice;
  const kept = saved.originalPrice > saved.salePrice && saved.originalPrice > sale;
  return {
    salePrice: sale,
    originalPrice:
      beforeDiscount ?? (beforeDiscount === undefined && kept ? saved.originalPrice : sale),
  };
}

/** 우리 저장소에 올라온 사진만. 바깥 주소를 넣으면 나중에 사진이 사라지거나 바뀐다 */
function ownPhotos(urls: string[] = []): string[] {
  if (urls.some((url) => !isCanonicalUploadUrl(url))) {
    throw new BadRequestException(
      "픽케이크에 올라온 사진만 넣을 수 있어요. 새 사진은 상품을 고치는 화면에서 올려 주세요.",
    );
  }
  return urls;
}
