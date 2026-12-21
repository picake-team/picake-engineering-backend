import { describe, expect, it } from "vitest";

import {
  DEMO_STORE_BUSINESS_NO,
  REVIEW_STORE_BUSINESS_NO,
} from "@apps/backend/modules/store/constants/store.constants";
import { toStoreSellerInfo } from "@apps/backend/modules/store/utils/store-seller-info.util";

const store = {
  businessNo: "1234567890",
  businessName: "달빛케이크",
  representativeName: "홍길동",
  address: "서울특별시 마포구 망원동 1-1",
  roadAddress: "서울특별시 마포구 월드컵로 1",
  detailAddress: "1층",
  phoneNumber: "02-123-4567",
};

describe("판매자 정보 칸 (전자상거래법 제20조 제2항, 법무 LG-01)", () => {
  it("상호·대표자·주소(도로명 + 상세)·전화·사업자등록번호", () => {
    expect(toStoreSellerInfo(store)).toEqual({
      businessName: "달빛케이크",
      representativeName: "홍길동",
      address: "서울특별시 마포구 월드컵로 1 1층",
      phoneNumber: "02-123-4567",
      businessNo: "1234567890",
    });
  });

  it("도로명 주소가 없으면 지번 주소, 상세 주소가 없으면 그것만", () => {
    expect(toStoreSellerInfo({ ...store, roadAddress: "", detailAddress: null })?.address).toBe(
      "서울특별시 마포구 망원동 1-1",
    );
  });

  it("전화가 비어 있으면 null", () => {
    expect(toStoreSellerInfo({ ...store, phoneNumber: " " })?.phoneNumber).toBeNull();
    expect(toStoreSellerInfo({ ...store, phoneNumber: null })?.phoneNumber).toBeNull();
  });

  it("심사용 가게·예시 스토어는 꾸민 값이라 보내지 않는다", () => {
    expect(toStoreSellerInfo({ ...store, businessNo: REVIEW_STORE_BUSINESS_NO })).toBeNull();
    expect(toStoreSellerInfo({ ...store, businessNo: DEMO_STORE_BUSINESS_NO })).toBeNull();
  });
});
