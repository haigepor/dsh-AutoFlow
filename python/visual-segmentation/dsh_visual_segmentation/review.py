"""Evidence-based multi-instance mask review preserving original-pixel ownership."""
from __future__ import annotations

import hashlib
from typing import Any

import numpy as np

from .schema import Case, Variant


def review_masks(case: Case, variant: Variant, masks: dict[str, np.ndarray]) -> dict[str, Any]:
    """Apply original-pixel evidence across all declared instances before admitting measurements."""
    rows: dict[str, dict[str, Any]] = {}
    samples = {sample.sampleId: sample for sample in case.samples}
    for prompt in variant.prompts:
        entity_id = prompt.entityId
        mask = masks[entity_id]
        issues: list[dict[str, Any]] = []
        missing_positive = [point for point in prompt.positivePixels if not mask[point[1], point[0]]]
        selected_negative = [point for point in prompt.negativePixels if mask[point[1], point[0]]]
        owner_errors: list[str] = []
        for sample in case.samples:
            if sample.status != "known":
                continue
            selected = bool(mask[sample.pixel[1], sample.pixel[0]])
            belongs = sample.owner == entity_id
            transparent = (entity_id, sample.owner) in case.transparentPairs or (sample.owner, entity_id) in case.transparentPairs
            if (belongs and not selected) or (selected and not belongs and not transparent):
                owner_errors.append(sample.sampleId)
        unresolved = [
            sample.sampleId
            for sample in case.samples
            if sample.status == "uncertain"
            and (entity_id in sample.targetEntityIds or bool(mask[sample.pixel[1], sample.pixel[0]]))
        ]
        interiors = [
            {
                "partId": witness.partId,
                "rect": list(witness.rect),
                "selected": int(mask[witness.rect[1]:witness.rect[3], witness.rect[0]:witness.rect[2]].sum()),
                "total": (witness.rect[2] - witness.rect[0]) * (witness.rect[3] - witness.rect[1]),
            }
            for witness in case.interiors
            if witness.entityId == entity_id
        ]
        missing_interiors = [witness["partId"] for witness in interiors if witness["selected"] != witness["total"]]
        required_parts = {part.partId for part in case.parts if part.entityId == entity_id}
        unconfirmed_parts = sorted(required_parts - {witness["partId"] for witness in interiors})
        claim_contradictions = [
            claim.sampleId
            for claim in case.claims
            if claim.entityId == entity_id
            and claim.kind != "positive-check"
            and bool(mask[samples[claim.sampleId].pixel[1], samples[claim.sampleId].pixel[0]]) == (claim.kind == "missing-part")
        ]
        for code, failures in [
            ("missing_positive", [list(p) for p in missing_positive]),
            ("selected_negative", [list(p) for p in selected_negative]),
            ("source_owner_mismatch", owner_errors),
            ("missing_source_interior", missing_interiors),
            ("claim_binary_contradiction", claim_contradictions),
        ]:
            if failures:
                issues.append({"code": code, "evidence": failures})
        pixels_digest = hashlib.sha256((mask * 255).astype(np.uint8).tobytes()).hexdigest()
        audit = next(
            (audit for audit in case.visualAudits if audit.variantId == variant.variantId and audit.entityId == entity_id),
            None,
        )
        audit_matches = audit is not None and audit.maskPixelsSha256 == pixels_digest
        rows[entity_id] = {
            "entityId": entity_id,
            "maskPixelsSha256": pixels_digest,
            "issues": issues,
            "missingPositive": [list(p) for p in missing_positive],
            "selectedNegative": [list(p) for p in selected_negative],
            "sourceOwnerErrors": owner_errors,
            "unresolvedSourceSamples": unresolved,
            "solidInteriors": interiors,
            "unconfirmedParts": unconfirmed_parts,
            "sourceCoverageConfirmed": bool(required_parts) and not unconfirmed_parts,
            "visualReceiptMatched": audit_matches,
            "visualResult": audit.result if audit_matches else None,
            "overlapConflicts": [],
        }

    conflicts: list[dict[str, Any]] = []
    for index, left in enumerate(case.entityIds):
        for right in case.entityIds[index + 1:]:
            overlap = masks[left] & masks[right]
            count = int(overlap.sum())
            if not count or (left, right) in case.transparentPairs or (right, left) in case.transparentPairs:
                continue
            ys, xs = np.nonzero(overlap)
            conflict = {
                "entityIds": [left, right],
                "pixels": count,
                "bboxHalfOpenPixels": [int(xs.min()), int(ys.min()), int(xs.max()) + 1, int(ys.max()) + 1],
            }
            conflicts.append(conflict)
            for entity_id in (left, right):
                rows[entity_id]["overlapConflicts"].append(conflict)

    for row in rows.values():
        if row["issues"] or row["overlapConflicts"]:
            row["disposition"] = "rejected"
        elif (
            not row["sourceCoverageConfirmed"]
            or row["unresolvedSourceSamples"]
            or row["visualResult"] is None
            or row["visualResult"] == "uncertain"
        ):
            row["disposition"] = "needs-review"
        elif row["visualResult"] != "accepted":
            row["disposition"] = "rejected"
        else:
            row["disposition"] = "accepted"
        row["sourceMeasurementEligible"] = row["disposition"] == "accepted"

    return {"entities": list(rows.values()), "conflicts": conflicts}
