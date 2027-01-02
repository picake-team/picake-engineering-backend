import { Injectable } from "@nestjs/common";
import { z } from "zod";
import { AI_EFFECT, defineAiTool } from "@apps/backend/modules/ai-connect/mcp/ai-tool";
import {
  changedLines,
  htmlToText,
  lines,
  pageText,
  timeText,
  toDto,
} from "@apps/backend/modules/ai-connect/mcp/ai-text.util";
import {
  SellerShopService,
  STORE_ID,
} from "@apps/backend/modules/ai-connect/mcp/seller/seller-shop.service";
import { CreateFeedRequestDto } from "@apps/backend/modules/feed/dto/feed-create.dto";
import type { FeedResponseDto } from "@apps/backend/modules/feed/dto/feed-detail.dto";
import { UpdateFeedRequestDto } from "@apps/backend/modules/feed/dto/feed-update.dto";
import { FeedService } from "@apps/backend/modules/feed/feed.service";

const NEWS_ID = z.string().describe("News id from list_news.");
const TITLE = z.string().min(1).max(100);
const CONTENT = z.string().min(1).max(5000).describe("Plain text with line breaks.");

/** 가게 소식(가게 화면 "소식" 탭) */
@Injectable()
export class SellerNewsTools {
  constructor(
    private readonly feeds: FeedService,
    private readonly shop: SellerShopService,
  ) {}

  tools() {
    return [
      defineAiTool({
        name: "list_news",
        title: "가게 소식 목록",
        description: "News posts on the shop's page, newest first.",
        input: { ...STORE_ID, page: z.number().int().min(1).optional() },
        effect: AI_EFFECT.READ,
        run: async ({ store_id, page = 1 }, user) => {
          const store = await this.shop.pick(user, store_id);
          const { data, meta } = await this.feeds.getFeedsByStoreIdForSeller(store.id, user, {
            page,
            limit: 10,
          });
          return lines(`소식 ${meta.totalItems}개${pageText(meta)}`, ...data.map(newsText));
        },
      }),

      defineAiTool({
        name: "post_news",
        title: "가게 소식 올리기",
        description:
          "Publish a news post on the shop's public page, e.g. holiday hours or a new cake. Everyone can see it. Photos are added by the owner on the page (link in the result).",
        input: { ...STORE_ID, title: TITLE, content: CONTENT },
        effect: AI_EFFECT.SEND,
        run: async ({ store_id, title, content }, user) => {
          const store = await this.shop.pick(user, store_id);
          const dto = await toDto(CreateFeedRequestDto, { storeId: store.id, title, content });
          const { id } = await this.feeds.createFeedForSeller(user.sub, dto);
          return {
            text: `소식을 올렸어요. 사진 넣기·고치기: ${this.shop.url(`/stores/${store.id}/feed/${id}`)}`,
            targetId: id,
          };
        },
      }),

      defineAiTool({
        name: "update_news",
        title: "가게 소식 고치기",
        description: "Change the title or text of a news post. Its photos stay.",
        input: {
          ...STORE_ID,
          news_id: NEWS_ID,
          title: TITLE.optional(),
          content: CONTENT.optional(),
        },
        effect: AI_EFFECT.CHANGE,
        run: async ({ store_id, news_id, title, content }, user) => {
          const store = await this.shop.pick(user, store_id);
          const saved = await this.feeds.getFeedByIdForSeller(news_id, user, store.id);
          const dto = await toDto(UpdateFeedRequestDto, {
            title: title ?? saved.title,
            content: content ?? saved.content,
            imageUrls: saved.imageUrls,
          });
          await this.feeds.updateFeedForSeller(store.id, news_id, dto, user);
          const now = await this.feeds.getFeedByIdForSeller(news_id, user, store.id);
          return {
            text: lines("고쳤어요.", changedLines(newsText(saved), newsText(now))),
            targetId: news_id,
          };
        },
      }),

      defineAiTool({
        name: "delete_news",
        title: "가게 소식 지우기",
        description: "Delete a news post for good.",
        input: { ...STORE_ID, news_id: NEWS_ID },
        effect: AI_EFFECT.CHANGE,
        run: async ({ store_id, news_id }, user) => {
          const store = await this.shop.pick(user, store_id);
          const { title } = await this.feeds.getFeedByIdForSeller(news_id, user, store.id);
          await this.feeds.deleteFeedForSeller(store.id, news_id, user);
          return { text: `'${title}' 소식을 지웠어요. 되돌릴 수 없어요.`, targetId: news_id };
        },
      }),
    ];
  }
}

const newsText = ({ id, title, content, imageUrls, createdAt }: FeedResponseDto): string =>
  lines(
    `## ${title} (${id})`,
    `${timeText(createdAt)} · 사진 ${imageUrls.length}장`,
    htmlToText(content),
  );
