import * as React from "react"

import {
    Collapsible,
    CollapsibleContent,
    CollapsibleTrigger,
} from "@/shared/ui/collapsible"
import {
    Sidebar,
    SidebarContent,
    SidebarGroup,
    SidebarHeader,
    SidebarMenu,
    SidebarMenuButton,
    SidebarMenuItem,
    SidebarMenuSub,
    SidebarMenuSubButton,
    SidebarMenuSubItem,
    SidebarRail,
} from "@/shared/ui/sidebar"
import { BookOpenIcon, PlusIcon, MinusIcon } from "lucide-react"
import { useSidebar } from "@/shared/ui/sidebar-context"
import { Link, useSearchParams } from "react-router-dom"
import { ROUTE } from "@/shared/config/path"
import { DOCS } from "./docs.data"

export function DocsSidebar({ ...props }: React.ComponentProps<typeof Sidebar>) {
    const [searchParams] = useSearchParams()
    const activeId = searchParams.get("doc")
    const { setOpenMobile } = useSidebar()

    return (
        <Sidebar {...props}>
            <SidebarHeader>
                <SidebarMenu>
                    <SidebarMenuItem>
                        <SidebarMenuButton
                            size="lg"
                            asChild
                        >
                          <Link to={ROUTE.DOCS.COMMON} onClick={() => setOpenMobile(false)}>
                            <div className="flex aspect-square size-8 items-center justify-center rounded-lg bg-sidebar-primary text-sidebar-primary-foreground">
                                <BookOpenIcon className="size-4" />
                            </div>
                            <div className="flex flex-col gap-0.5 leading-none">
                                <span className="font-medium">Документы</span>
                                <span className="">ДВГМУ</span>
                            </div>
                          </Link>
                        </SidebarMenuButton>
                    </SidebarMenuItem>
                </SidebarMenu>
            </SidebarHeader>

            <SidebarContent>
                {DOCS.map((category) => {
                    return (
                        <SidebarGroup key={category.id}>
                            <SidebarMenu>
                                <Collapsible
                                    defaultOpen
                                    className="group/collapsible"
                                >
                                    <SidebarMenuItem>
                                        <CollapsibleTrigger asChild>
                                            <SidebarMenuButton className="h-auto min-h-11 whitespace-normal py-2">
                                                <category.icon className="size-4" />
                                                {category.title}
                                                <PlusIcon className="ml-auto group-data-[state=open]/collapsible:hidden" />
                                                <MinusIcon className="ml-auto group-data-[state=closed]/collapsible:hidden" />
                                            </SidebarMenuButton>
                                        </CollapsibleTrigger>

                                        <CollapsibleContent>
                                            <SidebarMenuSub className="border-l-0 px-0 mx-0">
                                                {category.groups.map((group) => (
                                                    <React.Fragment key={group.title}>
                                                        <li className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground uppercase tracking-wide">
                                                            {group.title}
                                                        </li>
                                                        {group.items.map((item) => (
                                                            <SidebarMenuSubItem key={item.id}>
                                                                <SidebarMenuSubButton
                                                                    asChild
                                                                    isActive={item.id === activeId}
                                                                    className="h-auto min-h-11 whitespace-normal rounded-xl py-2 leading-snug"
                                                                >
                                                                    <Link
                                                                        to={`${ROUTE.DOCS.COMMON}?doc=${item.id}`}
                                                                        aria-current={item.id === activeId ? "page" : undefined}
                                                                        onClick={() => setOpenMobile(false)}
                                                                    >
                                                                        {item.title}
                                                                    </Link>
                                                                </SidebarMenuSubButton>
                                                            </SidebarMenuSubItem>
                                                        ))}
                                                    </React.Fragment>
                                                ))}
                                            </SidebarMenuSub>
                                        </CollapsibleContent>
                                    </SidebarMenuItem>
                                </Collapsible>
                            </SidebarMenu>
                        </SidebarGroup>
                    )
                })}
            </SidebarContent>
            <SidebarRail />
        </Sidebar>
    )
}
