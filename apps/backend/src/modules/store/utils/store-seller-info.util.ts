import type { Store } from "@apps/backend/infra/database/prisma/generated/client";
import { isSampleStoreBusinessNo } from "@apps/backend/modules/store/constants/store.constants";

/**
 * 손님 가게 상세의 "판매자 정보" 칸(전자상거래법 제20조 제2항, hq 법무 점검표 3번·LG-01).
 * 통신판매중개자는 판매자의 상호·대표자·주소·전화·사업자등록번호를 주문 전에 손님이 볼 수 있게 한다.
 * - 전화는 문의 창의 "손님에게 보이기"(phoneVisible)와 관계없이 스토어 연락처를 보낸다(문의 창과 다른 의무라서).
 * - 주소는 스토어에 적은 주소(픽업 장소)다. 사업장 소재지를 따로 받지 않는다.
 * - 통신판매업 신고번호는 스토어 만들기에서 받지 않아(기획 P-41·P-51, 법무 점검표 21번) 넣지 않는다.
 * - 예시 데이터만 있는 가게(심사용 가게·예시 스토어)는 사업자 값이 꾸민 값이라 보내지 않는다(null).
 */
export type StoreSellerInfo = {
  businessName: string;
  representativeName: string;
  address: string;
  phoneNumber: string | null;
  businessNo: string;
};

type SellerInfoSource = Pick<
  Store,
  | "businessNo"
  | "businessName"
  | "representativeName"
  | "address"
  | "roadAddress"
  | "detailAddress"
  | "phoneNumber"
>;

export function toStoreSellerInfo(store: SellerInfoSource): StoreSellerInfo | null {
  if (isSampleStoreBusinessNo(store.businessNo)) return null;

  const address = [store.roadAddress || store.address, store.detailAddress]
    .map((part) => (part ?? "").trim())
    .filter(Boolean)
    .join(" ");

  return {
    businessName: store.businessName,
    representativeName: store.representativeName,
    address,
    phoneNumber: store.phoneNumber?.trim() || null,
    businessNo: store.businessNo,
  };
}
