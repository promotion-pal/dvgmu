export type CatalogView = { q?: string; cat?: string; grp?: string; doc?: string };

export function docsUrl(view: CatalogView = {}) {
  const params = new URLSearchParams();
  for (const key of ["doc", "cat", "grp", "q"] as const) {
    if (view[key]) params.set(key, view[key]);
  }
  const query = params.toString();
  return query ? "?" + query : "?";
}
