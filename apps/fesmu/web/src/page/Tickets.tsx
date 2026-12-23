import { DormitoryTicketBoard, BuildTicketBoard } from "@/widgets/tickets";

export default function TicketsPage() {
    return (
        <div className="flex min-w-0 w-full flex-col gap-2">
            <h1 className="h1 px-(--gutter) pt-4">Заявки</h1>
            <DormitoryTicketBoard />
            <BuildTicketBoard />
        </div>
    );
}
