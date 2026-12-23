import { BookOpenIcon, ExternalLinkIcon } from "lucide-react";
import { Button } from "@/shared/ui/button";
import { Link } from "react-router-dom";
import { appConfig } from "@/shared/config/app";
import { ROUTE } from "@/shared/config/path";

export const Footer = () => {
  return (
    <footer className="w-full text-muted-foreground mt-auto">
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 px-3 py-5">
        <div className="flex flex-wrap items-center justify-center gap-2 text-sm">
          <p className="font-medium text-foreground">{appConfig.fullName}</p>

          <span className="border-x px-2">{appConfig.year}</span>

          <p className="flex items-center gap-1 text-xs bg-muted px-2 py-0.5 rounded-md font-mono">
            {appConfig.version}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2">
          <Button asChild variant="link" size="sm" className="gap-2 text-sm">
            <Link to={ROUTE.DOCS.COMMON}>
              <BookOpenIcon className="h-3.5 w-3.5" />
              <span>Перейти к документации</span>
            </Link>
          </Button>

          <Button asChild variant="link" size="sm" className="gap-2 text-sm">
            <a href="https://wiki.dvgmu.promotion-pal.ru" target="_blank" rel="noreferrer">
              <ExternalLinkIcon className="h-3.5 w-3.5" />
              <span>База знаний (wiki)</span>
            </a>
          </Button>
        </div>
      </div>
    </footer>
  );
};
