"""Service layer for manufacturer enabled tiers and company sales capabilities."""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from productensure.core.errors import AppError
from productensure.core.tenancy import TenantContext
from productensure.models.enums import ActorType, CompanyType
from productensure.models.tenancy import CompanySalesCapability, ManufacturerEnabledTier
from productensure.schemas.company_settings import (
    CompanySalesCapabilitiesResponse,
    EnabledTiersResponse,
    SalesCapabilitiesSchema,
    TierToggleItem,
)
from productensure.services.audit import record_audit_log

LOCKED_ON_TIERS: tuple[CompanyType, ...] = (
    CompanyType.MANUFACTURER,
    CompanyType.RETAILER,
)
OPTIONAL_TIERS: tuple[CompanyType, ...] = (
    CompanyType.DISTRIBUTOR,
    CompanyType.SUPPLIER,
    CompanyType.DEALER,
)
ORDERED_TIERS: tuple[CompanyType, ...] = (
    CompanyType.MANUFACTURER,
    CompanyType.DISTRIBUTOR,
    CompanyType.SUPPLIER,
    CompanyType.DEALER,
    CompanyType.RETAILER,
)


def default_sales_capabilities_for_type(company_type: CompanyType) -> SalesCapabilitiesSchema:
    """Default sales channel permissions derived from primary `company_type`."""
    if company_type == CompanyType.MANUFACTURER:
        return SalesCapabilitiesSchema(
            sell_to_distributors=True,
            sell_to_suppliers=True,
            sell_to_dealers=True,
            sell_to_retailers=True,
            sell_to_consumers=False,
        )
    if company_type == CompanyType.DISTRIBUTOR:
        return SalesCapabilitiesSchema(
            sell_to_distributors=False,
            sell_to_suppliers=True,
            sell_to_dealers=True,
            sell_to_retailers=True,
            sell_to_consumers=False,
        )
    if company_type == CompanyType.SUPPLIER:
        return SalesCapabilitiesSchema(
            sell_to_distributors=False,
            sell_to_suppliers=False,
            sell_to_dealers=True,
            sell_to_retailers=True,
            sell_to_consumers=False,
        )
    if company_type == CompanyType.DEALER:
        return SalesCapabilitiesSchema(
            sell_to_distributors=False,
            sell_to_suppliers=False,
            sell_to_dealers=False,
            sell_to_retailers=True,
            sell_to_consumers=False,
        )
    return SalesCapabilitiesSchema(
        sell_to_distributors=False,
        sell_to_suppliers=False,
        sell_to_dealers=False,
        sell_to_retailers=False,
        sell_to_consumers=True,
    )


def get_manufacturer_enabled_tiers(
    db: Session,
    *,
    manufacturer_id: uuid.UUID,
) -> EnabledTiersResponse:
    """Return effective enabled tiers for a manufacturer (MANUFACTURER & RETAILER always ON)."""
    rows = list(
        db.scalars(
            select(ManufacturerEnabledTier).where(
                ManufacturerEnabledTier.manufacturer_id == manufacturer_id
            )
        ).all()
    )
    row_map = {row.tier: bool(row.enabled) for row in rows}

    tiers_items: list[TierToggleItem] = []
    enabled_list: list[CompanyType] = []
    for tier in ORDERED_TIERS:
        is_locked = tier in LOCKED_ON_TIERS
        is_enabled = True if is_locked else row_map.get(tier, True)
        tiers_items.append(TierToggleItem(tier=tier, enabled=is_enabled, locked=is_locked))
        if is_enabled:
            enabled_list.append(tier)

    return EnabledTiersResponse(
        manufacturer_id=manufacturer_id,
        enabled_tiers=enabled_list,
        tiers=tiers_items,
    )


def update_manufacturer_enabled_tiers(
    db: Session,
    ctx: TenantContext,
    *,
    tiers: dict[CompanyType, bool],
) -> EnabledTiersResponse:
    """Update optional intermediate tiers for the active manufacturer."""
    if ctx.company_type != CompanyType.MANUFACTURER:
        raise AppError("COMPANY_TYPE_FORBIDDEN")

    for locked_tier in LOCKED_ON_TIERS:
        if locked_tier in tiers and not tiers[locked_tier]:
            raise AppError(
                "VALIDATION_FAILED",
                detail=f"{locked_tier.value} tier cannot be disabled.",
                errors=[
                    {
                        "field": "tiers",
                        "message": f"{locked_tier.value} must always remain enabled.",
                    }
                ],
            )

    prev_state = get_manufacturer_enabled_tiers(db, manufacturer_id=ctx.company_id)
    prev_map = {item.tier.value: item.enabled for item in prev_state.tiers}

    existing_rows = {
        row.tier: row
        for row in db.scalars(
            select(ManufacturerEnabledTier).where(
                ManufacturerEnabledTier.manufacturer_id == ctx.company_id
            )
        ).all()
    }

    for tier in OPTIONAL_TIERS:
        if tier not in tiers:
            continue
        desired = bool(tiers[tier])
        row = existing_rows.get(tier)
        if row is None:
            db.add(
                ManufacturerEnabledTier(
                    manufacturer_id=ctx.company_id,
                    tier=tier,
                    enabled=desired,
                )
            )
        else:
            row.enabled = desired

    db.flush()
    new_state = get_manufacturer_enabled_tiers(db, manufacturer_id=ctx.company_id)
    new_map = {item.tier.value: item.enabled for item in new_state.tiers}

    record_audit_log(
        db,
        actor_user_id=ctx.user_id,
        actor_type=ActorType.USER,
        company_id=ctx.company_id,
        action="MANUFACTURER_ENABLED_TIERS_UPDATED",
        entity_type="company",
        entity_id=ctx.company_id,
        previous_value=prev_map,
        new_value=new_map,
    )
    db.commit()
    return new_state


