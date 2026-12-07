import { createClient } from "@connectrpc/connect";
import { createGrpcWebTransport } from "@connectrpc/connect-web";
import { ContentService } from "@fesmu/contract/control/service/content.service_pb";
import { ENV } from "@/shared/config/env";

const transport = createGrpcWebTransport({ baseUrl: ENV.CONTROL });
const client = createClient(ContentService, transport);

export async function publishedContent<T>(collection: string): Promise<T[]> {
  try {
    const response = await client.publicContentList({ collection });
    return response.entries.map((entry) => {
      let data: Record<string, unknown> = {};
      try {
        const parsed: unknown = JSON.parse(entry.dataJson || "{}");
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) data = parsed as Record<string, unknown>;
      } catch {
        // Ignore malformed content and keep the standard fields.
      }
      return { ...data, id: entry.id.toString(), collection: entry.collection, slug: entry.slug, title: entry.title } as T;
    });
  } catch {
    // Keep the public site available while Control or Gateway is restarting.
    return [];
  }
}
