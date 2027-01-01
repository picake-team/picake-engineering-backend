import { ArgumentsHost, BadRequestException, PayloadTooLargeException } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";

import {
  BODY_TOO_LARGE_MESSAGE,
  CHANGED_MEANWHILE_MESSAGE,
  ErrorResponseInterceptor,
  FILE_TOO_LARGE_MESSAGE,
} from "./error-response.interceptor";

function buildHost(request: Record<string, unknown>) {
  const response = {
    setHeader: vi.fn(),
    status: vi.fn().mockReturnThis(),
    json: vi.fn(),
  };
  const host = {
    switchToHttp: () => ({ getRequest: () => request, getResponse: () => response }),
  } as unknown as ArgumentsHost;
  return { host, response };
}

describe("ErrorResponseInterceptor", () => {
  const filter = new ErrorResponseInterceptor();

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("5xx는 Sentry에 보내고 어느 API인지(method·route 패턴) 태그로 붙인다", () => {
    const capture = vi.spyOn(SentryUtil, "captureException").mockImplementation(() => undefined);
    const { host, response } = buildHost({
      method: "POST",
      url: "/v1/consumer/orders/abc?phone=01012345678",
      route: { path: "/v1/consumer/orders/:id" },
    });

    filter.catch(new Error("db failed"), host);

    expect(response.status).toHaveBeenCalledWith(500);
    expect(capture).toHaveBeenCalledWith(expect.any(Error), "error", {
      responseId: expect.any(String),
      method: "POST",
      route: "/v1/consumer/orders/:id",
    });
  });

  it("서버 오류는 상용 서버에도 한 줄 남기되 실제 주소·번호·저장하려던 값은 넣지 않는다", () => {
    vi.spyOn(SentryUtil, "captureException").mockImplementation(() => undefined);
    const log = vi.spyOn(LoggerUtil, "error").mockImplementation(() => undefined);
    const { host } = buildHost({
      method: "GET",
      url: "/v1/consumer/orders/ord-xyz?latitude=37.5",
      route: { path: "/v1/consumer/orders/:id" },
    });
    const error = new Prisma.PrismaClientKnownRequestError(
      'Invalid `prisma.order.create()` invocation:\n{ data: { phone: "01099998888" } }\nTimed out for 01012345678',
      { code: "P2024", clientVersion: "test" },
    );

    filter.catch(error, host);

    const line = log.mock.calls[0][0];
    expect(line).toMatch(
      /^GET \/v1\/consumer\/orders\/:id 500 \[\S+\] PrismaClientKnownRequestError P2024: Timed out/,
    );
    expect(line).not.toMatch(/latitude|ord-xyz|01099998888|01012345678/);

    filter.catch(new BadRequestException("bad"), host);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("경로가 매칭되지 않은 요청은 route를 unmatched로 둔다(실제 주소를 넣지 않음)", () => {
    const capture = vi.spyOn(SentryUtil, "captureException").mockImplementation(() => undefined);
    const { host } = buildHost({ method: "GET", url: "/v1/unknown/01012345678" });

    filter.catch(new Error("boom"), host);

    expect(capture).toHaveBeenCalledWith(
      expect.any(Error),
      "error",
      expect.objectContaining({ route: "unmatched" }),
    );
  });

  it("4xx는 Sentry에 보내지 않는다", () => {
    const capture = vi.spyOn(SentryUtil, "captureException").mockImplementation(() => undefined);
    const { host, response } = buildHost({ method: "GET", url: "/v1/x" });

    filter.catch(new BadRequestException("bad"), host);

    expect(response.status).toHaveBeenCalledWith(400);
    expect(capture).not.toHaveBeenCalled();
  });

  it('업로드 파일이 10MB를 넘으면(multer "File too large") 한국어로 돌려준다(12-23)', () => {
    vi.spyOn(SentryUtil, "captureException").mockImplementation(() => undefined);
    const { host, response } = buildHost({ method: "POST", url: "/v1/seller/uploads/file" });

    // Nest FileInterceptor가 multer LIMIT_FILE_SIZE를 바꾼 모양 그대로
    filter.catch(new PayloadTooLargeException("File too large"), host);

    expect(response.status).toHaveBeenCalledWith(413);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ message: FILE_TOO_LARGE_MESSAGE, statusCode: 413 }),
      }),
    );
    expect(FILE_TOO_LARGE_MESSAGE).toBe("파일이 너무 커요. 10MB 이하로 올려 주세요.");
  });

  it("다른 413 글은 그대로 둔다(사진 읽기 본문 한도 등 이미 한국어인 글)", () => {
    vi.spyOn(SentryUtil, "captureException").mockImplementation(() => undefined);
    const { host, response } = buildHost({ method: "POST", url: "/v1/x" });

    filter.catch(new PayloadTooLargeException("사진이 너무 커요."), host);

    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ message: "사진이 너무 커요." }),
      }),
    );
  });

  it("그사이 지워지거나 겹쳐 저장이 안 되면(Prisma P2025·P2002) 500이 아니라 409로 알리고 Sentry에는 경고(12-23)", () => {
    const capture = vi.spyOn(SentryUtil, "captureException").mockImplementation(() => undefined);
    const known = (code: string) =>
      new Prisma.PrismaClientKnownRequestError("x", { code, clientVersion: "test" });
    const gone = new Prisma.PrismaClientUnknownRequestError(
      "Inconsistent query result: Field quoteRequest is required to return data, got `null` instead.",
      { clientVersion: "test" },
    );
    for (const error of [known("P2025"), known("P2002"), known("P2003"), gone]) {
      const { host, response } = buildHost({ method: "PATCH", url: "/v1/x" });
      filter.catch(error, host);
      expect(response.status).toHaveBeenCalledWith(409);
      expect(response.json).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ message: CHANGED_MEANWHILE_MESSAGE }),
        }),
      );
      expect(capture).toHaveBeenLastCalledWith(error, "warning", expect.anything());
    }
    // 다른 DB 오류(연결 시간 초과 등)는 그대로 500
    const { host, response } = buildHost({ method: "GET", url: "/v1/x" });
    filter.catch(known("P2024"), host);
    expect(response.status).toHaveBeenCalledWith(500);
  });

  it("요청 본문이 JSON 한도를 넘으면(body-parser entity.too.large) 500이 아니라 413 한국어(12-23)", () => {
    const capture = vi.spyOn(SentryUtil, "captureException").mockImplementation(() => undefined);
    const { host, response } = buildHost({ method: "PATCH", url: "/v1/seller/products/p1" });
    // body-parser(raw-body)가 주는 모양: HttpException이 아닌 Error + type·status
    const err = Object.assign(new Error("request entity too large"), {
      type: "entity.too.large",
      status: 413,
      statusCode: 413,
      expose: true,
    });

    filter.catch(err, host);

    expect(response.status).toHaveBeenCalledWith(413);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ message: BODY_TOO_LARGE_MESSAGE, statusCode: 413 }),
      }),
    );
    expect(capture).not.toHaveBeenCalled();
  });
});
