import { createHash } from "crypto";
import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { EnableStatus } from "@apps/backend/modules/product/constants/product.constants";
import {
  INDEXNOW_KEY_ENV,
  SEARCH_NOTIFY,
} from "@apps/backend/modules/search-notify/constants/search-notify.constants";
import { submitIndexNow } from "@apps/backend/modules/search-notify/utils/indexnow.util";
import {
  CUSTOMER_LISTED_STORE_WHERE,
  TEST_STORE_IDS,
} from "@apps/backend/modules/store/constants/store.constants";

/** 화면 하나: 생긴 시각과 내용 지문(내용이 바뀌면 달라지는 값) */
type Page = { createdAt: Date; fingerprint: string };

const fingerprint = (content: unknown): string =>
  createHash("sha256").update(JSON.stringify(content)).digest("base64");

/**
 * 새 가게·상품 주소를 네이버에 알린다(기획 I-116, IndexNow). 가게마다 서치어드바이저에서 손으로 요청하지 않게 한다.
 *
 * 10분마다 손님에게 보이는 가게·상품(사이트맵과 같은 목록)을 지난번과 견줘, 새로 보이거나 내용이 바뀌거나 내려간
 * 주소만 알린다. 저장하는 곳마다 알림을 붙이지 않아 상품 등록·한꺼번에 가져오기·숨기기·탈퇴가 빠짐없이 잡힌다.
 * `updatedAt`은 하트만 눌러도 바뀌어 쓰지 않고, 화면 내용으로 만든 지문을 쓴다.
 * 지난번 목록은 메모리에만 둔다 — 서버를 다시 켜면 그때 목록이 기준이 되고, 놓친 것은 네이버가 사이트맵에서 찾는다.
 */
@Injectable()
export class SearchNotifyService implements OnModuleInit, OnModuleDestroy {
  private readonly key: string | undefined;
  private readonly origin: string;
  private timer?: ReturnType<typeof setInterval>;
  /** 마지막으로 알린 상태(경로 → 지문). 켜진 뒤 처음 볼 때 채운다 */
  private known?: Map<string, string>;
  private failures = 0;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.key = config.get<string>(INDEXNOW_KEY_ENV)?.trim();
    this.origin = config.get<string>("PUBLIC_USER_DOMAIN") ?? "";
  }

  onModuleInit(): void {
    if (!this.key) return;
    void this.runOnce();
    this.timer = setInterval(() => void this.runOnce(), SEARCH_NOTIFY.INTERVAL_MS);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** 한 번 돈다. 기다리지 않고 부르므로 오류는 안에서 잡는다 */
  async runOnce(now: Date = new Date()): Promise<void> {
    if (!this.key) return;
    try {
      const pages = await this.listedPages();
      const known = (this.known ??= this.stateOnBoot(pages, now));
      // 새로 보이는 것, 내용이 바뀐 것, 내려간 것
      const paths = [...new Set([...pages.keys(), ...known.keys()])].filter(
        (path) => known.get(path) !== pages.get(path)?.fingerprint,
      );
      if (paths.length > 0) {
        const status = await submitIndexNow({ origin: this.origin, key: this.key, paths });
        LoggerUtil.notice(`[SearchNotify] 네이버에 주소 ${paths.length}개 알림 (HTTP ${status})`);
      }
      this.known = new Map([...pages].map(([path, page]) => [path, page.fingerprint]));
      this.failures = 0;
    } catch (e) {
      // 알린 상태를 바꾸지 않았으므로 다음 번에 저절로 다시 알린다
      this.failures += 1;
      if (this.failures === SEARCH_NOTIFY.FAILURES_TO_ALERT) {
        SentryUtil.captureException(e, "warning", {
          module: "search-notify",
          operation: "indexnow",
        });
      }
    }
  }

  /** 켜진 뒤 처음: 지금 보이는 것은 이미 알린 것으로 치고, 막 생긴 것만 새 것으로 남긴다 */
  private stateOnBoot(pages: Map<string, Page>, now: Date): Map<string, string> {
    const newSince = now.getTime() - SEARCH_NOTIFY.NEW_ON_BOOT_MS;
    return new Map(
      [...pages]
        .filter(([, page]) => page.createdAt.getTime() < newSince)
        .map(([path, page]) => [path, page.fingerprint]),
    );
  }

  /** 손님 목록과 사이트맵에 나오는 가게·상품 화면 */
  private async listedPages(): Promise<Map<string, Page>> {
    const stores = await this.prisma.store.findMany({
      where: { ...CUSTOMER_LISTED_STORE_WHERE, id: { notIn: TEST_STORE_IDS } },
      select: {
        id: true,
        createdAt: true,
        name: true,
        description: true,
        logoImageUrl: true,
        address: true,
        roadAddress: true,
        products: {
          where: { visibilityStatus: EnableStatus.ENABLE },
          orderBy: { id: "asc" },
          select: {
            id: true,
            createdAt: true,
            name: true,
            images: true,
            salePrice: true,
            salesStatus: true,
            orderMethod: true,
            detailDescription: true,
            cakeSizeOptions: true,
          },
        },
      },
    });

    const pages = new Map<string, Page>();
    for (const { id, createdAt, products, ...store } of stores) {
      // 가게 화면은 상품이 늘거나 줄어도 바뀐 것이다
      const productIds = products.map((product) => product.id);
      pages.set(`/store/${id}`, { createdAt, fingerprint: fingerprint([store, productIds]) });
      for (const { id: productId, createdAt: productCreatedAt, ...product } of products) {
        pages.set(`/product/${productId}`, {
          createdAt: productCreatedAt,
          // 상품 화면 제목에는 가게 이름과 동네도 들어간다
          fingerprint: fingerprint([product, store.name, store.address, store.roadAddress]),
        });
      }
    }
    return pages;
  }
}
