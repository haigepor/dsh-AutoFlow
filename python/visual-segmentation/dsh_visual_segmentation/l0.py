"""EfficientViT-SAM-L0 ONNX runtime inference, ROI embedding cache and artifact export."""
from __future__ import annotations

import ctypes
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import time
from typing import Any

import numpy as np
from PIL import Image, ImageOps

from .review import review_masks
from .schema import BatchRequest, Models, Prompt, SegmentRequest, Source


def resized_shape(width: int, height: int, long_side: int) -> tuple[int, int]:
    return (
        int(width * long_side / max(width, height) + 0.5),
        int(height * long_side / max(width, height) + 0.5),
    )


def resize_float(values: np.ndarray, size: tuple[int, int]) -> np.ndarray:
    return np.asarray(Image.fromarray(values.astype(np.float32)).resize(size, Image.Resampling.BILINEAR))


def save_json(path: Path, value: object) -> None:
    temporary = path.with_suffix(path.suffix + ".pending")
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    temporary.replace(path)


def _load_windows_dlls(directory: Path | None) -> list[Any]:
    handles: list[Any] = []
    if os.name != "nt" or directory is None:
        return handles
    if not directory.is_dir():
        raise ValueError(f"Configured Windows DLL directory does not exist: {directory}")
    handles.append(os.add_dll_directory(str(directory)))
    for filename in ("msvcp140.dll", "msvcp140_1.dll", "msvcp140_2.dll"):
        candidate = directory / filename
        if candidate.is_file():
            handles.append(ctypes.WinDLL(str(candidate)))
    scripts_dir = directory / "Scripts"
    if scripts_dir.is_dir():
        handles.append(os.add_dll_directory(str(scripts_dir)))
        for filename in ("vcruntime140.dll", "vcruntime140_1.dll"):
            candidate = scripts_dir / filename
            if candidate.is_file():
                handles.append(ctypes.WinDLL(str(candidate)))
    return handles


def _verify_file_digest(path: Path, expected_sha256: str, label: str) -> bytes:
    if not path.is_file():
        raise ValueError(f"{label} file does not exist: {path}")
    contents = path.read_bytes()
    actual = hashlib.sha256(contents).hexdigest()
    if actual != expected_sha256:
        raise ValueError(f"{label} digest mismatch for {path}: expected {expected_sha256}, got {actual}")
    return contents


def preflight_models(models: Models) -> dict[str, Any]:
    """Verify DLLs, onnxruntime importability and exact SHA-256 digests without running inference."""
    dll_handles = _load_windows_dlls(models.windowsDllDirectory)
    try:
        import onnxruntime as ort
        _verify_file_digest(models.encoder, models.encoderSha256, "Model encoder")
        _verify_file_digest(models.decoder, models.decoderSha256, "Model decoder")
        combined_sha = hashlib.sha256(f"{models.encoderSha256}:{models.decoderSha256}".encode("ascii")).hexdigest()
        return {
            "status": "ok",
            "runtimeVersion": "python-l0-v1",
            "onnxruntimeVersion": ort.__version__,
            "numpyVersion": np.__version__,
            "modelSha256": combined_sha,
            "encoderSha256": models.encoderSha256,
            "decoderSha256": models.decoderSha256,
        }
    finally:
        for handle in dll_handles:
            close = getattr(handle, "close", None)
            if callable(close):
                close()


