import { AdminCenterPage as ExistingAdminCenterPage } from "@/AdminCenterPageView";
import { HcisRolesPage } from "@/HcisRolesPage";
import { OrganMembershipPage } from "@/OrganMembershipPage";
import { PlatformAdministratorsPage } from "@/PlatformAdministratorsPage";
import { StaffLifecyclePage } from "@/StaffLifecyclePage";
import { NotFoundPage } from "@/NotFoundPage";
import { adminPath } from "@/routes";
import type { AdminApplication, OrganMembershipOverview, WorkspaceSnapshot } from "@/types";

interface AdminCenterPageProps {
  workspace: WorkspaceSnapshot;
  onLogout?: () => void | Promise<void>;
  previewApplications?: AdminApplication[];
  onAuthorizationDenied?: (reason: "forbidden" | "reauth") => void;
  previewOrganOverview?: OrganMembershipOverview;
}

export function AdminCenterPage(props: AdminCenterPageProps) {
  // `/admin/lifecycle/` and `/admin/lifecycle` are the same page; an unknown `/admin/...` is not
  // the registry (routes.ts ADMIN_PATHS).
  const path = adminPath(window.location.pathname);
  const shared = {
    workspace: props.workspace,
    ...(props.onLogout ? { onLogout: props.onLogout } : {}),
    ...(props.onAuthorizationDenied ? { onAuthorizationDenied: props.onAuthorizationDenied } : {}),
  };
  if (path === null) return <NotFoundPage />;
  if (path === "/admin/lifecycle") return <StaffLifecyclePage {...shared} />;
  if (path === "/admin/hcis-roles") return <HcisRolesPage {...shared} />;
  if (path === "/admin/platform-administrators") return <PlatformAdministratorsPage {...shared} />;

  if (path === "/admin/organ") {
    return (
      <OrganMembershipPage
        {...shared}
        {...(props.previewOrganOverview ? { previewOverview: props.previewOrganOverview } : {})}
      />
    );
  }

  return (
    <ExistingAdminCenterPage {...props} />
  );
}
