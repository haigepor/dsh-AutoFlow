"""Unit tests for Python EfficientViT-SAM-L0 schema validation, evidence review and CLI contract."""
from __future__ import annotations

from copy import deepcopy
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

import numpy as np
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from dsh_visual_segmentation.review import review_masks
from dsh_visual_segmentation.schema import parse_case, parse_segment_request


class ReviewTests(unittest.TestCase):
    def setUp(self) -> None:
        self.mask = np.zeros((4, 4), dtype=bool)
        self.mask[1:3, 1:3] = True
        self.value = {
            "caseId": "reference",
            "source": {"path": str(Path(__file__).resolve()), "sha256": "0" * 64, "width": 4, "height": 4},
            "entityIds": ["A"],
            "variants": [
                {
                    "variantId": "v",
                    "prompts": [
                        {
                            "entityId": "A",
                            "positivePixels": [[1, 1]],
                            "negativePixels": [[0, 0]],
                            "box": [0.0, 0.0, 4.0, 4.0],
                            "roi": [0, 0, 4, 4],
                        }
                    ],
                }
            ],
            "samples": [
                {
                    "sampleId": "S",
                    "pixel": [1, 1],
                    "targetEntityIds": ["A"],
                    "owner": "A",
                    "status": "known",
                    "reason": "Known square interior in the independent binary fixture.",
                }
            ],
            "parts": [{"partId": "body", "entityId": "A", "name": "square"}],
            "interiors": [
                {
                    "partId": "body",
                    "entityId": "A",
                    "rect": [1, 1, 3, 3],
                    "reason": "All four fixture pixels are known foreground.",
                }
            ],
            "claims": [],
            "visualAudits": [
                {
                    "variantId": "v",
                    "entityId": "A",
                    "sourceSha256": "0" * 64,
                    "requestId": "controlled-review-fixture",
                    "maskPixelsSha256": hashlib.sha256((self.mask * 255).astype(np.uint8).tobytes()).hexdigest(),
                    "result": "accepted",
                    "reason": "Controlled fixture receipt, not a real VLM call.",
                }
            ],
            "transparentPairs": [],
        }

    def review(self, value=None, mask=None):
        case = parse_case(self.value if value is None else value)
        return review_masks(case, case.variants[0], {"A": self.mask if mask is None else mask})["entities"][0]

    def test_matching_evidence_and_complete_review_admit_measurement(self) -> None:
        row = self.review()
        self.assertEqual(row["disposition"], "accepted")
        self.assertTrue(row["sourceMeasurementEligible"])

    def test_missing_positive_cannot_be_overruled_by_visual_acceptance(self) -> None:
        mask = self.mask.copy()
        mask[1, 1] = False
        row = self.review(mask=mask)
        self.assertEqual(row["disposition"], "rejected")
        self.assertFalse(row["sourceMeasurementEligible"])

    def test_selected_negative_is_rejected(self) -> None:
        mask = self.mask.copy()
        mask[0, 0] = True
        self.assertIn("selected_negative", [issue["code"] for issue in self.review(mask=mask)["issues"]])

    def test_missing_unsampled_interior_is_rejected(self) -> None:
        mask = self.mask.copy()
        mask[2, 2] = False
        self.assertIn("missing_source_interior", [issue["code"] for issue in self.review(mask=mask)["issues"]])

    def test_unconfirmed_part_prevents_measurement(self) -> None:
        value = deepcopy(self.value)
        value["parts"].append({"partId": "sole", "entityId": "A", "name": "unconfirmed"})
        self.assertEqual(self.review(value)["disposition"], "needs-review")

    def test_visual_receipt_is_required_and_digest_bound(self) -> None:
        no_audit = deepcopy(self.value)
        no_audit["visualAudits"] = []
        self.assertEqual(self.review(no_audit)["disposition"], "needs-review")

        wrong_mask_sha = deepcopy(self.value)
        wrong_mask_sha["visualAudits"][0]["maskPixelsSha256"] = "1" * 64
        row = self.review(wrong_mask_sha)
        self.assertFalse(row["visualReceiptMatched"])
        self.assertFalse(row["sourceMeasurementEligible"])

        wrong_source_sha = deepcopy(self.value)
        wrong_source_sha["visualAudits"][0]["sourceSha256"] = "1" * 64
        with self.assertRaisesRegex(ValueError, "exact source"):
            parse_case(wrong_source_sha)

    def test_owner_conflicts_aliases_and_defect_contradictions_are_rejected(self) -> None:
        conflict = deepcopy(self.value)
        conflict["samples"][0].update({"status": "uncertain", "owner": "uncertain"})
        alias = {**conflict["samples"][0], "sampleId": "alias"}
        conflict["samples"].append(alias)
        conflict["claims"] = [
            {"sampleId": "S", "entityId": "A", "kind": "positive-check", "owner": "A"},
            {"sampleId": "alias", "entityId": "A", "kind": "leakage", "owner": "background"},
        ]
        with self.assertRaisesRegex(ValueError, "same original pixel"):
            parse_case(conflict)

        contradiction = deepcopy(self.value)
        contradiction["claims"] = [{"sampleId": "S", "entityId": "A", "kind": "missing-part", "owner": "A"}]
        self.assertIn("claim_binary_contradiction", [issue["code"] for issue in self.review(contradiction)["issues"]])

    def test_coordinates_and_overlap_rules_are_strict(self) -> None:
        non_int = deepcopy(self.value)
        non_int["variants"][0]["prompts"][0]["positivePixels"] = [[0.5, 1]]
        with self.assertRaises(ValueError):
            parse_case(non_int)

        nan_box = deepcopy(self.value)
        nan_box["variants"][0]["prompts"][0]["box"][0] = float("nan")
        with self.assertRaises(ValueError):
            parse_case(nan_box)

        overlap_case = deepcopy(self.value)
        overlap_case["entityIds"].append("B")
        overlap_case["variants"][0]["prompts"].append({**deepcopy(overlap_case["variants"][0]["prompts"][0]), "entityId": "B"})
        other = np.zeros((4, 4), dtype=bool)
        other[2, 2] = True
        result = review_masks(parse_case(overlap_case), parse_case(overlap_case).variants[0], {"A": self.mask, "B": other})
        self.assertEqual(result["conflicts"][0]["pixels"], 1)
        self.assertTrue(all(row["disposition"] == "rejected" for row in result["entities"]))

        overlap_case["transparentPairs"] = [["A", "B"]]
        transparent = review_masks(parse_case(overlap_case), parse_case(overlap_case).variants[0], {"A": self.mask, "B": self.mask})
        self.assertEqual(transparent["conflicts"], [])


