import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  ConflictException,
  HttpException,
  HttpStatus,
  PayloadTooLargeException,
} from "@nestjs/common";
import { Response } from "express";
import { randomUUID } from "crypto";
import { randomBytes } from "crypto";
import { SensitiveDataUtil } from "@apps/backend/common/utils/sensitive-data.util";
import { SentryUtil } from "@apps/backend/common/utils/sentry.util";
import { LoggerUtil } from "@apps/backend/common/utils/logger.util";
import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { UPLOAD_ERROR_MESSAGES } from "@apps/backend/modules/upload/constants/upload.constants";

/** 업로드 파일이 한도를 넘었을 때 multer가 주는 글(Nest가 PayloadTooLargeException으로 바꿈) */
const MULTER_FILE_TOO_LARGE = "File too large";

export const FILE_TOO_LARGE_MESSAGE = UPLOAD_ERROR_MESSAGES.FILE_TOO_LARGE;

/**
 * 영어 기본 글로 나가던 "파일이 너무 큼"을 한국어로 바꾼다(12-23 검토).
 * 화면은 영어 글을 보이지 않고 "일시적인 오류"만 보여, 다시 눌러도 안 되는 이유를 알 수 없었다
 * (사장님 프로필·상세 설명 사진처럼 미리 크기를 보지 않는 곳).
 */
export const BODY_TOO_LARGE_MESSAGE =
  "보내는 내용이 너무 커요. 글을 줄이거나 붙여 넣은 사진을 지운 뒤 다시 해 주세요.";

/**
 * 요청 본문이 JSON 한도(기본 100kb)를 넘으면 body-parser가 `type: "entity.too.large"` 오류를 낸다.
 * Nest HttpException이 아니라서 그대로 두면 500·빈 글이 되고 Sentry에도 서버 오류로 쌓인다
 * (상품 상세 설명에 사진을 붙여 넣으면 글 안에 사진이 통째로 들어가 닿을 수 있다, 12-23 검토)
 */
function isBodyTooLarge(exception: unknown): boolean {
  return (
    typeof exception === "object" &&
    exception !== null &&
    !(exception instanceof HttpException) &&
    (exception as { type?: unknown }).type === "entity.too.large"
  );
}

/**
 * 읽고 저장하는 사이 다른 요청이 먼저 지우거나(P2025, P2003) 같은 것을 만든(P2002) 경우. 서비스가 따로 잡지 않으면
 * 500·빈 글이 되어 화면에 "일시적인 오류"만 보였다(12-23 검토: 여러 사람이 동시에 누르게 한 시험에서 견적 보내기 등).
 * 새로 고치면 풀리는 일이라 409로 알린다. 코드 잘못으로도 날 수 있어 Sentry에는 경고로 남긴다
 */
const CHANGED_MEANWHILE_CODES = new Set(["P2002", "P2003", "P2025"]);
export const CHANGED_MEANWHILE_MESSAGE =
  "그사이 바뀐 내용이 있어요. 화면을 새로 고친 뒤 다시 해 주세요.";

function isChangedMeanwhile(exception: unknown): boolean {
  if (exception instanceof Prisma.PrismaClientKnownRequestError) {
    return CHANGED_MEANWHILE_CODES.has(exception.code);
  }
  // 이어진 줄을 따로 읽는 사이 지워짐("Field quoteRequest is required to return data, got `null` instead")
  return (
    exception instanceof Prisma.PrismaClientUnknownRequestError &&
    exception.message.includes("Inconsistent query result")
  );
}

export function localizeKnownException(exception: unknown): unknown {
  if (isBodyTooLarge(exception)) return new PayloadTooLargeException(BODY_TOO_LARGE_MESSAGE);
  if (isChangedMeanwhile(exception)) return new ConflictException(CHANGED_MEANWHILE_MESSAGE);
  if (exception instanceof PayloadTooLargeException) {
    const body = exception.getResponse();
    const message =
      typeof body === "object" && body !== null ? (body as { message?: unknown }).message : body;
    if (message === MULTER_FILE_TOO_LARGE)
      return new PayloadTooLargeException(FILE_TOO_LARGE_MESSAGE);
  }
  return exception;
}

