"""Hierarchical packaging service: pack, unpack, tree, container dispatch & scan-accept."""

import uuid
from datetime import UTC, datetime

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from productensure.core.config import Settings
from productensure.core.errors import AppError
from productensure.core.tenancy import TenantContext
from productensure.models.audit import UnitStatusEvent
from productensure.models.catalog import Batch, Product, QrUnit
from productensure.models.enums import (
    COMPANY_TIER_RANK,
    ActorType,
    CompanyStatus,
    CompanyType,
    InventoryEventType,
    InventoryStatus,
    PackageStatus,
    PackageType,
    ShipmentItemStatus,
    ShipmentStatus,
    UnitAction,
    UnitStatus,
)
from productensure.models.supply_chain import (
    Inventory,
    InventoryEvent,
    Package,
    Shipment,
    ShipmentItem,
    ShipmentPackage,
)
from productensure.repositories.custody_repo import CustodyRepository
from productensure.schemas.packaging import (
    ContainerShipmentSpec,
    DispatchContainerResponse,
    PackageDetailResponse,
    PackageResponse,
    PackageScanAcceptResponse,
    PackBatchResponse,
)
from productensure.services.audit import record_audit_log
from productensure.services.company_settings import (
    assert_can_sell_to_tier,
    assert_tier_enabled_for_brand,
)
from productensure.services.custody import serialize_shipment
from productensure.services.partners import assert_brand_link_is_active
from productensure.services.qr_crypto import (
    derive_package_qr_token_and_url,
    normalize_b2b_package_or_unit_qr_input,
)

_CODE_PREFIX: dict[PackageType, str] = {
    PackageType.INNER_BOX: "BOX",
    PackageType.MASTER_CARTON: "CTN",
    PackageType.PALLET: "PLT",
    PackageType.CONTAINER: "TRK",
}


def make_package_code(package_type: PackageType) -> str:
    """Generate a unique human-readable label code like BOX-A1B2C3D4."""
    return f"{_CODE_PREFIX[package_type]}-{uuid.uuid4().hex[:8].upper()}"


def serialize_package(
    db: Session,
    pkg: Package,
    *,
    qr_url: str | None = None,
    parent_codes: dict[uuid.UUID, str] | None = None,
) -> PackageResponse:
    """Serialize ORM `Package` with product, batch, parent, and child count metadata."""
    product_name: str | None = None
    batch_number: str | None = None
    exp_date = None
    parent_package_code: str | None = None
    if pkg.parent_package_id is not None:
        if parent_codes is not None and pkg.parent_package_id in parent_codes:
            parent_package_code = parent_codes[pkg.parent_package_id]
        else:
            parent_package_code = db.scalar(
                select(Package.package_code).where(Package.id == pkg.parent_package_id)
            )
    if pkg.product_id is not None:
        product_name = db.scalar(select(Product.name).where(Product.id == pkg.product_id))
    if pkg.batch_id is not None:
        batch_row = db.execute(
            select(Batch.batch_number, Batch.exp_date).where(Batch.id == pkg.batch_id)
        ).first()
        if batch_row is not None:
            batch_number, exp_date = batch_row

    if pkg.package_type == PackageType.INNER_BOX:
        children_count = int(
            db.scalar(
                select(func.count()).select_from(QrUnit).where(QrUnit.package_id == pkg.id)
            )
            or 0
        )
    else:
        children_count = int(
            db.scalar(
                select(func.count())
                .select_from(Package)
                .where(Package.parent_package_id == pkg.id)
            )
            or 0
        )

    return PackageResponse(
        id=pkg.id,
        company_id=pkg.company_id,
        package_type=pkg.package_type,
        parent_package_id=pkg.parent_package_id,
        parent_package_code=parent_package_code,
        product_id=pkg.product_id,
        product_name=product_name,
        batch_id=pkg.batch_id,
        batch_number=batch_number,
        exp_date=exp_date,
        package_code=pkg.package_code,
        status=pkg.status,
        current_holder_id=pkg.current_holder_id,
        unit_count=pkg.unit_count,
        children_count=children_count,
        created_at=pkg.created_at,
        unpacked_at=pkg.unpacked_at,
        qr_url=qr_url,
    )


def _resolve_or_upgrade_package_qr_url(
    db: Session,
    pkg: Package,
    *,
    settings: Settings,
    allow_upgrade: bool,
) -> str | None:
    """Reconstruct signed `/p/{kv}.{token}.{sig}` URL, upgrading legacy rows if needed."""
    try:
        _, derived_hash, _, derived_url = derive_package_qr_token_and_url(
            settings, package_id=pkg.id, key_version=pkg.key_version
        )
        if pkg.public_token_hash == derived_hash:
            return derived_url
    except RuntimeError:
        pass

    if not allow_upgrade:
        return None

    _, new_hash, new_kv, new_url = derive_package_qr_token_and_url(
        settings, package_id=pkg.id
    )
    pkg.public_token_hash = new_hash
    pkg.key_version = new_kv
    db.commit()
    db.refresh(pkg)
    return new_url


