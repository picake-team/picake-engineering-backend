import { StoreVisitKind } from "@apps/backend/infra/database/prisma/generated/client";

/**
 * 방문 기록을 두는 기간(일): 통계의 "최근 90일"과 견주는 그 앞 90일에, 통째로 남은 날인지 알아볼 열흘. 지나면 지운다(최소 수집).
 * 꼭 180일이면 가장 오래된 날이 하루 동안 조금씩 지워져, 저녁에는 앞 90일 숫자가 사라졌다
 */
export const STORE_VISIT_RETENTION_DAYS = 190;

/** 같은 기기가 같은 일을 이 시간 칸 안에 다시 하면 한 번으로 센다(새로고침·뒤로 가기) */
export const STORE_VISIT_SLOT_MS = 30 * 60 * 1000;

/** 손님 웹이 남길 수 있는 일. 사장님 기기 표시(OWN_DEVICE)는 서버만 남긴다 */
export const STORE_VISIT_RECORDABLE_KINDS = [
  StoreVisitKind.STORE_VIEW,
  StoreVisitKind.PRODUCT_VIEW,
  StoreVisitKind.REQUEST_START,
  StoreVisitKind.REQUEST_SENT,
  StoreVisitKind.INQUIRY_KAKAO,
  StoreVisitKind.INQUIRY_PHONE,
  StoreVisitKind.INQUIRY_INSTAGRAM,
] as const;

/**
 * 방문으로 세지 않을 Picake 운영자의 손님 계정 id(쉼표 목록). 운영자가 로그인해 본 스토어에서 그 기기를 뺀다.
 * 손님이 적은 스토어에서는 운영자가 들여다본 것만으로 숫자가 부풀어서 둔다. 비우면 아무도 빼지 않는다
 */
export const STORE_VISIT_TEAM_CONSUMERS_ENV = "PICAKE_TEAM_CONSUMER_IDS";
