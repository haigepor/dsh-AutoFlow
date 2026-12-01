"""Strict stdlib schema validation for Python EfficientViT-SAM-L0 segmentation protocols."""
from __future__ import annotations

from dataclasses import dataclass
import json
import math
from pathlib import Path
import re
from typing import Any

BATCH_PROTOCOL_VERSION = "python-l0-v1"
SEGMENT_PROTOCOL_VERSION = "python-l0-segment-v1"

_IDENTIFIER_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.:-]*$")
_DIGEST_RE = re.compile(r"^[0-9a-f]{64}$")

Pixel = tuple[int, int]
Bounds = tuple[float, float, float, float]
IntRect = tuple[int, int, int, int]


def _require_dict(value: Any, path: str, allowed_keys: set[str], required_keys: set[str] | None = None) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError(f"{path}: expected object.")
    extra = set(value) - allowed_keys
    if extra:
        raise ValueError(f"{path}: unexpected fields {sorted(extra)}.")
    req = allowed_keys if required_keys is None else required_keys
    missing = req - set(value)
    if missing:
        raise ValueError(f"{path}: missing required fields {sorted(missing)}.")
    return value


def _require_str(value: Any, path: str, *, min_length: int = 0, pattern: re.Pattern[str] | None = None) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{path}: expected string.")
    if len(value) < min_length:
        raise ValueError(f"{path}: string length must be >= {min_length}.")
    if pattern is not None and not pattern.match(value):
        raise ValueError(f"{path}: invalid format {value!r}.")
    return value


def _require_identifier(value: Any, path: str) -> str:
    return _require_str(value, path, min_length=1, pattern=_IDENTIFIER_RE)


def _require_digest(value: Any, path: str) -> str:
    return _require_str(value, path, min_length=64, pattern=_DIGEST_RE)


def _require_int(value: Any, path: str, *, minimum: int | None = None) -> int:
    if isinstance(value, bool) or not isinstance(value, int):
        raise ValueError(f"{path}: expected integer.")
    if minimum is not None and value < minimum:
        raise ValueError(f"{path}: integer must be >= {minimum}.")
    return value


def _require_finite_number(value: Any, path: str) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f"{path}: expected finite number.")
    number = float(value)
    if not math.isfinite(number):
        raise ValueError(f"{path}: number must be finite.")
    return number


def _require_list(value: Any, path: str, *, min_length: int = 0) -> list[Any]:
    if not isinstance(value, list):
        raise ValueError(f"{path}: expected array.")
    if len(value) < min_length:
        raise ValueError(f"{path}: array length must be >= {min_length}.")
    return value


def _require_pixel(value: Any, path: str) -> Pixel:
    if not isinstance(value, (list, tuple)) or len(value) != 2:
        raise ValueError(f"{path}: expected [x, y] integer pixel.")
    return (_require_int(value[0], f"{path}[0]", minimum=0), _require_int(value[1], f"{path}[1]", minimum=0))


def _require_bounds(value: Any, path: str) -> Bounds:
    if not isinstance(value, (list, tuple)) or len(value) != 4:
        raise ValueError(f"{path}: expected [x0, y0, x1, y1] continuous bounds.")
    return (
        _require_finite_number(value[0], f"{path}[0]"),
        _require_finite_number(value[1], f"{path}[1]"),
        _require_finite_number(value[2], f"{path}[2]"),
        _require_finite_number(value[3], f"{path}[3]"),
    )


def _require_int_rect(value: Any, path: str) -> IntRect:
    if not isinstance(value, (list, tuple)) or len(value) != 4:
        raise ValueError(f"{path}: expected [x0, y0, x1, y1] integer half-open rectangle.")
    return (
        _require_int(value[0], f"{path}[0]", minimum=0),
        _require_int(value[1], f"{path}[1]", minimum=0),
        _require_int(value[2], f"{path}[2]", minimum=0),
        _require_int(value[3], f"{path}[3]", minimum=0),
    )


def _require_literal(value: Any, path: str, allowed: set[str]) -> str:
    text = _require_str(value, path)
    if text not in allowed:
        raise ValueError(f"{path}: expected one of {sorted(allowed)}, got {text!r}.")
    return text


@dataclass(frozen=True)
class Source:
    path: Path
    sha256: str
    width: int
    height: int


