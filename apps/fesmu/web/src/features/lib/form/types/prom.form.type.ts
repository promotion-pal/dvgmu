import type { FieldValues } from "react-hook-form";

export interface PromCommonFormProps {
    refresh: () => Promise<void>,
    onCloseModal: () => void
}

export type PromCommonFieldProps = Partial<Pick<FieldValues, "label">>;