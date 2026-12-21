import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { AppShell, type NavGroup } from "../../components/ui";
import {
  AlertsIcon,
  AuditIcon,
  BlocklistIcon,
  CategoriesIcon,
  CompaniesIcon,
  OverviewIcon,
  ReportsIcon,
  StaffIcon,
} from "../../components/ui/NavIcons";
import { apiRequest } from "../../lib/api";
import type { AdminOverviewResponse } from "../../lib/types";
import { useAuth } from "../auth/AuthContext";

export function AdminLayout({
  title,
  crumb,
  children,
}: {
  title: string;
  crumb: string;
  children: ReactNode;
}) {
  const { me, pendingMemberships, logout } = useAuth();
  const navigate = useNavigate();
  const [overview, setOverview] = useState<AdminOverviewResponse | null>(null);

  const role = me?.user.platform_role ?? "NONE";
  const userName = me?.user.email ?? me?.user.phone ?? "Platform Operator";

  useEffect(() => {
    let active = true;
    apiRequest<AdminOverviewResponse>("/api/v1/admin/overview")
      .then((res) => {
        if (active && res && res.fraud_alerts && res.fraud_reports) {
          setOverview(res);
        }
      })
      .catch(() => {
        // Sidebar badges are supplemental; never block layout render
      });
    return () => {
      active = false;
    };
  }, []);

  const openAlertsCount = overview
    ? overview.fraud_alerts.detected + overview.fraud_alerts.investigating
    : 0;
  const openReportsCount = overview ? overview.fraud_reports.open : 0;
  const totalCompaniesCount = overview ? overview.companies.total : 0;

  const isSupport = role === "SUPPORT";
  const isOps = role === "PLATFORM_OPS";
  const isFraud = role === "FRAUD_ANALYST";

  const platformItems: NavGroup["items"] = isSupport
    ? [
        { to: "/admin", label: "Support Console", icon: <OverviewIcon /> },
        {
          to: "/admin/companies",
          label: "Tenants & Partners",
          icon: <CompaniesIcon />,
          ...(totalCompaniesCount > 0
            ? { badge: totalCompaniesCount, badgeTone: "neutral" as const }
            : {}),
        },
        { to: "/admin/categories", label: "Categories", icon: <CategoriesIcon /> },
      ]
    : [
        { to: "/admin", label: isOps ? "Ops Console" : "Overview", icon: <OverviewIcon /> },
        {
          to: "/admin/companies",
          label: "Companies & Network",
          icon: <CompaniesIcon />,
          ...(totalCompaniesCount > 0
            ? { badge: totalCompaniesCount, badgeTone: "neutral" as const }
            : {}),
        },
        { to: "/admin/categories", label: "Categories", icon: <CategoriesIcon /> },
      ];

  const trustItems: NavGroup["items"] = isSupport
    ? [
        {
          to: "/admin/fraud-reports",
          label: "Consumer Reports",
          icon: <ReportsIcon />,
          ...(openReportsCount > 0 ? { badge: openReportsCount, badgeTone: "amber" as const } : {}),
        },
        {
          to: "/admin/alerts",
          label: "Fraud Alerts",
          icon: <AlertsIcon />,
          ...(openAlertsCount > 0 ? { badge: openAlertsCount, badgeTone: "red" as const } : {}),
        },
      ]
    : [
        {
          to: "/admin/alerts",
          label: "Fraud Alerts",
          icon: <AlertsIcon />,
          ...(openAlertsCount > 0 ? { badge: openAlertsCount, badgeTone: "red" as const } : {}),
        },
        {
          to: "/admin/fraud-reports",
          label: "Fraud Reports",
          icon: <ReportsIcon />,
          ...(openReportsCount > 0 ? { badge: openReportsCount, badgeTone: "amber" as const } : {}),
        },
      ];
  if (role === "SUPER_ADMIN" || role === "FRAUD_ANALYST") {
    trustItems.push({ to: "/admin/device-blocklist", label: "Device Blocklist", icon: <BlocklistIcon /> });
  }

  const governanceItems: NavGroup["items"] = [];
  if (role === "SUPER_ADMIN" || role === "PLATFORM_OPS") {
    governanceItems.push({ to: "/admin/audit-logs", label: "Audit Logs", icon: <AuditIcon /> });
  }
  if (role === "SUPER_ADMIN") {
    governanceItems.push({ to: "/admin/staff", label: "Platform Staff", icon: <StaffIcon /> });
  }

  const navGroups: NavGroup[] = isSupport
    ? [
        { label: "Support Desk", items: platformItems },
        { label: "Escalations", items: trustItems },
      ]
    : isOps
      ? [
          { label: "Operations", items: platformItems },
          { label: "Governance", items: governanceItems },
          { label: "Oversight (Read-Only)", items: trustItems },
        ]
      : isFraud
        ? [
            {
              label: "Investigations",
              items: [
                { to: "/admin", label: "Triage Console", icon: <OverviewIcon /> },
                ...trustItems,
              ],
            },
            {
              label: "Provenance (Read-Only)",
              items: platformItems.slice(1),
            },
          ]
        : [
            { label: "Platform", items: platformItems },
            { label: "Trust & Fraud", items: trustItems },
            ...(governanceItems.length > 0 ? [{ label: "Governance", items: governanceItems }] : []),
          ];

  return (
    <AppShell
      title={title}
      crumb={crumb}
      companyName={
        isSupport
          ? "Support Desk"
          : isOps
            ? "Platform Ops"
            : isFraud
              ? "Trust & Fraud"
              : "Platform Admin"
      }
      roleTag={role}
      userName={userName}
      navGroups={navGroups}
      onSwitchCompany={
        pendingMemberships.length > 0 ? () => navigate("/select-company") : undefined
      }
      onLogout={async () => {
        await logout();
        navigate("/login", { replace: true });
      }}
    >
      {children}
    </AppShell>
  );
}
