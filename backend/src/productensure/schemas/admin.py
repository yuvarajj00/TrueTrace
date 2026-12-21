"""Platform admin router schemas matching api-spec.md §9."""

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from productensure.models.enums import (
    ActorType,
    CompanyRole,
    CompanyStatus,
    CompanyType,
    PartnerLinkStatus,
    PlatformRole,
    UserStatus,
)
from productensure.schemas.catalog import UnitDetailResponse
from productensure.schemas.common import NormalizedEmail


class AdminCompanyBrandSummary(BaseModel):
    link_id: uuid.UUID
    brand_company_id: uuid.UUID
    brand_name: str
    status: PartnerLinkStatus


class AdminCompanyItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    name: str
    type: CompanyType
    gstin: str | None
    primary_category_id: uuid.UUID | None
    city: str | None
    state: str | None
    country: str | None = None
    status: CompanyStatus
    created_at: datetime
    updated_at: datetime
    dev_invite_url: str | None = None
    member_count: int = 0
    partner_link_count: int = 0
    linked_brands: list[AdminCompanyBrandSummary] = Field(default_factory=list)


class AdminCompanyDetail(AdminCompanyItem):
    member_count: int
    partner_link_count: int


class AdminCompanyPartnerLinkItem(BaseModel):
    link_id: uuid.UUID
    brand_company_id: uuid.UUID
    brand_name: str
    partner_company_id: uuid.UUID
    partner_name: str
    partner_type: CompanyType
    partner_city: str | None
    partner_state: str | None
    partner_country: str | None = None
    partner_status: CompanyStatus
    invited_by_company_id: uuid.UUID | None
    invited_by_company_name: str | None
    status: PartnerLinkStatus
    approved_at: datetime | None
    suspended_at: datetime | None
    suspension_reason: str | None
    rejected_at: datetime | None
    rejection_reason: str | None
    created_at: datetime


class AdminCompanyMemberItem(BaseModel):
    user_id: uuid.UUID
    email: str | None
    phone: str | None
    role: CompanyRole
    status: UserStatus
    created_at: datetime


class AdminStaffAssigneeItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str | None
    platform_role: PlatformRole


class AdminUnitDetailResponse(UnitDetailResponse):
    brand_company_id: uuid.UUID
    brand_name: str
    current_holder_name: str
    product_name: str
    product_sku: str
    batch_number: str


class AdminOverviewCompanies(BaseModel):
    total: int
    active: int
    suspended: int
    by_tier: dict[str, int]


class AdminOverviewPartnerLinks(BaseModel):
    active: int
    pending_approval: int
    suspended: int
    rejected: int


class AdminOverviewAlerts(BaseModel):
    detected: int
    investigating: int
    open_high_severity: int
    resolved: int


class AdminOverviewReports(BaseModel):
    open: int
    resolved: int


class AdminOverviewResponse(BaseModel):
    companies: AdminOverviewCompanies
    partner_links: AdminOverviewPartnerLinks
    fraud_alerts: AdminOverviewAlerts
    fraud_reports: AdminOverviewReports
    blocked_devices: int


