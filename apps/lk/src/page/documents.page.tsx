import { useMemo } from "react";
import { ArrowLeft, BookOpen, ChevronRight, FileText, Search, X } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { Button } from "@/shared/ui/button";
import { Card } from "@/shared/ui/card";
import { ROUTER } from "@/shared/config/path";
import { DOCS, DOC_INDEX, type DocCategory, type DocGroup, type SearchableDoc } from "@/widgets/docs/docs.data";

export function DocumentsPage() {
  const [params, setParams] = useSearchParams();
  const query = params.get("q") ?? "";
  const docId = params.get("doc");
  const categoryId = params.get("cat");
  const groupTitle = params.get("grp");

  const activeDoc = docId ? DOC_INDEX.find((entry) => entry.id === docId) : undefined;
  const activeCategory = categoryId ? DOCS.find((category) => category.id === categoryId) : undefined;
  const activeGroup = activeCategory && groupTitle
    ? activeCategory.groups.find((group) => group.title === groupTitle)
    : undefined;

  const invalidMessage = getInvalidState({ docId, activeDoc, categoryId, activeCategory, groupTitle, activeGroup });
  const results = useMemo(() => {
    const normalizedQuery = normalize(query);
    return DOC_INDEX.filter((entry) => {
      if (categoryId && entry.category.id !== categoryId) return false;
      if (groupTitle && entry.group.title !== groupTitle) return false;
      return !normalizedQuery || entry.searchText.includes(normalizedQuery);
    });
  }, [categoryId, groupTitle, query]);

  function setView(next: { q?: string; doc?: string; cat?: string; grp?: string }, replace = false) {
    const nextParams = new URLSearchParams();
    if (next.doc) nextParams.set("doc", next.doc);
    if (next.cat) nextParams.set("cat", next.cat);
    if (next.grp) nextParams.set("grp", next.grp);
    if (next.q) nextParams.set("q", next.q);
    setParams(nextParams, { replace });
  }

  function updateSearch(value: string) {
    setView(value ? { q: value } : {}, true);
  }

  function openDoc(id: string) {
    setView({ doc: id, q: query || undefined });
  }

  const showResults = !activeDoc || Boolean(query || categoryId || groupTitle);
  const activeNavDocId = activeDoc?.id;
  const activeNavCategoryId = activeDoc?.category.id ?? activeCategory?.id;
  const activeNavGroup = activeDoc?.group.title ?? activeGroup?.title;

  return (
    <main className="min-h-screen bg-slate-100 px-3 py-5 text-slate-800 sm:px-6 sm:py-8">
      <div className="mx-auto w-full max-w-screen-2xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-emerald-50 text-emerald-700">
              <FileText aria-hidden="true" className="size-6" />
            </span>
            <div className="min-w-0">
              <h1 className="m-0 text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl">Материалы</h1>
              <p className="m-0 mt-1 text-sm text-slate-500 sm:text-base">Справочные материалы</p>
            </div>
          </div>
          <Button asChild variant="outline" className="rounded-lg">
            <Link to={ROUTER.INDEX}>В личный кабинет</Link>
          </Button>
        </header>

        <Card className="space-y-6 p-4 sm:p-8">
          <div className="space-y-2">
            <label htmlFor="docs-search" className="block text-sm font-medium text-slate-700">Поиск по документации</label>
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
                <input
                  id="docs-search"
                  type="search"
                  value={query}
                  onChange={(event) => updateSearch(event.currentTarget.value)}
                  placeholder="Название, описание, категория, группа или текст статьи"
                  className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-10 pr-3 text-sm text-slate-900 outline-none placeholder:text-slate-400 focus-visible:border-blue-600 focus-visible:ring-3 focus-visible:ring-blue-600/20"
                />
              </div>
              {query && (
                <Button type="button" variant="outline" className="h-11 gap-2 rounded-lg" onClick={() => updateSearch("")}>
                  <X aria-hidden="true" className="size-4" />
                  <span className="hidden sm:inline">Очистить</span>
                  <span className="sr-only sm:hidden">Очистить поиск</span>
                </Button>
              )}
            </div>
          </div>

          <div className="space-y-6">
            <DocumentationNavigation
              categoryId={activeNavCategoryId}
              groupTitle={activeNavGroup}
              docId={activeNavDocId}
              setView={setView}
              openDoc={openDoc}
            />
            <section aria-live="polite" className="min-w-0">
              {invalidMessage ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-5" role="alert">
                  <h2 className="m-0 text-base font-semibold text-amber-950">Не удалось открыть этот раздел</h2>
                  <p className="mb-4 mt-2 text-sm leading-6 text-amber-900">{invalidMessage}</p>
                  <Button type="button" className="rounded-lg" onClick={() => setView({})}>Перейти в каталог</Button>
                </div>
              ) : activeDoc ? (
                <DocumentArticle doc={activeDoc} query={query} setView={setView} />
              ) : showResults ? (
                <DocumentResults
                  results={results}
                  query={query}
                  category={activeCategory}
                  group={activeGroup}
                  openDoc={openDoc}
                  clear={() => setView({})}
                />
              ) : null}
            </section>
          </div>
        </Card>
      </div>
    </main>
  );
}

