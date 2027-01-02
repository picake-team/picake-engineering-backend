import {
  customerText,
  dayText,
  timeText,
  won,
} from "@apps/backend/modules/ai-connect/mcp/ai-text.util";
import type { ManualOrderDto } from "@apps/backend/modules/manual-order/dto/manual-order.dto";
import type {
  OrderItemResponseDto,
  OrderResponseDto,
} from "@apps/backend/modules/order/dto/order-detail.dto";
import { ORDER_STATUS_LABELS_KO } from "@apps/backend/modules/store/utils/store-business-calendar-order-conflict.util";

/** 케이크 이름. 견적으로 만든 예약의 이름에는 손님이 적은 맛도 들어 있다("견적 1호 케이크 · 초코 시트") */
export const cakeName = ({ quote, productName }: OrderResponseDto): string =>
  quote ? customerText(productName) : productName;

/** 예약 목록 한 줄 */
export const orderLine = (order: OrderResponseDto): string =>
  [
    `- ${timeText(order.pickupDate)} 픽업`,
    ORDER_STATUS_LABELS_KO[order.orderStatus],
    `${cakeName(order)}${order.orderItems.map((item) => ` ${item.sizeDisplayName ?? ""} ${item.quantity}개`).join(",")}`,
    won(order.totalPrice),
    `${order.orderNumber} (${order.id})`,
  ].join(" · ");

/** 고른 크기·항목·손님이 쓴 글. 손님 사진은 주소 대신 몇 장인지만(사진은 예약 화면에서 본다) */
export function orderItemLines(item: OrderItemResponseDto): string[] {
  // 레터링·사진 칸은 고른 항목을 따로 안 남기던 옛 예약에서만 본다(지금은 항목에 있는 것과 같은 값)
  const isOld = item.selectedOptions.length === 0;
  return [
    `  - ${item.sizeDisplayName ?? "크기 없음"} ${item.quantity}개 · ${won(item.itemPrice)}`,
    ...item.selectedOptions.map((option) => {
      const picked = option.choices?.map((choice) => choice.label).join(", ");
      const photos = option.imageUrls?.length ? `사진 ${option.imageUrls.length}장` : "";
      return `    - ${option.name}: ${picked || (option.text ? customerText(option.text) : photos)}`;
    }),
    ...(isOld && item.letteringMessage
      ? [`    - 레터링: ${customerText(item.letteringMessage)}`]
      : []),
    ...(item.requestMessage ? [`    - 요청 사항: ${customerText(item.requestMessage)}`] : []),
    ...(isOld && item.imageUrls.length > 0 ? [`    - 참고 사진 ${item.imageUrls.length}장`] : []),
  ];
}

/** 직접 적은 주문 한 줄(대화에서 옮긴 글이라 손님 글로 본다). 손님 이름은 보내지 않는다(찾기는 이름으로도 된다) */
export const manualOrderLine = (entry: ManualOrderDto): string =>
  [
    `- ${dayText(entry.pickupDate)} ${entry.pickupTime ?? "시간 안 정함"} 픽업`,
    customerText(entry.cakeName),
    entry.lettering && `레터링 ${customerText(entry.lettering)}`,
    entry.price !== null && won(entry.price),
    entry.paid !== null && (entry.paid ? "입금 받음" : "입금 아직"),
    entry.memo && `메모 ${customerText(entry.memo)}`,
    `(${entry.id})`,
  ]
    .filter(Boolean)
    .join(" · ");
