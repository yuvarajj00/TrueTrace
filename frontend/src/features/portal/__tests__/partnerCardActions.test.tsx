import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessToken } from "../../../lib/auth";
import { AppRouter } from "../../../router";
import { AuthProvider } from "../../auth/AuthContext";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function renderWithRoute(initialEntry: string) {
  return render(
    <MemoryRouter
      initialEntries={[initialEntry]}
      future={{ v7_startTransition: true, v7_relativeSplatPath: true }}
    >
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("Downstream Partner KPI Card Actions", () => {
  beforeEach(() => {
    clearAccessToken();
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders interactive KPI card links on Distributor overview and honors shipment query filters", async () => {
    const shipmentUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/auth/refresh")) {
          return jsonResponse({ access_token: "dst-jwt" });
        }
        if (url.endsWith("/api/v1/me")) {
          return jsonResponse({
            user: { id: "u-dst", email: "dst@acme.local", phone: null, platform_role: "NONE" },
            active_company: {
              id: "c-dst",
              name: "Metro Distributors",
              type: "DISTRIBUTOR",
              role: "COMPANY_ADMIN",
              status: "ACTIVE",
            },
          });
        }
        if (url.endsWith("/api/v1/companies/current")) {
          return jsonResponse({
            id: "c-dst",
            name: "Metro Distributors",
            type: "DISTRIBUTOR",
            gstin: null,
            primary_category_id: null,
            city: "Delhi",
            state: "DL",
            status: "ACTIVE",
            my_role: "COMPANY_ADMIN",
          });
        }
        if (url.includes("/api/v1/shipments")) {
          shipmentUrls.push(url);
          return jsonResponse({ items: [], next_cursor: null });
        }
        return jsonResponse({ items: [], next_cursor: null });
      }),
    );

    renderWithRoute("/custody");

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "Metro Distributors" })).toBeTruthy();
    });

    const tierLink = screen.getByRole("link", { name: /Supply Tier/i });
    expect(tierLink.getAttribute("href")).toBe("/custody/partners");

    const statusLink = screen.getByRole("link", { name: /Account Status/i });
    expect(statusLink.getAttribute("href")).toBe("/settings/team");

    const incomingLink = screen.getByRole("link", { name: /Pending Incoming Shipments/i });
    expect(incomingLink.getAttribute("href")).toBe(
      "/custody/shipments?direction=incoming&status=DISPATCHED",
    );

    fireEvent.click(incomingLink);
    await waitFor(() => {
      expect(
        shipmentUrls.some(
          (u) => u.includes("status=DISPATCHED") && u.includes("direction=incoming"),
        ),
      ).toBe(true);
    });
  });

  it("renders interactive KPI card links on Retailer overview", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/auth/refresh")) {
          return jsonResponse({ access_token: "rtl-jwt" });
        }
        if (url.endsWith("/api/v1/me")) {
          return jsonResponse({
            user: { id: "u-rtl", email: "rtl@shop.local", phone: null, platform_role: "NONE" },
            active_company: {
              id: "c-rtl",
              name: "City Pharmacy",
              type: "RETAILER",
              role: "STAFF",
              status: "ACTIVE",
            },
          });
        }
        if (url.endsWith("/api/v1/companies/current")) {
          return jsonResponse({
            id: "c-rtl",
            name: "City Pharmacy",
            type: "RETAILER",
            gstin: null,
            primary_category_id: null,
            city: "Pune",
            state: "MH",
            status: "ACTIVE",
            my_role: "STAFF",
          });
        }
        return jsonResponse({ items: [], next_cursor: null });
      }),
    );

    renderWithRoute("/retailer");

    await waitFor(() => {
      expect(screen.getByRole("heading", { name: "City Pharmacy" })).toBeTruthy();
    });

    expect(screen.getByRole("link", { name: /Supply Tier/i }).getAttribute("href")).toBe(
      "/retailer/pos",
    );
    expect(
      screen.getByRole("link", { name: /Pending Incoming Shipments/i }).getAttribute("href"),
    ).toBe("/retailer/shipments?status=DISPATCHED");
    expect(screen.getByRole("button", { name: /Account Status/i })).toBeTruthy();
  });

  it("filters PackagesPage by package level when clicking KPI cards while preserving all counts", async () => {
    const pkgUrls: string[] = [];
    const allPkgs = [
      {
        id: "box-1",
        package_code: "BOX-001",
        package_type: "INNER_BOX",
        parent_package_id: "ctn-1",
        batch_id: "b-1",
        product_name: "Apex Oil",
        batch_number: "B1",
        unit_count: 10,
        children_count: 0,
        status: "IN_CUSTODY",
        created_at: "2026-12-10T10:00:00Z",
      },
      {
        id: "ctn-1",
        package_code: "CTN-001",
        package_type: "MASTER_CARTON",
        parent_package_id: null,
        batch_id: "b-1",
        product_name: "Apex Oil",
        batch_number: "B1",
        unit_count: 10,
        children_count: 1,
        status: "IN_CUSTODY",
        created_at: "2026-12-10T10:00:00Z",
      },
    ];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/auth/refresh")) {
          return jsonResponse({ access_token: "dst-jwt" });
        }
        if (url.endsWith("/api/v1/me")) {
          return jsonResponse({
            user: { id: "u-dst", email: "dst@acme.local", phone: null, platform_role: "NONE" },
            active_company: {
              id: "c-dst",
              name: "Metro Distributors",
              type: "DISTRIBUTOR",
              role: "MANAGER",
              status: "ACTIVE",
            },
          });
        }
        if (url.includes("/api/v1/packages")) {
          pkgUrls.push(url);
          if (url.includes("package_type=INNER_BOX")) {
            return jsonResponse([allPkgs[0]]);
          }
          return jsonResponse(allPkgs);
        }
        return jsonResponse({ items: [], next_cursor: null });
      }),
    );

    renderWithRoute("/custody/packages");
    await waitFor(() => {
      expect(screen.getByText("CTN-001")).toBeTruthy();
    });

    const boxCard = screen.getByRole("button", { name: /Inner Boxes \(BOX\)/i });
    fireEvent.click(boxCard);

    await waitFor(() => {
      expect(pkgUrls.some((u) => u.includes("package_type=INNER_BOX"))).toBe(true);
      expect(screen.getByText("BOX-001")).toBeTruthy();
    });
    // Unfiltered counts remain accurate while filtered
    expect(screen.getByRole("button", { name: /Master Cartons \(CTN\)/i }).textContent).toContain(
      "1",
    );
  });

  it("toggles active unit filter and links reserved stock on downstream InventoryPage", async () => {
    const invUrls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith("/api/v1/auth/refresh")) {
          return jsonResponse({ access_token: "dst-jwt" });
        }
        if (url.endsWith("/api/v1/me")) {
          return jsonResponse({
            user: { id: "u-dst", email: "dst@acme.local", phone: null, platform_role: "NONE" },
            active_company: {
              id: "c-dst",
              name: "Metro Distributors",
              type: "DISTRIBUTOR",
              role: "MANAGER",
              status: "ACTIVE",
            },
          });
        }
        if (url.includes("/api/v1/inventory/summary")) {
          return jsonResponse({ items: [], next_cursor: null });
        }
        if (url.includes("/api/v1/inventory")) {
          invUrls.push(url);
          return jsonResponse({ items: [], next_cursor: null });
        }
        if (url.includes("/api/v1/packages")) {
          return jsonResponse([]);
        }
        return jsonResponse({ items: [], next_cursor: null });
      }),
    );

    renderWithRoute("/custody/inventory");
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /Available Units/i })).toBeTruthy();
    });

    expect(
      screen.getByRole("link", { name: /Reserved \(In Transit\)/i }).getAttribute("href"),
    ).toBe("/custody/shipments?direction=outgoing&status=DISPATCHED");

    fireEvent.click(screen.getByRole("button", { name: /Available Units/i }));
    await waitFor(() => {
      expect(invUrls.some((u) => !u.includes("status=ACTIVE"))).toBe(true);
    });
  });
});
