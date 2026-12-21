import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OverviewIcon } from "../NavIcons";
import { AppShell, PubShell } from "../Shell";

vi.mock("../DevQrScannerWidget", () => ({
  DevQrScannerWidget: () => null,
}));

describe("AppShell & PubShell responsive layout structure", () => {
  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it("renders flexible topbar heading/user containers, icons, tooltips, and toggles drawer/collapse", () => {
    const onSwitchCompany = vi.fn();
    const onLogout = vi.fn();

    render(
      <MemoryRouter initialEntries={["/admin"]}>
        <AppShell
          title="Platform Overview With Extra Long Title"
          crumb="Admin / Overview / Governance"
          companyName="Platform Admin Very Long Organization Name"
          roleTag="SUPER_ADMIN"
          userName="admin@productensure.local"
          onSwitchCompany={onSwitchCompany}
          onLogout={onLogout}
          navGroups={[
            {
              label: "Platform",
              items: [
                { to: "/admin", label: "Overview", icon: <OverviewIcon /> },
                { to: "/admin/alerts", label: "Fraud Alerts", badge: 94, badgeTone: "red" },
              ],
            },
          ]}
        >
          <div>Body content</div>
        </AppShell>
      </MemoryRouter>,
    );

    expect(document.querySelector(".topbar .tb-left .tb-heading")).toBeTruthy();
    expect(document.querySelector(".topbar .tb-right .tb-user .tb-user-meta")).toBeTruthy();
    expect(document.querySelector(".sidebar .sb-role .sb-role-meta")).toBeTruthy();

    // Accessible link names remain exact even with tooltip & badge elements
    expect(screen.getByRole("link", { name: "Overview" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Fraud Alerts" })).toBeTruthy();
    expect(document.querySelector(".sb-link")?.getAttribute("data-tooltip")).toBe("Overview");

    const userBox = document.querySelector(".tb-user");
    expect(userBox?.getAttribute("title")).toBe("admin@productensure.local · SUPER_ADMIN");

    // Mobile drawer open/close
    const sidebar = document.querySelector(".sidebar");
    const backdrop = document.querySelector(".sb-backdrop");
    expect(sidebar?.classList.contains("open")).toBe(false);
    expect(backdrop?.classList.contains("open")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Toggle navigation" }));
    expect(sidebar?.classList.contains("open")).toBe(true);
    expect(backdrop?.classList.contains("open")).toBe(true);

    fireEvent.click(backdrop as Element);
    expect(sidebar?.classList.contains("open")).toBe(false);

    fireEvent.click(screen.getByRole("button", { name: "Toggle navigation" }));
    expect(sidebar?.classList.contains("open")).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "Close navigation" }));
    expect(sidebar?.classList.contains("open")).toBe(false);

    // Desktop collapse/expand toggle + persistence
    expect(sidebar?.classList.contains("is-collapsed")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(sidebar?.classList.contains("is-collapsed")).toBe(true);
    expect(window.localStorage.getItem("pe_sidebar_collapsed")).toBe("1");

    fireEvent.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(sidebar?.classList.contains("is-collapsed")).toBe(false);
    expect(window.localStorage.getItem("pe_sidebar_collapsed")).toBe("0");

    // Footer buttons retain accessible names
    fireEvent.click(screen.getByRole("button", { name: "Switch Company" }));
    expect(onSwitchCompany).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(onLogout).toHaveBeenCalledTimes(1);
  });

  it("renders PubShell with aside and form side containers", () => {
    render(
      <PubShell asideTitle="Welcome" asideBody="Custody portal">
        <form>Login Form</form>
      </PubShell>,
    );

    expect(document.querySelector(".pub-shell .pub-aside")).toBeTruthy();
    expect(document.querySelector(".pub-shell .pub-form-side")).toBeTruthy();
    expect(screen.getByText("Login Form")).toBeTruthy();
  });
});
