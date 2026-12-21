"""Unit tests for hierarchical QR packaging crypto, codes, and PDF label generation."""

import uuid
from datetime import UTC, date, datetime

from productensure.core.config import get_settings
from productensure.core.errors import AppError
from productensure.models.enums import PackageStatus, PackageType
from productensure.schemas.packaging import PackageDetailResponse
from productensure.services.packaging import make_package_code
from productensure.services.pdf_labels import render_single_package_label_pdf
from productensure.services.qr_crypto import (
    derive_package_qr_token_and_url,
    generate_package_qr_token_and_url,
    generate_qr_token_and_url,
    normalize_b2b_package_or_unit_qr_input,
    parse_and_verify_package_qr_code,
    parse_and_verify_qr_code,
)


def test_package_qr_crypto_distinguishes_unit_and_package_tokens() -> None:
    settings = get_settings()

    _, unit_hash, _, unit_url = generate_qr_token_and_url(settings)
    _, pkg_hash, _, pkg_url = generate_package_qr_token_and_url(settings)

    assert "/v/" in unit_url
    assert "/p/" in pkg_url

    # Unit verifier rejects package QR and vice-versa
    assert parse_and_verify_qr_code(settings, unit_url) is not None
    assert parse_and_verify_qr_code(settings, pkg_url) is None
    assert parse_and_verify_package_qr_code(settings, pkg_url) is not None
    assert parse_and_verify_package_qr_code(settings, unit_url) is None

    _, unit_kind, unit_verified = normalize_b2b_package_or_unit_qr_input(settings, unit_url)
    assert unit_kind == "UNIT"
    assert unit_verified is not None and unit_verified.token_hash == unit_hash

    _, pkg_kind, pkg_verified = normalize_b2b_package_or_unit_qr_input(settings, pkg_url)
    assert pkg_kind == "PACKAGE"
    assert pkg_verified is not None and pkg_verified.token_hash == pkg_hash


def test_make_package_code_prefixes() -> None:
    assert make_package_code(PackageType.INNER_BOX).startswith("BOX-")
    assert make_package_code(PackageType.MASTER_CARTON).startswith("CTN-")
    assert make_package_code(PackageType.PALLET).startswith("PLT-")
    assert make_package_code(PackageType.CONTAINER).startswith("TRK-")


def test_render_single_package_label_pdf_homogeneous_and_mixed() -> None:
    settings = get_settings()
    _, _, _, pkg_url = generate_package_qr_token_and_url(settings)
    now = datetime.now(UTC)

    homogeneous = PackageDetailResponse(
        id=uuid.uuid4(),
        company_id=uuid.uuid4(),
        package_type=PackageType.MASTER_CARTON,
        parent_package_id=None,
        product_id=uuid.uuid4(),
        product_name="Dolo 650mg",
        batch_id=uuid.uuid4(),
        batch_number="B-2026-01",
        exp_date=date(2028, 12, 31),
        package_code="CTN-TEST0001",
        status=PackageStatus.PACKED,
        current_holder_id=uuid.uuid4(),
        unit_count=1000,
        children_count=20,
        created_at=now,
        qr_url=pkg_url,
    )
    pdf_hom = render_single_package_label_pdf(homogeneous, settings=settings)
    assert pdf_hom.startswith(b"%PDF-")
    assert len(pdf_hom) > 500

    mixed_container = PackageDetailResponse(
        id=uuid.uuid4(),
        company_id=uuid.uuid4(),
        package_type=PackageType.CONTAINER,
        parent_package_id=None,
        product_id=None,
        product_name=None,
        batch_id=None,
        batch_number=None,
        exp_date=None,
        package_code="TRK-TEST0002",
        status=PackageStatus.IN_TRANSIT,
        current_holder_id=uuid.uuid4(),
        unit_count=5000,
        children_count=5,
        created_at=now,
        qr_url=pkg_url,
    )
    pdf_mix = render_single_package_label_pdf(mixed_container, settings=settings)
    assert pdf_mix.startswith(b"%PDF-")
    assert len(pdf_mix) > 500


def test_derive_package_qr_token_is_deterministic_and_verifiable() -> None:
    settings = get_settings()
    pkg_id = uuid.uuid4()

    tok1, hash1, kv1, url1 = derive_package_qr_token_and_url(settings, package_id=pkg_id)
    tok2, hash2, kv2, url2 = derive_package_qr_token_and_url(
        settings, package_id=pkg_id, key_version=kv1
    )

    assert tok1 == tok2
    assert hash1 == hash2
    assert kv1 == kv2
    assert url1 == url2
    assert "/p/" in url1

    _, kind, verified = normalize_b2b_package_or_unit_qr_input(settings, url1)
    assert kind == "PACKAGE"
    assert verified is not None
    assert verified.token_hash == hash1
    assert verified.key_version == kv1


def test_render_single_package_label_pdf_requires_signed_qr_url() -> None:
    settings = get_settings()
    detail = PackageDetailResponse(
        id=uuid.uuid4(),
        company_id=uuid.uuid4(),
        package_type=PackageType.MASTER_CARTON,
        parent_package_id=None,
        product_id=uuid.uuid4(),
        product_name="Dolo 650mg",
        batch_id=uuid.uuid4(),
        batch_number="B-2026-01",
        exp_date=date(2028, 12, 31),
        package_code="CTN-UNSIGNED1",
        status=PackageStatus.PACKED,
        current_holder_id=uuid.uuid4(),
        unit_count=10,
        children_count=1,
        created_at=datetime.now(UTC),
        qr_url=None,
    )
    try:
        render_single_package_label_pdf(detail, settings=settings)
        raise AssertionError("Expected AppError when qr_url is missing")
    except AppError as exc:
        assert exc.code == "VALIDATION_FAILED"