def list_packages(
    db: Session,
    ctx: TenantContext,
    *,
    settings: Settings | None = None,
    package_type: PackageType | None = None,
    status: PackageStatus | None = None,
    limit: int = 50,
) -> list[PackageResponse]:
    """List packages currently held by the caller's company."""
    stmt = (
        select(Package)
        .where(Package.current_holder_id == ctx.company_id)
        .order_by(Package.created_at.desc())
        .limit(limit)
    )
    if package_type is not None:
        stmt = stmt.where(Package.package_type == package_type)
    if status is not None:
        stmt = stmt.where(Package.status == status)
    rows = db.scalars(stmt).all()
    parent_ids = {p.parent_package_id for p in rows if p.parent_package_id is not None}
    parent_codes: dict[uuid.UUID, str] = {}
    if parent_ids:
        parent_rows = db.execute(
            select(Package.id, Package.package_code).where(Package.id.in_(parent_ids))
        ).all()
        parent_codes = {pid: code for pid, code in parent_rows}
    return [
        serialize_package(
            db,
            pkg,
            qr_url=(
                _resolve_or_upgrade_package_qr_url(
                    db, pkg, settings=settings, allow_upgrade=False
                )
                if settings is not None
                else None
            ),
            parent_codes=parent_codes,
        )
        for pkg in rows
    ]


def get_package_detail(
    db: Session,
    ctx: TenantContext,
    *,
    package_id: uuid.UUID,
    settings: Settings | None = None,
) -> PackageDetailResponse:
    """Return full details for a package held by or belonging to the caller's company."""
    pkg = db.scalar(select(Package).where(Package.id == package_id))
    if pkg is None or (
        pkg.current_holder_id != ctx.company_id and pkg.company_id != ctx.company_id
    ):
        raise AppError("NOT_FOUND")

    qr_url = (
        _resolve_or_upgrade_package_qr_url(db, pkg, settings=settings, allow_upgrade=True)
        if settings is not None
        else None
    )
    base = serialize_package(db, pkg, qr_url=qr_url)
    child_pkgs = db.scalars(
        select(Package)
        .where(Package.parent_package_id == pkg.id)
        .order_by(Package.created_at.asc())
    ).all()
    unit_ids = list(
        db.scalars(select(QrUnit.id).where(QrUnit.package_id == pkg.id)).all()
    )
    return PackageDetailResponse(
        **base.model_dump(),
        children=[
            serialize_package(
                db,
                c,
                qr_url=(
                    _resolve_or_upgrade_package_qr_url(
                        db, c, settings=settings, allow_upgrade=False
                    )
                    if settings is not None
                    else None
                ),
            )
            for c in child_pkgs
        ],
        unit_ids=unit_ids,
    )


def collect_descendant_packages_and_units(
    db: Session,
    *,
    root_package_ids: list[uuid.UUID],
) -> tuple[list[Package], list[QrUnit]]:
    """BFS down the package hierarchy to collect all packages and leaf QrUnits."""
    all_packages: list[Package] = []
    seen_pkg_ids: set[uuid.UUID] = set()
    frontier = list(root_package_ids)

    while frontier:
        pkgs = db.scalars(select(Package).where(Package.id.in_(frontier))).all()
        next_frontier: list[uuid.UUID] = []
        for p in pkgs:
            if p.id not in seen_pkg_ids:
                seen_pkg_ids.add(p.id)
                all_packages.append(p)
                next_frontier.append(p.id)
        if not next_frontier:
            break
        frontier = list(
            db.scalars(
                select(Package.id).where(Package.parent_package_id.in_(next_frontier))
            ).all()
        )

    if not seen_pkg_ids:
        return [], []

    units = list(
        db.scalars(select(QrUnit).where(QrUnit.package_id.in_(seen_pkg_ids))).all()
    )
    return all_packages, units


