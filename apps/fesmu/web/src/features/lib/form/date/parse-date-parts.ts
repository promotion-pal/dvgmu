export const parseDateParts = (value: unknown) => {
    if (typeof value === "string") {
        const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (match) {
            return { year: match[1], month: match[2], day: match[3] };
        }
    }
    return { year: "", month: "", day: "" };
};