/**
 * 상용 서버에 남기는 오류 한 줄: 어느 API에서 무엇이 났는지. Sentry가 받지 못했을 때도 서버에서 찾을 수 있게 남긴다.
 * 실제 주소(ID·검색어·위치)는 쓰지 않는다. Prisma 오류는 앞줄에 저장하려던 값이 들어 있어 까닭이 적힌 마지막 줄만 쓴다.
 */
export function describeServerError(exception: unknown): string {
  const error = exception instanceof Error ? exception : new Error(String(exception));
  const code = (error as { code?: unknown }).code;
  const reason = error.message.trim().split("\n").at(-1) ?? "";
  return `${error.name}${typeof code === "string" ? ` ${code}` : ""}: ${SentryUtil.scrubText(reason).slice(0, 300)}`;
}

/**
 * Error Response Interceptor
 * 모든 예외를 통일된 응답 형태로 처리하고 Sentry로 전송합니다.
 */
@Catch()
export class ErrorResponseInterceptor implements ExceptionFilter {
  /**
   * 예외를 처리하고 클라이언트에게 응답을 전송합니다.
   * @param exception - 발생한 예외 객체
   * @param host - ArgumentsHost 객체 (요청/응답 정보 포함)
   */
  catch(rawException: unknown, host: ArgumentsHost): void {
    const exception = localizeKnownException(rawException);
    const ctx = host.switchToHttp();
    const request = ctx.getRequest();
    const response = ctx.getResponse<Response>();

    // HTTP 상태 코드 결정
    const status =
      exception instanceof HttpException ? exception.getStatus() : HttpStatus.INTERNAL_SERVER_ERROR;

    // 에러 메시지 추출
    const data = exception instanceof HttpException ? exception.getResponse() : "";

    // Response ID 생성 (에러 응답 구분자 포함)
    const responseId = `${Date.now()}-error-${randomUUID()}-${randomBytes(4).toString("hex")}`;

    // Response 헤더에 추가 (클라이언트가 추적할 수 있도록)
    response.setHeader("X-Response-ID", responseId);

    // 통일된 에러 응답 객체 생성
    const errorResponse = {
      success: false,
      data: data,
      timestamp: new Date().toISOString(),
      statusCode: status,
      responseId: responseId,
    };

    // 민감 정보 제거
    const sanitizedError = SensitiveDataUtil.sanitizeError(exception);
    const sanitizedData = SensitiveDataUtil.maskSensitiveFields(data);

    // 에러 로깅 (개발, 검증)
    const baseMessage = `[${responseId}] Error: ${request.method} ${request.url} - ${status}`;
    const detailedMessage = sanitizedData
      ? `${baseMessage}\n${JSON.stringify(sanitizedData, null, 2)}`
      : baseMessage;
    LoggerUtil.log(detailedMessage);
    LoggerUtil.log(`[${responseId}] Error details:`, sanitizedError);

    // Sentry로 전송 (검증, 상용)
    const changedMeanwhile = isChangedMeanwhile(rawException);
    const shouldSend = SentryUtil.shouldSendToSentry(status) || changedMeanwhile;
    const level = SentryUtil.getErrorLevel(status);
    if (shouldSend) {
      // 예외 전송 (responseId를 태그로 추가하여 클라이언트에서 Sentry에서 찾을 수 있도록)
      // method·route: 어느 API에서 났는지. route는 경로 패턴(/v1/.../:id)이라 ID·개인정보가 들어가지 않는다
      const error = changedMeanwhile ? rawException : exception;
      const method = String(request.method ?? "unknown");
      const route = String(request.route?.path ?? "unmatched");
      SentryUtil.captureException(error, level, { responseId, method, route });
      LoggerUtil.error(
        `${method} ${route} ${status} [${responseId}] ${describeServerError(error)}`,
      );
    }

    // 클라이언트에게 통일된 JSON 형태로 에러 응답 전송
    response.status(status).json(errorResponse);
  }
}