@dataclass(frozen=True)
class Models:
    encoder: Path
    encoderSha256: str
    decoder: Path
    decoderSha256: str
    windowsDllDirectory: Path | None = None


@dataclass(frozen=True)
class Prompt:
    entityId: str
    positivePixels: list[Pixel]
    negativePixels: list[Pixel]
    box: Bounds
    roi: IntRect


@dataclass(frozen=True)
class Variant:
    variantId: str
    prompts: list[Prompt]


@dataclass(frozen=True)
class Sample:
    sampleId: str
    pixel: Pixel
    targetEntityIds: list[str]
    owner: str
    status: str
    reason: str


@dataclass(frozen=True)
class Part:
    partId: str
    entityId: str
    name: str


@dataclass(frozen=True)
class Interior:
    partId: str
    entityId: str
    rect: IntRect
    reason: str


@dataclass(frozen=True)
class Claim:
    sampleId: str
    entityId: str
    kind: str
    owner: str


@dataclass(frozen=True)
class VisualAudit:
    variantId: str
    entityId: str
    sourceSha256: str
    requestId: str
    maskPixelsSha256: str
    result: str
    reason: str


@dataclass(frozen=True)
class Case:
    caseId: str
    source: Source
    entityIds: list[str]
    variants: list[Variant]
    samples: list[Sample]
    parts: list[Part]
    interiors: list[Interior]
    claims: list[Claim]
    visualAudits: list[VisualAudit]
    transparentPairs: list[tuple[str, str]]


@dataclass(frozen=True)
class BatchRequest:
    version: str
    models: Models
    threads: int
    cases: list[Case]


@dataclass(frozen=True)
class SegmentRequest:
    version: str
    models: Models
    threads: int
    source: Source
    prompts: list[Prompt]
    exportOriginalColor: bool = True
    exportOverlay: bool = False


def parse_source(raw: Any, path: str = "source") -> Source:
    obj = _require_dict(raw, path, {"path", "sha256", "width", "height"})
    return Source(
        path=Path(_require_str(obj["path"], f"{path}.path", min_length=1)),
        sha256=_require_digest(obj["sha256"], f"{path}.sha256"),
        width=_require_int(obj["width"], f"{path}.width", minimum=1),
        height=_require_int(obj["height"], f"{path}.height", minimum=1),
    )


def parse_models(raw: Any, path: str = "models") -> Models:
    obj = _require_dict(
        raw,
        path,
        {"encoder", "encoderSha256", "decoder", "decoderSha256", "windowsDllDirectory"},
        required_keys={"encoder", "encoderSha256", "decoder", "decoderSha256"},
    )
    dll_raw = obj.get("windowsDllDirectory")
    dll_dir = None if dll_raw is None else Path(_require_str(dll_raw, f"{path}.windowsDllDirectory", min_length=1))
    return Models(
        encoder=Path(_require_str(obj["encoder"], f"{path}.encoder", min_length=1)),
        encoderSha256=_require_digest(obj["encoderSha256"], f"{path}.encoderSha256"),
        decoder=Path(_require_str(obj["decoder"], f"{path}.decoder", min_length=1)),
        decoderSha256=_require_digest(obj["decoderSha256"], f"{path}.decoderSha256"),
        windowsDllDirectory=dll_dir,
    )


def _validate_prompt_geometry(prompt: Prompt, width: int, height: int) -> None:
    x0, y0, x1, y1 = prompt.roi
    bx0, by0, bx1, by1 = prompt.box
    if not (0 <= x0 < x1 <= width and 0 <= y0 < y1 <= height and 0 <= bx0 < bx1 <= width and 0 <= by0 < by1 <= height):
        raise ValueError("ROI and box coordinates must be valid original-image bounds.")
    if set(prompt.positivePixels) & set(prompt.negativePixels):
        raise ValueError("The same source pixel cannot be both a positive and a negative prompt.")
    if any(not (x0 <= x < x1 and y0 <= y < y1) for x, y in prompt.positivePixels + prompt.negativePixels):
        raise ValueError("All prompt pixels must lie inside their original-coordinate ROI.")