def pack_items(
    db: Session,
    ctx: TenantContext,
    *,
    settings: Settings,
    package_type: PackageType,
    child_ids: list[uuid.UUID],
) -> PackageResponse:
    """Pack loose units or lower-tier packages into a new homogeneous/pallet package."""
    dedup_ids = list(dict.fromkeys(child_ids))
    if not dedup_ids:
        raise AppError("VALIDATION_FAILED", detail="child_ids must not be empty.")

    if package_type == PackageType.INNER_BOX:
        units = list(
            db.scalars(
                select(QrUnit).where(QrUnit.id.in_(dedup_ids)).with_for_update()
            ).all()
        )
        if len(units) != len(dedup_ids):
            raise AppError("NOT_FOUND", detail="One or more units not found.")
        allowed_statuses = {UnitStatus.MANUFACTURED, UnitStatus.IN_CUSTODY}
        for u in units:
            if u.current_holder_id != ctx.company_id:
                raise AppError("UNIT_NOT_IN_INVENTORY")
            if u.status not in allowed_statuses:
                raise AppError(
                    "VALIDATION_FAILED",
                    detail=f"Unit {u.id} has status {u.status} and cannot be packed.",
                )
            if u.package_id is not None:
                raise AppError(
                    "VALIDATION_FAILED",
                    detail=f"Unit {u.id} is already inside another package.",
                )

        batch_ids = {u.batch_id for u in units}
        company_ids = {u.company_id for u in units}
        if len(batch_ids) != 1 or len(company_ids) != 1:
            raise AppError(
                "VALIDATION_FAILED",
                detail=(
                    "Strict Purity Rule: An Inner Box can only contain units "
                    "from one Product and one Batch."
                ),
            )
        batch_id = next(iter(batch_ids))
        brand_company_id = next(iter(company_ids))
        product_id = db.scalar(select(Batch.product_id).where(Batch.id == batch_id))
        if product_id is None:
            raise AppError("NOT_FOUND", detail="Batch not found.")

        pkg_id = uuid.uuid4()
        _, token_hash, kv, qr_url = derive_package_qr_token_and_url(
            settings, package_id=pkg_id
        )
        pkg = Package(
            id=pkg_id,
            company_id=brand_company_id,
            package_type=PackageType.INNER_BOX,
            parent_package_id=None,
            product_id=product_id,
            batch_id=batch_id,
            public_token_hash=token_hash,
            key_version=kv,
            package_code=make_package_code(PackageType.INNER_BOX),
            status=PackageStatus.PACKED,
            current_holder_id=ctx.company_id,
            unit_count=len(units),
        )
        db.add(pkg)
        db.flush()
        for u in units:
            u.package_id = pkg.id

    elif package_type in (PackageType.MASTER_CARTON, PackageType.PALLET):
        children = list(
            db.scalars(
                select(Package).where(Package.id.in_(dedup_ids)).with_for_update()
            ).all()
        )
        if len(children) != len(dedup_ids):
            raise AppError("NOT_FOUND", detail="One or more child packages not found.")

        expected_child_types = (
            {PackageType.INNER_BOX}
            if package_type == PackageType.MASTER_CARTON
            else {PackageType.MASTER_CARTON, PackageType.INNER_BOX}
        )
        allowed_pkg_statuses = {PackageStatus.PACKED, PackageStatus.IN_CUSTODY}
        for c in children:
            if c.current_holder_id != ctx.company_id:
                raise AppError("UNIT_NOT_IN_INVENTORY")
            if c.status not in allowed_pkg_statuses:
                raise AppError(
                    "VALIDATION_FAILED",
                    detail=f"Package {c.package_code} has status {c.status} and cannot be packed.",
                )
            if c.parent_package_id is not None:
                raise AppError(
                    "VALIDATION_FAILED",
                    detail=f"Package {c.package_code} is already inside another package.",
                )
            if c.package_type not in expected_child_types:
                raise AppError(
                    "VALIDATION_FAILED",
                    detail=f"Cannot pack {c.package_type} inside {package_type}.",
                )

        company_ids = {c.company_id for c in children}
        if len(company_ids) != 1:
            raise AppError(
                "VALIDATION_FAILED",
                detail="All packages in a carton or pallet must belong to the same brand.",
            )
        brand_company_id = next(iter(company_ids))

        opt_product_id: uuid.UUID | None = None
        opt_batch_id: uuid.UUID | None = None
        if package_type == PackageType.MASTER_CARTON:
            carton_product_ids = {c.product_id for c in children if c.product_id is not None}
            carton_batch_ids = {c.batch_id for c in children if c.batch_id is not None}
            if (
                len(carton_product_ids) != 1
                or len(carton_batch_ids) != 1
                or any(c.product_id is None or c.batch_id is None for c in children)
            ):
                raise AppError(
                    "VALIDATION_FAILED",
                    detail=(
                        "Strict Purity Rule: A Master Carton can only contain Inner Boxes "
                        "from one Product and one Batch."
                    ),
                )
            opt_product_id = next(iter(carton_product_ids))
            opt_batch_id = next(iter(carton_batch_ids))

        pkg_id = uuid.uuid4()
        _, token_hash, kv, qr_url = derive_package_qr_token_and_url(
            settings, package_id=pkg_id
        )
        pkg = Package(
            id=pkg_id,
            company_id=brand_company_id,
            package_type=package_type,
            parent_package_id=None,
            product_id=opt_product_id,
            batch_id=opt_batch_id,
            public_token_hash=token_hash,
            key_version=kv,
            package_code=make_package_code(package_type),
            status=PackageStatus.PACKED,
            current_holder_id=ctx.company_id,
            unit_count=sum(c.unit_count for c in children),
        )
        db.add(pkg)
        db.flush()
        for c in children:
            c.parent_package_id = pkg.id
    else:
        raise AppError("VALIDATION_FAILED", detail="Unsupported package_type for manual pack.")

    record_audit_log(
        db,
        actor_type=ActorType.USER,
        actor_user_id=ctx.user_id,
        company_id=ctx.company_id,
        action="PACKAGE_PACKED",
        entity_type="package",
        entity_id=pkg.id,
        new_value={
            "package_type": pkg.package_type,
            "package_code": pkg.package_code,
            "unit_count": pkg.unit_count,
        },
    )
    db.commit()
    db.refresh(pkg)
    return serialize_package(db, pkg, qr_url=qr_url)


