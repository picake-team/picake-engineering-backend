import { Injectable } from "@nestjs/common";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";

/**
 * 손님이 탈퇴하면 견적 요청을 지운다(기획 I-46).
 * 주문과 달리 견적 요청은 계약이 아니라 법정 보관 의무가 없고, 개인정보 처리방침은 "회원 탈퇴 시까지 보유"다.
 * 탈퇴는 계정을 지우지 않고 익명화하므로(주문 보관 때문에) 연결된 견적 요청이 자동으로 지워지지 않는다.
 *
 * DB만 지우고 지울 사진 주소를 돌려준다. 파일은 탈퇴를 저장한 뒤 지운다(AuthWithdrawService) — 느린 S3를 기다리다
 * 견적·대화만 지워진 산 계정이 남지 않게(12-23 검토).
 */
@Injectable()
export class QuoteRequestCleanupService {
  constructor(private readonly prisma: PrismaService) {}

  async deleteAllForConsumer(
    consumerId: string,
    db: Prisma.TransactionClient = this.prisma,
  ): Promise<{ requests: number; photoUrls: string[] }> {
    const rows = await db.quoteRequest.findMany({
      where: { consumerId },
      select: { photoUrls: true, quotes: { select: { id: true, photoUrls: true } } },
    });
    if (rows.length === 0) return { requests: 0, photoUrls: [] };

    await this.dropRequestPhotosFromOrders(rows, db);
    const { count } = await db.quoteRequest.deleteMany({ where: { consumerId } });
    LoggerUtil.log(`[QuoteRequestCleanup] 탈퇴로 견적 요청 ${count}건 삭제`);
    // 요청 참고 사진과 가게가 견적에 붙인 사진(이 요청에만 쓰임)을 함께 지운다
    return {
      requests: count,
      photoUrls: rows.flatMap((r) => [...r.photoUrls, ...r.quotes.flatMap((q) => q.photoUrls)]),
    };
  }

  /**
   * 견적으로 만든 예약은 가게 견적 사진이 없으면 손님 참고 사진을 주문 그림으로 쓴다. 견적 요청을 지우면 주문의 견적 연결도
   * 끊겨(SetNull) 픽업 24시간 뒤에 가려 두던 사진(P-75)이 사장님에게 다시 보이고 파일도 남았다(12-23 검토) — 먼저 뺀다.
   */
  private async dropRequestPhotosFromOrders(
    rows: { photoUrls: string[]; quotes: { id: string }[] }[],
    db: Prisma.TransactionClient,
  ): Promise<void> {
    const photosByQuote = new Map(
      rows.flatMap((r) => r.quotes.map((q) => [q.id, new Set(r.photoUrls)] as const)),
    );
    if (photosByQuote.size === 0) return;
    const orders = await db.order.findMany({
      where: { quoteId: { in: [...photosByQuote.keys()] } },
      select: { id: true, quoteId: true, productImages: true },
    });
    for (const order of orders) {
      const requestPhotos = photosByQuote.get(order.quoteId!)!;
      const kept = order.productImages.filter((url) => !requestPhotos.has(url));
      if (kept.length === order.productImages.length) continue;
      await db.order.update({ where: { id: order.id }, data: { productImages: kept } });
    }
  }
}
