-- 상품 카테고리 디자인 묶음에 숫자(NUMBER)·생화(FRESH_FLOWER)를 더한다(2026-11-29 운영자, 손님 홈 아이콘).
-- 생화는 진짜 꽃으로 꾸민 케이크, 꽃(FLOWER)은 크림으로 짠 꽃이라 따로 둔다.
-- 값만 더하므로 옛 서버와 함께 돌아도 된다(지금 손님·사장님 화면은 새 값을 보내지 않는다).
-- 순서는 schema.prisma와 같게 꽃 뒤·리본 앞(꽃 → 숫자 → 생화 → 리본). 있던 값만 기준으로 삼으려고 둘 다 BEFORE 'RIBBON'.

-- AlterEnum
ALTER TYPE "ProductCategoryType" ADD VALUE 'NUMBER' BEFORE 'RIBBON';
ALTER TYPE "ProductCategoryType" ADD VALUE 'FRESH_FLOWER' BEFORE 'RIBBON';
