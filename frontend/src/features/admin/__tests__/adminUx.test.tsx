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
    <MemoryRouter initialEntries={[initialEntry]}>
      <AuthProvider>
        <AppRouter />
      </AuthProvider>
    </MemoryRouter>,
  );
}

const SUPER_ADMIN_ID = "00000000-0000-0000-0000-000000000001";
const BRAND_ID = "11111111-1111-1111-1111-111111111111";
const RETAILER_ID = "22222222-2222-2222-2222-222222222222";
const UNIT_ID = "33333333-3333-3333-3333-333333333333";

describe("Super Admin UX Pass — Dashboard, Companies Hierarchy, Dossier & Audit Diffs", () => {
  beforeEach(() => {
    clearAccessToken();
    sessionStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    cleanup();
  });

  it("renders real overview metrics, separates Brands vs Downstream Partners, and opens global unit lookup", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/auth/refresh")) {
        return jsonResponse({ access_token: "sa-jwt" });
      }
      if (url.endsWith("/api/v1/me")) {
        return jsonResponse({
          user: {
            id: SUPER_ADMIN_ID,
            email: "super@productensure.local",
            phone: null,
            platform_role: "SUPER_ADMIN",
          },
          active_company: null,
        });
      }
      if (url.endsWith("/api/v1/admin/overview")) {
        return jsonResponse({
          companies: {
            total: 12,
            active: 11,
            suspended: 1,
            by_tier: {
              MANUFACTURER: 3,
              DISTRIBUTOR: 2,
              SUPPLIER: 1,
              DEALER: 2,
              RETAILER: 4,
            },
          },
          partner_links: {
            active: 8,
            pending_approval: 1,
            suspended: 0,
            rejected: 1,
          },
          fraud_alerts: {
            detected: 4,
            investigating: 2,
            open_high_severity: 3,
            resolved: 10,
          },
          fraud_reports: { open: 5, resolved: 7 },
          blocked_devices: 2,
        });
      }
      if (url.includes("/api/v1/admin/companies?type=MANUFACTURER")) {
        return jsonResponse({
          items: [
            {
              id: BRAND_ID,
              name: "Apex Pharma Ltd",
              type: "MANUFACTURER",
              gstin: "27ABCDE1234F1Z5",
              primary_category_id: null,
              city: "Mumbai",
              state: "Maharashtra",
              country: "India",
              status: "ACTIVE",
              created_at: "2026-12-01T10:00:00Z",
              updated_at: "2026-12-01T10:00:00Z",
              member_count: 3,
              partner_link_count: 5,
              linked_brands: [],
            },
          ],
          next_cursor: null,
        });
      }
      if (url.includes("/api/v1/admin/companies")) {
        return jsonResponse({
          items: [
            {
              id: RETAILER_ID,
              name: "Metro Care Pharmacy",
              type: "RETAILER",
              gstin: null,
              primary_category_id: null,
              city: "Pune",
              state: "Maharashtra",
              country: "India",
              status: "ACTIVE",
              created_at: "2026-12-02T10:00:00Z",
              updated_at: "2026-12-02T10:00:00Z",
              member_count: 1,
              partner_link_count: 1,
              linked_brands: [
                {
                  link_id: "44444444-4444-4444-4444-444444444444",
                  brand_company_id: BRAND_ID,
                  brand_name: "Apex Pharma Ltd",
                  status: "ACTIVE",
                },
              ],
            },
          ],
          next_cursor: null,
        });
      }
      if (url.endsWith(`/api/v1/admin/units/${UNIT_ID}`)) {
        return jsonResponse({
          id: UNIT_ID,
          batch_id: "55555555-5555-5555-5555-555555555555",
          product_id: "66666666-6666-6666-6666-666666666666",
          status: "AT_RETAILER",
          effective_status: "AT_RETAILER",
          expired: false,
          current_holder_id: RETAILER_ID,
          current_shipment_id: null,
          key_version: 1,
          created_at: "2026-12-01T12:00:00Z",
          history: [],
          brand_company_id: BRAND_ID,
          brand_name: "Apex Pharma Ltd",
          current_holder_name: "Metro Care Pharmacy",
          product_name: "Apex Cardio 10mg",
          product_sku: "APX-10",
          batch_number: "B-2026-01",
        });
      }
      if (url.includes("/api/v1/admin/alerts")) {
        return jsonResponse({
          items: [
            {
              id: "77777777-7777-7777-7777-777777777777",
              company_id: BRAND_ID,
              company_name: "Apex Pharma Ltd",
              qr_unit_id: UNIT_ID,
              shipment_id: null,
              alert_type: "IMPOSSIBLE_TRAVEL",
              severity: "CRITICAL",
              confidence: "HIGH",
              reason: "Geo-velocity clone detected across distant regions.",
              status: "DETECTED",
              disposition: null,
              assigned_to: null,
              resolution_reason: null,
              detected_at: "2026-12-18T09:00:00Z",
              resolved_at: null,
              updated_at: "2026-12-18T09:00:00Z",
            },
          ],
          next_cursor: null,
        });
      }
      if (url.includes("/api/v1/admin/fraud-reports")) {
        return jsonResponse({
          items: [
            {
              id: "88888888-8888-8888-8888-888888888888",
              qr_unit_id: UNIT_ID,
              brand_company_id: BRAND_ID,
              brand_name: "Apex Pharma Ltd",
              reported_code_present: true,
              description: "Seal looked tampered on retail shelf.",
              status: "OPEN",
              created_at: "2026-12-18T09:10:00Z",
              updated_at: "2026-12-18T09:10:00Z",
            },
          ],
          next_cursor: null,
        });
      }
      if (url.includes("/api/v1/admin/audit-logs")) {
        return jsonResponse({
          items: [
            {
              id: "99999999-9999-9999-9999-999999999999",
              actor_user_id: SUPER_ADMIN_ID,
              actor_email: "super@productensure.local",
              actor_type: "ADMIN",
              company_id: BRAND_ID,
              company_name: "Apex Pharma Ltd",
              action: "DEVICE_BLOCK",
              entity_type: "device_blocklist",
              entity_id: "fp-772c18",
              previous_value: null,
              new_value: null,
              reason: "Synthetic device burst mitigation",
              created_at: "2026-12-18T09:18:00Z",
            },
          ],
          next_cursor: null,
        });
      }
      return jsonResponse({ items: [], next_cursor: null });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithRoute("/admin");

    expect(await screen.findByText("Metro Care Pharmacy")).toBeTruthy();
    expect(screen.getAllByText("Brands (Manufacturers)").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Apex Pharma Ltd").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("5 linked")).toBeTruthy();
    expect(screen.getByText("3 high severity open")).toBeTruthy();

    // Verify KPI cards are interactive links with target routes
    expect(
      screen.getByRole("link", { name: /Brands \(Manufacturers\)/i }).getAttribute("href"),
    ).toBe("/admin/companies?tab=BRANDS");
    expect(
      screen.getByRole("link", { name: /Downstream Partners/i }).getAttribute("href"),
    ).toBe("/admin/companies?tab=DOWNSTREAM");
    expect(
      screen.getByRole("link", { name: /Open Fraud Alerts/i }).getAttribute("href"),
    ).toBe("/admin/alerts?status=DETECTED");
    expect(
      screen.getByRole("link", { name: /Consumer Fraud Reports/i }).getAttribute("href"),
    ).toBe("/admin/fraud-reports?status=OPEN");

    expect(
      screen.getByRole("link", { name: /\+ Register Brand/i }).getAttribute("href"),
    ).toBe("/admin/companies?tab=BRANDS&create=1");
    expect(screen.getByText("25.0% share")).toBeTruthy();
    expect(screen.getByText("Impossible Travel")).toBeTruthy();
    expect(screen.getByText("DEVICE_BLOCK")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: /OTP Reports \(5\)/i }));
    expect(screen.getByText("Seal looked tampered on retail shelf.")).toBeTruthy();

    fireEvent.change(screen.getByLabelText(/Quick Jump/i), {
      target: { value: UNIT_ID },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lookup" }));

    expect(await screen.findByText("Apex Cardio 10mg (APX-10)")).toBeTruthy();
    expect(screen.getByText("B-2026-01")).toBeTruthy();
  });

  it("filters Companies by Downstream tab and Parent Brand without raw UUIDs", async () => {
    const companyCalls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/auth/refresh")) {
        return jsonResponse({ access_token: "sa-jwt" });
      }
      if (url.endsWith("/api/v1/me")) {
        return jsonResponse({
          user: {
            id: SUPER_ADMIN_ID,
            email: "super@productensure.local",
            phone: null,
            platform_role: "SUPER_ADMIN",
          },
          active_company: null,
        });
      }
      if (url.includes("/api/v1/admin/companies")) {
        companyCalls.push(url);
        if (url.includes("type=MANUFACTURER")) {
          return jsonResponse({
            items: [
              {
                id: BRAND_ID,
                name: "Apex Pharma Ltd",
                type: "MANUFACTURER",
                gstin: null,
                primary_category_id: null,
                city: "Mumbai",
                state: "MH",
                status: "ACTIVE",
                created_at: "2026-12-01T10:00:00Z",
                updated_at: "2026-12-01T10:00:00Z",
                member_count: 2,
                partner_link_count: 3,
                linked_brands: [],
              },
            ],
            next_cursor: null,
          });
        }
        return jsonResponse({
          items: [
            {
              id: RETAILER_ID,
              name: "Metro Care Pharmacy",
              type: "RETAILER",
              gstin: null,
              primary_category_id: null,
              city: "Pune",
              state: "MH",
              status: "ACTIVE",
              created_at: "2026-12-02T10:00:00Z",
              updated_at: "2026-12-02T10:00:00Z",
              member_count: 1,
              partner_link_count: 1,
              linked_brands: [
                {
                  link_id: "44444444-4444-4444-4444-444444444444",
                  brand_company_id: BRAND_ID,
                  brand_name: "Apex Pharma Ltd",
                  status: "ACTIVE",
                },
              ],
            },
          ],
          next_cursor: null,
        });
      }
      return jsonResponse({ items: [], next_cursor: null });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithRoute("/admin/companies");

    expect(await screen.findByText("Metro Care Pharmacy")).toBeTruthy();
    expect(screen.getByText("Apex Pharma Ltd")).toBeTruthy();

    fireEvent.click(screen.getByRole("tab", { name: "Downstream Partners" }));
    await waitFor(() => {
      expect(companyCalls.some((u) => u.includes("downstream_only=true"))).toBe(true);
    });
  });

  it("renders Company Dossier with Partner Network, Members, and one-click Clear Rejected Link", async () => {
    let cleared = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/v1/auth/refresh")) {
        return jsonResponse({ access_token: "sa-jwt" });
      }
      if (url.endsWith("/api/v1/me")) {
        return jsonResponse({
          user: {
            id: SUPER_ADMIN_ID,
            email: "super@productensure.local",
            phone: null,
            platform_role: "SUPER_ADMIN",
          },
          active_company: null,
        });
      }
      if (
        url.endsWith(`/api/v1/admin/companies/${BRAND_ID}/partners/${RETAILER_ID}/clear-rejected`) &&
        method === "POST"
      ) {
        cleared = true;
        return jsonResponse({ cleared: true });
      }
      if (url.includes(`/api/v1/admin/companies/${BRAND_ID}/partners`)) {
        return jsonResponse({
          items: cleared
            ? []
            : [
                {
                  link_id: "44444444-4444-4444-4444-444444444444",
                  brand_company_id: BRAND_ID,
                  brand_name: "Apex Pharma Ltd",
                  partner_company_id: RETAILER_ID,
                  partner_name: "Metro Care Pharmacy",
                  partner_type: "RETAILER",
                  partner_city: "Pune",
                  partner_state: "MH",
                  partner_country: "India",
                  partner_status: "ACTIVE",
                  invited_by_company_id: BRAND_ID,
                  invited_by_company_name: "Apex Pharma Ltd",
                  status: "REJECTED",
                  approved_at: null,
                  suspended_at: null,
                  suspension_reason: null,
                  rejected_at: "2026-12-03T10:00:00Z",
                  rejection_reason: "Expired drug license",
                  created_at: "2026-12-02T10:00:00Z",
                },
              ],
          next_cursor: null,
        });
      }
      if (url.includes(`/api/v1/admin/companies/${BRAND_ID}/members`)) {
        return jsonResponse([
          {
            user_id: "77777777-7777-7777-7777-777777777777",
            email: "admin@apex.local",
            phone: null,
            role: "COMPANY_ADMIN",
            status: "ACTIVE",
            created_at: "2026-12-01T10:00:00Z",
          },
        ]);
      }
      if (url.endsWith(`/api/v1/admin/companies/${BRAND_ID}`)) {
        return jsonResponse({
          id: BRAND_ID,
          name: "Apex Pharma Ltd",
          type: "MANUFACTURER",
          gstin: "27ABCDE1234F1Z5",
          primary_category_id: null,
          city: "Mumbai",
          state: "MH",
          country: "India",
          status: "ACTIVE",
          created_at: "2026-12-01T10:00:00Z",
          updated_at: "2026-12-01T10:00:00Z",
          member_count: 1,
          partner_link_count: cleared ? 0 : 1,
          linked_brands: [],
        });
      }
      return jsonResponse({ items: [], next_cursor: null });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithRoute(`/admin/companies/${BRAND_ID}`);

    expect(await screen.findByText("Metro Care Pharmacy")).toBeTruthy();
    expect(screen.getByText("Expired drug license")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear Rejected" }));
    fireEvent.change(screen.getByLabelText(/Audit Reason/i), {
      target: { value: "Updated license verified" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Clear Rejected Link" }));

    await waitFor(() => {
      expect(screen.getByText(/Cleared rejected link between Apex Pharma Ltd and Metro Care Pharmacy/i)).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("tab", { name: /Team Members/i }));
    expect(await screen.findByText("admin@apex.local")).toBeTruthy();
  });

  it("hides ADMIN_READ noise by default in Audit Logs and displays JSON diff modal", async () => {
    const auditUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/auth/refresh")) {
        return jsonResponse({ access_token: "sa-jwt" });
      }
      if (url.endsWith("/api/v1/me")) {
        return jsonResponse({
          user: {
            id: SUPER_ADMIN_ID,
            email: "super@productensure.local",
            phone: null,
            platform_role: "SUPER_ADMIN",
          },
          active_company: null,
        });
      }
      if (url.includes("/api/v1/admin/audit-logs")) {
        auditUrls.push(url);
        return jsonResponse({
          items: [
            {
              id: "88888888-8888-8888-8888-888888888888",
              actor_user_id: SUPER_ADMIN_ID,
              actor_email: "super@productensure.local",
              actor_type: "ADMIN",
              company_id: BRAND_ID,
              company_name: "Apex Pharma Ltd",
              action: "COMPANY_SUSPEND",
              entity_type: "company",
              entity_id: BRAND_ID,
              previous_value: { status: "ACTIVE" },
              new_value: { status: "SUSPENDED" },
              reason: "Emergency compliance hold",
              created_at: "2026-12-05T10:00:00Z",
            },
          ],
          next_cursor: null,
        });
      }
      return jsonResponse({ items: [], next_cursor: null });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithRoute("/admin/audit-logs");

    expect(await screen.findByText("COMPANY_SUSPEND")).toBeTruthy();
    expect(screen.getAllByText("super@productensure.local").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("Apex Pharma Ltd")).toBeTruthy();
    expect(auditUrls.some((u) => u.includes("exclude_reads=true"))).toBe(true);

    fireEvent.click(screen.getByRole("button", { name: "View Diff" }));
    expect(await screen.findByText("Previous Value")).toBeTruthy();
    expect(screen.getByText(/"SUSPENDED"/)).toBeTruthy();
  });

  it("filters Fraud Alerts queue when clicking Detected, Investigating, and Open High Severity KPI cards", async () => {
    const alertUrls: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/api/v1/auth/refresh")) {
        return jsonResponse({ access_token: "sa-jwt" });
      }
      if (url.endsWith("/api/v1/me")) {
        return jsonResponse({
          user: {
            id: SUPER_ADMIN_ID,
            email: "super@productensure.local",
            phone: null,
            platform_role: "SUPER_ADMIN",
          },
          active_company: null,
        });
      }
      if (url.endsWith("/api/v1/admin/overview")) {
        return jsonResponse({
          companies: {
            total: 1,
            active: 1,
            suspended: 0,
            by_tier: { MANUFACTURER: 1, DISTRIBUTOR: 0, SUPPLIER: 0, DEALER: 0, RETAILER: 0 },
          },
          partner_links: { active: 0, pending_approval: 0, suspended: 0, rejected: 0 },
          fraud_alerts: { detected: 10, investigating: 2, open_high_severity: 3, resolved: 1 },
          fraud_reports: { open: 1, resolved: 0 },
          blocked_devices: 0,
        });
      }
      if (url.includes("/api/v1/admin/alerts")) {
        alertUrls.push(url);
        return jsonResponse({ items: [], next_cursor: null });
      }
      return jsonResponse({ items: [], next_cursor: null });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithRoute("/admin/alerts");
    expect(await screen.findByText("10")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: /Detected/i }));
    await waitFor(() => {
      expect(alertUrls.some((u) => u.includes("status=DETECTED"))).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: /Investigating/i }));
    await waitFor(() => {
      expect(alertUrls.some((u) => u.includes("status=INVESTIGATING"))).toBe(true);
    });

    fireEvent.click(screen.getByRole("button", { name: /Open High Severity/i }));
    await waitFor(() => {
      expect(alertUrls.some((u) => u.includes("severity=HIGH"))).toBe(true);
    });
  });

  it("renders Platform Support Console for SUPPORT with invite resend, inline tenant preview, and escalation handoffs", async () => {
    const supportId = "00000000-0000-0000-0000-000000000099";
    const inviteId = "aaaaaaaa-1111-1111-1111-111111111111";
    const reportId = "bbbbbbbb-2222-2222-2222-222222222222";
    let escalations: unknown[] = [];

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/v1/auth/refresh")) {
        return jsonResponse({ access_token: "sup-jwt" });
      }
      if (url.endsWith("/api/v1/me")) {
        return jsonResponse({
          user: {
            id: supportId,
            email: "support@productensure.local",
            phone: null,
            platform_role: "SUPPORT",
          },
          active_company: null,
        });
      }
      if (url.endsWith("/api/v1/admin/overview")) {
        return jsonResponse({
          companies: {
            total: 4,
            active: 3,
            suspended: 1,
            by_tier: { MANUFACTURER: 2, DISTRIBUTOR: 1, SUPPLIER: 0, DEALER: 0, RETAILER: 1 },
          },
          partner_links: { active: 2, pending_approval: 1, suspended: 0, rejected: 0 },
          fraud_alerts: { detected: 2, investigating: 1, open_high_severity: 1, resolved: 0 },
          fraud_reports: { open: 1, resolved: 0 },
          blocked_devices: 0,
        });
      }
      if (url.endsWith("/api/v1/admin/support/summary")) {
        return jsonResponse({
          active_partner_invites: 1,
          expired_partner_invites: 1,
          invited_members: 1,
          open_escalations: escalations.length,
        });
      }
      if (url.includes("/api/v1/admin/support/invites")) {
        return jsonResponse({
          partner_invites: [
            {
              id: inviteId,
              brand_company_id: BRAND_ID,
              brand_name: "Apex Pharma Ltd",
              inviter_company_id: BRAND_ID,
              inviter_name: "Apex Pharma Ltd",
              target_type: "RETAILER",
              invited_email: null,
              invited_phone: "+919900001122",
              max_uses: 1,
              used_count: 0,
              expires_at: "2026-12-01T00:00:00Z",
              revoked_at: null,
              created_at: "2026-11-24T00:00:00Z",
              invite_status: "EXPIRED",
            },
          ],
          member_invites: [
            {
              user_id: "cccccccc-3333-3333-3333-333333333333",
              company_id: BRAND_ID,
              company_name: "Apex Pharma Ltd",
              company_type: "MANUFACTURER",
              role: "MANAGER",
              email: "pending.mgr@apex.local",
              phone: null,
              created_at: "2026-12-10T09:00:00Z",
            },
          ],
        });
      }
      if (
        url.endsWith(`/api/v1/admin/support/partner-invites/${inviteId}/resend`) &&
        method === "POST"
      ) {
        return jsonResponse({
          id: inviteId,
          brand_company_id: BRAND_ID,
          brand_name: "Apex Pharma Ltd",
          target_type: "RETAILER",
          expires_at: "2026-12-26T00:00:00Z",
          dev_invite_url: "http://localhost:5173/onboarding?invite=fresh-token",
        });
      }
      if (url.includes("/api/v1/admin/fraud-reports")) {
        return jsonResponse({
          items: [
            {
              id: reportId,
              qr_unit_id: UNIT_ID,
              brand_company_id: BRAND_ID,
              brand_name: "Apex Pharma Ltd",
              reported_code_present: true,
              description: "Broken tamper seal at highway retailer",
              status: "OPEN",
              created_at: "2026-12-18T09:10:00Z",
              updated_at: "2026-12-18T09:10:00Z",
            },
          ],
          next_cursor: null,
        });
      }
      if (url.includes("/api/v1/admin/companies?q=Metro")) {
        return jsonResponse({
          items: [
            {
              id: RETAILER_ID,
              name: "Metro Care Pharmacy",
              type: "RETAILER",
              gstin: null,
              primary_category_id: null,
              city: "Pune",
              state: "Maharashtra",
              country: "India",
              status: "ACTIVE",
              created_at: "2026-12-02T10:00:00Z",
              updated_at: "2026-12-02T10:00:00Z",
              member_count: 2,
              partner_link_count: 1,
              linked_brands: [],
            },
          ],
          next_cursor: null,
        });
      }
      if (url.includes("/api/v1/admin/companies")) {
        return jsonResponse({
          items: [
            {
              id: BRAND_ID,
              name: "Apex Pharma Ltd",
              type: "MANUFACTURER",
              gstin: "27ABCDE1234F1Z5",
              primary_category_id: null,
              city: "Mumbai",
              state: "Maharashtra",
              country: "India",
              status: "ACTIVE",
              created_at: "2026-12-01T10:00:00Z",
              updated_at: "2026-12-01T10:00:00Z",
              member_count: 3,
              partner_link_count: 5,
              linked_brands: [],
            },
          ],
          next_cursor: null,
        });
      }
      if (url.endsWith("/api/v1/admin/support/escalate") && method === "POST") {
        const created = {
          id: "dddddddd-4444-4444-4444-444444444444",
          target_team: "FRAUD_ANALYST",
          entity_type: "fraud_report",
          entity_id: reportId,
          company_id: BRAND_ID,
          company_name: "Apex Pharma Ltd",
          summary: "Consumer OTP report: Broken tamper seal at highway retailer",
          reason: "Verified consumer OTP claim over phone",
          actor_email: "support@productensure.local",
          live_status: "QUEUED",
          assigned_to_email: null,
          created_at: "2026-12-19T08:00:00Z",
        };
        escalations = [created];
        return jsonResponse(created, 201);
      }
      if (url.includes("/api/v1/admin/support/escalations")) {
        return jsonResponse(escalations);
      }
      return jsonResponse({ items: [], next_cursor: null });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithRoute("/admin");

    expect(await screen.findByText("Platform Support Console")).toBeTruthy();
    expect(screen.getByText("Read & Assist Scope")).toBeTruthy();
    expect(screen.getByText("Support Workload Breakdown")).toBeTruthy();

    // Resend expired partner onboarding link via ReasonModal
    fireEvent.click(screen.getByRole("button", { name: "Resend onboarding link" }));
    fireEvent.change(screen.getByLabelText(/Audit Reason/i), {
      target: { value: "Retailer caller asked for new onboarding link" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send Fresh Link" }));
    expect(await screen.findByTestId("dev-invite-banner")).toBeTruthy();

    // Inline tenant lookup updates preview card without leaving Support Console
    fireEvent.change(screen.getByLabelText(/Company Name, GSTIN, or QR Unit UUID/i), {
      target: { value: "Metro" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Lookup" }));
    expect(await screen.findByText("Metro Care Pharmacy")).toBeTruthy();
    expect(screen.getByText("2 members · 1 partner links")).toBeTruthy();

    // Switch to Consumer Reports tab and escalate to Fraud Analyst
    fireEvent.click(screen.getByRole("tab", { name: /Consumer Reports \(1\)/i }));
    fireEvent.click(screen.getByRole("button", { name: "Escalate to Fraud Analyst" }));
    fireEvent.change(screen.getByLabelText(/Support Context & Audit Reason/i), {
      target: { value: "Verified consumer OTP claim over phone" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Route Escalation" }));

    expect(await screen.findByText(/Consumer OTP report: Broken tamper seal/i)).toBeTruthy();
  });

  it("renders Platform Operations Console for PLATFORM_OPS with rejected-link, suspended-org, and missing-unit overrides", async () => {
    const opsId = "00000000-0000-0000-0000-000000000088";
    const suspId = "eeeeeeee-1111-1111-1111-111111111111";
    const shipmentId = "ffffffff-2222-2222-2222-222222222222";
    let rejectedCleared = false;
    let reactivated = false;
    let resolvedMissing = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/v1/auth/refresh")) {
        return jsonResponse({ access_token: "ops-jwt" });
      }
      if (url.endsWith("/api/v1/me")) {
        return jsonResponse({
          user: {
            id: opsId,
            email: "ops@productensure.local",
            phone: null,
            platform_role: "PLATFORM_OPS",
          },
          active_company: null,
        });
      }
      if (url.endsWith("/api/v1/admin/overview")) {
        return jsonResponse({
          companies: {
            total: 5,
            active: reactivated ? 5 : 4,
            suspended: reactivated ? 0 : 1,
            by_tier: { MANUFACTURER: 2, DISTRIBUTOR: 1, SUPPLIER: 0, DEALER: 1, RETAILER: 1 },
          },
          partner_links: {
            active: 2,
            pending_approval: 1,
            suspended: 0,
            rejected: rejectedCleared ? 0 : 1,
          },
          fraud_alerts: { detected: 3, investigating: 0, open_high_severity: 1, resolved: 0 },
          fraud_reports: { open: 1, resolved: 0 },
          blocked_devices: 0,
        });
      }
      if (url.endsWith("/api/v1/admin/ops/summary")) {
        return jsonResponse({
          active_categories: 6,
          inactive_categories: 1,
          missing_shipment_items: resolvedMissing ? 0 : 1,
          ops_escalations: 1,
          rejected_partner_links: rejectedCleared ? 0 : 1,
          pending_partner_links: 1,
          suspended_companies: reactivated ? 0 : 1,
        });
      }
      if (url.includes("/api/v1/admin/ops/action-queue")) {
        return jsonResponse({
          rejected_links: rejectedCleared
            ? []
            : [
                {
                  link_id: "11111111-aaaa-aaaa-aaaa-111111111111",
                  brand_company_id: BRAND_ID,
                  brand_name: "Apex Pharma Ltd",
                  partner_company_id: RETAILER_ID,
                  partner_name: "Metro Care Pharmacy",
                  partner_type: "RETAILER",
                  partner_city: "Pune",
                  partner_state: "MH",
                  partner_country: "India",
                  partner_status: "ACTIVE",
                  invited_by_company_id: BRAND_ID,
                  invited_by_company_name: "Apex Pharma Ltd",
                  status: "REJECTED",
                  approved_at: null,
                  suspended_at: null,
                  suspension_reason: null,
                  rejected_at: "2026-12-18T10:00:00Z",
                  rejection_reason: "Duplicate shop submission",
                  created_at: "2026-12-18T09:00:00Z",
                },
              ],
          suspended_companies: reactivated
            ? []
            : [
                {
                  id: suspId,
                  name: "AgroCrop Chemicals Pvt Ltd",
                  type: "MANUFACTURER",
                  gstin: null,
                  city: "Mumbai",
                  state: "MH",
                  country: "India",
                  updated_at: "2026-12-18T11:00:00Z",
                  suspension_reason: "Pending KYB re-verification",
                },
              ],
          missing_items: resolvedMissing
            ? []
            : [
                {
                  shipment_id: shipmentId,
                  qr_unit_id: UNIT_ID,
                  brand_company_id: BRAND_ID,
                  brand_name: "Apex Pharma Ltd",
                  sender_company_id: BRAND_ID,
                  sender_name: "Apex Pharma Ltd",
                  receiver_company_id: RETAILER_ID,
                  receiver_name: "Metro Care Pharmacy",
                  dispatched_at: "2026-12-17T08:00:00Z",
                },
              ],
          ops_escalations: [
            {
              id: "22222222-bbbb-bbbb-bbbb-222222222222",
              target_team: "PLATFORM_OPS",
              entity_type: "company",
              entity_id: BRAND_ID,
              company_id: BRAND_ID,
              company_name: "Apex Pharma Ltd",
              summary: "GSTIN certificate verified by Support",
              reason: "Ready for ops review",
              actor_email: "support@productensure.local",
              live_status: "QUEUED",
              assigned_to_email: null,
              created_at: "2026-12-19T08:00:00Z",
            },
          ],
        });
      }
      if (
        url.endsWith(`/api/v1/admin/companies/${BRAND_ID}/partners/${RETAILER_ID}/clear-rejected`) &&
        method === "POST"
      ) {
        rejectedCleared = true;
        return jsonResponse({ cleared: true });
      }
      if (url.endsWith(`/api/v1/admin/companies/${suspId}/reactivate`) && method === "POST") {
        reactivated = true;
        return jsonResponse({ id: suspId, name: "AgroCrop Chemicals Pvt Ltd", status: "ACTIVE" });
      }
      if (
        url.endsWith(
          `/api/v1/admin/companies/${RETAILER_ID}/shipments/${shipmentId}/items/${UNIT_ID}/resolve-found`,
        ) &&
        method === "POST"
      ) {
        resolvedMissing = true;
        return jsonResponse({ qr_unit_id: UNIT_ID, resolution: "FOUND", unit_status: "AT_RETAILER" });
      }
      return jsonResponse({ items: [], next_cursor: null });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithRoute("/admin");

    expect(await screen.findByText("Platform Operations Console")).toBeTruthy();
    expect(screen.getByText("Ops Write Scope")).toBeTruthy();
    expect(screen.getByText("Operations Intervention Queue")).toBeTruthy();

    // 1. Clear Rejected Link directly from Ops Console
    expect(await screen.findByText("Duplicate shop submission")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear Rejected" }));
    fireEvent.change(screen.getByLabelText(/Audit Reason/i), {
      target: { value: "Approved re-onboarding after GSTIN check" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Clear Rejected Link" }));
    expect(await screen.findByText(/Cleared rejected link between Apex Pharma Ltd/i)).toBeTruthy();

    // 2. Reactivate Suspended Org from Ops Console
    fireEvent.click(screen.getByRole("tab", { name: /Suspended Orgs/i }));
    fireEvent.click(screen.getByRole("button", { name: "Reactivate" }));
    fireEvent.change(screen.getByLabelText(/Audit Reason/i), {
      target: { value: "KYB re-verification passed" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm Reactivate" }));
    expect(await screen.findByText(/AgroCrop Chemicals Pvt Ltd" reactivated/i)).toBeTruthy();

    // 3. Resolve Missing Shipment Unit from Ops Console
    fireEvent.click(screen.getByRole("tab", { name: /Missing Units/i }));
    fireEvent.click(screen.getByRole("button", { name: "Resolve Found" }));
    fireEvent.change(screen.getByLabelText(/Audit Reason/i), {
      target: { value: "Confirmed physical stock at receiver" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm Resolve Found" }));
    expect(await screen.findByText(/restored at receiver Metro Care Pharmacy/i)).toBeTruthy();
  });

  it("renders Trust & Fraud Triage Console for FRAUD_ANALYST with signal mix, scan timeline, and device blocking", async () => {
    const analystId = "00000000-0000-0000-0000-000000000077";
    const alertId = "aaaaaaaa-7777-7777-7777-777777777777";
    const reportId = "bbbbbbbb-7777-7777-7777-777777777777";
    const devHash = "fp991a04deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef";
    let alertResolved = false;
    let reportResolved = false;

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url.endsWith("/api/v1/auth/refresh")) {
        return jsonResponse({ access_token: "ana-jwt" });
      }
      if (url.endsWith("/api/v1/me")) {
        return jsonResponse({
          user: {
            id: analystId,
            email: "analyst@productensure.local",
            phone: null,
            platform_role: "FRAUD_ANALYST",
          },
          active_company: null,
        });
      }
      if (url.endsWith("/api/v1/admin/overview")) {
        return jsonResponse({
          companies: {
            total: 4,
            active: 4,
            suspended: 0,
            by_tier: { MANUFACTURER: 2, DISTRIBUTOR: 1, SUPPLIER: 0, DEALER: 0, RETAILER: 1 },
          },
          partner_links: { active: 2, pending_approval: 0, suspended: 0, rejected: 0 },
          fraud_alerts: {
            detected: alertResolved ? 0 : 1,
            investigating: 1,
            open_high_severity: alertResolved ? 0 : 1,
            resolved: alertResolved ? 1 : 0,
          },
          fraud_reports: { open: reportResolved ? 0 : 1, resolved: reportResolved ? 1 : 0 },
          blocked_devices: alertResolved ? 1 : 0,
        });
      }
      if (url.endsWith("/api/v1/admin/fraud/summary")) {
        return jsonResponse({
          by_alert_type: {
            IMPOSSIBLE_TRAVEL: alertResolved ? 0 : 1,
            MULTI_DEVICE: 1,
            UNEXPECTED_UNIT_IN_DELIVERY: 0,
            SCANNED_MISSING_UNIT: 0,
            SCANNED_PRE_RETAIL_UNIT: 0,
          },
          open_critical: alertResolved ? 0 : 1,
          open_high: 0,
          investigating: 1,
          fraud_escalations: 0,
        });
      }
      if (url.includes(`/api/v1/admin/alerts/${alertId}/scans`)) {
        return jsonResponse([
          {
            id: "cccccccc-7777-7777-7777-777777777777",
            qr_unit_id: UNIT_ID,
            source: "WEB_BEACON",
            scan_result: "VERIFIED_WARNING",
            device_id_hash: devHash,
            ip_prefix_hash: "iphash",
            region_code: "IN-MH-BOM",
            location_source: "IP",
            counted: true,
            exclusion_reason: null,
            is_blocked: alertResolved,
            created_at: "2026-12-19T09:20:00Z",
          },
        ]);
      }
      if (url.endsWith(`/api/v1/admin/alerts/${alertId}`) && method === "PATCH") {
        alertResolved = true;
        return jsonResponse({
          id: alertId,
          company_id: BRAND_ID,
          company_name: "Apex Pharma Ltd",
          qr_unit_id: UNIT_ID,
          shipment_id: null,
          alert_type: "IMPOSSIBLE_TRAVEL",
          severity: "CRITICAL",
          confidence: "HIGH",
          reason: "Geo-velocity clone across distant regions",
          status: "RESOLVED",
          disposition: "ATTACK_MANUFACTURED",
          assigned_to: null,
          resolution_reason: "Blocked clone fingerprint",
          detected_at: "2026-12-19T09:00:00Z",
          resolved_at: "2026-12-19T09:30:00Z",
          updated_at: "2026-12-19T09:30:00Z",
        });
      }
      if (url.includes("/api/v1/admin/alerts")) {
        return jsonResponse({
          items: [
            {
              id: alertId,
              company_id: BRAND_ID,
              company_name: "Apex Pharma Ltd",
              qr_unit_id: UNIT_ID,
              shipment_id: null,
              alert_type: "IMPOSSIBLE_TRAVEL",
              severity: "CRITICAL",
              confidence: "HIGH",
              reason: "Geo-velocity clone across distant regions",
              status: alertResolved ? "RESOLVED" : "DETECTED",
              disposition: alertResolved ? "ATTACK_MANUFACTURED" : null,
              assigned_to: null,
              resolution_reason: null,
              detected_at: "2026-12-19T09:00:00Z",
              resolved_at: null,
              updated_at: "2026-12-19T09:00:00Z",
            },
          ],
          next_cursor: null,
        });
      }
      if (url.endsWith(`/api/v1/admin/fraud-reports/${reportId}`) && method === "PATCH") {
        reportResolved = true;
        return jsonResponse({
          id: reportId,
          qr_unit_id: UNIT_ID,
          brand_company_id: BRAND_ID,
          brand_name: "Apex Pharma Ltd",
          reported_code_present: true,
          description: "Broken tamper seal on counter",
          status: "RESOLVED",
          created_at: "2026-12-19T09:10:00Z",
          updated_at: "2026-12-19T09:35:00Z",
        });
      }
      if (url.includes("/api/v1/admin/fraud-reports")) {
        return jsonResponse({
          items: [
            {
              id: reportId,
              qr_unit_id: UNIT_ID,
              brand_company_id: BRAND_ID,
              brand_name: "Apex Pharma Ltd",
              reported_code_present: true,
              description: "Broken tamper seal on counter",
              status: reportResolved ? "RESOLVED" : "OPEN",
              created_at: "2026-12-19T09:10:00Z",
              updated_at: "2026-12-19T09:10:00Z",
            },
          ],
          next_cursor: null,
        });
      }
      if (url.includes("/api/v1/admin/device-blocklist")) {
        return jsonResponse({ items: [], next_cursor: null });
      }
      if (url.includes("/api/v1/admin/support/escalations")) {
        return jsonResponse([]);
      }
      return jsonResponse({ items: [], next_cursor: null });
    });
    vi.stubGlobal("fetch", fetchMock);

    renderWithRoute("/admin");

    expect(await screen.findByText("Trust & Fraud Triage Console")).toBeTruthy();
    expect(screen.getByText("Active Threat Signal Mix")).toBeTruthy();
    expect(screen.getByText("Device Blocklist Control")).toBeTruthy();
    expect(screen.getByText("Selected Scan Timeline")).toBeTruthy();

    // Scan timeline loads for selected alert
    expect((await screen.findAllByText(/IN-MH-BOM/)).length).toBeGreaterThanOrEqual(1);

    // Block attacker device directly from selected alert
    const blockButtons = screen.getAllByRole("button", { name: /Block fp991a04de/i });
    fireEvent.click(blockButtons[0]!);
    fireEvent.change(screen.getByLabelText(/Audit Reason/i), {
      target: { value: "Verified synthetic clone scan" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Confirm Block & Resolve" }));
    expect(await screen.findByText(/Blocked device fp991a04de/i)).toBeTruthy();

    // Switch to OTP Reports tab and resolve report inline
    fireEvent.click(screen.getByRole("tab", { name: /OTP Reports/i }));
    fireEvent.click(screen.getByRole("button", { name: "Resolve Report" }));
    fireEvent.change(screen.getByLabelText(/Audit Reason/i), {
      target: { value: "Confirmed and closed claim" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Mark Resolved" }));
    expect(await screen.findByText(/marked RESOLVED/i)).toBeTruthy();
  });
});
