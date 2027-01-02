import { ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { z } from "zod";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { userPage } from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";
import { orderIdOf } from "@apps/backend/modules/ai-connect/mcp/order-id.util";
import type { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import {
  DEMO_STORE_BUSINESS_NO,
  STORE_ERROR_MESSAGES,
} from "@apps/backend/modules/store/constants/store.constants";

/** 도구마다 같은 칸: 가게가 여럿인 사장님만 쓴다 */
export const STORE_ID = {
  store_id: z
    .string()
    .optional()
    .describe("Leave out unless the owner has several shops (the error then lists their ids)."),
};

/** 사장님 도구가 같이 쓰는 것: 어느 가게의 일인지, 화면 주소 */
@Injectable()
export class SellerShopService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  /** 가게가 하나면 그 가게. 아직 가게를 만들지 않은 사장님은 예시 가게로 해 볼 수 있다 */
  async pick(user: JwtVerifiedPayload, storeId?: string) {
    const stores = await this.prisma.store.findMany({
      where: { sellerId: user.sub },
      select: { id: true, name: true, businessNo: true },
      orderBy: { createdAt: "asc" },
    });
    if (storeId) {
      const store = stores.find((s) => s.id === storeId);
      if (!store) throw new ForbiddenException(STORE_ERROR_MESSAGES.FORBIDDEN);
      return store;
    }
    const real = stores.filter((s) => s.businessNo !== DEMO_STORE_BUSINESS_NO);
    const candidates = real.length > 0 ? real : stores;
    if (candidates.length === 1) return candidates[0];
    if (candidates.length === 0) {
      throw new NotFoundException(
        `아직 만든 가게가 없어요. 가게는 사장님 화면에서 만들어요: ${this.url("/store/create")}`,
      );
    }
    throw new NotFoundException(
      ["어느 가게인지 store_id로 알려 주세요.", ...real.map((s) => `- ${s.name} (${s.id})`)].join(
        "\n",
      ),
    );
  }

  orderId(user: JwtVerifiedPayload, idOrNumber: string): Promise<string> {
    return orderIdOf(this.prisma, idOrNumber, { store: { sellerId: user.sub } });
  }

  /** 사장님 화면 주소 */
  url(path: string): string {
    return `${this.config.get("PUBLIC_SELLER_DOMAIN")}${path}`;
  }

  /** 손님 화면 주소 */
  customerUrl(path: string): string {
    return userPage(this.config, path);
  }
}
