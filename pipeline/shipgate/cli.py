"""Command-line interface for EgoVerse Ship Gate (``python -m shipgate ...``)."""
from __future__ import annotations

import argparse
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from . import analyze, audit, export, gate, io, render, select


def _resolve_spec(spec_arg: str) -> Path:
    p = Path(spec_arg)
    if p.exists():
        return p
    cand = gate.SPEC_DIR / spec_arg
    if cand.exists():
        return cand
    return p


def _cmd_build(args: argparse.Namespace) -> int:
    summary = export.build_all(
        raw_dir=args.raw,
        out_dir=args.out,
        research_root=args.research,
        preview_dirs=args.previews or [],
        explorer_page=args.explorer_page,
        spec_path=_resolve_spec(args.spec),
        audit_cache_dir=args.audit_cache,
        workers=args.workers,
        allow_missing_audit=args.allow_missing_audit,
    )
    print(json.dumps(summary, indent=2))
    return 0


def _cmd_audit_prepare(args: argparse.Namespace) -> int:
    inv_path = os.path.join(args.research, "inputs_16dec", "mecka_prefix_inventory.json") if args.research else None
    prefixes = io.prefix_lookup(inv_path)
    records = analyze.analyze_root(args.raw, prefixes=prefixes, workers=args.workers)
    res = audit.prepare(records, preview_dirs=args.previews or [], cache_dir=args.audit_cache)
    print(json.dumps(res, indent=2))
    return 0


def _cmd_audit_status(args: argparse.Namespace) -> int:
    rep = audit.status_report(cache_dir=args.audit_cache)
    if args.json:
        print(json.dumps(rep, indent=2))
        return 0
    print(f"Prepared items:    {rep['totalPrepared']}")
    print(f"Published items:   {rep['published']}")
    print(f"Privacy excluded:  {rep['privacyExcluded']}")
    if rep["excludedItemIds"]:
        print(f"Excluded IDs:      {', '.join(rep['excludedItemIds'])}")
    for rid, miss in rep["missingLabels"].items():
        print(f"Missing labels ({rid}): {miss}")
    if rep["byCheck"]:
        print("\nPer-check summary:")
        for cid, s in rep["byCheck"].items():
            p = s["precision"]
            line = (
                f"  {cid}: {s['flaggedConfirmed']}/{s['flaggedReviewed']} "
                f"({100 * p['rate']:.1f}%, 95% CP CI {100 * p['ciLow']:.1f}%..{100 * p['ciHigh']:.1f}%), "
                f"controls {s['controlsWithDefect']}/{s['controlsReviewed']}"
            )
            ag = s.get("agreement")
            if ag:
                line += f", kappa {ag['kappa']:.3f} ({ag['ciLow']:.3f}..{ag['ciHigh']:.3f}, n={ag['items']})"
            print(line)
    else:
        print("\nNo fully labeled checks yet.")
    return 0


def _r2_client_default_chain():
    """Build a read-only S3 client for the public EgoVerse R2 bucket using boto3's default credential
    chain only. No credentials are embedded in this package; follow the EgoVerse README to configure
    AWS CLI credentials first."""
    try:
        import boto3
        from botocore.config import Config
    except ImportError as exc:
        raise SystemExit("boto3 is required for fetch-previews: pip install -e .[fetch]") from exc

    endpoint = os.environ.get("EGOVERSE_R2_ENDPOINT")
    if endpoint:
        return boto3.client(
            "s3",
            endpoint_url=endpoint,
            region_name="auto",
            config=Config(retries={"max_attempts": 5}, signature_version="s3v4"),
        )

    region = os.environ.get("AWS_DEFAULT_REGION", "us-east-2")
    secret_id = os.environ.get("EGOVERSE_R2_SECRET", "r2/rldb/public/credentials")
    sm = boto3.client("secretsmanager", region_name=region)
    payload = json.loads(sm.get_secret_value(SecretId=secret_id)["SecretString"])
    return boto3.client(
        "s3",
        endpoint_url=payload["endpoint_url"],
        aws_access_key_id=payload["access_key_id"],
        aws_secret_access_key=payload["secret_access_key"],
        region_name="auto",
        config=Config(retries={"max_attempts": 5}, signature_version="s3v4"),
    )


