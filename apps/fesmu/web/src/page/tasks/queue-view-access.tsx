import { GroupAccess } from "./group-access";
import { useAccessDirectory } from "./use-access-directory";

export function QueueViewAccess({ queueCode }: { queueCode: string }) {
  const directoryState = useAccessDirectory();
  return <GroupAccess scope={queueCode} role="view" directoryState={directoryState} />;
}