class L0Segmenter:
    """Own ONNX Runtime sessions and same-source ROI embedding cache inside this Python process."""

    def __init__(self, models: Models, threads: int):
        self.dll_handles = _load_windows_dlls(models.windowsDllDirectory)
        import onnxruntime as ort

        self.ort_version: str = ort.__version__
        options = ort.SessionOptions()
        options.intra_op_num_threads = threads
        options.inter_op_num_threads = 1
        encoder_bytes = _verify_file_digest(models.encoder, models.encoderSha256, "Model encoder")
        decoder_bytes = _verify_file_digest(models.decoder, models.decoderSha256, "Model decoder")
        self.encoder_session = ort.InferenceSession(encoder_bytes, options, providers=["CPUExecutionProvider"])
        self.decoder_session = ort.InferenceSession(decoder_bytes, options, providers=["CPUExecutionProvider"])
        self.model_sha256 = hashlib.sha256(f"{models.encoderSha256}:{models.decoderSha256}".encode("ascii")).hexdigest()
        self.features: dict[tuple[str, tuple[int, int, int, int]], np.ndarray] = {}
        self.encoded_rois = 0

    def segment(self, source: Source, image: Image.Image, prompt: Prompt) -> tuple[np.ndarray, dict[str, Any]]:
        started = time.perf_counter()
        x0, y0, x1, y1 = prompt.roi
        width, height = x1 - x0, y1 - y0
        key = (source.sha256, prompt.roi)
        cache_hit = key in self.features
        encoder_size = resized_shape(width, height, 512)
        if not cache_hit:
            rgb = np.asarray(image.crop(prompt.roi).resize(encoder_size, Image.Resampling.BILINEAR), np.float32) / 255.0
            normalized = (rgb - np.asarray([0.485, 0.456, 0.406], np.float32)) / np.asarray([0.229, 0.224, 0.225], np.float32)
            tensor = np.pad(
                normalized,
                ((0, 512 - encoder_size[1]), (0, 512 - encoder_size[0]), (0, 0)),
            ).transpose(2, 0, 1)[None].astype(np.float32)
            self.features[key] = self.encoder_session.run(None, {"input_image": tensor})[0]
            self.encoded_rois += 1
        encoded = time.perf_counter()

        prompt_size = resized_shape(width, height, 1024)
        bx0, by0, bx1, by1 = prompt.box
        points = list(prompt.positivePixels) + list(prompt.negativePixels) + [(bx0, by0), (bx1, by1)]
        coordinates = (np.asarray(points, np.float32) - np.asarray([x0, y0], np.float32)) * np.asarray(
            [prompt_size[0] / width, prompt_size[1] / height], np.float32
        )
        labels = [1] * len(prompt.positivePixels) + [0] * len(prompt.negativePixels) + [2, 3]
        logits, scores = self.decoder_session.run(
            None,
            {
                "image_embeddings": self.features[key],
                "point_coords": coordinates[None],
                "point_labels": np.asarray([labels], np.float32),
            },
        )
        decoded = time.perf_counter()

        if logits.shape != (1, 1, 256, 256) or scores.shape != (1, 1):
            raise ValueError("This request requires the pinned single-mask L0 decoder export.")
        unpadded = resize_float(logits[0, 0], (1024, 1024))[:prompt_size[1], :prompt_size[0]]
        mask = np.zeros((source.height, source.width), dtype=bool)
        mask[y0:y1, x0:x1] = resize_float(unpadded, (width, height)) > 0
        finished = time.perf_counter()

        return mask, {
            "score": float(scores[0, 0]),
            "encoderCacheHit": cache_hit,
            "roi": list(prompt.roi),
            "encoderSize": list(encoder_size),
            "promptSize": list(prompt_size),
            "positivePixels": [list(p) for p in prompt.positivePixels],
            "negativePixels": [list(p) for p in prompt.negativePixels],
            "box": list(prompt.box),
            "timingMs": {
                "preprocessEncode": 1000.0 * (encoded - started),
                "decode": 1000.0 * (decoded - encoded),
                "restore": 1000.0 * (finished - decoded),
            },
        }


def _load_oriented_source(source: Source, label: str) -> Image.Image:
    contents = _verify_file_digest(source.path, source.sha256, f"Source ({label})")
    image = ImageOps.exif_transpose(Image.open(BytesIO(contents))).convert("RGB")
    if image.size != (source.width, source.height):
        raise ValueError(
            f"Declared dimensions {(source.width, source.height)} differ from the oriented original {image.size}: {label}"
        )
    return image


def export_pixels(
    folder: Path,
    image: np.ndarray,
    mask: np.ndarray,
    *,
    export_original_color: bool = True,
    export_overlay: bool = True,
) -> dict[str, Any]:
    folder.mkdir(parents=True, exist_ok=False)
    binary = (mask * 255).astype(np.uint8)
    mask_sha256 = hashlib.sha256(binary.tobytes()).hexdigest()
    mask_path = folder / "mask.png"
    Image.fromarray(binary).save(mask_path)
    rows, columns = np.nonzero(mask)
    if not len(rows):
        return {
            "mask": str(mask_path),
            "maskPixelsSha256": mask_sha256,
            "bboxHalfOpenPixels": None,
            "originalColor": None,
            "overlay": None,
            "foregroundPixels": 0,
        }
    bounds = [int(columns.min()), int(rows.min()), int(columns.max()) + 1, int(rows.max()) + 1]
    original_color_path: str | None = None
    if export_original_color:
        cutout_path = folder / "original-color.png"
        Image.fromarray(np.dstack([image, binary])).crop(tuple(bounds)).save(cutout_path)
        original_color_path = str(cutout_path)
    overlay_path_str: str | None = None
    if export_overlay:
        overlay = image.copy()
        overlay[mask] = (0.6 * overlay[mask] + 0.4 * np.asarray([0, 255, 255])).astype(np.uint8)
        overlay_path = folder / "overlay.png"
        Image.fromarray(overlay).save(overlay_path)
        overlay_path_str = str(overlay_path)
    return {
        "mask": str(mask_path),
        "maskPixelsSha256": mask_sha256,
        "originalColor": original_color_path,
        "overlay": overlay_path_str,
        "bboxHalfOpenPixels": bounds,
        "foregroundPixels": int(mask.sum()),
    }


