"""Add `manufacturer_enabled_tiers` and `company_sales_capabilities` tables.

Revision ID: 004_tier_topology_and_sales_caps
Revises: 003_hierarchical_packaging
Create Date: 2026-12-15 12:00:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "004_tier_topology_and_sales_caps"
down_revision: str | Sequence[str] | None = "003_hierarchical_packaging"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    company_type_enum = postgresql.ENUM(
        "MANUFACTURER",
        "DISTRIBUTOR",
        "SUPPLIER",
        "DEALER",
        "RETAILER",
        name="company_type",
        create_type=False,
    )

    op.create_table(
        "manufacturer_enabled_tiers",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("manufacturer_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("tier", company_type_enum, nullable=False),
        sa.Column("enabled", sa.Boolean(), server_default=sa.text("true"), nullable=False),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["manufacturer_id"], ["companies.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("manufacturer_id", "tier", name="uq_mfr_enabled_tier"),
    )

    op.create_table(
        "company_sales_capabilities",
        sa.Column("company_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "sell_to_distributors",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "sell_to_suppliers",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "sell_to_dealers",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "sell_to_retailers",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "sell_to_consumers",
            sa.Boolean(),
            server_default=sa.text("false"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(["company_id"], ["companies.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("company_id"),
    )

    op.execute(
        "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE manufacturer_enabled_tiers TO pe_app"
    )
    op.execute(
        "GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE company_sales_capabilities TO pe_app"
    )


def downgrade() -> None:
    op.drop_table("company_sales_capabilities")
    op.drop_table("manufacturer_enabled_tiers")
