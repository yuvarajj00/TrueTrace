"""Hierarchical QR packaging schemas (Unit -> Inner Box -> Master Carton -> Pallet -> Container)."""

import uuid
from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

from productensure.models.enums import PackageStatus, PackageType
from productensure.schemas.custody import ShipmentResponse


class PackagingConfigInput(BaseModel):
    """Optional packaging ratios applied during batch QR generation."""

    units_per_inner_box: int | None = Field(default=None, ge=1, le=10000)
    inner_boxes_per_master_carton: int | None = Field(default=None, ge=1, le=1000)


class PackRequest(BaseModel):
    """Pack loose units or lower-tier packages into a parent package."""

    package_type: Literal["INNER_BOX", "MASTER_CARTON", "PALLET"]
    child_ids: list[uuid.UUID] = Field(min_length=1, max_length=5000)


class PackBatchRequest(BaseModel):
    """Quick quantity-based pack of loose unpacked units from one batch into boxes/cartons."""

    batch_id: uuid.UUID
    total_units: int | None = Field(default=None, ge=1, le=5000)
    units_per_inner_box: int = Field(ge=1, le=5000)
    inner_boxes_per_master_carton: int | None = Field(default=None, ge=1, le=1000)


class PackageResponse(BaseModel):
    """Summary of a hierarchical package."""

    id: uuid.UUID
    company_id: uuid.UUID
    package_type: PackageType
    parent_package_id: uuid.UUID | None
    parent_package_code: str | None = None
    product_id: uuid.UUID | None
    product_name: str | None = None
    batch_id: uuid.UUID | None
    batch_number: str | None = None
    exp_date: date | None = None
    package_code: str
    status: PackageStatus
    current_holder_id: uuid.UUID
    unit_count: int
    children_count: int = 0
    created_at: datetime
    unpacked_at: datetime | None = None
    qr_url: str | None = None


class PackBatchResponse(BaseModel):
    """Result of quantity-based batch packing into inner boxes and optional master cartons."""

    packed_units: int
    inner_boxes: list[PackageResponse]
    master_cartons: list[PackageResponse]


class PackageDetailResponse(PackageResponse):
    """Detailed package view including direct child packages and unit IDs."""

    children: list[PackageResponse] = Field(default_factory=list)
    unit_ids: list[uuid.UUID] = Field(default_factory=list)


class ContainerShipmentSpec(BaseModel):
    """One receiver's allocation inside a per-trip Container dispatch."""

    receiver_company_id: uuid.UUID
    package_ids: list[uuid.UUID] = Field(default_factory=list)
    unit_ids: list[uuid.UUID] = Field(default_factory=list)


class DispatchContainerRequest(BaseModel):
    """Dispatch 1+ receiver shipments under one per-trip Container QR."""

    shipments: list[ContainerShipmentSpec] = Field(min_length=1, max_length=100)


class DispatchContainerResponse(BaseModel):
    """Result of dispatching a multi-stop or single-stop Container."""

    container: PackageResponse
    shipments: list[ShipmentResponse]


class PackageScanAcceptRequest(BaseModel):
    """Accept delivery by scanning a Container, Pallet, Master Carton, or Inner Box QR."""

    qr_code: str = Field(min_length=1, max_length=256)


class PackageScanAcceptResponse(BaseModel):
    """Summary of units and shipments accepted via a single Package QR scan."""

    package_id: uuid.UUID
    package_code: str
    package_type: PackageType
    accepted_units: int
    accepted_shipments: list[uuid.UUID]
    skipped_other_receiver_units: int = 0