def run_segment_request(request: SegmentRequest, output: Path) -> dict[str, Any]:
    """Execute one single-image segmentation request for the Visual Curator host adapter."""
    started = time.perf_counter()
    model = L0Segmenter(request.models, request.threads)
    loaded = time.perf_counter()
    image = _load_oriented_source(request.source, "segment")
    rgb = np.asarray(image)
    image_ready = time.perf_counter()

    rows: list[dict[str, Any]] = []
    encode_ms_total = 0.0
    for index, prompt in enumerate(request.prompts):
        entity_started = time.perf_counter()
        mask, info = model.segment(request.source, image, prompt)
        encode_ms_total += float(info["timingMs"]["preprocessEncode"])
        artifacts = export_pixels(
            output / f"entity-{index:02d}",
            rgb,
            mask,
            export_original_color=request.exportOriginalColor,
            export_overlay=request.exportOverlay,
        )
        rows.append(
            {
                "entityId": prompt.entityId,
                "width": request.source.width,
                "height": request.source.height,
                "bboxHalfOpenPixels": artifacts["bboxHalfOpenPixels"],
                "foregroundPixels": artifacts["foregroundPixels"],
                "maskPath": artifacts["mask"],
                "originalColorPath": artifacts["originalColor"],
                "overlayPath": artifacts["overlay"],
                "maskPixelsSha256": artifacts["maskPixelsSha256"],
                "score": info["score"],
                "encoderCacheHit": info["encoderCacheHit"],
                "roi": info["roi"],
                "segmentMs": 1000.0 * (time.perf_counter() - entity_started),
            }
        )

    finished = time.perf_counter()
    return {
        "status": "completed",
        "version": request.version,
        "runtime": "python",
        "runtimeVersion": "python-l0-v1",
        "onnxruntimeVersion": model.ort_version,
        "modelSha256": model.model_sha256,
        "loadMs": 1000.0 * (loaded - started),
        "imageMs": 1000.0 * (image_ready - loaded) + encode_ms_total,
        "totalMs": 1000.0 * (finished - started),
        "encodedRoiCount": model.encoded_rois,
        "rows": rows,
    }


def run_batch_request(request: BatchRequest, output: Path) -> dict[str, Any]:
    """Execute one multi-case batch request with evidence-based review and per-case receipts."""
    started = time.perf_counter()
    model = L0Segmenter(request.models, request.threads)
    loaded = time.perf_counter()
    report: dict[str, Any] = {
        "status": "completed",
        "version": request.version,
        "runtime": "python",
        "runtimeVersion": "python-l0-v1",
        "modelSha256": model.model_sha256,
        "generationCalls": 0,
        "modelLoadMs": 1000.0 * (loaded - started),
        "cases": [],
    }
    for case in request.cases:
        image = _load_oriented_source(case.source, case.caseId)
        case_started = time.perf_counter()
        rgb = np.asarray(image)
        variants: list[dict[str, Any]] = []
        for variant in case.variants:
            masks: dict[str, np.ndarray] = {}
            timings: dict[str, dict[str, Any]] = {}
            for prompt in variant.prompts:
                masks[prompt.entityId], timings[prompt.entityId] = model.segment(case.source, image, prompt)
            reviewed = review_masks(case, variant, masks)
            variant_folder = output / case.caseId / variant.variantId
            variant_folder.mkdir(parents=True, exist_ok=False)
            for entity in reviewed["entities"]:
                entity["artifacts"] = export_pixels(
                    variant_folder / entity["entityId"],
                    rgb,
                    masks[entity["entityId"]],
                    export_original_color=True,
                    export_overlay=True,
                )
                entity["inference"] = timings[entity["entityId"]]
                entity["sourceMeasurement"] = (
                    entity["artifacts"]["bboxHalfOpenPixels"] if entity["sourceMeasurementEligible"] else None
                )
            variants.append({"variantId": variant.variantId, **reviewed})
        row = {
            "caseId": case.caseId,
            "sourceSha256": case.source.sha256,
            "sourcePath": str(case.source.path),
            "sourceSize": [case.source.width, case.source.height],
            "variants": variants,
            "elapsedMs": 1000.0 * (time.perf_counter() - case_started),
        }
        report["cases"].append(row)
        save_json(output / f"{case.caseId}-receipt.json", row)
    report["encodedRoiCount"] = model.encoded_rois
    report["elapsedMs"] = 1000.0 * (time.perf_counter() - started)
    return report
