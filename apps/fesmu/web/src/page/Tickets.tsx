import { useUserProvider } from "@/features/provider/user.provider";
import { DormitoryTicketBoard, BuildTicketBoard } from "@/widgets/tickets";

export default function TicketsPage() {
    const userId = useUserProvider((state) => state.userId);
    return (
        <div className="flex min-w-0 w-full flex-col gap-2">
            <h1 className="h1 px-(--gutter) pt-4">Заявки</h1>
            {!userId && (
                <p role="alert" className="text-sm text-destructive">
                    Не удалось загрузить профиль. Обновите страницу, чтобы подать заявку.
                </p>
            )}
            <DormitoryTicketBoard userId={userId} />
            <BuildTicketBoard userId={userId} />
        </div>
    );
}
