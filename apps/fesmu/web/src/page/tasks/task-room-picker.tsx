import { useNavigate, useSearchParams } from "react-router-dom";
import { RoomPicker } from "@/features/tasks/task-room-field";
import { ROUTE } from "@/shared/config/path";
import { Button } from "@/shared/ui/button";

export function TaskRoomPicker({ hasRoom }: { hasRoom: boolean }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  return (
    <RoomPicker
      onPick={({ id }) => {
        const search = new URLSearchParams(params);
        search.set("roomId", id);
        navigate({ pathname: ROUTE.TASKS, search: search.toString() });
      }}
    >
      <Button type="button" variant="outline">
        {hasRoom ? "Сменить помещение" : "Выбрать помещение"}
      </Button>
    </RoomPicker>
  );
}
