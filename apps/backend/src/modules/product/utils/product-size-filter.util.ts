import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";

/**
 * 상품(별칭 p)이 고른 사이즈(도시락·미니·1호…) 가운데 하나를 파는지 보는 SQL 조건. 상품·스토어·저장 목록의 사이즈 거르기가 같이 쓴다.
 * @param includeHidden 사장님 자기 목록만 true. 손님 목록은 사장님이 "판매"를 끈 사이즈를 세지 않는다 —
 *   "미니"로 거르면 미니를 안 파는 상품이 나와, 눌러 보면 그 사이즈가 없었다(12-23 검토). 상품 상세가 보여 주는 기준(visible = ENABLE)과 같다
 */
export function productHasSizeSql(sizes: string[], includeHidden = false): Prisma.Sql {
  const sellable = includeHidden ? Prisma.empty : Prisma.sql`AND elem->>'visible' = 'ENABLE'`;
  return Prisma.sql`p.cake_size_options IS NOT NULL AND EXISTS (
    SELECT 1 FROM jsonb_array_elements(p.cake_size_options::jsonb) AS elem
    WHERE elem->>'displayName' IN (${Prisma.join(sizes)}) ${sellable}
  )`;
}