function DocumentationNavigation({
  categoryId,
  groupTitle,
  docId,
  setView,
  openDoc,
}: {
  categoryId?: string;
  groupTitle?: string;
  docId?: string;
  setView: (next: { q?: string; doc?: string; cat?: string; grp?: string }, replace?: boolean) => void;
  openDoc: (id: string) => void;
}) {
  const activeCategory = DOCS.find((category) => category.id === categoryId);
  const groups = activeCategory?.groups ?? [];
  const activeGroup = groups.find((group) => group.title === groupTitle);
  const articles = activeGroup?.items ?? groups.flatMap((group) => group.items);

  return (
    <div className="space-y-5 border-b border-slate-100 pb-6">
      <section aria-labelledby="docs-categories-heading">
        <div className="mb-3 flex items-center gap-2">
          <BookOpen aria-hidden="true" className="size-4 text-slate-500" />
          <h2 id="docs-categories-heading" className="m-0 text-sm font-semibold text-slate-800">Категории</h2>
        </div>
        <nav aria-label="Категории документации" className="flex flex-wrap gap-2">
          <button
            type="button"
            aria-current={!categoryId ? "page" : undefined}
            onClick={() => setView({})}
            className={`min-h-10 rounded-lg border px-4 py-2 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${!categoryId ? "border-blue-200 bg-blue-50 text-blue-800" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"}`}
          >
            Все материалы
          </button>
          {DOCS.map((category) => {
            const CategoryIcon = category.icon;
            const count = category.groups.reduce((total, group) => total + group.items.length, 0);
            const selected = category.id === categoryId;
            return (
              <button
                type="button"
                key={category.id}
                aria-current={selected ? "page" : undefined}
                onClick={() => setView({ cat: category.id })}
                className={`inline-flex min-h-10 items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${selected ? "border-blue-200 bg-blue-50 text-blue-800" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"}`}
              >
                <CategoryIcon aria-hidden="true" className="size-4" />
                {category.title}
                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{count}</span>
              </button>
            );
          })}
        </nav>
      </section>

      {activeCategory && (
        <>
          <section aria-labelledby="docs-groups-heading">
            <h2 id="docs-groups-heading" className="mb-3 mt-0 text-sm font-semibold text-slate-800">Группы</h2>
            <nav aria-label="Группы материалов" className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-current={!groupTitle ? "page" : undefined}
                onClick={() => setView({ cat: activeCategory.id })}
                className={`min-h-9 rounded-lg px-3 py-1.5 text-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${!groupTitle ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}
              >
                Все группы
              </button>
              {groups.map((group) => (
                <button
                  type="button"
                  key={group.title}
                  aria-current={group.title === groupTitle ? "page" : undefined}
                  onClick={() => setView({ cat: activeCategory.id, grp: group.title })}
                  className={`min-h-9 rounded-lg px-3 py-1.5 text-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${group.title === groupTitle ? "bg-slate-800 text-white" : "bg-slate-100 text-slate-700 hover:bg-slate-200"}`}
                >
                  {group.title}
                </button>
              ))}
            </nav>
          </section>

          {articles.length > 0 && (
            <section aria-labelledby="docs-article-navigation-heading">
              <h2 id="docs-article-navigation-heading" className="mb-3 mt-0 text-sm font-semibold text-slate-800">Статьи</h2>
              <nav aria-label="Статьи выбранной группы" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {articles.map((entry) => (
                  <button
                    type="button"
                    key={entry.id}
                    aria-current={entry.id === docId ? "page" : undefined}
                    onClick={() => openDoc(entry.id)}
                    className={`min-h-14 min-w-0 whitespace-normal break-words rounded-lg border px-4 py-3 text-left text-sm transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${entry.id === docId ? "border-blue-200 bg-blue-50 font-medium text-blue-900" : "border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50"}`}
                  >
                    {entry.title}
                  </button>
                ))}
              </nav>
            </section>
          )}
        </>
      )}
    </div>
  );
}

function DocumentResults({
  results,
  query,
  category,
  group,
  openDoc,
  clear,
}: {
  results: SearchableDoc[];
  query: string;
  category?: DocCategory;
  group?: DocGroup;
  openDoc: (id: string) => void;
  clear: () => void;
}) {
  const heading = query ? "Результаты поиска" : group?.title ?? category?.title ?? "Все материалы";
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-lg font-semibold text-slate-900">{heading}</h2>
        <span className="text-sm text-slate-500">Найдено: {results.length}</span>
      </div>
      {results.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-6 text-center" role="status">
          <p className="m-0 font-medium text-slate-800">Совпадений не найдено</p>
          <p className="mb-4 mt-1 text-sm text-slate-500">Измените запрос или очистите поиск, чтобы просмотреть каталог.</p>
          <Button type="button" variant="outline" className="rounded-lg" onClick={clear}>Открыть каталог</Button>
        </div>
      ) : (
        <ul className="m-0 list-none divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white p-0">
          {results.map((entry) => (
            <li key={entry.id}>
              <button
                type="button"
                onClick={() => openDoc(entry.id)}
                className="group flex w-full items-center gap-3 p-4 text-left transition hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-blue-700"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-xs text-slate-500">{entry.category.title} · {entry.group.title}</span>
                  <span className="mt-1 block font-medium text-slate-900">{entry.title}</span>
                  {entry.summary && <span className="mt-1 block text-sm text-slate-600">{entry.summary}</span>}
                </span>
                <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-slate-400 group-hover:text-slate-700" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function DocumentArticle({
  doc,
  query,
  setView,
}: {
  doc: SearchableDoc;
  query: string;
  setView: (next: { q?: string; doc?: string; cat?: string; grp?: string }, replace?: boolean) => void;
}) {
  return (
    <article className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 sm:p-6">
      <nav aria-label="Хлебные крошки" className="mb-4 flex flex-wrap items-center gap-1 text-sm">
        <button type="button" className="rounded text-slate-600 underline-offset-4 hover:text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-700" onClick={() => setView({})}>Каталог</button>
        <ChevronRight aria-hidden="true" className="size-4 text-slate-400" />
        <button type="button" className="rounded text-slate-600 underline-offset-4 hover:text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-700" onClick={() => setView({ cat: doc.category.id })}>{doc.category.title}</button>
        <ChevronRight aria-hidden="true" className="size-4 text-slate-400" />
        <button type="button" className="rounded text-slate-600 underline-offset-4 hover:text-blue-700 hover:underline focus-visible:outline-2 focus-visible:outline-blue-700" onClick={() => setView({ cat: doc.category.id, grp: doc.group.title })}>{doc.group.title}</button>
      </nav>
      {query && (
        <Button type="button" variant="ghost" className="mb-3 h-8 gap-2 rounded-lg px-2 text-blue-800" onClick={() => setView({ q: query })}>
          <ArrowLeft aria-hidden="true" className="size-4" />
          К результатам поиска
        </Button>
      )}
      <h2 className="m-0 text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl">{doc.title}</h2>
      {doc.summary && <p className="mb-5 mt-2 text-sm leading-6 text-slate-600 sm:text-base">{doc.summary}</p>}
      <div className="docs-content mt-5 flex min-w-0 max-w-full flex-col gap-3 text-sm leading-6 text-slate-800 sm:text-base">
        {doc.content}
      </div>
      <div className="mt-6 border-t border-slate-100 pt-4">
        <Button type="button" variant="outline" className="gap-2 rounded-lg" onClick={() => setView({ cat: doc.category.id, grp: doc.group.title })}>
          <ArrowLeft aria-hidden="true" className="size-4" />
          К группе «{doc.group.title}»
        </Button>
      </div>
    </article>
  );
}

function getInvalidState({
  docId,
  activeDoc,
  categoryId,
  activeCategory,
  groupTitle,
  activeGroup,
}: {
  docId: string | null;
  activeDoc?: SearchableDoc;
  categoryId: string | null;
  activeCategory?: DocCategory;
  groupTitle: string | null;
  activeGroup?: DocGroup;
}) {
  if (docId && !activeDoc) return `Статья «${docId}» не найдена. Возможно, ссылка устарела.`;
  if (categoryId && !activeCategory) return `Категория «${categoryId}» не найдена.`;
  if (groupTitle && !categoryId) return `Группа «${groupTitle}» указана без категории.`;
  if (groupTitle && activeCategory && !activeGroup) return `В категории «${activeCategory.title}» нет группы «${groupTitle}».`;
  return "";
}

function normalize(value: string) {
  return value.trim().toLocaleLowerCase("ru-RU").replace(/\s+/g, " ");
}
