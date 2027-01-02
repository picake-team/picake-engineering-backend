import { Module } from "@nestjs/common";
import { ChatModule } from "@apps/backend/modules/chat/chat.module";
import { FeedModule } from "@apps/backend/modules/feed/feed.module";
import { ManualOrderModule } from "@apps/backend/modules/manual-order/manual-order.module";
import { OrderModule } from "@apps/backend/modules/order/order.module";
import { ProductModule } from "@apps/backend/modules/product/product.module";
import { QuoteRequestModule } from "@apps/backend/modules/quote-request/quote-request.module";
import { StatisticsModule } from "@apps/backend/modules/statistics/statistics.module";
import { StoreModule } from "@apps/backend/modules/store/store.module";
import { UploadModule } from "@apps/backend/modules/upload/upload.module";
import {
  AI_TOOLS,
  AiMcpService,
  type AiToolbox,
} from "@apps/backend/modules/ai-connect/mcp/ai-mcp.service";
import type { AiTool } from "@apps/backend/modules/ai-connect/mcp/ai-tool";
import { ConsumerBookingTools } from "@apps/backend/modules/ai-connect/mcp/consumer/consumer-booking.tools";
import { ConsumerChatTools } from "@apps/backend/modules/ai-connect/mcp/consumer/consumer-chat.tools";
import { ConsumerQuoteTools } from "@apps/backend/modules/ai-connect/mcp/consumer/consumer-quote.tools";
import { DesignPhotoService } from "@apps/backend/modules/ai-connect/mcp/consumer/design-photo.service";
import { SellerCalendarTools } from "@apps/backend/modules/ai-connect/mcp/seller/seller-calendar.tools";
import { SellerNewsTools } from "@apps/backend/modules/ai-connect/mcp/seller/seller-news.tools";
import { SellerOrderTools } from "@apps/backend/modules/ai-connect/mcp/seller/seller-order.tools";
import { SellerProductTools } from "@apps/backend/modules/ai-connect/mcp/seller/seller-product.tools";
import { SellerShopService } from "@apps/backend/modules/ai-connect/mcp/seller/seller-shop.service";
import { SellerStoreTools } from "@apps/backend/modules/ai-connect/mcp/seller/seller-store.tools";
import { SellerTalkTools } from "@apps/backend/modules/ai-connect/mcp/seller/seller-talk.tools";

const SELLER_TOOLS = [
  SellerOrderTools,
  SellerCalendarTools,
  SellerProductTools,
  SellerStoreTools,
  SellerTalkTools,
  SellerNewsTools,
];
const CONSUMER_TOOLS = [ConsumerBookingTools, ConsumerQuoteTools, ConsumerChatTools];

/** AI가 하는 일(기획 I-110). 도구는 화면이 쓰는 서비스를 그대로 불러, 규칙과 알림이 화면과 같다 */
@Module({
  imports: [
    ChatModule,
    FeedModule,
    ManualOrderModule,
    OrderModule,
    ProductModule,
    QuoteRequestModule,
    StatisticsModule,
    StoreModule,
    UploadModule,
  ],
  providers: [
    SellerShopService,
    DesignPhotoService,
    ...SELLER_TOOLS,
    ...CONSUMER_TOOLS,
    {
      provide: AI_TOOLS,
      inject: [...SELLER_TOOLS, ...CONSUMER_TOOLS],
      useFactory: (...groups: { tools(): AiTool[] }[]): AiToolbox => ({
        seller: groups.slice(0, SELLER_TOOLS.length).flatMap((group) => group.tools()),
        consumer: groups.slice(SELLER_TOOLS.length).flatMap((group) => group.tools()),
      }),
    },
    AiMcpService,
  ],
  exports: [AiMcpService],
})
export class AiMcpModule {}
