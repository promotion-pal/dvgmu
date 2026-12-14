import { timestampDate, type Timestamp } from "@bufbuild/protobuf/wkt";
import { useEffect, useState } from "react";

export function isTaskDeadlineOpen(value?: Timestamp) {
  return value !== undefined && timestampDate(value).getTime() > Date.now();
}

export function useTaskDeadline(value?: Timestamp) {
  const deadline = value ? timestampDate(value).getTime() : 0;
  const [expiredDeadline, setExpiredDeadline] = useState<number>();
  const open = isTaskDeadlineOpen(value) && expiredDeadline !== deadline;

  useEffect(() => {
    if (!deadline) return;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      const remaining = deadline - Date.now();
      if (remaining <= 0) setExpiredDeadline(deadline);
      else timer = setTimeout(schedule, Math.min(remaining, 2147483647));
    }
    schedule();
    return () => clearTimeout(timer);
  }, [deadline]);

  return open;
}