def assert_tier_enabled_for_brand(
    db: Session,
    *,
    brand_company_id: uuid.UUID,
    target_tier: CompanyType,
) -> None:
    """Reject new partner links or dispatches into a tier disabled by the brand."""
    if target_tier in LOCKED_ON_TIERS:
        return
    enabled_resp = get_manufacturer_enabled_tiers(db, manufacturer_id=brand_company_id)
    if target_tier not in enabled_resp.enabled_tiers:
        raise AppError(
            "VALIDATION_FAILED",
            detail=f"{target_tier.value} tier is disabled for this brand's supply chain.",
            errors=[
                {
                    "field": "target_type",
                    "message": (
                        f"{target_tier.value} tier is currently disabled by the manufacturer."
                    ),
                }
            ],
        )


def get_company_sales_capabilities(
    db: Session,
    *,
    company_id: uuid.UUID,
    company_type: CompanyType,
) -> CompanySalesCapabilitiesResponse:
    """Return persisted sales capabilities or defaults for the company type."""
    row = db.scalar(
        select(CompanySalesCapability).where(CompanySalesCapability.company_id == company_id)
    )
    if row is None:
        defaults = default_sales_capabilities_for_type(company_type)
        return CompanySalesCapabilitiesResponse(
            company_id=company_id,
            company_type=company_type,
            **defaults.model_dump(),
        )
    return CompanySalesCapabilitiesResponse(
        company_id=company_id,
        company_type=company_type,
        sell_to_distributors=row.sell_to_distributors,
        sell_to_suppliers=row.sell_to_suppliers,
        sell_to_dealers=row.sell_to_dealers,
        sell_to_retailers=row.sell_to_retailers,
        sell_to_consumers=row.sell_to_consumers,
    )


def update_company_sales_capabilities(
    db: Session,
    ctx: TenantContext,
    *,
    payload: SalesCapabilitiesSchema,
) -> CompanySalesCapabilitiesResponse:
    """Update sales capabilities for the active company and record an audit entry."""
    prev = get_company_sales_capabilities(
        db, company_id=ctx.company_id, company_type=ctx.company_type
    )
    row = db.scalar(
        select(CompanySalesCapability).where(CompanySalesCapability.company_id == ctx.company_id)
    )
    if row is None:
        row = CompanySalesCapability(
            company_id=ctx.company_id,
            sell_to_distributors=payload.sell_to_distributors,
            sell_to_suppliers=payload.sell_to_suppliers,
            sell_to_dealers=payload.sell_to_dealers,
            sell_to_retailers=payload.sell_to_retailers,
            sell_to_consumers=payload.sell_to_consumers,
        )
        db.add(row)
    else:
        row.sell_to_distributors = payload.sell_to_distributors
        row.sell_to_suppliers = payload.sell_to_suppliers
        row.sell_to_dealers = payload.sell_to_dealers
        row.sell_to_retailers = payload.sell_to_retailers
        row.sell_to_consumers = payload.sell_to_consumers

    db.flush()
    updated = get_company_sales_capabilities(
        db, company_id=ctx.company_id, company_type=ctx.company_type
    )
    record_audit_log(
        db,
        actor_user_id=ctx.user_id,
        actor_type=ActorType.USER,
        company_id=ctx.company_id,
        action="COMPANY_SALES_CAPABILITIES_UPDATED",
        entity_type="company",
        entity_id=ctx.company_id,
        previous_value=SalesCapabilitiesSchema.model_validate(prev.model_dump()).model_dump(),
        new_value=payload.model_dump(),
    )
    db.commit()
    return updated


_CAP_FIELD_BY_TARGET: dict[CompanyType, str] = {
    CompanyType.DISTRIBUTOR: "sell_to_distributors",
    CompanyType.SUPPLIER: "sell_to_suppliers",
    CompanyType.DEALER: "sell_to_dealers",
    CompanyType.RETAILER: "sell_to_retailers",
}


def assert_can_sell_to_tier(
    db: Session,
    *,
    sender_company_id: uuid.UUID,
    sender_type: CompanyType,
    receiver_type: CompanyType,
) -> None:
    """Ensure sender company's sales capabilities allow selling/dispatching to `receiver_type`."""
    field = _CAP_FIELD_BY_TARGET.get(receiver_type)
    if field is None:
        return
    caps = get_company_sales_capabilities(
        db, company_id=sender_company_id, company_type=sender_type
    )
    if not getattr(caps, field, False):
        raise AppError(
            "VALIDATION_FAILED",
            detail=f"Company sales capabilities do not permit selling to {receiver_type.value}.",
            errors=[
                {
                    "field": "receiver_company_id",
                    "message": f"Sales capability `{field}` is disabled for your organization.",
                }
            ],
        )
