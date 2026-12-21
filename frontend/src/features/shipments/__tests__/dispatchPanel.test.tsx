import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearAccessToken, setAccessToken } from "../../../lib/auth";
import { DispatchPanel } from "../DispatchPanel";

vi.mock("../../../components/ui/DevQrScannerWidget", () => ({
  DevQrScannerWidget: () => null,
}));

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("DispatchPanel Container Truck & Multi-Partner UX", () => {
  const mfrId = "00000000-0000-0000-0000-000000000101";
  const dst1Id = "00000000-0000-0000-0000-000000000201";
  const dst2Id = "00000000-0000-0000-0000-000000000202";
  const pkg1Id = "10000000-0000-0000-0000-000000000001";
  const pkg2Id = "10000000-0000-0000-0000-000000000002";

  const partnersPayload = {
    items: [
      {
        id: "link-1",
        brand_company_id: mfrId,
        partner: {
          id: dst1Id,
          name: "Northern Tech Distributors",
          type: "DISTRIBUTOR",
          city: "Noida",
          state: "Uttar Pradesh",
          status: "ACTIVE",
        },
        status: "ACTIVE",
        invited_by_company_id: null,
        approved_at: "2026-12-01T10:00:00Z",
        suspended_at: null,
        created_at: "2026-12-01T10:00:00Z",
      },
      {
        id: "link-2",
        brand_company_id: mfrId,
        partner: {
          id: dst2Id,
          name: "Eastern Circuit Distributors",
          type: "DISTRIBUTOR",
          city: "Kolkata",
          state: "West Bengal",
          status: "ACTIVE",
        },
        status: "ACTIVE",
        invited_by_company_id: null,
        approved_at: "2026-12-01T10:00:00Z",
        suspended_at: null,
        created_at: "2026-12-01T10:00:00Z",
      },
    ],
    next_cursor: null,
  };

  const packagesPayload = [
    {
      id: pkg1Id,
      company_id: mfrId,
      package_type: "MASTER_CARTON",
      parent_package_id: null,
      parent_package_code: null,
      product_id: "prod-1",
      product_name: "VoltEdge Mouse",
      batch_id: "bat-1",
      batch_number: "BAT-MSE001",
      exp_date: "2028-12-01",
      package_code: "CTN-AAA111",
      status: "PACKED",
      current_holder_id: mfrId,
      unit_count: 20,
      children_count: 2,
      created_at: "2026-12-15T10:00:00Z",
      unpacked_at: null,
    },
    {
      id: pkg2Id,
      company_id: mfrId,
      package_type: "MASTER_CARTON",
      parent_package_id: null,
      parent_package_code: null,
      product_id: "prod-2",
      product_name: "VoltEdge Keyboard",
      batch_id: "bat-2",
      batch_number: "BAT-KBD001",
      exp_date: "2028-12-01",
      package_code: "CTN-BBB222",
      status: "PACKED",
      current_holder_id: mfrId,
      unit_count: 10,
      children_count: 1,
      created_at: "2026-12-15T10:05:00Z",
      unpacked_at: null,
    },
  ];

  beforeEach(() => {
    setAccessToken("test-token");
    vi.restoreAllMocks();
  });

  afterEach(() => {
    clearAccessToken();
    cleanup();
  });

  it("defaults to Container Truck when packed packages exist and supports multi-partner stop assignment", async () => {
    let capturedContainerBody: Record<string, unknown> | null = null;
    const onContainerDispatched = vi.fn(async () => {});

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";

      if (url.includes("/api/v1/partners")) return jsonResponse(partnersPayload);
      if (url.includes("/api/v1/products")) return jsonResponse({ items: [], next_cursor: null });
      if (url.includes("/api/v1/batches")) return jsonResponse({ items: [], next_cursor: null });
      if (url.includes("/api/v1/packages/dispatch-container") && method === "POST") {
        capturedContainerBody = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
        return jsonResponse(
          {
            container: {
              ...packagesPayload[0],
              id: "trk-1",
              package_type: "CONTAINER",
              package_code: "TRK-999999",
              status: "IN_TRANSIT",
              unit_count: 30,
            },
            shipments: [{ id: "s1" }, { id: "s2" }],
          },
          201,
        );
      }
      if (url.includes("/api/v1/packages")) return jsonResponse(packagesPayload);
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <DispatchPanel
        companyType="MANUFACTURER"
        onDispatched={async () => {}}
        onContainerDispatched={onContainerDispatched}
        onCompanySuspended={() => {}}
      />,
    );

    // Automatically switches to Container Truck when packed cartons exist
    await waitFor(() =>
      expect(screen.getByText(/1\. Load Cartons \/ Pallets onto Truck/i)).toBeTruthy(),
    );
    expect(
      screen.getByRole("button", { name: /Container Truck \(Cartons \/ Pallets\) · 2 ready/i }),
    ).toBeTruthy();

    // Initially disabled with explicit inline guidance
    const submitBtn = screen.getByRole("button", { name: /Load & Dispatch Container Truck/i });
    expect((submitBtn as HTMLButtonElement).disabled).toBe(true);
    expect(
      screen.getByText(/Step 1: Select at least 1 carton, box, or pallet to load onto the truck/i),
    ).toBeTruthy();

    // Load both cartons onto the truck in Step 1
    fireEvent.click(screen.getByLabelText(/CTN-AAA111/i));
    fireEvent.click(screen.getByLabelText(/CTN-BBB222/i));

    // Split across multiple stops in Step 2 (creates Stop #1 and Stop #2)
    fireEvent.click(screen.getByRole("button", { name: /\+ Split Across Multiple Stops/i }));
    await waitFor(() =>
      expect(screen.getByLabelText(/Assign CTN-BBB222 to delivery stop/i)).toBeTruthy(),
    );

    // Stop #2 initially has 0 packages, so button remains disabled with clear guidance
    expect(
      screen.getByText(/Step 2: Stop #2 has 0 packages — assign packages or remove that stop/i),
    ).toBeTruthy();

    // Reassign CTN-BBB222 to Stop #2
    fireEvent.change(screen.getByLabelText(/Assign CTN-BBB222 to delivery stop/i), {
      target: { value: "1" },
    });

    await waitFor(() =>
      expect(
        screen.getByText(/Truck Manifest: 2 Stop\(s\) · 2 Package\(s\) · 30 Total Units/i),
      ).toBeTruthy(),
    );

    const enabledSubmit = screen.getByRole("button", {
      name: /Load & Dispatch Container Truck \(2 pkg · 30 units\)/i,
    });
    expect((enabledSubmit as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(enabledSubmit);

    await waitFor(() => expect(onContainerDispatched).toHaveBeenCalledTimes(1));
    expect(capturedContainerBody).toEqual({
      shipments: [
        { receiver_company_id: dst1Id, package_ids: [pkg1Id], unit_ids: [] },
        { receiver_company_id: dst2Id, package_ids: [pkg2Id], unit_ids: [] },
      ],
    });
  });

  it("stays on By Batch & Quantity when no packed packages are available", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/v1/partners")) return jsonResponse(partnersPayload);
      if (url.includes("/api/v1/products")) return jsonResponse({ items: [], next_cursor: null });
      if (url.includes("/api/v1/batches")) return jsonResponse({ items: [], next_cursor: null });
      if (url.includes("/api/v1/packages")) return jsonResponse([]);
      return jsonResponse({}, 404);
    });
    vi.stubGlobal("fetch", fetchMock);

    render(
      <DispatchPanel
        companyType="MANUFACTURER"
        onDispatched={async () => {}}
        onCompanySuspended={() => {}}
      />,
    );

    await waitFor(() =>
      expect(
        screen.getByRole("option", { name: /Northern Tech Distributors \(Distributor · Noida/i }),
      ).toBeTruthy(),
    );
    expect(screen.getByLabelText(/Quantity \(Units\)/i)).toBeTruthy();
    expect(screen.queryByText(/1\. Load Cartons \/ Pallets onto Truck/i)).toBeNull();
  });
});
