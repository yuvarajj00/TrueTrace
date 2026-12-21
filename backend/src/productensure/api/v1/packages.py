"""Hierarchical QR packaging routes: pack, unpack, list, container dispatch & scan-accept."""

import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy.orm import Session

from productensure.core.config import Settings, get_settings
from productensure.core.database import get_db
from productensure.core.tenancy import TenantContext, require_tenant
from productensure.models.enums import CompanyRole, PackageStatus, PackageType
from productensure.schemas.packaging import (
    DispatchContainerRequest,
    DispatchContainerResponse,
    PackageDetailResponse,
    PackageResponse,
    PackageScanAcceptRequest,
    PackageScanAcceptResponse,
    PackBatchRequest,
    PackBatchResponse,
    PackRequest,
)
from productensure.services.packaging import (
    accept_by_package_qr,
    dispatch_container,
    get_package_detail,
    list_packages,
    pack_batch_quantity,
    pack_items,
    unpack_package,
)
from productensure.services.pdf_labels import render_single_package_label_pdf

router = APIRouter(prefix="/packages", tags=["packages"])

AnyB2BTenant = Annotated[TenantContext, Depends(require_tenant())]
B2BOperator = Annotated[
    TenantContext,
    Depends(
        require_tenant(
            allowed_roles=(CompanyRole.COMPANY_ADMIN, CompanyRole.MANAGER, CompanyRole.STAFF)
        )
    ),
]


@router.get("", response_model=list[PackageResponse])
def list_packages_route(
    ctx: AnyB2BTenant,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
    package_type: PackageType | None = None,
    status: PackageStatus | None = None,
    limit: Annotated[int, Query(ge=1, le=200)] = 50,
) -> list[PackageResponse]:
    """List packages currently held by the caller's company."""
    return list_packages(
        db, ctx, settings=settings, package_type=package_type, status=status, limit=limit
    )


@router.get("/{package_id}", response_model=PackageDetailResponse)
def get_package_detail_route(
    package_id: uuid.UUID,
    ctx: AnyB2BTenant,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> PackageDetailResponse:
    """Get package metadata, child packages, and contained unit IDs."""
    return get_package_detail(db, ctx, package_id=package_id, settings=settings)


@router.post("/pack", response_model=PackageResponse, status_code=201)
def pack_items_route(
    body: PackRequest,
    ctx: B2BOperator,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> PackageResponse:
    """Pack loose units into INNER_BOX, inner boxes into MASTER_CARTON, or cartons into PALLET."""
    return pack_items(
        db,
        ctx,
        settings=settings,
        package_type=PackageType(body.package_type),
        child_ids=body.child_ids,
    )


@router.post("/pack-batch", response_model=PackBatchResponse, status_code=201)
def pack_batch_route(
    body: PackBatchRequest,
    ctx: B2BOperator,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> PackBatchResponse:
    """Pack loose unpacked units from a batch by quantity into boxes and optional master cartons."""
    return pack_batch_quantity(
        db,
        ctx,
        settings=settings,
        batch_id=body.batch_id,
        total_units=body.total_units,
        units_per_inner_box=body.units_per_inner_box,
        inner_boxes_per_master_carton=body.inner_boxes_per_master_carton,
    )


@router.post("/{package_id}/unpack", response_model=PackageResponse)
def unpack_package_route(
    package_id: uuid.UUID,
    ctx: B2BOperator,
    db: Annotated[Session, Depends(get_db)],
) -> PackageResponse:
    """Unpack/dissolve a package held by the caller, detaching its direct children."""
    return unpack_package(db, ctx, package_id=package_id)


@router.post("/dispatch-container", response_model=DispatchContainerResponse, status_code=201)
def dispatch_container_route(
    body: DispatchContainerRequest,
    ctx: B2BOperator,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> DispatchContainerResponse:
    """Dispatch 1+ receiver shipments grouped under a single per-trip CONTAINER QR."""
    return dispatch_container(db, ctx, settings=settings, shipments_spec=body.shipments)


@router.post("/scan-accept", response_model=PackageScanAcceptResponse)
def scan_accept_package_route(
    body: PackageScanAcceptRequest,
    ctx: B2BOperator,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> PackageScanAcceptResponse:
    """Accept delivery by scanning a CONTAINER, PALLET, MASTER_CARTON, or INNER_BOX QR."""
    return accept_by_package_qr(db, ctx, settings=settings, qr_code=body.qr_code)


@router.get("/{package_id}/label.pdf")
def download_package_label_pdf_route(
    package_id: uuid.UUID,
    ctx: AnyB2BTenant,
    db: Annotated[Session, Depends(get_db)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> Response:
    """Render and download a 100x75mm thermal PDF shipping label for a package."""
    detail = get_package_detail(db, ctx, package_id=package_id, settings=settings)
    pdf_bytes = render_single_package_label_pdf(detail, settings=settings)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{detail.package_code}.pdf"'
        },
    )