class CreateCompanyAdminRequest(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    type: CompanyType
    gstin: str | None = Field(default=None, max_length=20)
    primary_category_id: uuid.UUID | None = None
    city: str | None = Field(default=None, max_length=120)
    state: str | None = Field(default=None, max_length=120)
    country: str | None = Field(default=None, max_length=120)
    admin_email: NormalizedEmail | None = None
    admin_phone: str | None = Field(default=None, max_length=20)
    reason: str = Field(min_length=1, max_length=1000)


class AdminReasonRequest(BaseModel):
    reason: str = Field(min_length=1, max_length=1000)


class AdminInviteMemberRequest(BaseModel):
    email: NormalizedEmail
    role: CompanyRole
    reason: str = Field(min_length=1, max_length=1000)


class AdminStaffItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: str | None
    phone: str | None
    platform_role: PlatformRole
    status: UserStatus
    created_at: datetime
    dev_invite_url: str | None = None


class CreateStaffRequest(BaseModel):
    email: NormalizedEmail
    phone: str | None = Field(default=None, max_length=20)
    platform_role: PlatformRole
    reason: str = Field(min_length=1, max_length=1000)


class UpdateStaffRequest(BaseModel):
    platform_role: PlatformRole | None = None
    status: UserStatus | None = None
    reason: str = Field(min_length=1, max_length=1000)


class AuditLogItem(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    actor_user_id: uuid.UUID | None
    actor_email: str | None = None
    actor_type: ActorType
    company_id: uuid.UUID | None
    company_name: str | None = None
    action: str
    entity_type: str
    entity_id: uuid.UUID | None
    previous_value: dict[str, Any] | list[Any] | None
    new_value: dict[str, Any] | list[Any] | None
    reason: str | None
    created_at: datetime


class CreateCategoryAdminRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    slug: str = Field(min_length=2, max_length=80)
    description: str | None = Field(default=None, max_length=500)
    reason: str = Field(min_length=1, max_length=1000)


class UpdateCategoryAdminRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=500)
    is_active: bool | None = None
    reason: str = Field(min_length=1, max_length=1000)


SupportInviteStatus = Literal["ACTIVE", "EXPIRED", "EXHAUSTED", "REVOKED"]
SupportEscalateTarget = Literal["FRAUD_ANALYST", "PLATFORM_OPS"]
SupportEscalateEntityType = Literal["fraud_report", "fraud_alert", "company", "qr_unit"]


class SupportSummaryResponse(BaseModel):
    active_partner_invites: int
    expired_partner_invites: int
    invited_members: int
    open_escalations: int


class SupportPartnerInviteItem(BaseModel):
    id: uuid.UUID
    brand_company_id: uuid.UUID
    brand_name: str
    inviter_company_id: uuid.UUID
    inviter_name: str
    target_type: CompanyType
    invited_email: str | None
    invited_phone: str | None
    max_uses: int
    used_count: int
    expires_at: datetime
    revoked_at: datetime | None
    created_at: datetime
    invite_status: SupportInviteStatus


class SupportMemberInviteItem(BaseModel):
    user_id: uuid.UUID
    company_id: uuid.UUID
    company_name: str
    company_type: CompanyType
    role: CompanyRole
    email: str | None
    phone: str | None
    created_at: datetime


class SupportInvitesResponse(BaseModel):
    partner_invites: list[SupportPartnerInviteItem]
    member_invites: list[SupportMemberInviteItem]


class SupportResendPartnerInviteResponse(BaseModel):
    id: uuid.UUID
    brand_company_id: uuid.UUID
    brand_name: str
    target_type: CompanyType
    expires_at: datetime
    dev_invite_url: str | None = None


class SupportResendMemberInviteResponse(BaseModel):
    user_id: uuid.UUID
    company_id: uuid.UUID
    email: str
    dev_invite_url: str | None = None


class SupportEscalateRequest(BaseModel):
    target_team: SupportEscalateTarget
    entity_type: SupportEscalateEntityType
    entity_id: uuid.UUID
    summary: str = Field(min_length=3, max_length=240)
    reason: str = Field(min_length=1, max_length=1000)


class SupportEscalationItem(BaseModel):
    id: uuid.UUID
    target_team: SupportEscalateTarget
    entity_type: SupportEscalateEntityType
    entity_id: uuid.UUID
    company_id: uuid.UUID | None
    company_name: str | None
    summary: str
    reason: str | None
    actor_email: str | None
    live_status: Literal["QUEUED", "IN_REVIEW", "RESOLVED"]
    assigned_to_email: str | None = None
    created_at: datetime


class OpsSummaryResponse(BaseModel):
    active_categories: int
    inactive_categories: int
    missing_shipment_items: int
    ops_escalations: int
    rejected_partner_links: int
    pending_partner_links: int
    suspended_companies: int


class OpsSuspendedCompanyItem(BaseModel):
    id: uuid.UUID
    name: str
    type: CompanyType
    gstin: str | None
    city: str | None
    state: str | None
    country: str | None = None
    updated_at: datetime
    suspension_reason: str | None = None


class OpsMissingShipmentItem(BaseModel):
    shipment_id: uuid.UUID
    qr_unit_id: uuid.UUID
    brand_company_id: uuid.UUID
    brand_name: str
    sender_company_id: uuid.UUID
    sender_name: str
    receiver_company_id: uuid.UUID
    receiver_name: str
    dispatched_at: datetime


class OpsActionQueueResponse(BaseModel):
    rejected_links: list[AdminCompanyPartnerLinkItem]
    suspended_companies: list[OpsSuspendedCompanyItem]
    missing_items: list[OpsMissingShipmentItem]
    ops_escalations: list[SupportEscalationItem]


class FraudSummaryResponse(BaseModel):
    by_alert_type: dict[str, int]
    open_critical: int
    open_high: int
    investigating: int
    fraud_escalations: int
