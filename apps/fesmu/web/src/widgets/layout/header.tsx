import { appConfig } from "@/shared/config/app";
import { SidebarTrigger } from "@/shared/ui/sidebar";
import { Separator } from "@/shared/ui/separator";

export const Header = () => {
  return (
    <header className="w-full border-b bg-background/95 backdrop-blur sticky top-0 z-50">
      <div className="container mx-auto flex h-16 items-center justify-between px-6">
        <div className="flex items-center gap-3">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="h-6" />

          <div className="flex flex-col justify-center">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-wide text-foreground/60 uppercase">
                {appConfig.name}
              </span>
              <span className="text-muted-foreground/30 font-light">/</span>
              <h1 className="text-base font-bold text-foreground tracking-tight transition-all">
                ДВГМУ
              </h1>
            </div>
          </div>
        </div>
      </div>
    </header>
  );
};
