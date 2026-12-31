import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import {
  DATA_RETENTION,
  WITHDRAWN_CUSTOMER_NAME,
  WITHDRAWN_CUSTOMER_REASON,
} from "@apps/backend/modules/data-retention/constants/data-retention.constants";

const CONTACT_SELECT = {
  id: true,
  createdAt: true,
  pickupDate: true,
  canceledAt: true,
  reservationContactName: true,
  reservationPhone: true,
  depositorName: true,
  userCancelReason: true,
  refundRequestReason: true,
  refundBankName: true,
  refundBankAccountNumber: true,
  refundAccountHolderName: true,
} satisfies Prisma.OrderSelect;

type ContactRow = Prisma.OrderGetPayload<{ select: typeof CONTACT_SELECT }>;

/** 아직 옮기지 않은 주문. 옮기면 이름이 "탈퇴한 손님"이 되고 번호가 비워진다(기간이 지나 옮긴 줄을 지워도 다시 옮기지 않는다) */
const NOT_SEPARATED = {
  OR: [
    { reservationContactName: null },
    { reservationContactName: { not: WITHDRAWN_CUSTOMER_NAME } },
    { reservationPhone: { not: null } },
  ],
} satisfies Prisma.OrderWhereInput;

/** 거래 기록을 지울 때: 주문·픽업·취소 가운데 가장 늦은 때부터 5년 */
export function orderRecordKeepUntil(
  o: Pick<ContactRow, "createdAt" | "pickupDate" | "canceledAt">,
): Date {
  const last = Math.max(
    o.createdAt.getTime(),
    o.pickupDate?.getTime() ?? 0,
    o.canceledAt?.getTime() ?? 0,
  );
  const until = new Date(last);
  until.setUTCFullYear(until.getUTCFullYear() + DATA_RETENTION.ORDER_RECORD_YEARS);
  return until;
}

/**
 * 탈퇴한 손님의 지난 주문에서 이름·번호·입금자 이름·사유·환불 계좌를 따로 보관하는 표로 옮긴다(처리방침 제4조).
 * 주문 줄은 남아 사장님의 매출·픽업 기록은 그대로고, 손님 자리에는 "탈퇴한 손님"만 보인다.
 * 이미 옮긴 주문은 건너뛰어 여러 번 불러도 된다. @returns 옮긴 주문 수
 */
export async function separateWithdrawnOrderContacts(
  tx: Prisma.TransactionClient,
  where: Prisma.OrderWhereInput,
): Promise<number> {
  const orders = await tx.order.findMany({
    where: { AND: [where, NOT_SEPARATED] },
    select: CONTACT_SELECT,
  });
  if (orders.length === 0) return 0;
  await tx.withdrawnOrderContact.createMany({
    data: orders.map(({ id, createdAt, pickupDate, canceledAt, ...contact }) => ({
      orderId: id,
      ...contact,
      keepUntil: orderRecordKeepUntil({ createdAt, pickupDate, canceledAt }),
    })),
    skipDuplicates: true,
  });
  const ids = { in: orders.map((o) => o.id) };
  await tx.order.updateMany({
    where: { id: ids },
    data: {
      reservationContactName: WITHDRAWN_CUSTOMER_NAME,
      reservationPhone: null,
      depositorName: null,
      refundBankName: null,
      refundBankAccountNumber: null,
      refundAccountHolderName: null,
    },
  });
  await tx.order.updateMany({
    where: { id: ids, userCancelReason: { not: null } },
    data: { userCancelReason: WITHDRAWN_CUSTOMER_REASON },
  });
  await tx.order.updateMany({
    where: { id: ids, refundRequestReason: { not: null } },
    data: { refundRequestReason: WITHDRAWN_CUSTOMER_REASON },
  });
  return orders.length;
}