def auto_pack_units_into_boxes_and_cartons(
    db: Session,
    *,
    settings: Settings,
    brand_company_id: uuid.UUID,
    holder_company_id: uuid.UUID,
    product_id: uuid.UUID,
    batch_id: uuid.UUID,
    unit_ids: list[uuid.UUID],
    units_per_inner_box: int,
    inner_boxes_per_master_carton: int | None,
) -> tuple[list[Package], list[Package]]:
    """Group homogeneous batch units into INNER_BOX and optional MASTER_CARTON packages."""
    inner_boxes: list[Package] = []
    for i in range(0, len(unit_ids), units_per_inner_box):
        chunk_uids = unit_ids[i : i + units_per_inner_box]
        box_id = uuid.uuid4()
        _, token_hash, kv, _ = derive_package_qr_token_and_url(settings, package_id=box_id)
        box = Package(
            id=box_id,
            company_id=brand_company_id,
            package_type=PackageType.INNER_BOX,
            parent_package_id=None,
            product_id=product_id,
            batch_id=batch_id,
            public_token_hash=token_hash,
            key_version=kv,
            package_code=make_package_code(PackageType.INNER_BOX),
            status=PackageStatus.PACKED,
            current_holder_id=holder_company_id,
            unit_count=len(chunk_uids),
        )
        db.add(box)
        db.flush()
        units = db.scalars(select(QrUnit).where(QrUnit.id.in_(chunk_uids))).all()
        for u in units:
            u.package_id = box.id
        inner_boxes.append(box)

    master_cartons: list[Package] = []
    if inner_boxes_per_master_carton and inner_boxes:
        for i in range(0, len(inner_boxes), inner_boxes_per_master_carton):
            box_slice = inner_boxes[i : i + inner_boxes_per_master_carton]
            carton_id = uuid.uuid4()
            _, token_hash, kv, _ = derive_package_qr_token_and_url(
                settings, package_id=carton_id
            )
            carton = Package(
                id=carton_id,
                company_id=brand_company_id,
                package_type=PackageType.MASTER_CARTON,
                parent_package_id=None,
                product_id=product_id,
                batch_id=batch_id,
                public_token_hash=token_hash,
                key_version=kv,
                package_code=make_package_code(PackageType.MASTER_CARTON),
                status=PackageStatus.PACKED,
                current_holder_id=holder_company_id,
                unit_count=sum(b.unit_count for b in box_slice),
            )
            db.add(carton)
            db.flush()
            for b in box_slice:
                b.parent_package_id = carton.id
            master_cartons.append(carton)

    return inner_boxes, master_cartons