def parse_prompt(raw: Any, path: str) -> Prompt:
    obj = _require_dict(raw, path, {"entityId", "positivePixels", "negativePixels", "box", "roi"})
    pos = [_require_pixel(item, f"{path}.positivePixels[{i}]") for i, item in enumerate(_require_list(obj["positivePixels"], f"{path}.positivePixels", min_length=1))]
    neg = [_require_pixel(item, f"{path}.negativePixels[{i}]") for i, item in enumerate(_require_list(obj["negativePixels"], f"{path}.negativePixels"))]
    return Prompt(
        entityId=_require_identifier(obj["entityId"], f"{path}.entityId"),
        positivePixels=pos,
        negativePixels=neg,
        box=_require_bounds(obj["box"], f"{path}.box"),
        roi=_require_int_rect(obj["roi"], f"{path}.roi"),
    )


def parse_case(raw: Any, path: str = "case") -> Case:
    obj = _require_dict(
        raw,
        path,
        {"caseId", "source", "entityIds", "variants", "samples", "parts", "interiors", "claims", "visualAudits", "transparentPairs"},
    )
    case_id = _require_identifier(obj["caseId"], f"{path}.caseId")
    source = parse_source(obj["source"], f"{path}.source")
    entity_ids = [_require_identifier(item, f"{path}.entityIds[{i}]") for i, item in enumerate(_require_list(obj["entityIds"], f"{path}.entityIds", min_length=1))]
    ids = set(entity_ids)
    if len(ids) != len(entity_ids) or ids & {"background", "uncertain"}:
        raise ValueError("Entity IDs must be unique and cannot use reserved owner labels.")

    variants: list[Variant] = []
    for i, item in enumerate(_require_list(obj["variants"], f"{path}.variants", min_length=1)):
        vobj = _require_dict(item, f"{path}.variants[{i}]", {"variantId", "prompts"})
        prompts = [parse_prompt(p, f"{path}.variants[{i}].prompts[{j}]") for j, p in enumerate(_require_list(vobj["prompts"], f"{path}.variants[{i}].prompts", min_length=1))]
        variants.append(Variant(variantId=_require_identifier(vobj["variantId"], f"{path}.variants[{i}].variantId"), prompts=prompts))
    if len({v.variantId for v in variants}) != len(variants):
        raise ValueError("Variant IDs must be unique.")

    width, height = source.width, source.height
    for variant in variants:
        if len(variant.prompts) != len(ids) or {p.entityId for p in variant.prompts} != ids:
            raise ValueError("Every variant must supply exactly all source entity IDs.")
        for prompt in variant.prompts:
            _validate_prompt_geometry(prompt, width, height)

    samples: list[Sample] = []
    sample_map: dict[str, Sample] = {}
    owners: dict[Pixel, str] = {}
    for i, item in enumerate(_require_list(obj["samples"], f"{path}.samples")):
        sobj = _require_dict(item, f"{path}.samples[{i}]", {"sampleId", "pixel", "targetEntityIds", "owner", "status", "reason"})
        sample = Sample(
            sampleId=_require_identifier(sobj["sampleId"], f"{path}.samples[{i}].sampleId"),
            pixel=_require_pixel(sobj["pixel"], f"{path}.samples[{i}].pixel"),
            targetEntityIds=[_require_identifier(t, f"{path}.samples[{i}].targetEntityIds[{j}]") for j, t in enumerate(_require_list(sobj["targetEntityIds"], f"{path}.samples[{i}].targetEntityIds", min_length=1))],
            owner=_require_str(sobj["owner"], f"{path}.samples[{i}].owner"),
            status=_require_literal(sobj["status"], f"{path}.samples[{i}].status", {"known", "uncertain"}),
            reason=_require_str(sobj["reason"], f"{path}.samples[{i}].reason", min_length=1),
        )
        if sample.sampleId in sample_map:
            raise ValueError("Sample IDs must be unique.")
        x, y = sample.pixel
        if not (x < width and y < height) or sample.owner not in ids | {"background", "uncertain"}:
            raise ValueError("Sample coordinate or source owner is invalid.")
        if (sample.status == "uncertain") != (sample.owner == "uncertain"):
            raise ValueError("Uncertain source evidence must keep its owner uncertain.")
        if not set(sample.targetEntityIds) <= ids:
            raise ValueError("A source sample must identify its affected source entities.")
        if sample.pixel in owners and owners[sample.pixel] != sample.owner:
            raise ValueError("Co-located source samples must agree on ownership, including aliases.")
        owners[sample.pixel] = sample.owner
        sample_map[sample.sampleId] = sample
        samples.append(sample)

    claims: list[Claim] = []
    claimed_owners: dict[Pixel, str] = {}
    for i, item in enumerate(_require_list(obj["claims"], f"{path}.claims")):
        cobj = _require_dict(item, f"{path}.claims[{i}]", {"sampleId", "entityId", "kind", "owner"})
        claim = Claim(
            sampleId=_require_identifier(cobj["sampleId"], f"{path}.claims[{i}].sampleId"),
            entityId=_require_identifier(cobj["entityId"], f"{path}.claims[{i}].entityId"),
            kind=_require_literal(cobj["kind"], f"{path}.claims[{i}].kind", {"positive-check", "missing-part", "leakage"}),
            owner=_require_str(cobj["owner"], f"{path}.claims[{i}].owner"),
        )
        if claim.sampleId not in sample_map or claim.entityId not in ids or claim.owner not in ids | {"background", "uncertain"}:
            raise ValueError("A review claim must use a supplied sample and existing source identity.")
        sample = sample_map[claim.sampleId]
        if sample.status == "known" and sample.owner != claim.owner:
            raise ValueError("A review claim contradicts known original-pixel ownership.")
        if sample.pixel in claimed_owners and claimed_owners[sample.pixel] != claim.owner:
            raise ValueError("Point checks and defect claims contradict ownership at the same original pixel.")
        if claim.kind == "missing-part" and claim.owner != claim.entityId:
            raise ValueError("A missing-part pixel must belong to the target source entity.")
        if claim.kind == "leakage" and claim.owner in {claim.entityId, "uncertain"}:
            raise ValueError("A leakage pixel must belong to a different source entity or background.")
        claimed_owners[sample.pixel] = claim.owner
        claims.append(claim)

    parts: list[Part] = []
    part_map: dict[str, Part] = {}
    for i, item in enumerate(_require_list(obj["parts"], f"{path}.parts")):
        pobj = _require_dict(item, f"{path}.parts[{i}]", {"partId", "entityId", "name"})
        part = Part(
            partId=_require_identifier(pobj["partId"], f"{path}.parts[{i}].partId"),
            entityId=_require_identifier(pobj["entityId"], f"{path}.parts[{i}].entityId"),
            name=_require_str(pobj["name"], f"{path}.parts[{i}].name"),
        )
        if part.partId in part_map or part.entityId not in ids:
            raise ValueError("Part IDs must be unique and owned by a source entity.")
        part_map[part.partId] = part
        parts.append(part)

    interiors: list[Interior] = []
    for i, item in enumerate(_require_list(obj["interiors"], f"{path}.interiors")):
        iobj = _require_dict(item, f"{path}.interiors[{i}]", {"partId", "entityId", "rect", "reason"})
        interior = Interior(
            partId=_require_identifier(iobj["partId"], f"{path}.interiors[{i}].partId"),
            entityId=_require_identifier(iobj["entityId"], f"{path}.interiors[{i}].entityId"),
            rect=_require_int_rect(iobj["rect"], f"{path}.interiors[{i}].rect"),
            reason=_require_str(iobj["reason"], f"{path}.interiors[{i}].reason", min_length=1),
        )
        x0, y0, x1, y1 = interior.rect
        if interior.partId not in part_map or part_map[interior.partId].entityId != interior.entityId:
            raise ValueError("An interior witness must belong to its declared source part.")
        if not (0 <= x0 < x1 <= width and 0 <= y0 < y1 <= height):
            raise ValueError("A solid-interior witness must use original-image integer bounds.")
        interiors.append(interior)

    variant_ids = {v.variantId for v in variants}
    visual_audits: list[VisualAudit] = []
    audit_keys: set[tuple[str, str]] = set()
    for i, item in enumerate(_require_list(obj["visualAudits"], f"{path}.visualAudits")):
        aobj = _require_dict(item, f"{path}.visualAudits[{i}]", {"variantId", "entityId", "sourceSha256", "requestId", "maskPixelsSha256", "result", "reason"})
        audit = VisualAudit(
            variantId=_require_identifier(aobj["variantId"], f"{path}.visualAudits[{i}].variantId"),
            entityId=_require_identifier(aobj["entityId"], f"{path}.visualAudits[{i}].entityId"),
            sourceSha256=_require_digest(aobj["sourceSha256"], f"{path}.visualAudits[{i}].sourceSha256"),
            requestId=_require_str(aobj["requestId"], f"{path}.visualAudits[{i}].requestId", min_length=1),
            maskPixelsSha256=_require_digest(aobj["maskPixelsSha256"], f"{path}.visualAudits[{i}].maskPixelsSha256"),
            result=_require_literal(aobj["result"], f"{path}.visualAudits[{i}].result", {"accepted", "uncertain", "wrong-entity", "missing-parts"}),
            reason=_require_str(aobj["reason"], f"{path}.visualAudits[{i}].reason", min_length=1),
        )
        key = (audit.variantId, audit.entityId)
        if key in audit_keys or audit.variantId not in variant_ids or audit.entityId not in ids:
            raise ValueError("Visual receipts must bind one known variant and source entity exactly once.")
        if audit.sourceSha256 != source.sha256:
            raise ValueError("Visual receipts must belong to this exact source image.")
        audit_keys.add(key)
        visual_audits.append(audit)

    transparent_pairs: list[tuple[str, str]] = []
    for i, item in enumerate(_require_list(obj["transparentPairs"], f"{path}.transparentPairs")):
        if not isinstance(item, (list, tuple)) or len(item) != 2:
            raise ValueError(f"{path}.transparentPairs[{i}]: expected [left, right].")
        left = _require_identifier(item[0], f"{path}.transparentPairs[{i}][0]")
        right = _require_identifier(item[1], f"{path}.transparentPairs[{i}][1]")
        if left == right or left not in ids or right not in ids:
            raise ValueError("Transparent relationships must name two different source entities.")
        transparent_pairs.append((left, right))

    return Case(
        caseId=case_id,
        source=source,
        entityIds=entity_ids,
        variants=variants,
        samples=samples,
        parts=parts,
        interiors=interiors,
        claims=claims,
        visualAudits=visual_audits,
        transparentPairs=transparent_pairs,
    )


