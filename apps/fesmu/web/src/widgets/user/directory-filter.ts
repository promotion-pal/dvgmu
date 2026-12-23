import type { User } from "@fesmu/contract/mdm/entity/user.entity_pb";

type DirectoryEntry = Pick<User, "firstName" | "lastName" | "patronymic" | "email" | "phone" | "status" | "roles">;

export function filterDirectory<T extends DirectoryEntry>(list: T[], search: string, status?: string, role?: string): T[] {
    const query = search.trim().toLowerCase();
    if (!query && !status && !role) return list;

    return list.filter((item) => {
        if (status && item.status !== Number(status)) return false;
        if (role === "none" && item.roles.length) return false;
        if (role && role !== "none" && !item.roles.includes(Number(role))) return false;
        if (!query) return true;
        const fullName = [item.lastName, item.firstName, item.patronymic].join(" ");
        return [fullName, item.email, item.phone].some((value) => value?.toLowerCase().includes(query));
    });
}