def pack_batch_quantity(
    db: Session,
    ctx: TenantContext,
    *,
    settings: Settings,
    batch_id: uuid.UUID,
    total_units: int | None,
    units_per_inner_box: int,
    inner_boxes_per_master_carton: int | None,
) -> PackBatchResponse:
    """Pack loose unpacked units from a single batch into boxes and optional master cartons."""
    batch = db.scalar(select(Batch).where(Batch.id == batch_id))
    if batch is None:
        raise AppError("NOT_FOUND", detail="Batch not found.")
    if batch.revoked_at is not None:
        raise AppError("ALREADY_REVOKED", detail="Cannot pack units from a revoked batch.")

    allowed_statuses = (
        (UnitStatus.MANUFACTURED,)
        if ctx.company_type == CompanyType.MANUFACTURER
        else (UnitStatus.IN_CUSTODY,)
    )
    stmt = (
        select(QrUnit)
        .where(
            QrUnit.batch_id == batch_id,
            QrUnit.current_holder_id == ctx.company_id,
            QrUnit.status.in_(allowed_statuses),
            QrUnit.package_id.is_(None),
            QrUnit.current_shipment_id.is_(None),
        )
        .order_by(QrUnit.created_at.asc(), QrUnit.id.asc())
        .with_for_update()
    )
    stmt = stmt.limit(total_units) if total_units is not None else stmt.limit(5000)

    units = list(db.scalars(stmt).all())
    if not units:
        raise AppError(
            "VALIDATION_FAILED",
            detail="No loose unpacked units are available in this batch.",
        )
    if total_units is not None and len(units) < total_units:
        raise AppError(
            "VALIDATION_FAILED",
            detail=f"Only {len(units)} loose unpacked unit(s) available in this batch.",
        )

    inner_boxes, master_cartons = auto_pack_units_into_boxes_and_cartons(
        db,
        settings=settings,
        brand_company_id=batch.company_id,
        holder_company_id=ctx.company_id,
        product_id=batch.product_id,
        batch_id=batch.id,
        unit_ids=[u.id for u in units],
        units_per_inner_box=units_per_inner_box,
        inner_boxes_per_master_carton=inner_boxes_per_master_carton,
    )

    record_audit_log(
        db,
        actor_type=ActorType.USER,
        actor_user_id=ctx.user_id,
        company_id=ctx.company_id,
        action="PACKAGE_BATCH_PACKED",
        entity_type="batch",
        entity_id=batch.id,
        new_value={
            "packed_units": len(units),
            "inner_box_count": len(inner_boxes),
            "master_carton_count": len(master_cartons),
        },
    )
    db.commit()
    parent_codes = {c.id: c.package_code for c in master_cartons}
    return PackBatchResponse(
        packed_units=len(units),
        inner_boxes=[
            serialize_package(
                db,
                b,
                qr_url=_resolve_or_upgrade_package_qr_url(
                    db, b, settings=settings, allow_upgrade=False
                ),
                parent_codes=parent_codes,
            )
            for b in inner_boxes
        ],
        master_cartons=[
            serialize_package(
                db,
                c,
                qr_url=_resolve_or_upgrade_package_qr_url(
                    db, c, settings=settings, allow_upgrade=False
                ),
            )
            for c in master_cartons
        ],
    )


def unpack_package(
    db: Session,
    ctx: TenantContext,
    *,
    package_id: uuid.UUID,
) -> PackageResponse:
    """Dissolve a package held by the caller, detaching its direct children."""
    pkg = db.scalar(select(Package).where(Package.id == package_id).with_for_update())
    if pkg is None or pkg.current_holder_id != ctx.company_id:
        raise AppError("NOT_FOUND")
    if pkg.status not in {
        PackageStatus.PACKED,
        PackageStatus.IN_CUSTODY,
        PackageStatus.AT_RETAILER,
    }:
        raise AppError(
            "VALIDATION_FAILED",
            detail=f"Package {pkg.package_code} in status {pkg.status} cannot be unpacked.",
        )

    now = datetime.now(UTC)
    if pkg.package_type == PackageType.INNER_BOX:
        units = db.scalars(
            select(QrUnit).where(QrUnit.package_id == pkg.id).with_for_update()
        ).all()
        for u in units:
            u.package_id = None
    else:
        child_pkgs = db.scalars(
            select(Package).where(Package.parent_package_id == pkg.id).with_for_update()
        ).all()
        for c in child_pkgs:
            c.parent_package_id = None

    pkg.status = PackageStatus.UNPACKED
    pkg.unpacked_at = now
    pkg.unpacked_by = ctx.user_id

    record_audit_log(
        db,
        actor_type=ActorType.USER,
        actor_user_id=ctx.user_id,
        company_id=ctx.company_id,
        action="PACKAGE_UNPACKED",
        entity_type="package",
        entity_id=pkg.id,
        new_value={"package_type": pkg.package_type, "package_code": pkg.package_code},
    )
    db.commit()
    db.refresh(pkg)
    return serialize_package(db, pkg)


