import { BadRequestException, Injectable } from "@nestjs/common";
import { Prisma } from "@apps/backend/infra/database/prisma/generated/client";
import { PrismaService } from "@apps/backend/infra/database/prisma.service";
import { JwtVerifiedPayload } from "@apps/backend/modules/auth/types/auth.types";
import { STORE_ERROR_MESSAGES } from "@apps/backend/modules/store/constants/store.constants";
import {
  StoreBusinessCalendarDto,
  UpdateStoreBusinessCalendarResponseDto,
} from "@apps/backend/modules/store/dto/store-business-calendar.dto";
import { StoreOwnershipUtil } from "@apps/backend/modules/store/utils/store-ownership.util";
import { isStoreBusinessFullDayWindow } from "@apps/backend/modules/store/constants/store-business-calendar.constants";
import {
  findStoreBusinessCalendarOrderConflicts,
  formatStoreBusinessCalendarConflictMessage,
  STORE_BUSINESS_CALENDAR_BLOCKING_ORDER_STATUSES,
} from "@apps/backend/modules/store/utils/store-business-calendar-order-conflict.util";
import {
  STORE_BUSINESS_CALENDAR_SELECT,
  businessCalendarStateFromStoreRow,
  normalizeWeekdayHoursFromJson,
  parseHalfHourTimeToMinutes,
  toStoreBusinessCalendarApiShape,
  type StoreBusinessCalendarState,
} from "@apps/backend/modules/store/utils/store-business-calendar.util";

/**
 * 스토어 영업 캘린더(정기 휴무·표준 시간·일별 예외) 갱신.
 */
@Injectable()
export class StoreBusinessCalendarService {
  constructor(private readonly prisma: PrismaService) {}

  async updateForSeller(
    storeId: string,
    dto: StoreBusinessCalendarDto,
    user: JwtVerifiedPayload,
  ): Promise<UpdateStoreBusinessCalendarResponseDto> {
    const saved = await StoreOwnershipUtil.verifyStoreOwnership(this.prisma, storeId, user.sub, {
      weekdayHours: true,
    });

    this.validateTimeRanges(dto);

    const state = this.dtoToState(dto, saved.weekdayHours);
    await this.assertNoActiveOrderConflicts(storeId, state);

    const updated = await this.prisma.store.update({
      where: { id: storeId },
      data: {
        weeklyClosedWeekdays: state.weeklyClosedWeekdays,
        standardOpenTime: state.standardOpenTime,
        standardCloseTime: state.standardCloseTime,
        weekdayHours: state.weekdayHours,
        businessCalendarOverrides: state.dayOverrides as unknown as Prisma.InputJsonValue,
      },
      select: STORE_BUSINESS_CALENDAR_SELECT,
    });
    return {
      businessCalendar: toStoreBusinessCalendarApiShape(businessCalendarStateFromStoreRow(updated)),
    };
  }

  /** 요일마다 다른 시간은 안 오면(예전 화면) 저장된 것을 그대로 두고, 표준과 똑같은 요일은 따로 적지 않는다 */
  private dtoToState(
    dto: StoreBusinessCalendarDto,
    savedWeekdayHours: unknown,
  ): StoreBusinessCalendarState {
    return {
      weeklyClosedWeekdays: [...new Set(dto.weeklyClosedWeekdays)].sort((a, b) => a - b),
      standardOpenTime: dto.standardOpenTime,
      standardCloseTime: dto.standardCloseTime,
      weekdayHours: normalizeWeekdayHoursFromJson(dto.weekdayHours ?? savedWeekdayHours).filter(
        (hours) =>
          hours.openTime !== dto.standardOpenTime || hours.closeTime !== dto.standardCloseTime,
      ),
      dayOverrides: this.normalizeOverridesFromDto(dto.dayOverrides),
    };
  }

  private normalizeOverridesFromDto(
    dayOverrides: StoreBusinessCalendarDto["dayOverrides"],
  ): { date: string; isOpen: boolean; openTime?: string; closeTime?: string }[] {
    const map = new Map<
      string,
      { date: string; isOpen: boolean; openTime?: string; closeTime?: string }
    >();
    for (const o of dayOverrides) {
      map.set(o.date, {
        date: o.date,
        isOpen: o.isOpen,
        openTime: o.openTime,
        closeTime: o.closeTime,
      });
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => v);
  }

  private async assertNoActiveOrderConflicts(
    storeId: string,
    proposedState: StoreBusinessCalendarState,
  ): Promise<void> {
    const activeOrders = await this.prisma.order.findMany({
      where: {
        storeId,
        orderStatus: { in: [...STORE_BUSINESS_CALENDAR_BLOCKING_ORDER_STATUSES] },
        // 앞으로의 픽업만 — 지난 픽업이 "픽업 완료"를 안 눌러 픽업대기로 남아 있으면 앞으로의 영업시간 바꾸기를
        // 막았다(픽업대기에는 취소가 없어 안내대로 풀 수도 없음, 11-16 검토)
        pickupDate: { not: null, gte: new Date() },
      },
      select: {
        id: true,
        orderNumber: true,
        orderStatus: true,
        pickupDate: true,
      },
    });

    const conflicts = findStoreBusinessCalendarOrderConflicts(proposedState, activeOrders);
    if (conflicts.length === 0) return;

    throw new BadRequestException({
      message: formatStoreBusinessCalendarConflictMessage(conflicts),
      code: "BUSINESS_CALENDAR_ORDER_CONFLICT",
      conflicts: conflicts.map((c) => ({
        orderId: c.orderId,
        orderNumber: c.orderNumber,
        orderStatus: c.orderStatus,
        pickupDateSeoulKey: c.pickupDateSeoulKey,
        pickupTimeSeoul: c.pickupTimeSeoul,
      })),
    });
  }

  private validateTimeRanges(dto: StoreBusinessCalendarDto) {
    const so = parseHalfHourTimeToMinutes(dto.standardOpenTime);
    const sc = parseHalfHourTimeToMinutes(dto.standardCloseTime);
    const standardFullDay = isStoreBusinessFullDayWindow(
      dto.standardOpenTime,
      dto.standardCloseTime,
    );
    if (!standardFullDay && so >= sc) {
      throw new BadRequestException(STORE_ERROR_MESSAGES.BUSINESS_CALENDAR_STANDARD_TIME_ORDER);
    }
    for (const { openTime, closeTime } of dto.weekdayHours ?? []) {
      if (isStoreBusinessFullDayWindow(openTime, closeTime)) continue;
      if (parseHalfHourTimeToMinutes(openTime) >= parseHalfHourTimeToMinutes(closeTime)) {
        throw new BadRequestException(STORE_ERROR_MESSAGES.BUSINESS_CALENDAR_WEEKDAY_TIME_ORDER);
      }
    }
    for (const o of dto.dayOverrides) {
      if (o.isOpen) {
        if (!o.openTime || !o.closeTime) {
          throw new BadRequestException(
            STORE_ERROR_MESSAGES.BUSINESS_CALENDAR_OVERRIDE_OPEN_REQUIRES_TIMES,
          );
        }
        const overrideFullDay = isStoreBusinessFullDayWindow(o.openTime, o.closeTime);
        if (
          !overrideFullDay &&
          parseHalfHourTimeToMinutes(o.openTime) >= parseHalfHourTimeToMinutes(o.closeTime)
        ) {
          throw new BadRequestException(STORE_ERROR_MESSAGES.BUSINESS_CALENDAR_OVERRIDE_TIME_ORDER);
        }
      }
    }
  }
}
