"""Integration tests for signed Master Carton QR labels and public verify routes."""

import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal

from fastapi.testclient import TestClient
from sqlalchemy import create_engine, delete, select, update
from sqlalchemy.orm import Session

from productensure.core.config import get_settings
from productensure.core.security import hash_password
from productensure.main import create_app
from productensure.models.audit import AuditLog, UnitStatusEvent
from productensure.models.auth import RefreshToken, User
from productensure.models.catalog import Batch, Product, QrUnit
from productensure.models.enums import (
    ActorType,
    CompanyRole,
    CompanyStatus,
    CompanyType,
    PartnerLinkStatus,
    PlatformRole,
    UnitAction,
    UnitStatus,
    UserStatus,
)
from productensure.models.supply_chain import (
    Inventory,
    InventoryEvent,
    Package,
    Shipment,
    ShipmentItem,
    ShipmentPackage,
)
from productensure.models.tenancy import Category, Company, CompanyMember, PartnerBrandLink
from productensure.services.qr_crypto import generate_qr_token_and_url


def _login_headers(client: TestClient, email: str, password: str) -> dict[str, str]:
    resp = client.post(
        "/api/v1/auth/login",
        json={"email": email, "password": password},
    )
    assert resp.status_code == 200, resp.text
    token = resp.json()["session"]["access_token"]
    return {"Authorization": f"Bearer {token}"}


