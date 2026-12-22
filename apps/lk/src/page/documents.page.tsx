import { useMemo } from "react";
import { ArrowLeft, BookOpen, ChevronRight, FileText, Search, X } from "lucide-react";
import { Link, useSearchParams } from "react-router";
import { Button } from "@/shared/ui/button";
import { CommonWrapperPage } from "@/shared/components/wrapper";
import { DOCS, DOC_INDEX, type SearchableDoc } from "@/widgets/docs";
import { useAppLanguage } from "@/widgets/test/testing-i18n";
import "./documents.page.css";

type CatalogView = { q?: string; cat?: string; grp?: string; doc?: string };

function docsUrl(view: CatalogView = {}) {
  const params = new URLSearchParams();
  for (const key of ["doc", "cat", "grp", "q"] as const) {
    if (view[key]) params.set(key, view[key]);
  }
  const query = params.toString();
  return query ? "?" + query : "?";
}

function normalize(value: string) {
  return value.trim().toLocaleLowerCase("ru-RU").replace(/\s+/g, " ");
}

export function DocumentsPage() {
  const [params, setParams] = useSearchParams();
  const { tr } = useAppLanguage();
  const query = params.get("q") ?? "";
  const docId = params.get("doc");
  const categoryId = params.get("cat");
  const groupTitle = params.get("grp");
  const doc = DOC_INDEX.find((entry) => entry.id === docId);
  const category = DOCS.find((item) => item.id === categoryId);
  const group = category?.groups.find((item) => item.title === groupTitle);
  const invalid = Boolean((docId && !doc) || (categoryId && !category) || (groupTitle && !group));
  const catalogView: CatalogView = {
    q: query || undefined,
    cat: categoryId || undefined,
    grp: groupTitle || undefined,
  };
  const results = useMemo(() => {
    const search = normalize(query);
    return DOC_INDEX.filter((entry) =>
      (!categoryId || entry.category.id === categoryId) &&
      (!groupTitle || entry.group.title === groupTitle) &&
      (!search || entry.searchText.includes(search) ||
        normalize([tr(entry.title), tr(entry.summary ?? ""), tr(entry.group.title), tr(entry.category.title)].join(" ")).includes(search))
    );
  }, [categoryId, groupTitle, query, tr]);

  function updateSearch(value: string) {
    const next = new URLSearchParams();
    if (categoryId) next.set("cat", categoryId);
    if (groupTitle) next.set("grp", groupTitle);
    if (value) next.set("q", value);
    setParams(next, { replace: true });
  }

  if (invalid) {
    return (
      <CommonWrapperPage className="documents-page" contentClassName="max-w-[76.25rem]" title="Материалы" icon={<BookOpen className="size-6" />}>
        <section className="documents-surface documents-empty" role="alert">
          <h2>{tr("Не удалось открыть этот раздел")}</h2>
          <Button asChild variant="outline"><Link to={docsUrl()}>{tr("Все материалы")}</Link></Button>
        </section>
      </CommonWrapperPage>
    );
  }

  if (doc) {
    return (
      <CommonWrapperPage
        className="documents-page"
        contentClassName="max-w-[76.25rem]"
        title={doc.title}
        description={doc.summary}
        icon={<BookOpen aria-hidden="true" className="size-6" />}
        actions={<Button asChild variant="outline" className="gap-2"><Link to={docsUrl(catalogView)}><ArrowLeft aria-hidden="true" className="size-4" />{tr("К материалам")}</Link></Button>}
      >
        {doc.id === "testing-guide"
          ? <article aria-label={doc.title}>{doc.content}</article>
          : <article className="documents-surface documents-article" aria-label={doc.title}>
              <div className="docs-content documents-article-body">{doc.content}</div>
            </article>}
      </CommonWrapperPage>
    );
  }

  const sections = DOCS.flatMap((item) => item.groups.map((section, index) => ({
    id: `materials-${item.id}-${index}`,
    title: section.title,
    category: item,
    entries: results.filter((entry) => entry.category.id === item.id && entry.group.title === section.title),
  }))).filter((section) => section.entries.length > 0);

  return (
    <CommonWrapperPage
      className="documents-page"
      contentClassName="max-w-[76.25rem]"
      title="Материалы"
      icon={<BookOpen aria-hidden="true" className="size-6" />}
    >
      <section className="documents-surface documents-search" aria-label={tr("Поиск по документации")}>
        <label htmlFor="docs-search">{tr("Поиск по документации")}</label>
        <div className="documents-search-field">
          <Search aria-hidden="true" className="size-5 shrink-0" />
          <input
            id="docs-search"
            type="search"
            value={query}
            onChange={(event) => updateSearch(event.currentTarget.value)}
            placeholder={tr("Название или содержание")}
          />
          {query && <button type="button" onClick={() => updateSearch("")} aria-label={tr("Очистить поиск")}><X aria-hidden="true" className="size-5" /></button>}
        </div>
      </section>

      {!query && !categoryId && sections.length > 1 && (
        <nav className="documents-jumps" aria-label={tr("Разделы")}>
          <span>{tr("Разделы")}</span>
          <div>{sections.map((section) => <a key={section.id} href={`#${section.id}`}>{tr(section.title)}</a>)}</div>
        </nav>
      )}

      {categoryId && <Link className="documents-back" to={docsUrl({ q: query || undefined })}><ArrowLeft aria-hidden="true" className="size-4" />{tr("Все материалы")}</Link>}

      {results.length === 0 ? (
        <section className="documents-surface documents-empty" role="status">
          <h2>{tr("Совпадений не найдено")}</h2>
          <Button asChild variant="outline"><Link to={docsUrl()}>{tr("Открыть каталог")}</Link></Button>
        </section>
      ) : (
        <div className="documents-sections" aria-live="polite">
          {sections.map((section) => (
            <section className="documents-section" id={section.id} key={section.id}>
              <h2>{tr(section.title)}</h2>
              <div className="documents-grid">
                {section.entries.map((entry) => <DocumentCard key={entry.id} entry={entry} view={catalogView} />)}
              </div>
            </section>
          ))}
        </div>
      )}
    </CommonWrapperPage>
  );
}

function DocumentCard({ entry, view }: { entry: SearchableDoc; view: CatalogView }) {
  const { tr } = useAppLanguage();
  return (
    <Link className="documents-card" to={docsUrl({ ...view, doc: entry.id })}>
      <span className="documents-card-icon"><FileText aria-hidden="true" className="size-5" /></span>
      <span className="documents-card-copy">
        <span className="documents-card-title">{tr(entry.title)}</span>
        {entry.summary && <span className="documents-card-summary">{tr(entry.summary)}</span>}
      </span>
      <ChevronRight aria-hidden="true" className="documents-card-arrow size-5 shrink-0" />
    </Link>
  );
}