def dispatch_container(
    db: Session,
    ctx: TenantContext,
    *,
    settings: Settings,
    shipments_spec: list[ContainerShipmentSpec],
) -> DispatchContainerResponse:
    """Create 1+ shipments grouped under a single per-trip CONTAINER QR."""
    if ctx.company_type == CompanyType.RETAILER:
        raise AppError("COMPANY_TYPE_FORBIDDEN")

    sender = CustodyRepository.get_company(db, ctx, company_id=ctx.company_id)
    if sender is None or sender.status != CompanyStatus.ACTIVE:
        raise AppError("COMPANY_SUSPENDED")

    now = datetime.now(UTC)
    all_shipment_responses = []
    top_level_pkg_ids_to_attach: list[uuid.UUID] = []
    total_container_units = 0
    brand_ids_seen: set[uuid.UUID] = set()

    for spec in shipments_spec:
        if not spec.package_ids and not spec.unit_ids:
            raise AppError(
                "VALIDATION_FAILED",
                detail="Each shipment requires package_ids or unit_ids.",
            )
        if spec.receiver_company_id == ctx.company_id:
            raise AppError("INVALID_RECIPIENT")

        receiver = CustodyRepository.get_company(db, ctx, company_id=spec.receiver_company_id)
        if receiver is None or receiver.status != CompanyStatus.ACTIVE:
            raise AppError("INVALID_RECIPIENT")
        if COMPANY_TIER_RANK[receiver.type] <= COMPANY_TIER_RANK[ctx.company_type]:
            raise AppError("INVALID_RECIPIENT")
        assert_can_sell_to_tier(
            db,
            sender_company_id=ctx.company_id,
            sender_type=ctx.company_type,
            receiver_type=receiver.type,
        )

        descendant_pkgs, pkg_units = collect_descendant_packages_and_units(
            db, root_package_ids=spec.package_ids
        )
        if spec.package_ids and len(descendant_pkgs) < len(set(spec.package_ids)):
            raise AppError("NOT_FOUND", detail="One or more packages not found.")

        loose_units = (
            list(
                db.scalars(
                    select(QrUnit).where(QrUnit.id.in_(spec.unit_ids)).with_for_update()
                ).all()
            )
            if spec.unit_ids
            else []
        )
        if len(loose_units) != len(set(spec.unit_ids)):
            raise AppError("NOT_FOUND", detail="One or more loose units not found.")

        all_units_map: dict[uuid.UUID, QrUnit] = {u.id: u for u in pkg_units}
        for u in loose_units:
            all_units_map[u.id] = u
        all_units = list(all_units_map.values())
        if not all_units:
            raise AppError("VALIDATION_FAILED", detail="Shipment contains zero units.")

        for p in descendant_pkgs:
            if p.current_holder_id != ctx.company_id or p.status not in {
                PackageStatus.PACKED,
                PackageStatus.IN_CUSTODY,
            }:
                raise AppError("UNIT_NOT_IN_INVENTORY")
            if p.id in set(spec.package_ids):
                top_level_pkg_ids_to_attach.append(p.id)

        unit_brand_ids = {u.company_id for u in all_units}
        if len(unit_brand_ids) != 1:
            raise AppError("MIXED_BRAND_DISPATCH")
        brand_company_id = next(iter(unit_brand_ids))
        brand_ids_seen.add(brand_company_id)

        brand_company = (
            sender
            if brand_company_id == sender.id
            else CustodyRepository.get_company(db, ctx, company_id=brand_company_id)
        )
        if brand_company is None:
            raise AppError("NOT_FOUND", detail="Brand company not found.")

        if receiver.id == brand_company_id:
            raise AppError("INVALID_RECIPIENT")
        if ctx.company_type != CompanyType.MANUFACTURER:
            sender_link = CustodyRepository.get_brand_link(
                db, ctx, partner_company_id=ctx.company_id, brand_company_id=brand_company_id
            )
            assert_brand_link_is_active(sender_link)
        receiver_link = CustodyRepository.get_brand_link(
            db, ctx, partner_company_id=receiver.id, brand_company_id=brand_company_id
        )
        assert_brand_link_is_active(receiver_link)
        assert_tier_enabled_for_brand(
            db, brand_company_id=brand_company_id, target_tier=receiver.type
        )

        for u in all_units:
            if u.current_holder_id != ctx.company_id:
                raise AppError("UNIT_NOT_IN_INVENTORY")
            if u.status not in (UnitStatus.MANUFACTURED, UnitStatus.IN_CUSTODY):
                raise AppError("UNIT_NOT_IN_INVENTORY")

        shipment = Shipment(
            id=uuid.uuid4(),
            brand_company_id=brand_company_id,
            sender_company_id=ctx.company_id,
            receiver_company_id=receiver.id,
            status=ShipmentStatus.DISPATCHED,
            expected_qty=len(all_units),
            accepted_qty=0,
            missing_qty=0,
            dispatched_at=now,
            dispatched_by=ctx.user_id,
        )
        db.add(shipment)
        db.flush()

        for p in descendant_pkgs:
            p.status = PackageStatus.IN_TRANSIT
            db.add(ShipmentPackage(shipment_id=shipment.id, package_id=p.id))

        for u in all_units:
            u.status = UnitStatus.IN_TRANSIT
            u.current_shipment_id = shipment.id
            db.add(
                ShipmentItem(
                    shipment_id=shipment.id,
                    qr_unit_id=u.id,
                    status=ShipmentItemStatus.PENDING,
                )
            )
            db.add(
                UnitStatusEvent(
                    qr_unit_id=u.id,
                    company_id=u.company_id,
                    action=UnitAction.DISPATCH,
                    previous_status=UnitStatus.MANUFACTURED
                    if ctx.company_type == CompanyType.MANUFACTURER
                    else UnitStatus.IN_CUSTODY,
                    new_status=UnitStatus.IN_TRANSIT,
                    actor_type=ActorType.USER,
                    actor_user_id=ctx.user_id,
                    shipment_id=shipment.id,
                )
            )
            inv = CustodyRepository.get_inventory_row(
                db, ctx, company_id=ctx.company_id, qr_unit_id=u.id
            )
            if inv is not None and inv.status == InventoryStatus.ACTIVE:
                inv.status = InventoryStatus.INACTIVE
                db.add(
                    InventoryEvent(
                        inventory_id=inv.id,
                        company_id=ctx.company_id,
                        event_type=InventoryEventType.DISPATCHED,
                        actor_user_id=ctx.user_id,
                    )
                )

        total_container_units += len(all_units)
        all_shipment_responses.append(
            (
                shipment,
                {
                    brand_company.id: brand_company,
                    sender.id: sender,
                    receiver.id: receiver,
                },
            )
        )

    container_brand_id = (
        next(iter(brand_ids_seen)) if len(brand_ids_seen) == 1 else ctx.company_id
    )
    container_id = uuid.uuid4()
    _, token_hash, kv, container_qr_url = derive_package_qr_token_and_url(
        settings, package_id=container_id
    )
    container = Package(
        id=container_id,
        company_id=container_brand_id,
        package_type=PackageType.CONTAINER,
        parent_package_id=None,
        product_id=None,
        batch_id=None,
        public_token_hash=token_hash,
        key_version=kv,
        package_code=make_package_code(PackageType.CONTAINER),
        status=PackageStatus.IN_TRANSIT,
        current_holder_id=ctx.company_id,
        unit_count=total_container_units,
    )
    db.add(container)
    db.flush()

    if top_level_pkg_ids_to_attach:
        top_pkgs = db.scalars(
            select(Package).where(Package.id.in_(top_level_pkg_ids_to_attach))
        ).all()
        for tp in top_pkgs:
            tp.parent_package_id = container.id

    for shipment, _ in all_shipment_responses:
        shipment.container_package_id = container.id

    record_audit_log(
        db,
        actor_type=ActorType.USER,
        actor_user_id=ctx.user_id,
        company_id=ctx.company_id,
        action="CONTAINER_DISPATCHED",
        entity_type="package",
        entity_id=container.id,
        new_value={
            "package_code": container.package_code,
            "shipment_count": len(all_shipment_responses),
            "unit_count": total_container_units,
        },
    )
    db.commit()
    db.refresh(container)

    return DispatchContainerResponse(
        container=serialize_package(db, container, qr_url=container_qr_url),
        shipments=[serialize_shipment(s, cos) for s, cos in all_shipment_responses],
    )