class SegmentProtocolAndCliTests(unittest.TestCase):
    def test_segment_request_validation_and_cli_failure_receipt(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            img_path = root / "source.png"
            Image.new("RGB", (16, 12), color=(40, 80, 120)).save(img_path)
            digest = hashlib.sha256(img_path.read_bytes()).hexdigest()
            payload = {
                "version": "python-l0-segment-v1",
                "threads": 2,
                "models": {
                    "encoder": str(root / "missing-encoder.onnx"),
                    "encoderSha256": "a" * 64,
                    "decoder": str(root / "missing-decoder.onnx"),
                    "decoderSha256": "b" * 64,
                },
                "source": {"path": str(img_path), "sha256": digest, "width": 16, "height": 12},
                "prompts": [
                    {
                        "entityId": "subject-1",
                        "positivePixels": [[8, 6]],
                        "negativePixels": [[0, 0]],
                        "box": [2.0, 2.0, 14.0, 10.0],
                        "roi": [0, 0, 16, 12],
                    }
                ],
            }
            parsed = parse_segment_request(payload)
            self.assertEqual(parsed.prompts[0].entityId, "subject-1")

            req_path = root / "req.json"
            req_path.write_text(json.dumps(payload), encoding="utf-8")
            out_dir = root / "out"
            completed = subprocess.run(
                [sys.executable, "-B", "-X", "utf8", "-m", "dsh_visual_segmentation", "segment", "--request", str(req_path), "--output", str(out_dir)],
                cwd=str(Path(__file__).resolve().parents[1]),
                capture_output=True,
                text=True,
                encoding="utf-8",
            )
            self.assertNotEqual(completed.returncode, 0)
            failure = json.loads((out_dir / "failure.json").read_text(encoding="utf-8"))
            self.assertEqual(failure["status"], "failed")
            self.assertFalse((out_dir / "result.json").exists())


if __name__ == "__main__":
    unittest.main()
