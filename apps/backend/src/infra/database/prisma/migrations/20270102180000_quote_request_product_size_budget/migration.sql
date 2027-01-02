-- 견적 요청서 크기·예산(2027-01-02, 기획 I-46): 상품에서 연 요청은 그 상품의 크기나 직접 적은 크기를 받고, 예산은 안 정해도 된다.
-- 칸을 더하고 빈 값을 허용하기만 해서 표를 다시 쓰지 않고, 배포하는 동안 예전 서버가 넣는 요청도 그대로 저장된다.

-- AlterTable
ALTER TABLE "quote_requests" ADD COLUMN     "product_name" TEXT,
ADD COLUMN     "product_price" INTEGER,
ADD COLUMN     "product_size_id" TEXT,
ADD COLUMN     "product_size_label" TEXT,
ADD COLUMN     "product_size_price" INTEGER,
ADD COLUMN     "size_text" VARCHAR(50),
ALTER COLUMN "size" DROP NOT NULL,
ALTER COLUMN "budget_min" DROP NOT NULL;