def accept_by_package_qr(
    db: Session,
    ctx: TenantContext,
    *,
    settings: Settings,
    qr_code: str,
) -> PackageScanAcceptResponse:
    """Accept delivery by scanning a CONTAINER, PALLET, MASTER_CARTON, or INNER_BOX QR."""
    _, qr_kind, verified = normalize_b2b_package_or_unit_qr_input(settings, qr_code)
    if qr_kind != "PACKAGE" or verified is None:
        raise AppError("INVALID_CODE", detail="Invalid packaging QR code.")

    pkg = db.scalar(
        select(Package)
        .where(
            Package.key_version == verified.key_version,
            Package.public_token_hash == verified.token_hash,
        )
        .with_for_update()
    )
    if pkg is None:
        raise AppError("INVALID_CODE")

    now = datetime.now(UTC)
    target_unit_status = (
        UnitStatus.AT_RETAILER
        if ctx.company_type == CompanyType.RETAILER
        else UnitStatus.IN_CUSTODY
    )
    target_pkg_status = (
        PackageStatus.AT_RETAILER
        if ctx.company_type == CompanyType.RETAILER
        else PackageStatus.IN_CUSTODY
    )

    if pkg.package_type == PackageType.CONTAINER:
        shipments = list(
            db.scalars(
                select(Shipment)
                .where(
                    Shipment.container_package_id == pkg.id,
                    Shipment.status == ShipmentStatus.DISPATCHED,
                )
                .with_for_update()
            ).all()
        )
        my_shipments = [s for s in shipments if s.receiver_company_id == ctx.company_id]
        if not my_shipments:
            raise AppError(
                "NOT_FOUND",
                detail="No pending shipment for your company in this container.",
            )
        skipped_units = sum(
            s.expected_qty for s in shipments if s.receiver_company_id != ctx.company_id
        )
    else:
        my_shipments = list(
            db.scalars(
                select(Shipment)
                .join(ShipmentPackage, ShipmentPackage.shipment_id == Shipment.id)
                .where(
                    ShipmentPackage.package_id == pkg.id,
                    Shipment.receiver_company_id == ctx.company_id,
                    Shipment.status == ShipmentStatus.DISPATCHED,
                )
                .with_for_update()
            ).all()
        )
        if not my_shipments:
            raise AppError(
                "NOT_FOUND",
                detail="No pending shipment for your company for this package.",
            )
        skipped_units = 0

    accepted_units_total = 0
    accepted_shipment_ids: list[uuid.UUID] = []

    for shipment in my_shipments:
        if pkg.package_type == PackageType.CONTAINER:
            pkg_ids = list(
                db.scalars(
                    select(ShipmentPackage.package_id).where(
                        ShipmentPackage.shipment_id == shipment.id
                    )
                ).all()
            )
            pkgs_to_accept = (
                list(db.scalars(select(Package).where(Package.id.in_(pkg_ids)).with_for_update()).all())
                if pkg_ids
                else []
            )
            unit_ids_in_ship = list(
                db.scalars(
                    select(ShipmentItem.qr_unit_id).where(
                        ShipmentItem.shipment_id == shipment.id,
                        ShipmentItem.status == ShipmentItemStatus.PENDING,
                    )
                ).all()
            )
        else:
            pkgs_to_accept, pkg_units = collect_descendant_packages_and_units(
                db, root_package_ids=[pkg.id]
            )
            unit_ids_in_ship = [u.id for u in pkg_units]

        for p in pkgs_to_accept:
            p.status = target_pkg_status
            p.current_holder_id = ctx.company_id
            if (
                shipment.container_package_id is not None
                and p.parent_package_id == shipment.container_package_id
            ):
                p.parent_package_id = None
            sp = db.scalar(
                select(ShipmentPackage).where(
                    ShipmentPackage.shipment_id == shipment.id,
                    ShipmentPackage.package_id == p.id,
                )
            )
            if sp is not None and sp.accepted_at is None:
                sp.accepted_at = now
                sp.accepted_by = ctx.user_id

        if unit_ids_in_ship:
            units = db.scalars(
                select(QrUnit).where(QrUnit.id.in_(unit_ids_in_ship)).with_for_update()
            ).all()
            items = db.scalars(
                select(ShipmentItem)
                .where(
                    ShipmentItem.shipment_id == shipment.id,
                    ShipmentItem.qr_unit_id.in_(unit_ids_in_ship),
                    ShipmentItem.status == ShipmentItemStatus.PENDING,
                )
                .with_for_update()
            ).all()
            item_by_uid = {it.qr_unit_id: it for it in items}
            for u in units:
                it = item_by_uid.get(u.id)
                if it is None:
                    continue
                it.status = ShipmentItemStatus.ACCEPTED
                u.status = target_unit_status
                u.current_holder_id = ctx.company_id
                u.current_shipment_id = None
                db.add(
                    UnitStatusEvent(
                        qr_unit_id=u.id,
                        company_id=u.company_id,
                        action=UnitAction.ACCEPT,
                        previous_status=UnitStatus.IN_TRANSIT,
                        new_status=target_unit_status,
                        actor_type=ActorType.USER,
                        actor_user_id=ctx.user_id,
                        shipment_id=shipment.id,
                    )
                )
                inv = CustodyRepository.get_inventory_row(
                    db, ctx, company_id=ctx.company_id, qr_unit_id=u.id
                )
                if inv is None:
                    inv = Inventory(
                        id=uuid.uuid4(),
                        company_id=ctx.company_id,
                        qr_unit_id=u.id,
                        status=InventoryStatus.ACTIVE,
                    )
                    db.add(inv)
                    db.flush()
                else:
                    inv.status = InventoryStatus.ACTIVE
                db.add(
                    InventoryEvent(
                        inventory_id=inv.id,
                        company_id=ctx.company_id,
                        event_type=InventoryEventType.RECEIVED,
                        actor_user_id=ctx.user_id,
                    )
                )
                accepted_units_total += 1

        pending_remaining = int(
            db.scalar(
                select(func.count())
                .select_from(ShipmentItem)
                .where(
                    ShipmentItem.shipment_id == shipment.id,
                    ShipmentItem.status == ShipmentItemStatus.PENDING,
                )
            )
            or 0
        )
        if pending_remaining == 0:
            shipment.status = ShipmentStatus.RECEIVED
            shipment.accepted_qty = shipment.expected_qty
            shipment.missing_qty = 0
            shipment.accepted_at = now
            shipment.accepted_by = ctx.user_id
        accepted_shipment_ids.append(shipment.id)

    # If all shipments in a CONTAINER are now received, mark container IN_CUSTODY/UNPACKED
    if pkg.package_type == PackageType.CONTAINER:
        remaining_dispatched = int(
            db.scalar(
                select(func.count())
                .select_from(Shipment)
                .where(
                    Shipment.container_package_id == pkg.id,
                    Shipment.status == ShipmentStatus.DISPATCHED,
                )
            )
            or 0
        )
        if remaining_dispatched == 0:
            pkg.status = PackageStatus.UNPACKED
            pkg.unpacked_at = now
            pkg.unpacked_by = ctx.user_id

    db.commit()
    return PackageScanAcceptResponse(
        package_id=pkg.id,
        package_code=pkg.package_code,
        package_type=pkg.package_type,
        accepted_units=accepted_units_total,
        accepted_shipments=accepted_shipment_ids,
        skipped_other_receiver_units=skipped_units,
    )
