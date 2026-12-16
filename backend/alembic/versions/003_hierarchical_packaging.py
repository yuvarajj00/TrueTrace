"""Add hierarchical QR packaging (`packages`, `shipment_packages`, and FK columns).

Revision ID: 003_hierarchical_packaging
Revises: 002_add_company_country
Create Date: 2026-12-14 15:15:00+00:00
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "003_hierarchical_packaging"
down_revision: str | Sequence[str] | None = "002_add_company_country"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    package_type_enum = postgresql.ENUM(
        "INNER_BOX",
        "MASTER_CARTON",
        "PALLET",
        "CONTAINER",
        name="package_type",
        create_type=False,
    )
    package_status_enum = postgresql.ENUM(
        "PACKED",
        "IN_TRANSIT",
        "IN_CUSTODY",
        "AT_RETAILER",
        "UNPACKED",
        "REVOKED",
        name="package_status",
        create_type=False,
    )
    package_type_enum.create(op.get_bind(), checkfirst=True)
    package_status_enum.create(op.get_bind(), checkfirst=True)

    op.create_table(
        "packages",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("company_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("package_type", package_type_enum, nullable=False),
        sa.Column("parent_package_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("product_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("batch_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("public_token_hash", sa.Text(), nullable=False),
        sa.Column("key_version", sa.Integer(), nullable=False),
        sa.Column("package_code", sa.Text(), nullable=False),
        sa.Column("status", package_status_enum, nullable=False),
        sa.Column("current_holder_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "unit_count",
            sa.Integer(),
            server_default=sa.text("0"),
            nullable=False,
        ),
        sa.Column("unpacked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("unpacked_by", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "(package_type IN ('INNER_BOX', 'MASTER_CARTON') "
            "AND product_id IS NOT NULL AND batch_id IS NOT NULL) "
            "OR (package_type = 'CONTAINER' AND product_id IS NULL AND batch_id IS NULL) "
            "OR (package_type = 'PALLET')",
            name="ck_packages_purity_fields",
        ),
        sa.CheckConstraint("unit_count >= 0", name="ck_packages_unit_count_non_neg"),
        sa.ForeignKeyConstraint(["company_id"], ["companies.id"]),
        sa.ForeignKeyConstraint(["parent_package_id"], ["packages.id"]),
        sa.ForeignKeyConstraint(["product_id"], ["products.id"]),
        sa.ForeignKeyConstraint(["batch_id"], ["batches.id"]),
        sa.ForeignKeyConstraint(["current_holder_id"], ["companies.id"]),
        sa.ForeignKeyConstraint(["unpacked_by"], ["users.id"]),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("public_token_hash"),
        sa.UniqueConstraint("package_code"),
    )
    op.create_index("ix_packages_parent_package_id", "packages", ["parent_package_id"])
    op.create_index("ix_packages_current_holder_id", "packages", ["current_holder_id"])
    op.create_index("ix_packages_batch_id", "packages", ["batch_id"])

    op.create_table(
        "shipment_packages",
        sa.Column("shipment_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("package_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("accepted_by", postgresql.UUID(as_uuid=True), nullable=True),
        sa.ForeignKeyConstraint(["shipment_id"], ["shipments.id"]),
        sa.ForeignKeyConstraint(["package_id"], ["packages.id"]),
        sa.ForeignKeyConstraint(["accepted_by"], ["users.id"]),
        sa.PrimaryKeyConstraint("shipment_id", "package_id"),
    )

    op.add_column(
        "qr_units",
        sa.Column("package_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.create_foreign_key(
        "fk_qr_units_package_id",
        "qr_units",
        "packages",
        ["package_id"],
        ["id"],
    )
    op.create_index("ix_qr_units_package_id", "qr_units", ["package_id"])

    op.add_column(
        "qr_generation_jobs",
        sa.Column("packaging_config", postgresql.JSONB(), nullable=True),
    )

    op.add_column(
        "shipments",
        sa.Column("container_package_id", postgresql.UUID(as_uuid=True), nullable=True),
    )
    op.create_foreign_key(
        "fk_shipments_container_package_id",
        "shipments",
        "packages",
        ["container_package_id"],
        ["id"],
    )

    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE packages TO pe_app")
    op.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE shipment_packages TO pe_app")


def downgrade() -> None:
    op.drop_constraint("fk_shipments_container_package_id", "shipments", type_="foreignkey")
    op.drop_column("shipments", "container_package_id")
    op.drop_column("qr_generation_jobs", "packaging_config")
    op.drop_index("ix_qr_units_package_id", table_name="qr_units")
    op.drop_constraint("fk_qr_units_package_id", "qr_units", type_="foreignkey")
    op.drop_column("qr_units", "package_id")
    op.drop_table("shipment_packages")
    op.drop_index("ix_packages_batch_id", table_name="packages")
    op.drop_index("ix_packages_current_holder_id", table_name="packages")
    op.drop_index("ix_packages_parent_package_id", table_name="packages")
    op.drop_table("packages")
    postgresql.ENUM(name="package_status").drop(op.get_bind(), checkfirst=True)
    postgresql.ENUM(name="package_type").drop(op.get_bind(), checkfirst=True)