def test_master_carton_signed_qr_label_legacy_upgrade_and_scan_accept() -> None:
    """Verify pack-batch, label.pdf, legacy package upgrade, container dispatch, and scan-accept."""
    get_settings.cache_clear()
    settings = get_settings()
    migrator_engine = create_engine(settings.sync_migrator_database_url, future=True)
    app = create_app()

    suffix = uuid.uuid4().hex[:6]
    now = datetime.now(UTC)
    today = now.date()

    cat_id = uuid.uuid4()
    mfr_id = uuid.uuid4()
    dst_id = uuid.uuid4()
    mfr_uid = uuid.uuid4()
    dst_uid = uuid.uuid4()
    prod_id = uuid.uuid4()
    batch_id = uuid.uuid4()

    mfr_email = f"pkg-mfr-{suffix}@example.com"
    dst_email = f"pkg-dst-{suffix}@example.com"
    pw = "StrongTestPw!2026"

    with Session(migrator_engine) as s:
        s.add(Category(id=cat_id, name=f"PkgCat-{suffix}", slug=f"pkg-cat-{suffix}"))
        s.flush()
        s.add_all(
            [
                Company(
                    id=mfr_id,
                    name=f"PkgMfr-{suffix}",
                    type=CompanyType.MANUFACTURER,
                    status=CompanyStatus.ACTIVE,
                    country="India",
                    city="Mumbai",
                    state="Maharashtra",
                ),
                Company(
                    id=dst_id,
                    name=f"PkgDst-{suffix}",
                    type=CompanyType.DISTRIBUTOR,
                    status=CompanyStatus.ACTIVE,
                    country="India",
                    city="Pune",
                    state="Maharashtra",
                ),
            ]
        )
        s.add_all(
            [
                User(
                    id=mfr_uid,
                    email=mfr_email,
                    password_hash=hash_password(pw),
                    platform_role=PlatformRole.NONE,
                    status=UserStatus.ACTIVE,
                ),
                User(
                    id=dst_uid,
                    email=dst_email,
                    password_hash=hash_password(pw),
                    platform_role=PlatformRole.NONE,
                    status=UserStatus.ACTIVE,
                ),
            ]
        )
        s.flush()
        s.add_all(
            [
                CompanyMember(
                    user_id=mfr_uid,
                    company_id=mfr_id,
                    role=CompanyRole.COMPANY_ADMIN,
                ),
                CompanyMember(
                    user_id=dst_uid,
                    company_id=dst_id,
                    role=CompanyRole.COMPANY_ADMIN,
                ),
                PartnerBrandLink(
                    id=uuid.uuid4(),
                    brand_company_id=mfr_id,
                    partner_company_id=dst_id,
                    status=PartnerLinkStatus.ACTIVE,
                    approved_at=now,
                ),
                Product(
                    id=prod_id,
                    company_id=mfr_id,
                    category_id=cat_id,
                    name=f"Biscuit-{suffix}",
                    sku=f"SKU-{suffix}",
                    mrp=Decimal("50.00"),
                ),
            ]
        )
        s.flush()
        s.add(
            Batch(
                id=batch_id,
                company_id=mfr_id,
                product_id=prod_id,
                batch_number=f"BAT-{suffix}",
                mfg_date=today - timedelta(days=2),
                exp_date=date(2028, 12, 31),
                total_units=10,
                generated_units=10,
            )
        )
        s.flush()
        unit_events: list[UnitStatusEvent] = []
        for _ in range(10):
            _tok, thash, kv, _url = generate_qr_token_and_url(settings)
            uid = uuid.uuid4()
            s.add(
                QrUnit(
                    id=uid,
                    company_id=mfr_id,
                    batch_id=batch_id,
                    public_token_hash=thash,
                    key_version=kv,
                    status=UnitStatus.MANUFACTURED,
                    current_holder_id=mfr_id,
                )
            )
            unit_events.append(
                UnitStatusEvent(
                    id=uuid.uuid4(),
                    qr_unit_id=uid,
                    previous_status=None,
                    new_status=UnitStatus.MANUFACTURED,
                    action=UnitAction.GENERATE,
                    actor_type=ActorType.SYSTEM,
                    actor_user_id=mfr_uid,
                    company_id=mfr_id,
                )
            )
        s.flush()
        s.add_all(unit_events)
        s.commit()

    try:
        with TestClient(app) as client:
            mfr_hdrs = _login_headers(client, mfr_email, pw)
            dst_hdrs = _login_headers(client, dst_email, pw)

            # 1. Pack 10 units into 2 Inner Boxes and 1 Master Carton
            r_pack = client.post(
                "/api/v1/packages/pack-batch",
                headers=mfr_hdrs,
                json={
                    "batch_id": str(batch_id),
                    "total_units": 10,
                    "units_per_inner_box": 5,
                    "inner_boxes_per_master_carton": 2,
                },
            )
            assert r_pack.status_code == 201, r_pack.text
            pack_data = r_pack.json()
            assert len(pack_data["master_cartons"]) == 1
            carton = pack_data["master_cartons"][0]
            carton_id = carton["id"]
            assert carton["qr_url"]
            assert "/p/" in carton["qr_url"]

            # 2. Simulate legacy carton row with random token hash; label.pdf should upgrade cleanly
            with Session(migrator_engine) as s:
                s.execute(
                    update(Package)
                    .where(Package.id == uuid.UUID(carton_id))
                    .values(public_token_hash=f"legacy-random-{suffix}")
                )
                s.commit()

            r_pdf = client.get(f"/api/v1/packages/{carton_id}/label.pdf", headers=mfr_hdrs)
            assert r_pdf.status_code == 200
            assert r_pdf.content.startswith(b"%PDF-")

            r_detail = client.get(f"/api/v1/packages/{carton_id}", headers=mfr_hdrs)
            assert r_detail.status_code == 200
            upgraded_qr_url = r_detail.json()["qr_url"]
            assert upgraded_qr_url
            assert "/p/" in upgraded_qr_url
            assert carton["package_code"] not in upgraded_qr_url

            # 3. Dispatch Master Carton inside a Container Truck
            r_disp = client.post(
                "/api/v1/packages/dispatch-container",
                headers=mfr_hdrs,
                json={
                    "shipments": [
                        {
                            "receiver_company_id": str(dst_id),
                            "package_ids": [carton_id],
                            "unit_ids": [],
                        }
                    ]
                },
            )
            assert r_disp.status_code == 201, r_disp.text
            assert "/p/" in r_disp.json()["container"]["qr_url"]

            # 4. Accept Master Carton using its signed qr_url
            r_acc = client.post(
                "/api/v1/packages/scan-accept",
                headers=dst_hdrs,
                json={"qr_code": upgraded_qr_url},
            )
            assert r_acc.status_code == 200, r_acc.text
            acc_data = r_acc.json()
            assert acc_data["package_code"] == carton["package_code"]
            assert acc_data["accepted_units"] == 10

            # 5. Public verify navigation routes & CSP checks
            r_root = client.get("/", follow_redirects=False)
            assert r_root.status_code == 307
            assert r_root.headers["location"] == "/app/"

            for p in ["/app/", f"/p/{carton['package_code']}", "/static/verify/zxing-qr.min.js"]:
                res = client.get(p)
                assert res.status_code == 200, p
                if p != "/static/verify/zxing-qr.min.js":
                    assert 'style="' not in res.text
                    assert "<script>" not in res.text
    finally:
        with Session(migrator_engine) as s:
            ship_ids = list(
                s.scalars(
                    select(Shipment.id).where(Shipment.brand_company_id == mfr_id)
                ).all()
            )
            pkg_ids = list(
                s.scalars(
                    select(Package.id).where(
                        (Package.company_id == mfr_id)
                        | (Package.current_holder_id.in_([mfr_id, dst_id]))
                    )
                ).all()
            )
            unit_ids = list(
                s.scalars(select(QrUnit.id).where(QrUnit.batch_id == batch_id)).all()
            )
            inv_ids = list(
                s.scalars(
                    select(Inventory.id).where(Inventory.company_id.in_([mfr_id, dst_id]))
                ).all()
            )
            if inv_ids:
                s.execute(delete(InventoryEvent).where(InventoryEvent.inventory_id.in_(inv_ids)))
                s.execute(delete(Inventory).where(Inventory.id.in_(inv_ids)))
            if ship_ids:
                s.execute(delete(ShipmentPackage).where(ShipmentPackage.shipment_id.in_(ship_ids)))
                s.execute(delete(ShipmentItem).where(ShipmentItem.shipment_id.in_(ship_ids)))
            if unit_ids:
                s.execute(
                    update(QrUnit)
                    .where(QrUnit.id.in_(unit_ids))
                    .values(current_shipment_id=None, package_id=None)
                )
                s.execute(delete(UnitStatusEvent).where(UnitStatusEvent.qr_unit_id.in_(unit_ids)))
            if ship_ids:
                s.execute(delete(Shipment).where(Shipment.id.in_(ship_ids)))
            if pkg_ids:
                s.execute(
                    update(Package).where(Package.id.in_(pkg_ids)).values(parent_package_id=None)
                )
                s.execute(delete(Package).where(Package.id.in_(pkg_ids)))
            if unit_ids:
                s.execute(delete(QrUnit).where(QrUnit.id.in_(unit_ids)))
            s.execute(delete(AuditLog).where(AuditLog.company_id.in_([mfr_id, dst_id])))
            s.execute(delete(Batch).where(Batch.id == batch_id))
            s.execute(delete(Product).where(Product.id == prod_id))
            s.execute(delete(PartnerBrandLink).where(PartnerBrandLink.brand_company_id == mfr_id))
            s.execute(delete(CompanyMember).where(CompanyMember.company_id.in_([mfr_id, dst_id])))
            s.execute(delete(RefreshToken).where(RefreshToken.user_id.in_([mfr_uid, dst_uid])))
            s.execute(delete(User).where(User.id.in_([mfr_uid, dst_uid])))
            s.execute(delete(Company).where(Company.id.in_([mfr_id, dst_id])))
            s.execute(delete(Category).where(Category.id == cat_id))
            s.commit()


