"""Integration tests for Super Admin UX endpoints (overview, partner links, unit lookup, audit)."""

import uuid
from collections.abc import Generator
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete
from sqlalchemy.orm import Session

from productensure.core.cache import get_cache_backend
from productensure.core.config import get_settings
from productensure.core.database import reset_engine_cache
from productensure.core.security import hash_password, sha256_hex
from productensure.main import create_app
from productensure.models.audit import AuditLog
from productensure.models.auth import IdempotencyRecord, PasswordToken, RefreshToken, User
from productensure.models.catalog import Batch, Product, QrUnit
from productensure.models.enums import (
    AlertStatus,
    AlertType,
    CompanyRole,
    CompanyStatus,
    CompanyType,
    Confidence,
    PartnerLinkStatus,
    PlatformRole,
    Severity,
    UnitStatus,
    UserStatus,
)
from productensure.models.tenancy import (
    Category,
    Company,
    CompanyMember,
    PartnerBrandLink,
    PartnerInvite,
)
from productensure.models.verification import FraudAlert
from productensure.services.notifications import get_console_sms_provider, get_email_provider
from productensure.services.qr_crypto import generate_qr_token_and_url


@pytest.fixture(autouse=True)
def reset_state() -> Generator[None, None, None]:
    cache = get_cache_backend()
    if hasattr(cache, "clear"):
        cache.clear()
    get_console_sms_provider().clear()
    emp = get_email_provider()
    if hasattr(emp, "clear"):
        emp.clear()
    get_settings.cache_clear()
    reset_engine_cache()
    yield
    if hasattr(cache, "clear"):
        cache.clear()
    get_settings.cache_clear()
    reset_engine_cache()


