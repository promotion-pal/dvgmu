import { useUserProvider } from "@/features/provider/user.provider";
import { NotificationCenter } from "@/widgets/notifications";

export default function NotificationsPage() {
  const uuid = useUserProvider((state) => state.user?.uuid);
  return uuid ? <NotificationCenter key={uuid} /> : null;
}
