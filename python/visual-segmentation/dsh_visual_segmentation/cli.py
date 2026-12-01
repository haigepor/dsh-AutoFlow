"""CLI entrypoint for Python EfficientViT-SAM-L0 preflight, single-image segmentation and batch review."""
from __future__ import annotations

import argparse
import json
from pathlib import Path
import sys

from .l0 import preflight_models, run_batch_request, run_segment_request, save_json
from .schema import parse_batch_request, parse_models, parse_segment_request


def _parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    subparsers = parser.add_subparsers(dest="command")

    preflight = subparsers.add_parser("preflight", help="Verify runtime dependencies and pinned L0 weight SHA-256.")
    preflight.add_argument("--request", type=Path, required=True)

    segment = subparsers.add_parser("segment", help="Run one single-image segmentation request for Visual Curator.")
    segment.add_argument("--request", type=Path, required=True)
    segment.add_argument("--output", type=Path, required=True)

    batch = subparsers.add_parser("batch", help="Run a python-l0-v1 batch and review request.")
    batch.add_argument("--request", type=Path, required=True)
    batch.add_argument("--output", type=Path, required=True)

    # Support legacy invocation without a subcommand: `--request ... --output ...`
    parser.add_argument("--request", type=Path, required=False)
    parser.add_argument("--output", type=Path, required=False)
    args = parser.parse_args(argv)
    if args.command is None:
        if args.request is None or args.output is None:
            parser.error("Provide a subcommand (preflight, segment, batch) or --request and --output.")
        args.command = "batch"
    return args


def main(argv: list[str] | None = None) -> int:
    args = _parse_args(argv)
    if args.command == "preflight":
        raw = json.loads(args.request.read_text(encoding="utf-8"))
        models = parse_models(raw.get("models", raw), "models")
        result = preflight_models(models)
        print(json.dumps(result, ensure_ascii=False), flush=True)
        return 0

    output = args.output.resolve()
    output.mkdir(parents=True, exist_ok=False)
    try:
        request_bytes = args.request.read_bytes()
        (output / "request.json").write_bytes(request_bytes)
        if args.command == "segment":
            result = run_segment_request(parse_segment_request(request_bytes), output)
        else:
            result = run_batch_request(parse_batch_request(request_bytes), output)
        save_json(output / "result.json", result)
        return 0
    except Exception as error:
        save_json(
            output / "failure.json",
            {"status": "failed", "errorType": type(error).__name__, "message": str(error)},
        )
        print(f"{type(error).__name__}: {error}", file=sys.stderr, flush=True)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
