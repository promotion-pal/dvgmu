export type Update = {
  title: string;
  detail: string;
  to?: string;
  urgent?: boolean;
  summaryOnly?: boolean;
  linkHeading?: string;
  links?: { title: string; detail: string; to: string }[];
  counts?: Record<string, number>;
};
export type Loader = () => Promise<Update | undefined>;

export async function collectHighlights(favorites: string[], loaders: Map<string, Loader>) {
  const sources = [...new Set(favorites)].filter(url => loaders.has(url));
  const results = await Promise.allSettled(sources.map(url => loaders.get(url)!()));
  const failed: string[] = [];
  const items: (Update & { source: string })[] = [];
  results.forEach((result, index) => {
    const source = sources[index];
    if (result.status === "rejected") failed.push(source);
    else if (result.value) items.push({ ...result.value, source });
  });
  const priority = (item: Update) => item.urgent ? 2 : item.summaryOnly ? 0 : 1;
  items.sort((a, b) => priority(b) - priority(a));
  return { items, failed };
}
