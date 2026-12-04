import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CommonServiceError } from "@/shared/components/state";
import { ROUTE } from "@/shared/config/path";
import { schedulaClient } from "./schedula.api";
import { SchedulaEducation } from "./schedula-education.ui";
import { SchedulaChangeQueue } from "./schedula-change-queue.ui";
import { departments } from "./schedula-planner.utils";
import { SchedulaDepartment } from "./schedula-department.ui";
import { usePlannerQuery } from "./schedula-planner.fn";
import "./schedula-planner.css";
import { SchedulaSelect } from "./schedula-select.ui";

export function SchedulaPlanner() {
    const [params, setParams] = useSearchParams();
    const [version, setVersion] = useState(0);
    const access = usePlannerQuery(schedulaClient.scheduleFetch, { personal: true, capabilitiesOnly: true }, version);
    const permissions = access?.data;
    const update = (values: Record<string, string | string[]>) => setParams(current => {
        const next = new URLSearchParams(current);
        for (const [key, value] of Object.entries(values)) {
            if (Array.isArray(value)) next.set(key, value.join(","));
            else if (value) next.set(key, value);
            else next.delete(key);
        }
        return next;
    }, { replace: true });
    if (access?.error) return <CommonServiceError service="schedula" hint={access.error} onRetry={() => setVersion(v => v + 1)} />;
    if (!permissions) return <p role="status">Загружаем шахматку…</p>;
    const allowed = permissions.assignmentDepartments;
    if (!permissions.canEdit && !allowed.length) return <p>Нет доступа к формированию расписания. Для назначений укажите кафедру сотрудника в MDM.</p>;
    const department = allowed.length > 0 && (!permissions.canEdit || params.get("stage") === "department");
    const requests = (department || permissions.canReviewChanges) && params.get("tab") === "transfers";
    const wanted = Number(params.get("department"));
    const dep = allowed.includes(wanted) ? wanted : allowed[0];
    return <main className={department ? "staged-planner stage-department-planner" : "staged-planner"}>
        <header className="stage-nav">
            {!department && permissions.canReviewChanges && <nav className="min-w-0 flex-1" aria-label="Рабочее место">
                <button aria-current={!requests ? "page" : undefined} onClick={() => update({ tab: "" })}>Формирование расписания</button>
                <button aria-current={requests ? "page" : undefined} onClick={() => update({ tab: "transfers" })}>Заявки на перенос</button>
            </nav>}
            {permissions.canEdit && !!allowed.length && <button className="stage-button"
                onClick={() => update({ stage: department ? "education" : "department" })}>
                {department ? "К сетке отдела" : "К назначениям кафедры"}
            </button>}
            {department && <button className="stage-button" onClick={() => update({ tab: requests ? "" : "transfers" })}>
                {requests ? "К шахматке" : "Заявки на перенос"}
            </button>}
            <Link className="ms-auto" to={ROUTE.SCHEDULA}>К календарю</Link>
        </header>
        {requests ? <section className="space-y-4">
            <div className="stage-heading"><h1>{department ? "Отправленные заявки" : "Заявки кафедр на перенос"}</h1>
                {department && allowed.length > 1 && <SchedulaSelect label="Кафедра" value={dep} onChange={department => update({ department: String(department), lesson: "" })}
                    options={departments.filter(d => allowed.includes(d.value))} />}</div>
            <SchedulaChangeQueue key={department ? dep : 0} departmentId={department ? dep : 0} />
        </section> : department ? <SchedulaDepartment departmentId={dep} departments={allowed} params={params} update={update} /> :
            <SchedulaEducation allowed={allowed} params={params} update={update} canPublish={permissions.canPublish} canEditCatalog={permissions.canEditCatalog}
                openDepartment={allowed.length ? (id, dep) => update({ stage: "department", department: String(dep), lesson: id, view: "resources" }) : undefined} />}
    </main>;
}