def _cmd_fetch_previews(args: argparse.Namespace) -> int:
    inv_path = os.path.join(args.research, "inputs_16dec", "mecka_prefix_inventory.json") if args.research else None
    prefixes = io.prefix_lookup(inv_path)
    records = analyze.analyze_root(args.raw, prefixes=prefixes, workers=args.workers)
    by_id = {r.id: r for r in records}
    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)
    search_dirs = [str(out_dir)] + list(args.existing or [])

    need = select.video_ids(records)
    missing = [eid for eid in need if render.find_preview(eid, search_dirs) is None]
    print(f"Needed previews: {len(need)}, already present: {len(need) - len(missing)}, to download: {len(missing)}")
    if not missing:
        return 0

    key_map: dict[str, list[str]] = {}
    if args.research:
        pk_file = Path(args.research) / "inventory_extra" / "preview_keys.txt"
        if pk_file.exists():
            for line in pk_file.read_text(encoding="utf-8").splitlines():
                k = line.strip()
                if k.endswith("_video.mp4"):
                    key_map.setdefault(os.path.basename(k)[:24], []).append(k)
        if inv_path and os.path.exists(inv_path):
            inv = json.loads(Path(inv_path).read_text(encoding="utf-8"))
            for pref, v in inv.items():
                for fobj in v.get("files", []):
                    name = fobj.get("name", "")
                    if name.endswith("_video.mp4"):
                        full_k = pref + name
                        h = name[:24]
                        if full_k not in key_map.get(h, []):
                            key_map.setdefault(h, []).append(full_k)

    jobs: list[tuple[str, str]] = []
    for eid in missing:
        pref = by_id[eid].prefix
        cands = key_map.get(eid) or [f"processed_v3/mecka/{pref}/{eid}_video.mp4"]
        chosen = next((k for k in cands if f"/{pref}/" in k), cands[0])
        jobs.append((eid, chosen))

    s3 = _r2_client_default_chain()
    bucket = args.bucket

    def _download(job: tuple[str, str]) -> str:
        eid, key = job
        dest = out_dir / f"{eid}_video.mp4"
        tmp = out_dir / f"{eid}_video.mp4.part"
        try:
            s3.download_file(bucket, key, str(tmp))
            os.replace(tmp, dest)
            return "ok"
        except Exception as exc:
            if tmp.exists():
                tmp.unlink()
            return f"err:{eid}:{exc}"

    with ThreadPoolExecutor(max_workers=max(1, args.workers)) as ex:
        results = list(ex.map(_download, jobs))
    ok = sum(1 for r in results if r == "ok")
    errs = [r for r in results if r != "ok"]
    print(f"Downloaded: {ok}, errors: {len(errs)}")
    for e in errs[:10]:
        print(" ", e, file=sys.stderr)
    return 1 if errs else 0


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="shipgate", description="EgoVerse Ship Gate pipeline")
    sub = p.add_subparsers(dest="cmd", required=True)

    pb = sub.add_parser("build", help="Analyse episodes and export JSON + approved frames for the web app")
    pb.add_argument("--raw", required=True, help="Directory containing EgoVerse <hash>.zarr stores")
    pb.add_argument("--research", default=None, help="Research data root (registry, inventory, workbench)")
    pb.add_argument("--previews", action="append", default=[], help="Directory with preview MP4s (repeatable)")
    pb.add_argument("--out", required=True, help="Output directory for web data JSON and frames")
    pb.add_argument("--explorer-page", default=None, help="Optional explorer listing JSON (e.g. page_00001.json)")
    pb.add_argument("--spec", default=str(gate.DEFAULT_SPEC), help="Ship spec YAML path or filename")
    pb.add_argument("--audit-cache", default=str(audit.CACHE_DIR), help="Audit cache directory")
    pb.add_argument("--workers", type=int, default=4, help="Parallel worker processes")
    pb.add_argument("--allow-missing-audit", action="store_true",
                    help="Allow build to succeed when reviewer labels are not yet cached")
    pb.set_defaults(func=_cmd_build)

    pa = sub.add_parser("audit", help="Prepare blinded audit queues or inspect cached label status")
    pa_sub = pa.add_subparsers(dest="audit_cmd", required=True)

    pap = pa_sub.add_parser("prepare", help="Render audit frames and write blinded manifests + keyframe manifest")
    pap.add_argument("--raw", required=True, help="Directory containing EgoVerse <hash>.zarr stores")
    pap.add_argument("--research", default=None, help="Research data root (optional, for bucket prefix lookup)")
    pap.add_argument("--previews", action="append", default=[], help="Directory with preview MP4s (repeatable)")
    pap.add_argument("--audit-cache", default=str(audit.CACHE_DIR), help="Audit cache directory")
    pap.add_argument("--workers", type=int, default=4, help="Parallel worker processes")
    pap.set_defaults(func=_cmd_audit_prepare)

    pas = pa_sub.add_parser("status", help="Validate cached labels and print precision, kappa and privacy exclusions")
    pas.add_argument("--audit-cache", default=str(audit.CACHE_DIR), help="Audit cache directory")
    pas.add_argument("--json", action="store_true", help="Output JSON")
    pas.set_defaults(func=_cmd_audit_status)

    pf = sub.add_parser("fetch-previews",
                        help="Download needed preview MP4s from the public bucket using default AWS credentials")
    pf.add_argument("--raw", required=True, help="Directory containing EgoVerse <hash>.zarr stores")
    pf.add_argument("--research", default=None, help="Research data root (for inventory key lookup)")
    pf.add_argument("--out", required=True, help="Destination directory for downloaded preview MP4s")
    pf.add_argument("--existing", action="append", default=[], help="Existing preview dirs to skip (repeatable)")
    pf.add_argument("--bucket", default="rldb", help="Bucket name (default: rldb)")
    pf.add_argument("--workers", type=int, default=4, help="Parallel download threads")
    pf.set_defaults(func=_cmd_fetch_previews)

    return p


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    return int(args.func(args))


if __name__ == "__main__":
    raise SystemExit(main())
