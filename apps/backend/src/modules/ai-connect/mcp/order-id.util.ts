import type { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import type { PrismaService } from "@apps/backend/infra/database/prisma.service";

/**
 * 화면과 안내 글에는 주문번호(ORD-…)만 보여서 AI가 id 대신 적기도 한다. 내 주문 안에서만 찾고(남의 주문번호가 있는지
 * 알려 주지 않게), 없으면 적은 그대로 돌려주어 주문 서비스가 없다고 답한다
 */
export async function orderIdOf(
  prisma: PrismaService,
  idOrNumber: string,
  mine: Prisma.OrderWhereInput,
): Promise<string> {
  if (!idOrNumber.startsWith("ORD-")) return idOrNumber;
  const order = await prisma.order.findFirst({
    where: { ...mine, orderNumber: idOrNumber },
    select: { id: true },
  });
  return order?.id ?? idOrNumber;
}