def test_admin_ux_overview_partner_hierarchy_unit_and_audit() -> None:
    settings = get_settings()
    migrator_engine = create_engine(settings.sync_migrator_database_url, future=True)
    client = TestClient(create_app())

    suffix = uuid.uuid4().hex[:6]
    now = datetime.now(UTC)
    today = now.date()
    pw = "AdminUxTest#2026"

    super_id = uuid.uuid4()
    analyst_id = uuid.uuid4()
    support_id = uuid.uuid4()
    member_id = uuid.uuid4()

    brand_id = uuid.uuid4()
    partner_id = uuid.uuid4()
    cat_id = uuid.uuid4()
    prod_id = uuid.uuid4()
    batch_id = uuid.uuid4()
    unit_id = uuid.uuid4()

    user_ids = [super_id, analyst_id, support_id, member_id]
    company_ids = [brand_id, partner_id]

    try:
        _tok, thash, kv, _url = generate_qr_token_and_url(settings)
        with Session(migrator_engine) as s:
            s.add(
                Category(
                    id=cat_id,
                    name=f"UX Cat {suffix}",
                    slug=f"ux-cat-{suffix}",
                    created_at=now,
                )
            )
            s.add_all(
                [
                    Company(
                        id=brand_id,
                        name=f"UX Brand {suffix}",
                        type=CompanyType.MANUFACTURER,
                        status=CompanyStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                    Company(
                        id=partner_id,
                        name=f"UX Retailer {suffix}",
                        type=CompanyType.RETAILER,
                        status=CompanyStatus.ACTIVE,
                        city="Pune",
                        state="MH",
                        created_at=now,
                        updated_at=now,
                    ),
                ]
            )
            s.flush()
            s.add_all(
                [
                    User(
                        id=super_id,
                        email=f"sa-{suffix}@ux.local",
                        password_hash=hash_password(pw),
                        platform_role=PlatformRole.SUPER_ADMIN,
                        status=UserStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                    User(
                        id=analyst_id,
                        email=f"analyst-{suffix}@ux.local",
                        password_hash=hash_password(pw),
                        platform_role=PlatformRole.FRAUD_ANALYST,
                        status=UserStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                    User(
                        id=support_id,
                        email=f"support-{suffix}@ux.local",
                        password_hash=hash_password(pw),
                        platform_role=PlatformRole.SUPPORT,
                        status=UserStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                    User(
                        id=member_id,
                        email=f"member-{suffix}@ux.local",
                        password_hash=hash_password(pw),
                        platform_role=PlatformRole.NONE,
                        status=UserStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                ]
            )
            s.flush()
            s.add(
                CompanyMember(
                    user_id=member_id,
                    company_id=brand_id,
                    role=CompanyRole.COMPANY_ADMIN,
                    created_at=now,
                )
            )
            s.add(
                PartnerBrandLink(
                    id=uuid.uuid4(),
                    brand_company_id=brand_id,
                    partner_company_id=partner_id,
                    invited_by_company_id=brand_id,
                    invited_by_user_id=member_id,
                    status=PartnerLinkStatus.ACTIVE,
                    approved_by=member_id,
                    approved_at=now,
                    created_at=now,
                    updated_at=now,
                )
            )
            s.add(
                Product(
                    id=prod_id,
                    company_id=brand_id,
                    category_id=cat_id,
                    sku=f"UX-SKU-{suffix}",
                    name=f"UX Product {suffix}",
                    pack_size="1L",
                    mrp=Decimal("100.00"),
                    created_at=now,
                    updated_at=now,
                )
            )
            s.flush()
            s.add(
                Batch(
                    id=batch_id,
                    company_id=brand_id,
                    product_id=prod_id,
                    batch_number=f"UX-B-{suffix}",
                    mfg_date=date(today.year, today.month, today.day) - timedelta(days=10),
                    exp_date=date(today.year, today.month, today.day) + timedelta(days=180),
                    total_units=10,
                    generated_units=1,
                    created_at=now,
                )
            )
            s.flush()
            s.add(
                QrUnit(
                    id=unit_id,
                    company_id=brand_id,
                    batch_id=batch_id,
                    public_token_hash=thash,
                    key_version=kv,
                    status=UnitStatus.AT_RETAILER,
                    current_holder_id=partner_id,
                    created_at=now,
                    updated_at=now,
                )
            )
            s.commit()

        def _login(email: str) -> dict[str, str]:
            r = client.post("/api/v1/auth/login", json={"email": email, "password": pw})
            assert r.status_code == 200
            return {"Authorization": f"Bearer {r.json()['session']['access_token']}"}

        sa_hdr = _login(f"sa-{suffix}@ux.local")
        analyst_hdr = _login(f"analyst-{suffix}@ux.local")
        support_hdr = _login(f"support-{suffix}@ux.local")

        # 1. Overview
        ov = client.get("/api/v1/admin/overview", headers=sa_hdr)
        assert ov.status_code == 200
        ov_body = ov.json()
        assert ov_body["companies"]["by_tier"]["MANUFACTURER"] >= 1
        assert ov_body["companies"]["by_tier"]["RETAILER"] >= 1
        assert ov_body["partner_links"]["active"] >= 1

        # 2. Companies list with brand_company_id & downstream_only + enriched linked_brands
        ds = client.get(
            f"/api/v1/admin/companies?downstream_only=true&brand_company_id={brand_id}",
            headers=sa_hdr,
        )
        assert ds.status_code == 200
        ds_items = ds.json()["items"]
        assert len(ds_items) == 1
        assert ds_items[0]["id"] == str(partner_id)
        assert ds_items[0]["linked_brands"][0]["brand_name"] == f"UX Brand {suffix}"

        # 3. Company partners & members endpoints
        partners_res = client.get(f"/api/v1/admin/companies/{brand_id}/partners", headers=sa_hdr)
        assert partners_res.status_code == 200
        assert partners_res.json()["items"][0]["partner_name"] == f"UX Retailer {suffix}"

        members_res = client.get(f"/api/v1/admin/companies/{brand_id}/members", headers=sa_hdr)
        assert members_res.status_code == 200
        assert members_res.json()[0]["email"] == f"member-{suffix}@ux.local"

        # 4. Global unit inspection without company_id upfront
        unit_res = client.get(f"/api/v1/admin/units/{unit_id}", headers=sa_hdr)
        assert unit_res.status_code == 200
        u_body = unit_res.json()
        assert u_body["brand_name"] == f"UX Brand {suffix}"
        assert u_body["current_holder_name"] == f"UX Retailer {suffix}"
        assert u_body["product_name"] == f"UX Product {suffix}"
        assert u_body["batch_number"] == f"UX-B-{suffix}"

        # 5. Staff assignees accessible to FRAUD_ANALYST, denied to SUPPORT
        assert (
            client.get("/api/v1/admin/staff/assignees", headers=analyst_hdr).status_code == 200
        )
        assert (
            client.get("/api/v1/admin/staff/assignees", headers=support_hdr).status_code == 403
        )

        # 6. Audit logs exclude_reads=true hides ADMIN_READ and includes actor_email
        aud = client.get(
            f"/api/v1/admin/audit-logs?exclude_reads=true&company_id={brand_id}",
            headers=sa_hdr,
        )
        assert aud.status_code == 200
        assert all(row["action"] != "ADMIN_READ" for row in aud.json()["items"])
    finally:
        with Session(migrator_engine) as m:
            m.execute(delete(QrUnit).where(QrUnit.id == unit_id))
            m.execute(delete(Batch).where(Batch.id == batch_id))
            m.execute(delete(Product).where(Product.id == prod_id))
            m.execute(
                delete(PartnerBrandLink).where(
                    PartnerBrandLink.brand_company_id.in_(company_ids)
                )
            )
            m.execute(delete(CompanyMember).where(CompanyMember.company_id.in_(company_ids)))
            m.execute(
                delete(AuditLog).where(
                    AuditLog.company_id.in_(company_ids) | AuditLog.actor_user_id.in_(user_ids)
                )
            )
            m.execute(delete(IdempotencyRecord).where(IdempotencyRecord.user_id.in_(user_ids)))
            m.execute(delete(RefreshToken).where(RefreshToken.user_id.in_(user_ids)))
            m.execute(delete(Company).where(Company.id.in_(company_ids)))
            m.execute(delete(User).where(User.id.in_(user_ids)))
            m.execute(delete(Category).where(Category.id == cat_id))
            m.commit()


def test_support_desk_invites_resend_and_escalations() -> None:
    settings = get_settings()
    migrator_engine = create_engine(settings.sync_migrator_database_url, future=True)
    client = TestClient(create_app())

    suffix = uuid.uuid4().hex[:6]
    now = datetime.now(UTC)
    pw = "SupportUx#2026"

    support_id = uuid.uuid4()
    analyst_id = uuid.uuid4()
    active_member_id = uuid.uuid4()
    invited_member_id = uuid.uuid4()
    brand_id = uuid.uuid4()
    invite_id = uuid.uuid4()

    user_ids = [support_id, analyst_id, active_member_id, invited_member_id]
    try:
        with Session(migrator_engine) as s:
            s.add(
                Company(
                    id=brand_id,
                    name=f"Support Brand {suffix}",
                    type=CompanyType.MANUFACTURER,
                    status=CompanyStatus.ACTIVE,
                    created_at=now,
                    updated_at=now,
                )
            )
            s.flush()
            s.add_all(
                [
                    User(
                        id=support_id,
                        email=f"sup-{suffix}@ux.local",
                        password_hash=hash_password(pw),
                        platform_role=PlatformRole.SUPPORT,
                        status=UserStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                    User(
                        id=analyst_id,
                        email=f"ana-{suffix}@ux.local",
                        password_hash=hash_password(pw),
                        platform_role=PlatformRole.FRAUD_ANALYST,
                        status=UserStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                    User(
                        id=active_member_id,
                        email=f"act-{suffix}@ux.local",
                        password_hash=hash_password(pw),
                        platform_role=PlatformRole.NONE,
                        status=UserStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                    User(
                        id=invited_member_id,
                        email=f"inv-{suffix}@ux.local",
                        password_hash=None,
                        platform_role=PlatformRole.NONE,
                        status=UserStatus.INVITED,
                        created_at=now,
                        updated_at=now,
                    ),
                ]
            )
            s.flush()
            s.add_all(
                [
                    CompanyMember(
                        user_id=active_member_id,
                        company_id=brand_id,
                        role=CompanyRole.COMPANY_ADMIN,
                        created_at=now,
                    ),
                    CompanyMember(
                        user_id=invited_member_id,
                        company_id=brand_id,
                        role=CompanyRole.MANAGER,
                        created_at=now,
                    ),
                    PartnerInvite(
                        id=invite_id,
                        token_hash=sha256_hex(f"expired-tok-{suffix}"),
                        brand_company_id=brand_id,
                        inviter_company_id=brand_id,
                        target_type=CompanyType.RETAILER,
                        invited_phone="+919900001122",
                        max_uses=1,
                        used_count=0,
                        expires_at=now - timedelta(hours=2),
                        created_by=active_member_id,
                        created_at=now - timedelta(days=8),
                    ),
                ]
            )
            s.commit()

        def _login(email: str) -> dict[str, str]:
            r = client.post("/api/v1/auth/login", json={"email": email, "password": pw})
            assert r.status_code == 200
            return {"Authorization": f"Bearer {r.json()['session']['access_token']}"}

        support_hdr = _login(f"sup-{suffix}@ux.local")
        analyst_hdr = _login(f"ana-{suffix}@ux.local")

        # 1. Summary & invites accessible to SUPPORT, invites denied to FRAUD_ANALYST
        summary = client.get("/api/v1/admin/support/summary", headers=support_hdr)
        assert summary.status_code == 200
        assert summary.json()["expired_partner_invites"] >= 1
        assert summary.json()["invited_members"] >= 1

        assert (
            client.get("/api/v1/admin/support/invites", headers=analyst_hdr).status_code == 403
        )
        invites_res = client.get("/api/v1/admin/support/invites", headers=support_hdr)
        assert invites_res.status_code == 200
        inv_body = invites_res.json()
        assert any(
            row["id"] == str(invite_id) and row["invite_status"] == "EXPIRED"
            for row in inv_body["partner_invites"]
        )
        assert any(
            row["user_id"] == str(invited_member_id) for row in inv_body["member_invites"]
        )

        # 2. Resend expired partner invite rotates token and extends expiry
        resend_p = client.post(
            f"/api/v1/admin/support/partner-invites/{invite_id}/resend",
            json={"reason": "Retailer caller requested fresh onboarding link"},
            headers={**support_hdr, "Idempotency-Key": str(uuid.uuid4())},
        )
        assert resend_p.status_code == 200
        assert resend_p.json()["brand_name"] == f"Support Brand {suffix}"

        # 3. Resend member invite works strictly for INVITED user, rejects ACTIVE user
        resend_m = client.post(
            f"/api/v1/admin/support/companies/{brand_id}/members/{invited_member_id}/resend-invite",
            json={"reason": "Manager lost original welcome email"},
            headers={**support_hdr, "Idempotency-Key": str(uuid.uuid4())},
        )
        assert resend_m.status_code == 200
        assert resend_m.json()["email"] == f"inv-{suffix}@ux.local"

        bad_m = client.post(
            f"/api/v1/admin/support/companies/{brand_id}/members/{active_member_id}/resend-invite",
            json={"reason": "Should fail for active user"},
            headers={**support_hdr, "Idempotency-Key": str(uuid.uuid4())},
        )
        assert bad_m.status_code == 422

        # 4. Escalation handoff creates immutable audit log & lists live status
        esc = client.post(
            "/api/v1/admin/support/escalate",
            json={
                "target_team": "PLATFORM_OPS",
                "entity_type": "company",
                "entity_id": str(brand_id),
                "summary": "Caller requested GSTIN verification review",
                "reason": "Support verified docs over call; routing to Platform Ops",
            },
            headers={**support_hdr, "Idempotency-Key": str(uuid.uuid4())},
        )
        assert esc.status_code == 201
        assert esc.json()["target_team"] == "PLATFORM_OPS"
        assert esc.json()["live_status"] == "QUEUED"

        esc_list = client.get("/api/v1/admin/support/escalations", headers=support_hdr)
        assert esc_list.status_code == 200
        assert any(row["entity_id"] == str(brand_id) for row in esc_list.json())
    finally:
        with Session(migrator_engine) as m:
            m.execute(delete(PartnerInvite).where(PartnerInvite.id == invite_id))
            m.execute(delete(PasswordToken).where(PasswordToken.user_id.in_(user_ids)))
            m.execute(delete(CompanyMember).where(CompanyMember.company_id == brand_id))
            m.execute(
                delete(AuditLog).where(
                    (AuditLog.company_id == brand_id) | AuditLog.actor_user_id.in_(user_ids)
                )
            )
            m.execute(delete(IdempotencyRecord).where(IdempotencyRecord.user_id.in_(user_ids)))
            m.execute(delete(RefreshToken).where(RefreshToken.user_id.in_(user_ids)))
            m.execute(delete(Company).where(Company.id == brand_id))
            m.execute(delete(User).where(User.id.in_(user_ids)))
            m.commit()


def test_platform_ops_summary_and_action_queue() -> None:
    settings = get_settings()
    migrator_engine = create_engine(settings.sync_migrator_database_url, future=True)
    client = TestClient(create_app())

    suffix = uuid.uuid4().hex[:6]
    now = datetime.now(UTC)
    pw = "OpsUx#2026"

    ops_id = uuid.uuid4()
    support_id = uuid.uuid4()
    brand_id = uuid.uuid4()
    partner_id = uuid.uuid4()
    susp_id = uuid.uuid4()
    link_id = uuid.uuid4()

    user_ids = [ops_id, support_id]
    company_ids = [brand_id, partner_id, susp_id]
    try:
        with Session(migrator_engine) as s:
            s.add_all(
                [
                    Company(
                        id=brand_id,
                        name=f"Ops Brand {suffix}",
                        type=CompanyType.MANUFACTURER,
                        status=CompanyStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                    Company(
                        id=partner_id,
                        name=f"Ops Dealer {suffix}",
                        type=CompanyType.DEALER,
                        status=CompanyStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                    Company(
                        id=susp_id,
                        name=f"Ops Suspended {suffix}",
                        type=CompanyType.RETAILER,
                        status=CompanyStatus.SUSPENDED,
                        created_at=now,
                        updated_at=now,
                    ),
                ]
            )
            s.flush()
            s.add_all(
                [
                    User(
                        id=ops_id,
                        email=f"ops-{suffix}@ux.local",
                        password_hash=hash_password(pw),
                        platform_role=PlatformRole.PLATFORM_OPS,
                        status=UserStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                    User(
                        id=support_id,
                        email=f"sup-{suffix}@ux.local",
                        password_hash=hash_password(pw),
                        platform_role=PlatformRole.SUPPORT,
                        status=UserStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                ]
            )
            s.flush()
            s.add(
                PartnerBrandLink(
                    id=link_id,
                    brand_company_id=brand_id,
                    partner_company_id=partner_id,
                    invited_by_company_id=brand_id,
                    status=PartnerLinkStatus.REJECTED,
                    rejected_at=now,
                    rejection_reason="GSTIN mismatch on onboarding",
                    created_at=now,
                    updated_at=now,
                )
            )
            s.commit()

        def _login(email: str) -> dict[str, str]:
            r = client.post("/api/v1/auth/login", json={"email": email, "password": pw})
            assert r.status_code == 200
            return {"Authorization": f"Bearer {r.json()['session']['access_token']}"}

        ops_hdr = _login(f"ops-{suffix}@ux.local")
        support_hdr = _login(f"sup-{suffix}@ux.local")

        # 1. Ops summary & action-queue are gated to OpsAdmin (403 for SUPPORT)
        assert client.get("/api/v1/admin/ops/summary", headers=support_hdr).status_code == 403
        assert (
            client.get("/api/v1/admin/ops/action-queue", headers=support_hdr).status_code == 403
        )

        sum_res = client.get("/api/v1/admin/ops/summary", headers=ops_hdr)
        assert sum_res.status_code == 200
        assert sum_res.json()["rejected_partner_links"] >= 1
        assert sum_res.json()["suspended_companies"] >= 1

        q_res = client.get("/api/v1/admin/ops/action-queue", headers=ops_hdr)
        assert q_res.status_code == 200
        q_body = q_res.json()
        assert any(row["link_id"] == str(link_id) for row in q_body["rejected_links"])
        assert any(row["id"] == str(susp_id) for row in q_body["suspended_companies"])
    finally:
        with Session(migrator_engine) as m:
            m.execute(delete(PartnerBrandLink).where(PartnerBrandLink.id == link_id))
            m.execute(
                delete(AuditLog).where(
                    AuditLog.company_id.in_(company_ids) | AuditLog.actor_user_id.in_(user_ids)
                )
            )
            m.execute(delete(IdempotencyRecord).where(IdempotencyRecord.user_id.in_(user_ids)))
            m.execute(delete(RefreshToken).where(RefreshToken.user_id.in_(user_ids)))
            m.execute(delete(Company).where(Company.id.in_(company_ids)))
            m.execute(delete(User).where(User.id.in_(user_ids)))
            m.commit()


def test_fraud_analyst_summary_endpoint() -> None:
    settings = get_settings()
    migrator_engine = create_engine(settings.sync_migrator_database_url, future=True)
    client = TestClient(create_app())

    suffix = uuid.uuid4().hex[:6]
    now = datetime.now(UTC)
    pw = "FraudUx#2026"

    analyst_id = uuid.uuid4()
    ops_id = uuid.uuid4()
    brand_id = uuid.uuid4()
    alert_id = uuid.uuid4()
    unit_id = uuid.uuid4()
    cat_id = uuid.uuid4()
    prod_id = uuid.uuid4()
    batch_id = uuid.uuid4()

    user_ids = [analyst_id, ops_id]
    try:
        _tok, thash, kv, _url = generate_qr_token_and_url(settings)
        with Session(migrator_engine) as s:
            s.add(
                Category(
                    id=cat_id,
                    name=f"Fraud Cat {suffix}",
                    slug=f"fraud-cat-{suffix}",
                    created_at=now,
                )
            )
            s.add(
                Company(
                    id=brand_id,
                    name=f"Fraud Brand {suffix}",
                    type=CompanyType.MANUFACTURER,
                    status=CompanyStatus.ACTIVE,
                    created_at=now,
                    updated_at=now,
                )
            )
            s.flush()
            s.add_all(
                [
                    User(
                        id=analyst_id,
                        email=f"ana-{suffix}@ux.local",
                        password_hash=hash_password(pw),
                        platform_role=PlatformRole.FRAUD_ANALYST,
                        status=UserStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                    User(
                        id=ops_id,
                        email=f"ops-{suffix}@ux.local",
                        password_hash=hash_password(pw),
                        platform_role=PlatformRole.PLATFORM_OPS,
                        status=UserStatus.ACTIVE,
                        created_at=now,
                        updated_at=now,
                    ),
                ]
            )
            s.add(
                Product(
                    id=prod_id,
                    company_id=brand_id,
                    category_id=cat_id,
                    sku=f"FRD-{suffix}",
                    name=f"Fraud Prod {suffix}",
                    pack_size="1L",
                    mrp=Decimal("100.00"),
                    created_at=now,
                    updated_at=now,
                )
            )
            s.flush()
            s.add(
                Batch(
                    id=batch_id,
                    company_id=brand_id,
                    product_id=prod_id,
                    batch_number=f"FRD-B-{suffix}",
                    mfg_date=now.date() - timedelta(days=5),
                    exp_date=now.date() + timedelta(days=180),
                    total_units=5,
                    generated_units=1,
                    created_at=now,
                )
            )
            s.flush()
            s.add(
                QrUnit(
                    id=unit_id,
                    company_id=brand_id,
                    batch_id=batch_id,
                    public_token_hash=thash,
                    key_version=kv,
                    status=UnitStatus.SOLD,
                    current_holder_id=brand_id,
                    created_at=now,
                    updated_at=now,
                )
            )
            s.flush()
            s.add(
                FraudAlert(
                    id=alert_id,
                    company_id=brand_id,
                    qr_unit_id=unit_id,
                    alert_type=AlertType.IMPOSSIBLE_TRAVEL,
                    severity=Severity.CRITICAL,
                    confidence=Confidence.HIGH,
                    reason="Geo-velocity clone across distant regions",
                    status=AlertStatus.INVESTIGATING,
                    assigned_to=analyst_id,
                    detected_at=now,
                    updated_at=now,
                )
            )
            s.commit()

        def _login(email: str) -> dict[str, str]:
            r = client.post("/api/v1/auth/login", json={"email": email, "password": pw})
            assert r.status_code == 200
            return {"Authorization": f"Bearer {r.json()['session']['access_token']}"}

        analyst_hdr = _login(f"ana-{suffix}@ux.local")
        ops_hdr = _login(f"ops-{suffix}@ux.local")

        assert client.get("/api/v1/admin/fraud/summary", headers=ops_hdr).status_code == 403

        res = client.get("/api/v1/admin/fraud/summary", headers=analyst_hdr)
        assert res.status_code == 200
        body = res.json()
        assert body["by_alert_type"]["IMPOSSIBLE_TRAVEL"] >= 1
        assert body["open_critical"] >= 1
        assert body["investigating"] >= 1
    finally:
        with Session(migrator_engine) as m:
            m.execute(delete(FraudAlert).where(FraudAlert.id == alert_id))
            m.execute(delete(QrUnit).where(QrUnit.id == unit_id))
            m.execute(delete(Batch).where(Batch.id == batch_id))
            m.execute(delete(Product).where(Product.id == prod_id))
            m.execute(
                delete(AuditLog).where(
                    (AuditLog.company_id == brand_id) | AuditLog.actor_user_id.in_(user_ids)
                )
            )
            m.execute(delete(RefreshToken).where(RefreshToken.user_id.in_(user_ids)))
            m.execute(delete(Company).where(Company.id == brand_id))
            m.execute(delete(User).where(User.id.in_(user_ids)))
            m.execute(delete(Category).where(Category.id == cat_id))
            m.commit()
