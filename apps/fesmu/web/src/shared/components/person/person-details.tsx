import type { FC, ReactNode } from "react";

export interface PersonDetailRow {
    icon: ReactNode;
    label: string;
    value: string;
}

interface PersonDetailsProps {
    /** Badges shown above the row list (status, role, ...). */
    badges?: ReactNode;
    rows: PersonDetailRow[];
}

/** Common key/value details layout, reused by the User/Student/Employee
 * "Подробнее" views. */
const PersonDetails: FC<PersonDetailsProps> = ({ badges, rows }) => {
    return (
        <div className="flex flex-col gap-3">
            {badges && <div className="flex flex-wrap items-center gap-2">{badges}</div>}

            <dl className="divide-y rounded-xl border">
                {rows.map(({ icon, label, value }) => (
                    <div key={label} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm">
                        <dt className="flex min-w-0 basis-36 items-center gap-2 text-muted-foreground">
                            <span aria-hidden className="shrink-0">{icon}</span>{label}
                        </dt>
                        <dd className="min-w-0 flex-[1_1_10rem] font-medium wrap-anywhere">{value}</dd>
                    </div>
                ))}
            </dl>
        </div>
    );
};

export { PersonDetails };
