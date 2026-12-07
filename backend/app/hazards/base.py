from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any

import numpy as np

from app.models.schemas import HazardPluginSpec, HazardType


@dataclass
class HazardContext:
    elevation: np.ndarray  # float32 (R, C) meters
    slope: np.ndarray  # float32 (R, C) degrees
    landcover: np.ndarray  # int32 (R, C): 0=urban/open, 1=water, 2=forest, 3=steep/bare
    cell_size_m: float
    building_density: np.ndarray  # float32 (R, C)
    building_fragility: np.ndarray  # float32 (R, C)
    origin_row: int | None = None
    origin_col: int | None = None


@dataclass
class HazardState:
    step: int
    time_min: float
    intensity: np.ndarray  # float32 (R, C) in [0, 1]
    physical: np.ndarray  # float32 (R, C) in native physical unit
    blocked_mask: np.ndarray  # bool (R, C)
    aux: dict[str, Any] = field(default_factory=dict)


class HazardPlugin(ABC):
    id: HazardType
    name: str
    ndma_category: str
    description: str
    unit_label: str
    color_ramp: str

    @abstractmethod
    def spec(self) -> HazardPluginSpec:
        ...

    def merge_params(self, raw_params: dict[str, Any]) -> dict[str, Any]:
        merged = {p.key: p.default for p in self.spec().params}
        for k, v in raw_params.items():
            if k in merged:
                merged[k] = v
        return merged

    @abstractmethod
    def initialize(self, ctx: HazardContext, params: dict[str, Any]) -> HazardState:
        ...

    @abstractmethod
    def step(self, state: HazardState, ctx: HazardContext, params: dict[str, Any], dt_min: float) -> HazardState:
        ...
