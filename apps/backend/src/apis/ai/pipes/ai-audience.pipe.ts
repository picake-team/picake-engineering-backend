import { Injectable, NotFoundException, type PipeTransform } from "@nestjs/common";
import {
  AI_AUDIENCES,
  type AiAudience,
} from "@apps/backend/modules/ai-connect/constants/ai-connect.constants";

/** 주소의 `:audience`(consumer·seller). 다른 값이면 없는 주소다 */
@Injectable()
export class AiAudiencePipe implements PipeTransform<string, AiAudience> {
  transform(value: string): AiAudience {
    const audience = AI_AUDIENCES.find((a) => a === value);
    if (!audience) throw new NotFoundException();
    return audience;
  }
}