def parse_batch_request(raw: Any) -> BatchRequest:
    if isinstance(raw, (bytes, str)):
        raw = json.loads(raw)
    obj = _require_dict(raw, "request", {"version", "models", "threads", "cases"})
    version = _require_literal(obj["version"], "request.version", {BATCH_PROTOCOL_VERSION})
    models = parse_models(obj["models"], "request.models")
    threads = _require_int(obj["threads"], "request.threads", minimum=1)
    cases = [parse_case(item, f"request.cases[{i}]") for i, item in enumerate(_require_list(obj["cases"], "request.cases", min_length=1))]
    if len({c.caseId for c in cases}) != len(cases):
        raise ValueError("Case IDs must be unique.")
    return BatchRequest(version=version, models=models, threads=threads, cases=cases)


def parse_segment_request(raw: Any) -> SegmentRequest:
    if isinstance(raw, (bytes, str)):
        raw = json.loads(raw)
    obj = _require_dict(
        raw,
        "request",
        {"version", "models", "threads", "source", "prompts", "exportOriginalColor", "exportOverlay"},
        required_keys={"version", "models", "threads", "source", "prompts"},
    )
    version = _require_literal(obj["version"], "request.version", {SEGMENT_PROTOCOL_VERSION})
    models = parse_models(obj["models"], "request.models")
    threads = _require_int(obj["threads"], "request.threads", minimum=1)
    source = parse_source(obj["source"], "request.source")
    prompts = [parse_prompt(item, f"request.prompts[{i}]") for i, item in enumerate(_require_list(obj["prompts"], "request.prompts", min_length=1))]
    if len({p.entityId for p in prompts}) != len(prompts):
        raise ValueError("Prompt entity IDs must be unique.")
    for prompt in prompts:
        _validate_prompt_geometry(prompt, source.width, source.height)
    export_original_color = obj.get("exportOriginalColor", True)
    export_overlay = obj.get("exportOverlay", False)
    if not isinstance(export_original_color, bool) or not isinstance(export_overlay, bool):
        raise ValueError("Export flags must be booleans.")
    return SegmentRequest(
        version=version,
        models=models,
        threads=threads,
        source=source,
        prompts=prompts,
        exportOriginalColor=export_original_color,
        exportOverlay=export_overlay,
    )
