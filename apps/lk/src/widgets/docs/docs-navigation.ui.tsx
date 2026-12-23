import { ArrowLeft, ChevronRight, FileText } from "lucide-react";
import { Link } from "react-router";
import { useAppLanguage } from "@/widgets/test/testing-i18n";
import { DOCS, type SearchableDoc } from "./docs.data";
import { docsUrl, type CatalogView } from "./docs.utils";

export function DocumentCard({ entry, view }: { entry: SearchableDoc; view: CatalogView }) {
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

export function CatalogNavigation({ view }: { view: CatalogView }) {
  const { tr } = useAppLanguage();
  const category = DOCS.find(item => item.id === view.cat);
  return (
    <nav className="documents-jumps" aria-label={tr("Разделы")}>
      <div>
        <Link aria-current={!category ? "page" : undefined} to={docsUrl({ q: view.q })}>{tr("Все материалы")}</Link>
        {DOCS.map(item => (
          <Link key={item.id} aria-current={category === item ? "page" : undefined} to={docsUrl({ cat: item.id, q: view.q })}>
            <item.icon className="size-4" aria-hidden />{tr(item.title)}
          </Link>
        ))}
      </div>
      {category && <div>
        <Link aria-current={!view.grp ? "page" : undefined} to={docsUrl({ ...view, grp: undefined })}>{tr("Все группы")}</Link>
        {category.groups.map(group => (
          <Link key={group.title} aria-current={view.grp === group.title ? "page" : undefined}
            to={docsUrl({ ...view, grp: group.title })}>{tr(group.title)}</Link>
        ))}
      </div>}
    </nav>
  );
}

export function ArticleNavigation({ doc, view }: { doc: SearchableDoc; view: CatalogView }) {
  const { tr } = useAppLanguage();
  const cat = doc.category.id;
  return (
    <span role="navigation" className="documents-path" aria-label={tr("Разделы")}>
      <Link to={docsUrl()}>{tr("Все материалы")}</Link>
      <ChevronRight aria-hidden />
      <Link to={docsUrl({ cat })}>{tr(doc.category.title)}</Link>
      <ChevronRight aria-hidden />
      <Link to={docsUrl({ cat, grp: doc.group.title })}>{tr(doc.group.title)}</Link>
      {view.q && <Link className="documents-return" to={docsUrl(view)}><ArrowLeft aria-hidden />{tr("К результатам поиска")}</Link>}
    </span>
  );
}

export function ArticleFooter({ doc, view, results }: { doc: SearchableDoc; view: CatalogView; results: SearchableDoc[] }) {
  const { tr } = useAppLanguage();
  const index = results.findIndex(item => item.id === doc.id);
  const previous = results[index - 1];
  const next = index >= 0 ? results[index + 1] : undefined;
  return (
    <nav className="documents-footer" aria-label={tr("Статьи")}>
      {previous && <Link rel="prev" to={docsUrl({ ...view, doc: previous.id })}>
        <span>← {tr("Предыдущая")}</span>{tr(previous.title)}
      </Link>}
      <Link to={docsUrl(view)}>{tr(view.q ? "К результатам поиска" : "К материалам")}</Link>
      {next && <Link rel="next" to={docsUrl({ ...view, doc: next.id })}>
        <span>{tr("Следующая")} →</span>{tr(next.title)}
      </Link>}
    </nav>
  );
}
