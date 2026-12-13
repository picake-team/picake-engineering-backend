-- 확인용 가게(달콤스토어, 운영자가 직접 만든 테스트 가게) 상품 3개의 카테고리를 사진에 맞게 좁힌다(2026-12-14, 운영자 요청).
-- 세 상품 모두 카테고리 8개(생일·연인·감사·당일픽업·캐릭터·심플·꽃·사진)가 걸려 있어
-- "꽃"·"사진"·"어버이날"처럼 맞지 않는 검색에도 이 상품들이 맨 위에 나왔다(요즘 뜨는 검색어 I-114 확인 중 발견).
-- 당일픽업은 가게가 할 수 있는 일이라 그대로 둔다.
--
-- 안전장치: 그 가게의 그 상품이고, 카테고리가 아직 처음 8개 그대로일 때만 바꾼다
-- (운영자가 사장님 화면에서 먼저 고쳤으면 건드리지 않는다). staging·테스트 DB에는 이 상품이 없어 아무것도 바뀌지 않는다.

-- 곰인형 케이크(신랑·신부 곰 한 쌍): 결혼·프로포즈, 연인·기념일, 캐릭터
UPDATE "products"
SET "product_category_types" = ARRAY['WEDDING', 'COUPLE', 'CHARACTER', 'SAME_DAY_PICKUP']::"ProductCategoryType"[]
WHERE "id" = 'cmsri785h000y49x8p3et9umi'
  AND "store_id" = 'cmsq2bbes000149x84qc07vom'
  AND "product_category_types" @> ARRAY['BIRTHDAY', 'COUPLE', 'THANKS', 'SAME_DAY_PICKUP', 'CHARACTER', 'SIMPLE', 'FLOWER', 'PHOTO']::"ProductCategoryType"[]
  AND "product_category_types" <@ ARRAY['BIRTHDAY', 'COUPLE', 'THANKS', 'SAME_DAY_PICKUP', 'CHARACTER', 'SIMPLE', 'FLOWER', 'PHOTO']::"ProductCategoryType"[];

-- 과자 케이크(스프링클·생일 초): 생일
UPDATE "products"
SET "product_category_types" = ARRAY['BIRTHDAY', 'SAME_DAY_PICKUP']::"ProductCategoryType"[]
WHERE "id" = 'cmsr0kup6000p49x85bfdtmn8'
  AND "store_id" = 'cmsq2bbes000149x84qc07vom'
  AND "product_category_types" @> ARRAY['BIRTHDAY', 'COUPLE', 'THANKS', 'SAME_DAY_PICKUP', 'CHARACTER', 'SIMPLE', 'FLOWER', 'PHOTO']::"ProductCategoryType"[]
  AND "product_category_types" <@ ARRAY['BIRTHDAY', 'COUPLE', 'THANKS', 'SAME_DAY_PICKUP', 'CHARACTER', 'SIMPLE', 'FLOWER', 'PHOTO']::"ProductCategoryType"[];

-- 생크림 케이크(캐릭터 얼굴·Happy Birthday 글씨): 생일, 캐릭터, 레터링
UPDATE "products"
SET "product_category_types" = ARRAY['BIRTHDAY', 'CHARACTER', 'LETTERING', 'SAME_DAY_PICKUP']::"ProductCategoryType"[]
WHERE "id" = 'cmsq2e50v000449x8xf6fvi7w'
  AND "store_id" = 'cmsq2bbes000149x84qc07vom'
  AND "product_category_types" @> ARRAY['BIRTHDAY', 'COUPLE', 'THANKS', 'SAME_DAY_PICKUP', 'CHARACTER', 'SIMPLE', 'FLOWER', 'PHOTO']::"ProductCategoryType"[]
  AND "product_category_types" <@ ARRAY['BIRTHDAY', 'COUPLE', 'THANKS', 'SAME_DAY_PICKUP', 'CHARACTER', 'SIMPLE', 'FLOWER', 'PHOTO']::"ProductCategoryType"[];
