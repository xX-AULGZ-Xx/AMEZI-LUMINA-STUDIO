"""Modular AI & Image Pipeline Base Interface and Registry (extensible for Phase 2/3 & ComfyUI)."""

from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any

import numpy as np

from app.core.recipe import EditRecipe


@dataclass
class PipelineContext:
    """Shared context passed through pipeline stages (masks, caches, metadata)."""

    image_hash: str | None = None
    masks: dict[str, np.ndarray] = field(default_factory=dict)
    metadata: dict[str, Any] = field(default_factory=dict)


class PipelineStage(ABC):
    id: str = "base"
    version: str = "1.0"

    @abstractmethod
    def run(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext) -> np.ndarray:
        """Process an RGB float32 image in [0.0, 1.0] and return RGB float32 in [0.0, 1.0]."""


class StageRegistry:
    def __init__(self) -> None:
        self._stages: dict[str, PipelineStage] = {}
        self._order: list[str] = []

    def register(self, stage: PipelineStage) -> None:
        if stage.id not in self._stages:
            self._order.append(stage.id)
        self._stages[stage.id] = stage

    def list_stages(self) -> list[dict[str, str]]:
        return [{"id": self._stages[sid].id, "version": self._stages[sid].version} for sid in self._order]

    def run_all(self, img_rgb: np.ndarray, recipe: EditRecipe, ctx: PipelineContext | None = None) -> np.ndarray:
        context = ctx or PipelineContext()
        out = img_rgb
        for sid in self._order:
            out = self._stages[sid].run(out, recipe, context)
        return np.clip(out, 0.0, 1.0)
