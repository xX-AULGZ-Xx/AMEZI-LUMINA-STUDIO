"""AI Engine v2.0 Unified Pipeline Orchestrator with Incremental Stage Checkpoint Cache.

Executes the 11-stage AI pipeline through a single deterministic DAG for both
16-bit Linear RAW (srgb + HDR excess) and 8-bit/float32 JPEG previews, caching
per-stage outputs in a bounded float16 LRU so adjusting downstream sliders
(e.g. Makeup, Relighting, Lens Blur, Color Transfer) skips unchanged upstream
stages in ~0ms.
"""

from __future__ import annotations

import hashlib
import json
import threading
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any

import numpy as np

from app.core.recipe import EditRecipe
from app.pipeline.base import PipelineContext, StageRegistry
from app.pipeline.body_reshape import apply_body_reshape_to_excess
from app.pipeline.face_reshape import apply_face_reshape_to_excess
from app.pipeline.meitu_balance import get_portrait_master_strength

AI_STAGE_ORDER: tuple[str, ...] = (
    "ai_denoise",
    "face_parse",
    "face_reshape",
    "body_reshape",
    "skin_retouch",
    "makeup",
    "backdrop_replace",
    "sky_replace",
    "relighting",
    "lens_blur",
    "color_transfer",
)


@dataclass
class AiRunResult:
    out_srgb: np.ndarray
    excess: np.ndarray | None
    engine_label: str
    total_ms: float
    cache_hits: int
    stage_timings_ms: dict[str, float]
    stage_trace: str


@dataclass
class _StageCheckpoint:
    srgb_f16: np.ndarray
    excess_f16: np.ndarray | None
    masks: dict[str, np.ndarray]
    face_parse_engine: str
    body_bg_engine: str


