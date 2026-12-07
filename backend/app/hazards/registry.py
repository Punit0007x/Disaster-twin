from __future__ import annotations

from app.hazards.base import HazardPlugin
from app.hazards.cyclone import CyclonePlugin
from app.hazards.earthquake import EarthquakePlugin
from app.hazards.flood import FloodPlugin
from app.hazards.landslide import LandslidePlugin
from app.hazards.wildfire import WildfirePlugin
from app.models.schemas import HazardType

PLUGINS: dict[HazardType, HazardPlugin] = {
    "flood": FloodPlugin(),
    "landslide": LandslidePlugin(),
    "cyclone": CyclonePlugin(),
    "wildfire": WildfirePlugin(),
    "earthquake": EarthquakePlugin(),
}


def get_plugin(hazard_type: HazardType) -> HazardPlugin:
    if hazard_type not in PLUGINS:
        raise KeyError(f"Unsupported hazard plugin: {hazard_type}")
    return PLUGINS[hazard_type]


def list_plugin_specs():
    return [p.spec() for p in PLUGINS.values()]