def test_distributor_container_dispatch_includes_brand_in_shipment_response() -> None:
    """Verify downstream container dispatch serializes brand != sender cleanly."""
    get_settings.cache_clear()
    settings = get_settings()
    migrator_engine = create_engine(settings.sync_migrator_database_url, future=True)
    app = create_app()

    suffix = uuid.uuid4().hex[:6]
    now = datetime.now(UTC)
    today = now.date()

    cat_id = uuid.uuid4()
    mfr_id = uuid.uuid4()
    dst_id = uuid.uuid4()
    dlr_id = uuid.uuid4()
    mfr_uid = uuid.uuid4()
    dst_uid = uuid.uuid4()
    dlr_uid = uuid.uuid4()
    prod_id = uuid.uuid4()
    batch_id = uuid.uuid4()

    mfr_email = f"dist-mfr-{suffix}@example.com"
    dst_email = f"dist-dst-{suffix}@example.com"
    dlr_email = f"dist-dlr-{suffix}@example.com"
    pw = "StrongTestPw!2026"

    with Session(migrator_engine) as s:
        s.add(Category(id=cat_id, name=f"DistCat-{suffix}", slug=f"dist-cat-{suffix}"))
        s.flush()
        s.add_all(
            [
                Company(
                    id=mfr_id,
                    name=f"DistMfr-{suffix}",
                    type=CompanyType.MANUFACTURER,
                    status=CompanyStatus.ACTIVE,
                    country="India",
                    city="Mumbai",
                    state="Maharashtra",
                ),
                Company(
                    id=dst_id,
                    name=f"DistDst-{suffix}",
                    type=CompanyType.DISTRIBUTOR,
                    status=CompanyStatus.ACTIVE,
                    country="India",
                    city="Pune",
                    state="Maharashtra",
                ),
                Company(
                    id=dlr_id,
                    name=f"DistDlr-{suffix}",
                    type=CompanyType.DEALER,
                    status=CompanyStatus.ACTIVE,
                    country="India",
                    city="Tuni",
                    state="Andhra Pradesh",
                ),
            ]
        )
        s.add_all(
            [
                User(
                    id=mfr_uid,
                    email=mfr_email,
                    password_hash=hash_password(pw),
                    platform_role=PlatformRole.NONE,
                    status=UserStatus.ACTIVE,
                ),
                User(
                    id=dst_uid,
                    email=dst_email,
                    password_hash=hash_password(pw),
                    platform_role=PlatformRole.NONE,
                    status=UserStatus.ACTIVE,
                ),
                User(
                    id=dlr_uid,
                    email=dlr_email,
                    password_hash=hash_password(pw),
                    platform_role=PlatformRole.NONE,
                    status=UserStatus.ACTIVE,
                ),
            ]
        )
        s.flush()
        s.add_all(
            [
                CompanyMember(
                    user_id=mfr_uid,
                    company_id=mfr_id,
                    role=CompanyRole.COMPANY_ADMIN,
                ),
                CompanyMember(
                    user_id=dst_uid,
                    company_id=dst_id,
                    role=CompanyRole.COMPANY_ADMIN,
                ),
                CompanyMember(
                    user_id=dlr_uid,
                    company_id=dlr_id,
                    role=CompanyRole.COMPANY_ADMIN,
                ),
                PartnerBrandLink(
                    id=uuid.uuid4(),
                    brand_company_id=mfr_id,
                    partner_company_id=dst_id,
                    status=PartnerLinkStatus.ACTIVE,
                    approved_at=now,
                ),
                PartnerBrandLink(
                    id=uuid.uuid4(),
                    brand_company_id=mfr_id,
                    partner_company_id=dlr_id,
                    status=PartnerLinkStatus.ACTIVE,
                    approved_at=now,
                ),
                Product(
                    id=prod_id,
                    company_id=mfr_id,
                    category_id=cat_id,
                    name=f"Widget-{suffix}",
                    sku=f"WSKU-{suffix}",
                    mrp=Decimal("50.00"),
                ),
            ]
        )
        s.flush()
        s.add(
            Batch(
                id=batch_id,
                company_id=mfr_id,
                product_id=prod_id,
                batch_number=f"WBAT-{suffix}",
                mfg_date=today - timedelta(days=2),
                exp_date=date(2028, 12, 31),
                total_units=4,
                generated_units=4,
            )
        )
        s.flush()
        unit_events: list[UnitStatusEvent] = []
        for _ in range(4):
            _tok, thash, kv, _url = generate_qr_token_and_url(settings)
            uid = uuid.uuid4()
            s.add(
                QrUnit(
                    id=uid,
                    company_id=mfr_id,
                    batch_id=batch_id,
                    public_token_hash=thash,
                    key_version=kv,
                    status=UnitStatus.MANUFACTURED,
                    current_holder_id=mfr_id,
                )
            )
            unit_events.append(
                UnitStatusEvent(
                    id=uuid.uuid4(),
                    qr_unit_id=uid,
                    previous_status=None,
                    new_status=UnitStatus.MANUFACTURED,
                    action=UnitAction.GENERATE,
                    actor_type=ActorType.SYSTEM,
                    actor_user_id=mfr_uid,
                    company_id=mfr_id,
                )
            )
        s.flush()
        s.add_all(unit_events)
        s.commit()

    try:
        with TestClient(app) as client:
            mfr_hdrs = _login_headers(client, mfr_email, pw)
            dst_hdrs = _login_headers(client, dst_email, pw)
            dlr_hdrs = _login_headers(client, dlr_email, pw)

            # Manufacturer packs 4 units into boxes -> master carton -> pallet,
            # then dispatches to Distributor
            r_pack = client.post(
                "/api/v1/packages/pack-batch",
                headers=mfr_hdrs,
                json={
                    "batch_id": str(batch_id),
                    "total_units": 4,
                    "units_per_inner_box": 2,
                    "inner_boxes_per_master_carton": 2,
                },
            )
            assert r_pack.status_code == 201, r_pack.text
            carton_id = r_pack.json()["master_cartons"][0]["id"]

            r_pallet = client.post(
                "/api/v1/packages/pack",
                headers=mfr_hdrs,
                json={
                    "package_type": "PALLET",
                    "child_ids": [carton_id],
                },
            )
            assert r_pallet.status_code == 201, r_pallet.text
            pallet = r_pallet.json()
            pallet_id = pallet["id"]
            pallet_qr_url = pallet["qr_url"]

            r_mfr_disp = client.post(
                "/api/v1/packages/dispatch-container",
                headers=mfr_hdrs,
                json={
                    "shipments": [
                        {
                            "receiver_company_id": str(dst_id),
                            "package_ids": [pallet_id],
                            "unit_ids": [],
                        }
                    ]
                },
            )
            assert r_mfr_disp.status_code == 201, r_mfr_disp.text

            # Distributor verifies/accepts pallet via scan-accept -> IN_CUSTODY
            r_dst_acc = client.post(
                "/api/v1/packages/scan-accept",
                headers=dst_hdrs,
                json={"qr_code": pallet_qr_url},
            )
            assert r_dst_acc.status_code == 200, r_dst_acc.text
            assert r_dst_acc.json()["accepted_units"] == 4

            # Distributor dispatches the verified pallet downstream to Dealer
            r_dst_disp = client.post(
                "/api/v1/packages/dispatch-container",
                headers=dst_hdrs,
                json={
                    "shipments": [
                        {
                            "receiver_company_id": str(dlr_id),
                            "package_ids": [pallet_id],
                            "unit_ids": [],
                        }
                    ]
                },
            )
            assert r_dst_disp.status_code == 201, r_dst_disp.text
            disp_data = r_dst_disp.json()
            assert len(disp_data["shipments"]) == 1
            ship = disp_data["shipments"][0]
            assert ship["brand"]["id"] == str(mfr_id)
            assert ship["sender"]["id"] == str(dst_id)
            assert ship["receiver"]["id"] == str(dlr_id)
            assert ship["expected_qty"] == 4

            # Dealer accepts the pallet
            r_dlr_acc = client.post(
                "/api/v1/packages/scan-accept",
                headers=dlr_hdrs,
                json={"qr_code": pallet_qr_url},
            )
            assert r_dlr_acc.status_code == 200, r_dlr_acc.text
            assert r_dlr_acc.json()["accepted_units"] == 4
    finally:
        with Session(migrator_engine) as s:
            ship_ids = list(
                s.scalars(
                    select(Shipment.id).where(Shipment.brand_company_id == mfr_id)
                ).all()
            )
            pkg_ids = list(
                s.scalars(
                    select(Package.id).where(
                        (Package.company_id == mfr_id)
                        | (Package.current_holder_id.in_([mfr_id, dst_id, dlr_id]))
                    )
                ).all()
            )
            unit_ids = list(
                s.scalars(select(QrUnit.id).where(QrUnit.batch_id == batch_id)).all()
            )
            inv_ids = list(
                s.scalars(
                    select(Inventory.id).where(
                        Inventory.company_id.in_([mfr_id, dst_id, dlr_id])
                    )
                ).all()
            )
            if inv_ids:
                s.execute(delete(InventoryEvent).where(InventoryEvent.inventory_id.in_(inv_ids)))
                s.execute(delete(Inventory).where(Inventory.id.in_(inv_ids)))
            if ship_ids:
                s.execute(delete(ShipmentPackage).where(ShipmentPackage.shipment_id.in_(ship_ids)))
                s.execute(delete(ShipmentItem).where(ShipmentItem.shipment_id.in_(ship_ids)))
            if unit_ids:
                s.execute(
                    update(QrUnit)
                    .where(QrUnit.id.in_(unit_ids))
                    .values(current_shipment_id=None, package_id=None)
                )
                s.execute(delete(UnitStatusEvent).where(UnitStatusEvent.qr_unit_id.in_(unit_ids)))
            if ship_ids:
                s.execute(delete(Shipment).where(Shipment.id.in_(ship_ids)))
            if pkg_ids:
                s.execute(
                    update(Package).where(Package.id.in_(pkg_ids)).values(parent_package_id=None)
                )
                s.execute(delete(Package).where(Package.id.in_(pkg_ids)))
            if unit_ids:
                s.execute(delete(QrUnit).where(QrUnit.id.in_(unit_ids)))
            s.execute(delete(AuditLog).where(AuditLog.company_id.in_([mfr_id, dst_id, dlr_id])))
            s.execute(delete(Batch).where(Batch.id == batch_id))
            s.execute(delete(Product).where(Product.id == prod_id))
            s.execute(delete(PartnerBrandLink).where(PartnerBrandLink.brand_company_id == mfr_id))
            s.execute(
                delete(CompanyMember).where(
                    CompanyMember.company_id.in_([mfr_id, dst_id, dlr_id])
                )
            )
            s.execute(
                delete(RefreshToken).where(RefreshToken.user_id.in_([mfr_uid, dst_uid, dlr_uid]))
            )
            s.execute(delete(User).where(User.id.in_([mfr_uid, dst_uid, dlr_uid])))
            s.execute(delete(Company).where(Company.id.in_([mfr_id, dst_id, dlr_id])))
            s.execute(delete(Category).where(Category.id == cat_id))
            s.commit()