def _stable_hash(obj: Any) -> str:
    raw = json.dumps(obj, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")
    return hashlib.sha1(raw).hexdigest()[:16]


def _is_stage_active(stage_id: str, recipe: EditRecipe) -> bool:
    rt = recipe.retouch
    if stage_id == "ai_denoise":
        return bool(getattr(recipe, "aiDenoise", None) and recipe.aiDenoise.enabled)
    if stage_id == "face_parse":
        return bool(
            rt.enabled
            or recipe.faceReshape.enabled
            or recipe.bodyReshape.enabled
            or recipe.backdropReplace.enabled
            or recipe.lensBlur.enabled
            or (getattr(recipe, "makeup", None) and recipe.makeup.enabled)
            or (recipe.colorTransfer.enabled and recipe.colorTransfer.protectSkin)
        )
    if stage_id == "face_reshape":
        return bool(recipe.faceReshape.enabled)
    if stage_id == "body_reshape":
        return bool(recipe.bodyReshape.enabled)
    if stage_id == "skin_retouch":
        return bool(rt.enabled)
    if stage_id == "makeup":
        return bool(getattr(recipe, "makeup", None) and recipe.makeup.enabled)
    if stage_id == "backdrop_replace":
        return bool(recipe.backdropReplace.enabled)
    if stage_id == "sky_replace":
        return bool(recipe.skyReplace.enabled)
    if stage_id == "relighting":
        return bool(recipe.relighting.enabled)
    if stage_id == "lens_blur":
        return bool(recipe.lensBlur.enabled)
    if stage_id == "color_transfer":
        return bool(recipe.colorTransfer.enabled and recipe.colorTransfer.referencePath)
    return False


def _stage_config_signature(stage_id: str, recipe: EditRecipe) -> str:
    master = round(get_portrait_master_strength(recipe), 4)
    if stage_id == "ai_denoise":
        return _stable_hash(recipe.aiDenoise.model_dump())
    if stage_id == "face_parse":
        rt = recipe.retouch
        need_bg = bool(
            rt.backdropClean > 1e-4
            or rt.backdropWhiten > 1e-4
            or rt.strayHairCleanup > 1e-4
            or recipe.bodyReshape.enabled
            or recipe.backdropReplace.enabled
            or recipe.lensBlur.enabled
        )
        need_face = _is_stage_active("face_parse", recipe)
        return _stable_hash({"need_face": need_face, "need_bg": need_bg})
    if stage_id == "face_reshape":
        return _stable_hash({"m": master, "s": recipe.faceReshape.model_dump()})
    if stage_id == "body_reshape":
        return _stable_hash({"m": master, "s": recipe.bodyReshape.model_dump()})
    if stage_id == "skin_retouch":
        return _stable_hash({"m": master, "s": recipe.retouch.model_dump()})
    if stage_id == "makeup":
        return _stable_hash({"m": master, "s": recipe.makeup.model_dump()})
    if stage_id == "backdrop_replace":
        return _stable_hash(recipe.backdropReplace.model_dump())
    if stage_id == "sky_replace":
        return _stable_hash(recipe.skyReplace.model_dump())
    if stage_id == "relighting":
        return _stable_hash(recipe.relighting.model_dump())
    if stage_id == "lens_blur":
        return _stable_hash(recipe.lensBlur.model_dump())
    if stage_id == "color_transfer":
        return _stable_hash(recipe.colorTransfer.model_dump())
    return "0"


class AiPipelineOrchestrator:
    """Unified 11-stage AI pipeline runner with incremental float16 stage checkpoint caching."""

    def __init__(self, stage_registry: StageRegistry, max_checkpoints: int = 18) -> None:
        self.stage_registry = stage_registry
        self.max_checkpoints = max(4, int(max_checkpoints))
        self._checkpoints: OrderedDict[str, _StageCheckpoint] = OrderedDict()
        self._lock = threading.Lock()

    def clear_cache(self) -> None:
        with self._lock:
            self._checkpoints.clear()
        # Also clear per-stage landmark / depth caches when user clears RAM cache
        for sid in ("face_reshape", "lens_blur"):
            st = self.stage_registry._stages.get(sid)
            if st is not None and hasattr(st, "clear_cache"):
                st.clear_cache()

    def _get_checkpoint(self, key: str) -> _StageCheckpoint | None:
        with self._lock:
            hit = self._checkpoints.get(key)
            if hit is not None:
                self._checkpoints.move_to_end(key)
            return hit

    def _put_checkpoint(self, key: str, ckpt: _StageCheckpoint) -> None:
        with self._lock:
            self._checkpoints[key] = ckpt
            self._checkpoints.move_to_end(key)
            while len(self._checkpoints) > self.max_checkpoints:
                self._checkpoints.popitem(last=False)

    def run_ai_stages(
        self,
        srgb_in: np.ndarray,
        recipe: EditRecipe,
        ctx: PipelineContext,
        *,
        excess: np.ndarray | None = None,
        enable_cache: bool = True,
    ) -> AiRunResult:
        t_start = time.perf_counter()
        h, w = srgb_in.shape[:2]
        can_cache = bool(enable_cache and ctx.image_hash)

        spot_sig = _stable_hash([s.model_dump() for s in (recipe.healSpots or [])]) if recipe.healSpots else "0"
        base_sig = f"{ctx.image_hash}:{h}x{w}:{1 if excess is not None else 0}:{spot_sig}"

        # Build cumulative stage keys so any upstream change cleanly invalidates downstream checkpoints
        cum_keys: list[str] = []
        running_sig = base_sig
        for sid in AI_STAGE_ORDER:
            st_sig = _stage_config_signature(sid, recipe)
            running_sig = _stable_hash((running_sig, sid, st_sig))
            cum_keys.append(running_sig)

        start_idx = 0
        cache_hits = 0
        stage_timings_ms: dict[str, float] = {}
        trace_parts: list[str] = []

        out_srgb = srgb_in
        cur_excess = excess

        # Find the furthest valid checkpoint along the 11-stage DAG
        if can_cache:
            for idx in range(len(AI_STAGE_ORDER) - 1, -1, -1):
                hit = self._get_checkpoint(cum_keys[idx])
                if hit is not None:
                    out_srgb = hit.srgb_f16.astype(np.float32)
                    cur_excess = hit.excess_f16.astype(np.float32) if hit.excess_f16 is not None else None
                    if hit.masks:
                        ctx.masks.update(hit.masks)
                    if hit.face_parse_engine:
                        ctx.metadata["face_parse_engine"] = hit.face_parse_engine
                    if hit.body_bg_engine:
                        ctx.metadata["body_bg_engine"] = hit.body_bg_engine
                    start_idx = idx + 1
                    for prev_i in range(start_idx):
                        prev_sid = AI_STAGE_ORDER[prev_i]
                        if _is_stage_active(prev_sid, recipe):
                            cache_hits += 1
                            stage_timings_ms[prev_sid] = 0.0
                            trace_parts.append(f"{prev_sid}:0ms(cache)")
                    break

        for idx in range(start_idx, len(AI_STAGE_ORDER)):
            sid = AI_STAGE_ORDER[idx]
            active = _is_stage_active(sid, recipe)
            stage = self.stage_registry._stages.get(sid)
            if stage is None or not active:
                continue

            t0 = time.perf_counter()
            out_srgb = stage.run(out_srgb, recipe, ctx)

            # Keep 16-bit HDR highlight headroom (excess > 1.0) in 100% pixel lockstep!
            if cur_excess is not None and float(cur_excess.max()) > 1e-4:
                if sid == "face_reshape":
                    cur_excess = apply_face_reshape_to_excess(cur_excess, ctx)
                elif sid == "body_reshape":
                    cur_excess = apply_body_reshape_to_excess(
                        cur_excess,
                        ctx,
                        protect_background=recipe.bodyReshape.protectBackground,
                    )
                elif sid == "backdrop_replace":
                    br_alpha = ctx.masks.get("backdrop_replace_alpha", ctx.masks.get("subject"))
                    if br_alpha is not None:
                        cur_excess = cur_excess * np.clip(br_alpha, 0.0, 1.0)[..., None]
                elif sid == "sky_replace":
                    if recipe.skyReplace.visualizeMask:
                        cur_excess = np.zeros_like(cur_excess)
                    elif "sky" in ctx.masks:
                        cur_excess = cur_excess * np.clip(
                            1.0 - ctx.masks["sky"] * float(recipe.skyReplace.opacity),
                            0.0,
                            1.0,
                        )[..., None]
                elif sid == "lens_blur" and recipe.lensBlur.visualizeDepth:
                    cur_excess = np.zeros_like(cur_excess)

            dt_ms = (time.perf_counter() - t0) * 1000.0
            stage_timings_ms[sid] = round(dt_ms, 1)
            trace_parts.append(f"{sid}:{dt_ms:.0f}ms")

            # Save checkpoint after each active stage (skip saving for trivial final stage if unwanted? Keeping it makes repeat toggles 0ms!)
            if can_cache:
                ckpt = _StageCheckpoint(
                    srgb_f16=np.clip(out_srgb, 0.0, 1.0).astype(np.float16),
                    excess_f16=np.clip(cur_excess, 0.0, 65000.0).astype(np.float16) if cur_excess is not None else None,
                    masks=dict(ctx.masks),
                    face_parse_engine=str(ctx.metadata.get("face_parse_engine", "")),
                    body_bg_engine=str(ctx.metadata.get("body_bg_engine", "")),
                )
                self._put_checkpoint(cum_keys[idx], ckpt)

        total_ms = round((time.perf_counter() - t_start) * 1000.0, 1)
        ai_eng = str(ctx.metadata.get("face_parse_engine") or "AI Engine v2")
        if ctx.metadata.get("body_bg_engine"):
            ai_eng = f"{ai_eng} + {ctx.metadata['body_bg_engine']}"

        return AiRunResult(
            out_srgb=out_srgb,
            excess=cur_excess,
            engine_label=ai_eng,
            total_ms=total_ms,
            cache_hits=cache_hits,
            stage_timings_ms=stage_timings_ms,
            stage_trace=", ".join(trace_parts),
        )
