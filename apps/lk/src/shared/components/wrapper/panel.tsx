import { createContext, useContext, useState, type ReactNode } from "react";
import { UserPermission, UserRole } from "@fesmu/contract/mdm/enum/user.enum_pb";
import { Card } from "@/shared/ui/card";
import { CommonPopover, type CommonPopoverItem } from "@/shared/components/menu";
import { cn } from "@/shared/lib/utils";
import { localizeReactNode } from "@/shared/lib/localize-react-node";
import { CommonModal } from "@/shared/components/modal";


export interface CommonAccessValue {
  roles: readonly UserRole[];
  permissions: readonly UserPermission[];
  hasRole: (role: UserRole) => boolean;
  hasPermission: (permission: UserPermission) => boolean;
}

const emptyAccessValue: CommonAccessValue = {
  roles: [],
  permissions: [],
  hasRole: () => false,
  hasPermission: () => false,
};

const CommonAccessContext = createContext<CommonAccessValue>(emptyAccessValue);

export function useCommonAccess() {
  return useContext(CommonAccessContext);
}

export interface CommonAccessProps {
  roles?: UserRole | readonly UserRole[];
  permissions?: UserPermission | readonly UserPermission[];
  match?: "all" | "any";
  fallback?: ReactNode;
  children: ReactNode;
}

export function CommonAccess({ roles = [], permissions = [], match = "all", fallback = null, children }: CommonAccessProps) {
  const access = useCommonAccess();
  const requiredRoles = Array.isArray(roles) ? roles : [roles];
  const requiredPermissions = Array.isArray(permissions) ? permissions : [permissions];
  const checks = [
    ...requiredRoles.map((role) => access.hasRole(role)),
    ...requiredPermissions.map((permission) => access.hasPermission(permission)),
  ];
  const allowed = checks.length === 0 || (match === "all" ? checks.every(Boolean) : checks.some(Boolean));
  return allowed ? children : fallback;
}

export interface CommonPanelModalAction extends Omit<CommonPopoverItem, "onClick"> {
  requiredRoles?: readonly UserRole[];
  requiredPermissions?: readonly UserPermission[];
  title: string;
  description?: string;
  content: ReactNode | ((close: () => void) => ReactNode);
}

export interface CommonPanelProps {
  title: ReactNode;
  description?: ReactNode;
  badge?: ReactNode;
  actions?: CommonPopoverItem[];
  modalActions?: CommonPanelModalAction[];
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}

export interface CommonAccessPanelProps {
  canRead: boolean;
  canCreate: boolean;
  roles?: readonly UserRole[];
  permissions?: readonly UserPermission[];
  readContent?: ReactNode;
  createContent?: ReactNode;
  createOnlyMessage?: ReactNode;
  noAccessMessage?: ReactNode;
  className?: string;
}

export function CommonPanel({ title, description, badge, actions = [], modalActions = [], children, className, contentClassName }: CommonPanelProps) {
  const [activeModal, setActiveModal] = useState<CommonPanelModalAction | null>(null);
  const access = useCommonAccess();
  const visibleModalActions = modalActions.filter((action) =>
    (action.requiredRoles ?? []).every(access.hasRole) &&
    (action.requiredPermissions ?? []).every(access.hasPermission)
  );
  const menuItems: CommonPopoverItem[] = [
    ...actions,
    ...visibleModalActions.map(({ title: modalTitle, description: modalDescription, content, requiredRoles: _requiredRoles, requiredPermissions: _requiredPermissions, ...item }) => ({
      ...item,
      onClick: () => setActiveModal({ ...item, title: modalTitle, description: modalDescription, content }),
    })),
  ];
  const closeModal = () => setActiveModal(null);

  return (
    <Card className={cn("gap-0 p-4 sm:p-5", className)}>
      <header className="mb-3 flex min-w-0 items-center justify-between gap-3 border-b border-slate-100 pb-3">
        <div className="min-w-0">
          <div className="flex min-w-0 flex-wrap items-center gap-2.5">
            <h2 className="m-0 min-w-0 text-base font-semibold text-slate-900">{localizeReactNode(title)}</h2>
            {localizeReactNode(badge)}
          </div>
          {description != null && <p className="mb-0 mt-1 text-xs text-slate-500">{localizeReactNode(description)}</p>}
        </div>
        <CommonPopover items={menuItems} />
      </header>
      <div className={cn("min-w-0", contentClassName)}>{localizeReactNode(children)}</div>
      {activeModal && (
        <CommonModal open onOpenChange={(open) => { if (!open) closeModal(); }} title={activeModal.title} description={activeModal.description}>
          {typeof activeModal.content === "function" ? activeModal.content(closeModal) : activeModal.content}
        </CommonModal>
      )}
    </Card>
  );
}

export function CommonAccessPanel({ canRead, canCreate, roles = [], permissions = [], readContent, createContent, createOnlyMessage, noAccessMessage, className }: CommonAccessPanelProps) {
  const value: CommonAccessValue = {
    roles,
    permissions,
    hasRole: (role) => roles.includes(role),
    hasPermission: (permission) => permissions.includes(permission),
  };

  return (
    <CommonAccessContext.Provider value={value}>
    <div className={cn("space-y-5", className)}>
      {canCreate && localizeReactNode(createContent)}
      {!canRead && canCreate && localizeReactNode(createOnlyMessage)}
      {!canRead && !canCreate && localizeReactNode(noAccessMessage)}
      {canRead && localizeReactNode(readContent)}
    </div>
    </CommonAccessContext.Provider>
  );
}
