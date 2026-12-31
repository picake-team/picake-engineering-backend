-- 더 받지 않는 업태·종목 열을 지운다. 지난 배포(v0.0.100)부터 서버가 읽지도 쓰지도 않는다(20261231100000의 다음 단계).
ALTER TABLE "stores" DROP COLUMN "business_sector";
ALTER TABLE "stores" DROP COLUMN "business_type";
