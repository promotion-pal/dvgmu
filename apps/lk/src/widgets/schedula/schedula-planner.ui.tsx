import { usePlanningDesktop } from "./schedula.fn";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { CommonServiceError } from "@/widgets/schedula/shared/components/state";
import { ROUTE } from "@/widgets/schedula/schedula-route";
import { Button } from "@/widgets/schedula/shared/ui/button";
import { SchedulaDesktopNotice } from "./schedula-desktop-notice.ui";
import { schedulaClient } from "./schedula.api";
import { SchedulaEducation } from "./schedula-education.ui";
import { SchedulaChangeQueue } from "./schedula-change-queue.ui";
import { departments } from "./schedula-planner.utils";
import { SchedulaDepartment } from "./schedula-department.ui";
import { SchedulaCycles } from "./schedula-cycles.ui";
import { usePlannerQuery } from "./schedula-planner.fn";
import "./schedula-planner.css";
import { SchedulaSelect } from "./schedula-select.ui";

function plannerParams(current: URLSearchParams | string, values: Record<string, string | string[]>) {
    const next = new URLSearchParams(current);
    for (const [key, value] of Object.entries(values)) {
        if (Array.isArray(value)) next.set(key, value.join(","));
        else if (value) next.set(key, value);
        else next.delete(key);
    }
    return next;
}

export function SchedulaPlanner() {
    const planningDesktop = usePlanningDesktop();
    const [params, setParams] = useSearchParams();
    const [version, setVersion] = useState(0);
    const access = usePlannerQuery(schedulaClient.scheduleFetch, { personal: true, capabilitiesOnly: true }, version);
    const permissions = access?.data;
    const update = (values: Record<string, string | string[]>) =>
        setParams(plannerParams(window.location.search, values), { replace: !("stage" in values || "tab" in values) });
    const to = (values: Record<string, string>) => ({ search: plannerParams(params, values).toString() });
    const heading = <h1 className="h1 mb-4">Шахматка</h1>;
    if (access?.error) return <>{heading}<CommonServiceError service="schedula" hint={access.error} onRetry={() => setVersion(v => v + 1)} /></>;
    if (!permissions) return <>{heading}<p role="status">Загружаем шахматку…</p></>;
    const allowed = permissions.assignmentDepartments;
    if (!permissions.canEdit && !allowed.length) return <>{heading}<p role="status">Нет доступа к формированию расписания. Для назначений укажите кафедру сотрудника в MDM.</p></>;
    const department = allowed.length > 0 && (!permissions.canEdit || params.get("stage") === "department");
    const requests = (department || permissions.canReviewChanges) && params.get("tab") === "transfers";
    const makeups = department && params.get("tab") === "makeups";
    const cycleDepartments = permissions.cycleDepartments;
    const canOpenCycles = !department || cycleDepartments.length > 0;
    const cycles = canOpenCycles && params.get("tab") === "cycles";
    const wantedCycleDepartment = Number(params.get("cycleDepartment"));
    const cycleDepartment = cycleDepartments.includes(wantedCycleDepartment) ? wantedCycleDepartment : cycleDepartments[0];
    const wanted = Number(params.get("department"));
    const dep = allowed.includes(wanted) ? wanted : allowed[0];
    const tabLink = (tab: string, label: string, active: boolean) =>
        <Button asChild variant={active ? "default" : "ghost"}>
            <Link aria-current={active ? "page" : undefined} to={to({ tab })}>{label}</Link>
        </Button>;
    return <div className={department ? "staged-planner stage-department-planner" : "staged-planner"}>
        {!planningDesktop && heading}
        <header className="flex flex-wrap items-center justify-between gap-2 border-b pb-2">
            <nav className="flex min-w-0 flex-wrap gap-2" aria-label="Рабочее место">
                {tabLink("", department ? "Назначения кафедры" : "Формирование расписания", !requests && !cycles && !makeups)}
                {canOpenCycles && tabLink("cycles", "Циклы", cycles)}
                {department && tabLink("makeups", "Отработки", makeups)}
                {(department || permissions.canReviewChanges) && tabLink("transfers", "Заявки на перенос", requests)}
            </nav>
            <div className="flex min-w-0 flex-wrap gap-2">
                {permissions.canEdit && !!allowed.length && <Button asChild variant="outline">
                    <Link to={to({ stage: department ? "education" : "department", tab: "" })}>
                        {department ? "К сетке отдела" : "К назначениям кафедры"}
                    </Link>
                </Button>}
                <Button asChild variant="outline"><Link to={ROUTE.SCHEDULA}>К календарю</Link></Button>
            </div>
        </header>
        {!planningDesktop ? <SchedulaDesktopNotice /> : requests ? <section className="space-y-4">
            <div className="stage-heading portal-filters"><h1>{department ? "Отправленные заявки" : "Заявки кафедр на перенос"}</h1>
                {department && allowed.length > 1 && <SchedulaSelect label="Кафедра" value={dep} onChange={department => update({ department: String(department), lesson: "" })}
                    options={departments.filter(d => allowed.includes(d.value))} />}</div>
            <SchedulaChangeQueue key={department ? dep : 0} departmentId={department ? dep : 0} />
        </section> : cycles ? <SchedulaCycles params={params} update={update} departmentId={department ? cycleDepartment : undefined}
            allowed={cycleDepartments} canPublish={permissions.canPublish} /> :
            department ? <SchedulaDepartment key={[makeups, params.get("workload"), params.get("semester")].join("/")} departmentId={dep} departments={allowed} params={params} update={update} /> :
            <SchedulaEducation allowed={allowed} params={params} update={update} canPublish={permissions.canPublish} canEditCatalog={permissions.canEditCatalog}
                openDepartment={allowed.length ? (event, semester) => update({ semester: semester ? String(semester) : "", stage: "department", tab: "", department: String(event.departmentId),
                    lesson: event.seriesId || event.id, workload: event.details!.termId, chartDate: event.details!.date, departmentWeeks: "", view: "resources" }) : undefined} />}
    </div>;
}
