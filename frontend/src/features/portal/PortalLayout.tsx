import type { ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { AppShell, Callout, type NavGroup } from "../../components/ui";
import {
  AlertsIcon,
  BatchesIcon,
  DispatchIcon,
  InventoryIcon,
  OverviewIcon,
  PackagesIcon,
  PartnersIcon,
  PosIcon,
  ProductsIcon,
  SalesIcon,
  SettingsIcon,
  ShipmentsIcon,
  Stock360Icon,
  UnitsIcon,
} from "../../components/ui/NavIcons";
import { TIER_LABELS } from "../../lib/format";
import { useAuth } from "../auth/AuthContext";

export function PortalLayout({
  title,
  crumb,
  children,
}: {
  title: string;
  crumb: string;
  children: ReactNode;
}) {
  const { me, pendingMemberships, suspendedNotice, logout } = useAuth();
  const navigate = useNavigate();

  const company = me?.active_company;
  const user = me?.user;
  if (!company || !user) {
    return null;
  }

  const navItems: NavGroup["items"] = [];
  if (company.type === "MANUFACTURER") {
    navItems.push(
      { to: "/manufacturer", label: "Overview", icon: <OverviewIcon /> },
      { to: "/manufacturer/stock-360", label: "Stock 360°", icon: <Stock360Icon /> },
      { to: "/manufacturer/alerts", label: "Fraud Alerts", icon: <AlertsIcon /> },
      { to: "/manufacturer/products", label: "Products", icon: <ProductsIcon /> },
      { to: "/manufacturer/batches", label: "Batches", icon: <BatchesIcon /> },
      { to: "/manufacturer/units", label: "Units", icon: <UnitsIcon /> },
      { to: "/manufacturer/packages", label: "Cartons & Packages", icon: <PackagesIcon /> },
      { to: "/manufacturer/shipments", label: "Shipments", icon: <ShipmentsIcon /> },
      { to: "/manufacturer/partners", label: "Partners & Invites", icon: <PartnersIcon /> },
    );
    if (company.sales_capabilities?.sell_to_consumers) {
      navItems.push(
        { to: "/manufacturer/pos", label: "POS Scan-to-Sell", icon: <PosIcon /> },
        { to: "/manufacturer/sales", label: "Sales History", icon: <SalesIcon /> },
      );
    }
  } else if (company.type === "RETAILER") {
    navItems.push(
      { to: "/retailer", label: "Shop Overview", icon: <OverviewIcon /> },
      { to: "/retailer/pos", label: "POS Scan-to-Sell", icon: <PosIcon /> },
      { to: "/retailer/sales", label: "Sales History", icon: <SalesIcon /> },
      { to: "/retailer/shipments", label: "Incoming Shipments", icon: <ShipmentsIcon /> },
      { to: "/retailer/inventory", label: "Inventory (FEFO)", icon: <InventoryIcon /> },
      { to: "/retailer/units", label: "Held Units", icon: <UnitsIcon /> },
    );
  } else {
    navItems.push(
      { to: "/custody", label: "Custody Overview", icon: <OverviewIcon /> },
      { to: "/custody/dispatch", label: "Dispatch", icon: <DispatchIcon /> },
      { to: "/custody/shipments", label: "Shipments", icon: <ShipmentsIcon /> },
      { to: "/custody/inventory", label: "Inventory (FEFO)", icon: <InventoryIcon /> },
      { to: "/custody/units", label: "Held Units", icon: <UnitsIcon /> },
      { to: "/custody/packages", label: "Cartons & Packages", icon: <PackagesIcon /> },
      { to: "/custody/partners", label: "Downstream Partners", icon: <PartnersIcon /> },
    );
    if (company.sales_capabilities?.sell_to_consumers) {
      navItems.push(
        { to: "/custody/pos", label: "POS Scan-to-Sell", icon: <PosIcon /> },
        { to: "/custody/sales", label: "Sales History", icon: <SalesIcon /> },
      );
    }
  }

  const navGroups: NavGroup[] = [
    { label: `${TIER_LABELS[company.type]} Workspace`, items: navItems },
  ];

  if (company.role === "COMPANY_ADMIN") {
    navGroups.push({
      label: "Organization",
      items: [{ to: "/settings/team", label: "Team Settings", icon: <SettingsIcon /> }],
    });
  }

  const canSwitch = pendingMemberships.length > 1 || user.platform_role !== "NONE";

  return (
    <AppShell
      title={title}
      crumb={crumb}
      companyName={company.name}
      roleTag={`${TIER_LABELS[company.type]} · ${company.role}`}
      userName={user.email ?? user.phone ?? "Operator"}
      navGroups={navGroups}
      onSwitchCompany={canSwitch ? () => navigate("/select-company") : undefined}
      onLogout={async () => {
        await logout();
        navigate("/login", { replace: true });
      }}
    >
      {(company.status === "SUSPENDED" || suspendedNotice) && (
        <Callout title="Company Account Suspended (Read-Only Mode)" tone="bad">
          <p>
            {suspendedNotice ??
              "This organization has been suspended by Platform Operations. Write operations are disabled."}
          </p>
        </Callout>
      )}
      {children}
    </AppShell>
  );
}
