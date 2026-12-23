import "reflect-metadata";
import { plainToInstance } from "class-transformer";
import { validateSync } from "class-validator";
import { describe, expect, it } from "vitest";
import { StoreAddressDto } from "@apps/backend/modules/store/dto/store-common.dto";

const ok = {
  address: "서울 마포구 망원동 1-1",
  roadAddress: "서울 마포구 망원로 1",
  detailAddress: "1층",
  zonecode: "04001",
  latitude: 37.55,
  longitude: 126.91,
};
const messages = (over: object) =>
  validateSync(plainToInstance(StoreAddressDto, { ...ok, ...over })).flatMap((e) =>
    Object.values(e.constraints ?? {}),
  );

describe("스토어 주소 — 위치 없는 가게를 만들지 않는다(12-23 검토)", () => {
  it("제주·독도까지 우리나라 좌표는 받는다", () => {
    expect(messages({})).toEqual([]);
    expect(messages({ latitude: 33.11, longitude: 126.27 })).toEqual([]);
    expect(messages({ latitude: 37.24, longitude: 131.87 })).toEqual([]);
  });

  it("좌표를 못 찾아 (0, 0)이 오면 다시 검색하라고 알린다", () => {
    const got = messages({ latitude: 0, longitude: 0 });
    expect(new Set(got)).toEqual(
      new Set(["지도에서 스토어 위치를 찾지 못했어요. 주소를 다시 검색해 주세요."]),
    );
    expect(messages({ latitude: null })).toContain(got[0]);
  });

  it("도로명이 비면 영어 기본 글이 아니라 우리말로 알린다", () => {
    expect(messages({ roadAddress: "" })).toEqual(["주소 검색으로 스토어 주소를 정해 주세요."]);
  });
});
