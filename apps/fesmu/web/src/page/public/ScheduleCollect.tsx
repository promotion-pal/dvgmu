import { CommonWrapper } from "@/shared/components/wrapper";
import { useUserProvider } from "@/features/provider/user.provider";
import { ScheduleCollectPanel } from "@/widgets/schedule-collect";

export function ScheduleCollectUnavailablePage() {
    return (
        <CommonWrapper title="Передача сведений о занятиях">
            <p className="text-sm text-muted-foreground">Приём сведений о занятиях временно приостановлен.</p>
        </CommonWrapper>
    );
}

export default function ScheduleCollectPage() {
    const userId = useUserProvider((state) => state.user?.uuid);

    return (
        <CommonWrapper
            title="Передача сведений о занятиях"
            description="Добавьте занятия в пакет, проверьте строки и отправьте сведения в отдел расписания."
        >
            {userId && <ScheduleCollectPanel key={userId} userId={userId} />}
        </CommonWrapper>
    );
}
