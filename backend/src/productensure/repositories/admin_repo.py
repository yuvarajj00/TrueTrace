"""Platform-wide admin repository (invoked exclusively by /api/v1/admin/*)."""

import uuid
from datetime import UTC, datetime
from typing import TypedDict

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session, aliased

from productensure.core.pagination import DecodedCursor
from productensure.models.audit import AuditLog, DeviceBlocklist, UnitStatusEvent
from productensure.models.auth import User
from productensure.models.catalog import Batch, Product, QrUnit
from productensure.models.enums import (
    AlertStatus,
    AlertType,
    CompanyStatus,
    CompanyType,
    InventoryStatus,
    PartnerLinkStatus,
    PlatformRole,
    ReportStatus,
    Severity,
    ShipmentItemStatus,
    UserStatus,
)
from productensure.models.supply_chain import Inventory, Shipment, ShipmentItem
from productensure.models.tenancy import (
    Category,
    Company,
    CompanyMember,
    PartnerBrandLink,
    PartnerInvite,
)
from productensure.models.verification import FraudAlert, FraudReport


class LinkedBrandRow(TypedDict):
    link_id: uuid.UUID
    brand_company_id: uuid.UUID
    brand_name: str
    status: PartnerLinkStatus


class AdminRepository:
    """Cross-tenant repository gated exclusively behind PlatformRole dependencies."""

    @staticmethod
    def list_companies(
        db: Session,
        *,
        company_type: CompanyType | None,
        downstream_only: bool = False,
        status: CompanyStatus | None,
        q: str | None,
        brand_company_id: uuid.UUID | None = None,
        link_status: PartnerLinkStatus | None = None,
        limit: int,
        cursor: DecodedCursor | None,
    ) -> list[Company]:
        stmt = select(Company)
        if company_type is not None:
            stmt = stmt.where(Company.type == company_type)
        elif downstream_only:
            stmt = stmt.where(Company.type != CompanyType.MANUFACTURER)
        if status is not None:
            stmt = stmt.where(Company.status == status)
        if q:
            pattern = f"%{q.strip()}%"
            stmt = stmt.where(or_(Company.name.ilike(pattern), Company.gstin.ilike(pattern)))
        if brand_company_id is not None or link_status is not None:
            link_subq = select(PartnerBrandLink.partner_company_id)
            if brand_company_id is not None:
                link_subq = link_subq.where(PartnerBrandLink.brand_company_id == brand_company_id)
            if link_status is not None:
                link_subq = link_subq.where(PartnerBrandLink.status == link_status)
            stmt = stmt.where(Company.id.in_(link_subq))
        if cursor is not None:
            stmt = stmt.where(
                or_(
                    Company.created_at < cursor.sort_value,
                    and_(Company.created_at == cursor.sort_value, Company.id < cursor.row_id),
                )
            )
        stmt = stmt.order_by(Company.created_at.desc(), Company.id.desc()).limit(limit + 1)
        return list(db.execute(stmt).scalars().all())

    @staticmethod
    def get_companies_summaries(
        db: Session, company_ids: list[uuid.UUID]
    ) -> tuple[
        dict[uuid.UUID, int],
        dict[uuid.UUID, int],
        dict[uuid.UUID, list[LinkedBrandRow]],
    ]:
        if not company_ids:
            return {}, {}, {}

        member_rows = db.execute(
            select(CompanyMember.company_id, func.count())
            .where(CompanyMember.company_id.in_(company_ids))
            .group_by(CompanyMember.company_id)
        ).all()
        member_counts = {cid: int(cnt) for cid, cnt in member_rows}

        brand_co = aliased(Company)
        link_rows = db.execute(
            select(
                PartnerBrandLink.id,
                PartnerBrandLink.brand_company_id,
                PartnerBrandLink.partner_company_id,
                PartnerBrandLink.status,
                brand_co.name,
            )
            .join(brand_co, brand_co.id == PartnerBrandLink.brand_company_id)
            .where(
                or_(
                    PartnerBrandLink.brand_company_id.in_(company_ids),
                    PartnerBrandLink.partner_company_id.in_(company_ids),
                )
            )
            .order_by(PartnerBrandLink.created_at.desc())
        ).all()

        company_id_set = set(company_ids)
        link_counts: dict[uuid.UUID, int] = {}
        linked_brands: dict[uuid.UUID, list[LinkedBrandRow]] = {}
        for link_id, brand_id, partner_id, status, brand_name in link_rows:
            if brand_id in company_id_set:
                link_counts[brand_id] = link_counts.get(brand_id, 0) + 1
            if partner_id in company_id_set:
                link_counts[partner_id] = link_counts.get(partner_id, 0) + 1
                linked_brands.setdefault(partner_id, []).append(
                    {
                        "link_id": link_id,
                        "brand_company_id": brand_id,
                        "brand_name": str(brand_name),
                        "status": status,
                    }
                )
        return member_counts, link_counts, linked_brands

    @staticmethod
    def get_platform_overview(db: Session) -> dict[str, object]:
        company_rows = db.execute(
            select(Company.type, Company.status, func.count()).group_by(
                Company.type, Company.status
            )
        ).all()
        by_tier: dict[str, int] = {t.value: 0 for t in CompanyType}
        active_companies = 0
        suspended_companies = 0
        for c_type, c_status, cnt in company_rows:
            count = int(cnt)
            by_tier[c_type.value] = by_tier.get(c_type.value, 0) + count
            if c_status == CompanyStatus.ACTIVE:
                active_companies += count
            else:
                suspended_companies += count

        link_rows = db.execute(
            select(PartnerBrandLink.status, func.count()).group_by(PartnerBrandLink.status)
        ).all()
        link_counts = {st.value: 0 for st in PartnerLinkStatus}
        for st, cnt in link_rows:
            link_counts[st.value] = int(cnt)

        alert_rows = db.execute(
            select(FraudAlert.status, FraudAlert.severity, func.count()).group_by(
                FraudAlert.status, FraudAlert.severity
            )
        ).all()
        detected = 0
        investigating = 0
        open_high = 0
        resolved_alerts = 0
        for st, sev, cnt in alert_rows:
            count = int(cnt)
            if st == AlertStatus.DETECTED:
                detected += count
            elif st == AlertStatus.INVESTIGATING:
                investigating += count
            elif st == AlertStatus.RESOLVED:
                resolved_alerts += count
            if st != AlertStatus.RESOLVED and sev == Severity.HIGH:
                open_high += count

        report_rows = db.execute(
            select(FraudReport.status, func.count()).group_by(FraudReport.status)
        ).all()
        open_reports = 0
        resolved_reports = 0
        for st, cnt in report_rows:
            if st == ReportStatus.OPEN:
                open_reports = int(cnt)
            else:
                resolved_reports = int(cnt)

        blocked_devices = int(
            db.execute(select(func.count()).select_from(DeviceBlocklist)).scalar_one()
        )

        return {
            "companies": {
                "total": active_companies + suspended_companies,
                "active": active_companies,
                "suspended": suspended_companies,
                "by_tier": by_tier,
            },
            "partner_links": {
                "active": link_counts[PartnerLinkStatus.ACTIVE.value],
                "pending_approval": link_counts[PartnerLinkStatus.PENDING_APPROVAL.value],
                "suspended": link_counts[PartnerLinkStatus.SUSPENDED.value],
                "rejected": link_counts[PartnerLinkStatus.REJECTED.value],
            },
            "fraud_alerts": {
                "detected": detected,
                "investigating": investigating,
                "open_high_severity": open_high,
                "resolved": resolved_alerts,
            },
            "fraud_reports": {
                "open": open_reports,
                "resolved": resolved_reports,
            },
            "blocked_devices": blocked_devices,
        }

    @staticmethod
    def list_company_partners(
        db: Session,
        *,
        company_id: uuid.UUID,
        is_brand: bool,
        status: PartnerLinkStatus | None,
        partner_type: CompanyType | None,
        limit: int,
        cursor: DecodedCursor | None,
    ) -> list[tuple[PartnerBrandLink, Company, Company, Company | None]]:
        brand_co = aliased(Company)
        partner_co = aliased(Company)
        inviter_co = aliased(Company)
        stmt = (
            select(PartnerBrandLink, brand_co, partner_co, inviter_co)
            .join(brand_co, brand_co.id == PartnerBrandLink.brand_company_id)
            .join(partner_co, partner_co.id == PartnerBrandLink.partner_company_id)
            .outerjoin(inviter_co, inviter_co.id == PartnerBrandLink.invited_by_company_id)
        )
        if is_brand:
            stmt = stmt.where(PartnerBrandLink.brand_company_id == company_id)
        else:
            stmt = stmt.where(PartnerBrandLink.partner_company_id == company_id)
        if status is not None:
            stmt = stmt.where(PartnerBrandLink.status == status)
        if partner_type is not None:
            stmt = stmt.where(partner_co.type == partner_type)
        if cursor is not None:
            stmt = stmt.where(
                or_(
                    PartnerBrandLink.created_at < cursor.sort_value,
                    and_(
                        PartnerBrandLink.created_at == cursor.sort_value,
                        PartnerBrandLink.id < cursor.row_id,
                    ),
                )
            )
        stmt = stmt.order_by(
            PartnerBrandLink.created_at.desc(), PartnerBrandLink.id.desc()
        ).limit(limit + 1)
        return [(r[0], r[1], r[2], r[3]) for r in db.execute(stmt).all()]

    @staticmethod
    def list_company_members(
        db: Session, company_id: uuid.UUID
    ) -> list[tuple[CompanyMember, User]]:
        stmt = (
            select(CompanyMember, User)
            .join(User, User.id == CompanyMember.user_id)
            .where(CompanyMember.company_id == company_id)
            .order_by(CompanyMember.created_at.asc())
        )
        return [(r[0], r[1]) for r in db.execute(stmt).all()]

    @staticmethod
    def list_staff_assignees(db: Session) -> list[User]:
        stmt = (
            select(User)
            .where(
                User.platform_role != PlatformRole.NONE,
                User.status == UserStatus.ACTIVE,
            )
            .order_by(User.email.asc())
        )
        return list(db.execute(stmt).scalars().all())

    @staticmethod
    def get_unit_with_context(
        db: Session, *, unit_id: uuid.UUID
    ) -> tuple[QrUnit, Batch, Product, Company, Company] | None:
        brand_co = aliased(Company)
        holder_co = aliased(Company)
        stmt = (
            select(QrUnit, Batch, Product, brand_co, holder_co)
            .join(Batch, Batch.id == QrUnit.batch_id)
            .join(Product, Product.id == Batch.product_id)
            .join(brand_co, brand_co.id == QrUnit.company_id)
            .join(holder_co, holder_co.id == QrUnit.current_holder_id)
            .where(QrUnit.id == unit_id)
        )
        row = db.execute(stmt).first()
        if row is None:
            return None
        return row[0], row[1], row[2], row[3], row[4]

    @staticmethod
    def get_company(db: Session, company_id: uuid.UUID) -> Company | None:
        return db.get(Company, company_id)

    @staticmethod
    def count_company_members_and_links(
        db: Session, company_id: uuid.UUID
    ) -> tuple[int, int]:
        member_count = int(
            db.execute(
                select(func.count()).select_from(CompanyMember).where(
                    CompanyMember.company_id == company_id
                )
            ).scalar_one()
        )
        link_count = int(
            db.execute(
                select(func.count()).select_from(PartnerBrandLink).where(
                    or_(
                        PartnerBrandLink.brand_company_id == company_id,
                        PartnerBrandLink.partner_company_id == company_id,
                    )
                )
            ).scalar_one()
        )
        return member_count, link_count

    @staticmethod
    def list_staff(
        db: Session,
        *,
        limit: int,
        cursor: DecodedCursor | None,
    ) -> list[User]:
        stmt = select(User).where(User.platform_role != PlatformRole.NONE)
        if cursor is not None:
            stmt = stmt.where(
                or_(
                    User.created_at < cursor.sort_value,
                    and_(User.created_at == cursor.sort_value, User.id < cursor.row_id),
                )
            )
        stmt = stmt.order_by(User.created_at.desc(), User.id.desc()).limit(limit + 1)
        return list(db.execute(stmt).scalars().all())

    @staticmethod
    def list_audit_logs(
        db: Session,
        *,
        company_id: uuid.UUID | None,
        actor_user_id: uuid.UUID | None,
        entity_type: str | None,
        action: str | None = None,
        exclude_reads: bool = False,
        dt_from: datetime | None,
        dt_to: datetime | None,
        limit: int,
        cursor: DecodedCursor | None,
    ) -> list[AuditLog]:
        stmt = select(AuditLog)
        if company_id is not None:
            stmt = stmt.where(AuditLog.company_id == company_id)
        if actor_user_id is not None:
            stmt = stmt.where(AuditLog.actor_user_id == actor_user_id)
        if entity_type is not None:
            stmt = stmt.where(AuditLog.entity_type == entity_type)
        if action is not None:
            stmt = stmt.where(AuditLog.action == action)
        if exclude_reads:
            stmt = stmt.where(AuditLog.action != "ADMIN_READ")
        if dt_from is not None:
            stmt = stmt.where(AuditLog.created_at >= dt_from)
        if dt_to is not None:
            stmt = stmt.where(AuditLog.created_at <= dt_to)
        if cursor is not None:
            stmt = stmt.where(
                or_(
                    AuditLog.created_at < cursor.sort_value,
                    and_(AuditLog.created_at == cursor.sort_value, AuditLog.id < cursor.row_id),
                )
            )
        stmt = stmt.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).limit(limit + 1)
        return list(db.execute(stmt).scalars().all())

    @staticmethod
    def resolve_audit_context(
        db: Session, logs: list[AuditLog]
    ) -> tuple[dict[uuid.UUID, str | None], dict[uuid.UUID, str]]:
        user_ids = {row.actor_user_id for row in logs if row.actor_user_id is not None}
        company_ids = {row.company_id for row in logs if row.company_id is not None}
        actor_emails: dict[uuid.UUID, str | None] = {}
        if user_ids:
            for uid, email in db.execute(
                select(User.id, User.email).where(User.id.in_(user_ids))
            ).all():
                actor_emails[uid] = email
        company_names: dict[uuid.UUID, str] = {}
        if company_ids:
            for cid, name in db.execute(
                select(Company.id, Company.name).where(Company.id.in_(company_ids))
            ).all():
                company_names[cid] = str(name)
        return actor_emails, company_names

    @staticmethod
    def list_categories(
        db: Session,
        *,
        is_active: bool | None,
        q: str | None,
        limit: int,
        cursor: DecodedCursor | None,
    ) -> list[Category]:
        stmt = select(Category)
        if is_active is not None:
            stmt = stmt.where(Category.is_active.is_(is_active))
        if q:
            pattern = f"%{q.strip()}%"
            stmt = stmt.where(or_(Category.name.ilike(pattern), Category.slug.ilike(pattern)))
        if cursor is not None:
            stmt = stmt.where(
                or_(
                    Category.created_at < cursor.sort_value,
                    and_(Category.created_at == cursor.sort_value, Category.id < cursor.row_id),
                )
            )
        stmt = stmt.order_by(Category.created_at.desc(), Category.id.desc()).limit(limit + 1)
        return list(db.execute(stmt).scalars().all())

    @staticmethod
    def get_company_unit_with_batch(
        db: Session,
        *,
        company_id: uuid.UUID,
        unit_id: uuid.UUID,
        for_update: bool = False,
    ) -> tuple[QrUnit, Batch] | None:
        stmt = (
            select(QrUnit, Batch)
            .join(Batch, Batch.id == QrUnit.batch_id)
            .where(
                QrUnit.id == unit_id,
                or_(
                    QrUnit.company_id == company_id,
                    QrUnit.current_holder_id == company_id,
                ),
            )
        )
        if for_update:
            stmt = stmt.with_for_update(of=QrUnit)
        row = db.execute(stmt).first()
        return (row[0], row[1]) if row is not None else None

    @staticmethod
    def list_unit_history(db: Session, *, unit_id: uuid.UUID) -> list[UnitStatusEvent]:
        return list(
            db.execute(
                select(UnitStatusEvent)
                .where(UnitStatusEvent.qr_unit_id == unit_id)
                .order_by(UnitStatusEvent.created_at.asc(), UnitStatusEvent.id.asc())
            )
            .scalars()
            .all()
        )

    @staticmethod
    def get_active_inventory_for_unit(
        db: Session, *, unit_id: uuid.UUID
    ) -> Inventory | None:
        return db.execute(
            select(Inventory)
            .where(
                Inventory.qr_unit_id == unit_id,
                Inventory.status == InventoryStatus.ACTIVE,
            )
            .with_for_update()
        ).scalar_one_or_none()

    @staticmethod
    def get_company_shipment(
        db: Session,
        *,
        company_id: uuid.UUID,
        shipment_id: uuid.UUID,
        for_update: bool = False,
    ) -> Shipment | None:
        stmt = select(Shipment).where(
            Shipment.id == shipment_id,
            or_(
                Shipment.brand_company_id == company_id,
                Shipment.sender_company_id == company_id,
                Shipment.receiver_company_id == company_id,
            ),
        )
        if for_update:
            stmt = stmt.with_for_update()
        return db.execute(stmt).scalar_one_or_none()

    @staticmethod
    def get_shipment_item(
        db: Session,
        *,
        shipment_id: uuid.UUID,
        unit_id: uuid.UUID,
        for_update: bool = False,
    ) -> ShipmentItem | None:
        stmt = select(ShipmentItem).where(
            ShipmentItem.shipment_id == shipment_id,
            ShipmentItem.qr_unit_id == unit_id,
        )
        if for_update:
            stmt = stmt.with_for_update()
        return db.execute(stmt).scalar_one_or_none()

    @staticmethod
    def get_unit_by_id(
        db: Session,
        *,
        unit_id: uuid.UUID,
        for_update: bool = False,
    ) -> QrUnit | None:
        stmt = select(QrUnit).where(QrUnit.id == unit_id)
        if for_update:
            stmt = stmt.with_for_update()
        return db.execute(stmt).scalar_one_or_none()

    @staticmethod
    def get_inventory_for_company_unit(
        db: Session,
        *,
        company_id: uuid.UUID,
        unit_id: uuid.UUID,
    ) -> Inventory | None:
        return db.execute(
            select(Inventory)
            .where(Inventory.company_id == company_id, Inventory.qr_unit_id == unit_id)
            .with_for_update()
        ).scalar_one_or_none()

    @staticmethod
    def get_support_summary(db: Session) -> dict[str, int]:
        now = datetime.now(UTC)
        active_partner_invites = int(
            db.execute(
                select(func.count())
                .select_from(PartnerInvite)
                .where(
                    PartnerInvite.revoked_at.is_(None),
                    PartnerInvite.used_count < PartnerInvite.max_uses,
                    PartnerInvite.expires_at > now,
                )
            ).scalar_one()
        )
        expired_partner_invites = int(
            db.execute(
                select(func.count())
                .select_from(PartnerInvite)
                .where(
                    PartnerInvite.revoked_at.is_(None),
                    PartnerInvite.used_count < PartnerInvite.max_uses,
                    PartnerInvite.expires_at <= now,
                )
            ).scalar_one()
        )
        invited_members = int(
            db.execute(
                select(func.count())
                .select_from(CompanyMember)
                .join(User, User.id == CompanyMember.user_id)
                .where(User.status == UserStatus.INVITED)
            ).scalar_one()
        )
        escalations_total = int(
            db.execute(
                select(func.count())
                .select_from(AuditLog)
                .where(AuditLog.action == "SUPPORT_ESCALATE")
            ).scalar_one()
        )
        return {
            "active_partner_invites": active_partner_invites,
            "expired_partner_invites": expired_partner_invites,
            "invited_members": invited_members,
            "open_escalations": escalations_total,
        }

    @staticmethod
    def list_partner_invites(
        db: Session,
        *,
        status_filter: str | None = None,
        q: str | None = None,
        limit: int = 25,
    ) -> list[tuple[PartnerInvite, str, str]]:
        brand_co = aliased(Company)
        inviter_co = aliased(Company)
        now = datetime.now(UTC)
        stmt = (
            select(PartnerInvite, brand_co.name, inviter_co.name)
            .join(brand_co, brand_co.id == PartnerInvite.brand_company_id)
            .join(inviter_co, inviter_co.id == PartnerInvite.inviter_company_id)
            .where(PartnerInvite.revoked_at.is_(None))
        )
        if status_filter == "ACTIVE":
            stmt = stmt.where(
                PartnerInvite.used_count < PartnerInvite.max_uses,
                PartnerInvite.expires_at > now,
            )
        elif status_filter == "EXPIRED":
            stmt = stmt.where(
                PartnerInvite.used_count < PartnerInvite.max_uses,
                PartnerInvite.expires_at <= now,
            )
        elif status_filter == "PENDING":
            stmt = stmt.where(PartnerInvite.used_count < PartnerInvite.max_uses)

        if q:
            pattern = f"%{q.strip()}%"
            stmt = stmt.where(
                or_(
                    brand_co.name.ilike(pattern),
                    inviter_co.name.ilike(pattern),
                    PartnerInvite.invited_email.ilike(pattern),
                    PartnerInvite.invited_phone.ilike(pattern),
                )
            )
        stmt = stmt.order_by(PartnerInvite.created_at.desc(), PartnerInvite.id.desc()).limit(limit)
        return [
            (inv, str(bname), str(iname))
            for inv, bname, iname in db.execute(stmt).all()
        ]

    @staticmethod
    def list_invited_members(
        db: Session,
        *,
        q: str | None = None,
        limit: int = 25,
    ) -> list[tuple[User, CompanyMember, Company]]:
        stmt = (
            select(User, CompanyMember, Company)
            .join(CompanyMember, CompanyMember.user_id == User.id)
            .join(Company, Company.id == CompanyMember.company_id)
            .where(User.status == UserStatus.INVITED)
        )
        if q:
            pattern = f"%{q.strip()}%"
            stmt = stmt.where(
                or_(
                    Company.name.ilike(pattern),
                    User.email.ilike(pattern),
                    User.phone.ilike(pattern),
                )
            )
        stmt = stmt.order_by(CompanyMember.created_at.desc(), User.id.desc()).limit(limit)
        return [(u, cm, co) for u, cm, co in db.execute(stmt).all()]

    @staticmethod
    def get_partner_invite(
        db: Session,
        *,
        invite_id: uuid.UUID,
        for_update: bool = False,
    ) -> tuple[PartnerInvite, str] | None:
        brand_co = aliased(Company)
        stmt = (
            select(PartnerInvite, brand_co.name)
            .join(brand_co, brand_co.id == PartnerInvite.brand_company_id)
            .where(PartnerInvite.id == invite_id)
        )
        if for_update:
            stmt = stmt.with_for_update(of=PartnerInvite)
        row = db.execute(stmt).first()
        return (row[0], str(row[1])) if row is not None else None

    @staticmethod
    def get_company_member_with_user(
        db: Session,
        *,
        company_id: uuid.UUID,
        user_id: uuid.UUID,
        for_update: bool = False,
    ) -> tuple[CompanyMember, User, Company] | None:
        stmt = (
            select(CompanyMember, User, Company)
            .join(User, User.id == CompanyMember.user_id)
            .join(Company, Company.id == CompanyMember.company_id)
            .where(CompanyMember.company_id == company_id, CompanyMember.user_id == user_id)
        )
        if for_update:
            stmt = stmt.with_for_update(of=User)
        row = db.execute(stmt).first()
        return (row[0], row[1], row[2]) if row is not None else None

    @staticmethod
    def list_support_escalations(
        db: Session, *, limit: int = 15
    ) -> list[tuple[AuditLog, str | None, str | None]]:
        actor_u = aliased(User)
        co = aliased(Company)
        stmt = (
            select(AuditLog, actor_u.email, co.name)
            .outerjoin(actor_u, actor_u.id == AuditLog.actor_user_id)
            .outerjoin(co, co.id == AuditLog.company_id)
            .where(AuditLog.action == "SUPPORT_ESCALATE")
            .order_by(AuditLog.created_at.desc(), AuditLog.id.desc())
            .limit(limit)
        )
        return [
            (
                log,
                str(actor_email) if actor_email is not None else None,
                str(cname) if cname is not None else None,
            )
            for log, actor_email, cname in db.execute(stmt).all()
        ]

    @staticmethod
    def get_ops_summary(db: Session) -> dict[str, int]:
        cat_rows = db.execute(
            select(Category.is_active, func.count()).group_by(Category.is_active)
        ).all()
        active_categories = 0
        inactive_categories = 0
        for is_active, cnt in cat_rows:
            if is_active:
                active_categories = int(cnt)
            else:
                inactive_categories = int(cnt)

        missing_shipment_items = int(
            db.execute(
                select(func.count())
                .select_from(ShipmentItem)
                .where(
                    ShipmentItem.status == ShipmentItemStatus.MISSING,
                    ShipmentItem.resolution.is_(None),
                )
            ).scalar_one()
        )
        ops_escalations = int(
            db.execute(
                select(func.count())
                .select_from(AuditLog)
                .where(
                    AuditLog.action == "SUPPORT_ESCALATE",
                    AuditLog.new_value["target_team"].astext == "PLATFORM_OPS",
                )
            ).scalar_one()
        )
        rejected_partner_links = int(
            db.execute(
                select(func.count())
                .select_from(PartnerBrandLink)
                .where(PartnerBrandLink.status == PartnerLinkStatus.REJECTED)
            ).scalar_one()
        )
        pending_partner_links = int(
            db.execute(
                select(func.count())
                .select_from(PartnerBrandLink)
                .where(PartnerBrandLink.status == PartnerLinkStatus.PENDING_APPROVAL)
            ).scalar_one()
        )
        suspended_companies = int(
            db.execute(
                select(func.count())
                .select_from(Company)
                .where(Company.status == CompanyStatus.SUSPENDED)
            ).scalar_one()
        )
        return {
            "active_categories": active_categories,
            "inactive_categories": inactive_categories,
            "missing_shipment_items": missing_shipment_items,
            "ops_escalations": ops_escalations,
            "rejected_partner_links": rejected_partner_links,
            "pending_partner_links": pending_partner_links,
            "suspended_companies": suspended_companies,
        }

    @staticmethod
    def list_rejected_partner_links(
        db: Session, *, limit: int = 20
    ) -> list[tuple[PartnerBrandLink, Company, Company, Company | None]]:
        brand_co = aliased(Company)
        partner_co = aliased(Company)
        inviter_co = aliased(Company)
        stmt = (
            select(PartnerBrandLink, brand_co, partner_co, inviter_co)
            .join(brand_co, brand_co.id == PartnerBrandLink.brand_company_id)
            .join(partner_co, partner_co.id == PartnerBrandLink.partner_company_id)
            .outerjoin(inviter_co, inviter_co.id == PartnerBrandLink.invited_by_company_id)
            .where(PartnerBrandLink.status == PartnerLinkStatus.REJECTED)
            .order_by(PartnerBrandLink.rejected_at.desc(), PartnerBrandLink.id.desc())
            .limit(limit)
        )
        return [(lnk, b, p, inv) for lnk, b, p, inv in db.execute(stmt).all()]

    @staticmethod
    def list_suspended_companies_with_reason(
        db: Session, *, limit: int = 20
    ) -> list[tuple[Company, str | None]]:
        companies = list(
            db.execute(
                select(Company)
                .where(Company.status == CompanyStatus.SUSPENDED)
                .order_by(Company.updated_at.desc(), Company.id.desc())
                .limit(limit)
            )
            .scalars()
            .all()
        )
        if not companies:
            return []
        cids = [c.id for c in companies]
        log_rows = db.execute(
            select(AuditLog.company_id, AuditLog.reason)
            .where(
                AuditLog.company_id.in_(cids),
                AuditLog.action.in_(["ADMIN_COMPANY_SUSPEND", "COMPANY_SUSPEND"]),
            )
            .order_by(AuditLog.created_at.desc())
        ).all()
        reasons: dict[uuid.UUID, str | None] = {}
        for cid, rsn in log_rows:
            if cid is not None and cid not in reasons:
                reasons[cid] = str(rsn) if rsn is not None else None
        return [(c, reasons.get(c.id)) for c in companies]

    @staticmethod
    def list_unresolved_missing_items(
        db: Session, *, limit: int = 20
    ) -> list[tuple[ShipmentItem, Shipment, str, str, str]]:
        brand_co = aliased(Company)
        sender_co = aliased(Company)
        receiver_co = aliased(Company)
        stmt = (
            select(
                ShipmentItem,
                Shipment,
                brand_co.name,
                sender_co.name,
                receiver_co.name,
            )
            .join(Shipment, Shipment.id == ShipmentItem.shipment_id)
            .join(brand_co, brand_co.id == Shipment.brand_company_id)
            .join(sender_co, sender_co.id == Shipment.sender_company_id)
            .join(receiver_co, receiver_co.id == Shipment.receiver_company_id)
            .where(
                ShipmentItem.status == ShipmentItemStatus.MISSING,
                ShipmentItem.resolution.is_(None),
            )
            .order_by(Shipment.dispatched_at.desc(), ShipmentItem.qr_unit_id.desc())
            .limit(limit)
        )
        return [
            (si, sh, str(bname), str(sname), str(rname))
            for si, sh, bname, sname, rname in db.execute(stmt).all()
        ]

    @staticmethod
    def get_fraud_summary(db: Session) -> dict[str, object]:
        type_rows = db.execute(
            select(FraudAlert.alert_type, func.count())
            .where(FraudAlert.status != AlertStatus.RESOLVED)
            .group_by(FraudAlert.alert_type)
        ).all()
        by_alert_type: dict[str, int] = {t.value: 0 for t in AlertType}
        for atype, cnt in type_rows:
            by_alert_type[atype.value] = int(cnt)

        sev_rows = db.execute(
            select(FraudAlert.severity, FraudAlert.status, func.count())
            .where(FraudAlert.status != AlertStatus.RESOLVED)
            .group_by(FraudAlert.severity, FraudAlert.status)
        ).all()
        open_critical = 0
        open_high = 0
        investigating = 0
        for sev, st, cnt in sev_rows:
            count = int(cnt)
            if sev == Severity.CRITICAL:
                open_critical += count
            elif sev == Severity.HIGH:
                open_high += count
            if st == AlertStatus.INVESTIGATING:
                investigating += count

        fraud_escalations = int(
            db.execute(
                select(func.count())
                .select_from(AuditLog)
                .where(
                    AuditLog.action == "SUPPORT_ESCALATE",
                    AuditLog.new_value["target_team"].astext == "FRAUD_ANALYST",
                )
            ).scalar_one()
        )
        return {
            "by_alert_type": by_alert_type,
            "open_critical": open_critical,
            "open_high": open_high,
            "investigating": investigating,
            "fraud_escalations": fraud_escalations,
        }
