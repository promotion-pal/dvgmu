import { useLayoutEffect, useMemo } from "react";
import { BookOpen, Search, X } from "lucide-react";
import { Navigate, Link, useSearchParams } from "react-router";
import { Button } from "@/shared/ui/button";
import { CommonWrapperPage } from "@/shared/components/wrapper";
import { ArticleFooter, ArticleNavigation, CatalogNavigation, DocumentCard, docsUrl, DOCS, DOC_INDEX } from "@/widgets/docs";
import { useAppLanguage } from "@/widgets/test/testing-i18n";
import "./documents.page.css";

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
  const catalogView = {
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

  useLayoutEffect(() => {
    if (!window.location.hash) window.scrollTo(0, 0);
  }, [docId, categoryId, groupTitle]);

  if (docId === "portal-current-tests-guide" || docId === "portal-exam-tests-guide") {
    const next = new URLSearchParams(params);
    next.set("doc", "testing-guide");
    next.set("audience", "student");
    next.set("section", docId === "portal-current-tests-guide" ? "current" : "pre-exam");
    return <Navigate replace to={{ search: next.toString() }} />;
  }

  if (categoryId === "staff" && (groupTitle === "Обучение" || docId === "testing-guide")) {
    const next = new URLSearchParams(params);
    next.delete("cat");
    next.delete("grp");
    next.set("doc", "testing-guide");
    return <Navigate replace to={{ search: next.toString() }} />;
  }

  if (invalid) {
    return (
      <CommonWrapperPage className="documents-page" contentClassName="max-w-[76.25rem]" title="Руководство" icon={<BookOpen className="size-6" />}>
        <section className="documents-surface documents-empty" role="alert">
          <h2>{tr("Не удалось открыть этот раздел")}</h2>
          <Button asChild variant="outline"><Link to={docsUrl()}>{tr("Все разделы")}</Link></Button>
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
        eyebrow={<ArticleNavigation doc={doc} view={catalogView} />}
      >
        <article className="testing-guide" aria-label={tr(doc.title)}>{doc.content}</article>
        <ArticleFooter doc={doc} view={catalogView} results={results} />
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
      title="Руководство"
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

      <CatalogNavigation view={catalogView} />

      {results.length === 0 ? (
        <section className="documents-surface documents-empty" role="status">
          <h2>{tr("Совпадений не найдено")}</h2>
          <Button asChild variant="outline"><Link to={docsUrl()}>{tr("Открыть каталог")}</Link></Button>
        </section>
      ) : (
        <div className="documents-sections" aria-live="polite">
          {sections.map((section) => (
            <section className="documents-section" id={section.id} key={section.id}>
              <h2>
                <Link to={docsUrl({ cat: section.category.id, grp: section.title, q: query })}>
                  {tr(section.title)} <span>{section.entries.length}</span>
                </Link>
              </h2>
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
