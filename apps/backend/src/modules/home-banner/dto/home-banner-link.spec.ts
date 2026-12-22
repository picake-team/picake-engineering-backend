import { describe, expect, it } from "vitest";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";

import { CreateHomeBannerDto, UpdateHomeBannerDto } from "./home-banner.dto";

const linkErrors = async (
  cls: typeof CreateHomeBannerDto | typeof UpdateHomeBannerDto,
  linkUrl: string,
) => (await validate(plainToInstance(cls, { linkUrl }))).filter((e) => e.property === "linkUrl");

/** 배너 링크는 https://까지 적은 주소만(앞이 없으면 손님 웹이 앱 안 경로로 읽어 없는 페이지로 갔다, 12-23) */
describe("홈 배너 링크 검사", () => {
  for (const cls of [CreateHomeBannerDto, UpdateHomeBannerDto]) {
    it(`${cls.name}: https://가 없으면 막고, 있으면 받는다`, async () => {
      expect(await linkErrors(cls, "picakes.com/design")).toHaveLength(1);
      expect(await linkErrors(cls, "https://picakes.com/design?from=home_banner")).toHaveLength(0);
      expect(await linkErrors(cls, "https://www.instagram.com/picake")).toHaveLength(0);
    });
  }
});
