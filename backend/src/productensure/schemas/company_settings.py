"""Schemas for manufacturer enabled tiers and company sales capabilities."""

import uuid

from pydantic import BaseModel

from productensure.models.enums import CompanyType


class TierToggleItem(BaseModel):
    tier: CompanyType
    enabled: bool
    locked: bool = False


class EnabledTiersResponse(BaseModel):
    manufacturer_id: uuid.UUID
    enabled_tiers: list[CompanyType]
    tiers: list[TierToggleItem]


class UpdateEnabledTiersRequest(BaseModel):
    tiers: dict[CompanyType, bool]


class SalesCapabilitiesSchema(BaseModel):
    sell_to_distributors: bool = False
    sell_to_suppliers: bool = False
    sell_to_dealers: bool = False
    sell_to_retailers: bool = False
    sell_to_consumers: bool = False


class CompanySalesCapabilitiesResponse(SalesCapabilitiesSchema):
    company_id: uuid.UUID
    company_type: CompanyType
