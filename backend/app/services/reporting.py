from __future__ import annotations

import datetime
from typing import Any

from app.models.schemas import (
    CascadingEvent,
    CriticalFacility,
    IncidentActionPlan,
    MultilingualBroadcast,
    RegionData,
    TimestepSnapshot,
)


def generate_multilingual_broadcast(
    region: RegionData,
    hazard_type: str,
    snapshot: TimestepSnapshot,
) -> MultilingualBroadcast:
    """Generate high-priority disaster alerts in English, Hindi, Tamil, and Bengali."""
    hazard_names = {
        "flood": ("Flash Flood & Inundation", "बाढ़ और जलभराव", "வெள்ளப்பெருக்கு மற்றும் நீர் தேக்கம்", "বন্যা ও জলমগ্নতা"),
        "landslide": ("Debris Flow & Landslide", "भूस्खलन और मलबा प्रवाह", "நிலச்சரிவு எச்சரிக்கை", "ভূমিধস ও ধস সতর্কতা"),
        "cyclone": ("Severe Cyclonic Storm", "भीषण चक्रवाती तूफान", "புயல் எச்சரிக்கை", "প্রবল ঘূর্ণিঝড়"),
        "wildfire": ("Wildfire & Forest Fire", "दावानल और जंगल की आग", "காட்டுத்தீ எச்சரிக்கை", "দাবানল সতর্কতা"),
        "earthquake": ("Seismic Tremor & Ground Shaking", "भूकंपीय झटके", "நிலநடுக்க எச்சரிக்கை", "ভূমিকম্প সতর্কতা"),
    }
    names = hazard_names.get(
        hazard_type.lower(),
        (hazard_type.capitalize(), hazard_type, hazard_type, hazard_type),
    )

    impacted_pct = snapshot.affected_area_pct
    offline_facilities = [f.name for f in snapshot.critical_facilities if f.status == "offline"]
    offline_text = ", ".join(offline_facilities[:3]) if offline_facilities else "None reported"

    if impacted_pct >= 40.0 or snapshot.counts.get("trapped", 0) > 25:
        level = "Red Severe Alert"
        action_en = "EVACUATE IMMEDIATELY to designated multi-hazard shelters. Do not traverse flooded underpasses or high-voltage lines."
        action_hi = "तुरंत नजदीकी सुरक्षित राहत शिविर में जाएं। जलभराव वाले रास्तों और बिजली के तारों से दूर रहें।"
        action_ta = "உடனடியாக பாதுகாப்பான தங்குமிடங்களுக்குச் செல்லவும். வெள்ளப் பகுதிகள் மற்றும் மின் கம்பிகளை தவிர்க்கவும்."
        action_bn = "অবিলম্বে নিকটস্থ আশ্রয়কেন্দ্রে চলে যান। প্লাবিত রাস্তা ও বৈদ্যুতিক তার এড়িয়ে চলুন।"
    elif impacted_pct >= 15.0 or snapshot.counts.get("trapped", 0) > 0:
        level = "Orange Warning"
        action_en = "Prepare emergency go-bags (drinking water, medicines, torch). Follow evacuation routes shown on AapdaTwin."
        action_hi = "आपातकालीन बैग तैयार रखें (पीने का पानी, दवाइयां)। आपदाट्विन द्वारा सुझाए गए मार्गों का पालन करें।"
        action_ta = "அவசரப் பொருட்களை தயார் நிலையில் வைக்கவும். வெளியேற்றப் பாதைகளைப் பின்பற்றவும்."
        action_bn = "জরুরি সামগ্রী সাথে রাখুন এবং নির্দেশিত নিরাপদ পথ অনুসরণ করুন।"
    else:
        level = "Yellow Advisory"
        action_en = "Stay alert to local weather bulletins and NDMA advisories. Keep emergency contacts ready."
        action_hi = "मौसम की जानकारी और एनडीएमए निर्देशों पर नजर रखें। सतर्क रहें।"
        action_ta = "வானிலை அறிவிப்புகளைக் கவனியுங்கள். எச்சரிக்கையாக இருங்கள்."
        action_bn = "আবহাওয়া বুলেটিনের ওপর নজর রাখুন এবং সতর্ক থাকুন।"

    h_en, h_hi, h_ta, h_bn = names

    headline_en = f"NDMA {level}: {h_en} Warning for {region.name}"
    headline_hi = f"एनडीएमए {level}: {region.name} के लिए {h_hi} की गंभीर चेतावनी"
    headline_ta = f"NDMA {level}: {region.name} பகுதிக்கான {h_ta}"
    headline_bn = f"এনডিএমএ {level}: {region.name}-এর জন্য {h_bn}"

    body_en = (
        f"Hazard intensity peak: {snapshot.physical_max:.2f}. Affected area: {impacted_pct:.1f}%. "
        f"Critical lifeline outages: {offline_text}. "
        f"{action_en}"
    )
    body_hi = (
        f"आपदा प्रभाव: {impacted_pct:.1f}% क्षेत्र प्रभावित। "
        f"बाधित सुविधाएं: {offline_text}। "
        f"{action_hi}"
    )
    body_ta = (
        f"பாதிக்கப்பட்ட பகுதி: {impacted_pct:.1f}%. "
        f"செயலிழந்த உள்கட்டமைப்பு: {offline_text}. "
        f"{action_ta}"
    )
    body_bn = (
        f"প্রভাবিত এলাকা: {impacted_pct:.1f}%। "
        f"অচল পরিকাঠামো: {offline_text}। "
        f"{action_bn}"
    )

    audio_script_en = (
        f"Emergency announcement from National Disaster Management Authority. "
        f"{level} issued for {region.name}. {h_en} in progress. {action_en}"
    )
    audio_script_hi = (
        f"राष्ट्रीय आपदा प्रबंधन प्राधिकरण की ओर से चेतावनी। "
        f"{region.name} क्षेत्र में {h_hi} का खतरा। {action_hi}"
    )

    return MultilingualBroadcast(
        alert_level=level,  # type: ignore[arg-type]
        headline_en=headline_en,
        headline_hi=headline_hi,
        headline_ta=headline_ta,
        headline_bn=headline_bn,
        body_en=body_en,
        body_hi=body_hi,
        body_ta=body_ta,
        body_bn=body_bn,
        audio_script_en=audio_script_en,
        audio_script_hi=audio_script_hi,
        recommended_action=action_en,
    )


def generate_incident_action_plan(
    region: RegionData,
    hazard_type: str,
    snapshots: list[TimestepSnapshot],
    plan_name: str = "Plan Alpha",
) -> IncidentActionPlan:
    """Compile an official NDMA-standard Incident Action Plan (IAP) & GeoJSON bundle."""
    now_str = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    last_snap = snapshots[-1] if snapshots else None

    pop_at_risk = int(region.stats.get("population_estimate") or 250000)
    total_safe = last_snap.counts.get("safe", 0) + last_snap.counts.get("rescued", 0) if last_snap else 0
    total_trapped = last_snap.counts.get("trapped", 0) if last_snap else 0
    peak_impact = max((s.affected_area_pct for s in snapshots), default=0.0)

    # Critical facilities offline
    offline_facilities: set[str] = set()
    for s in snapshots:
        for f in s.critical_facilities:
            if f.status == "offline":
                offline_facilities.add(f"{f.name} ({f.facility_type.upper()})")

    # Resource requirements dynamically sized based on trapped count & area
    boats_needed = max(4, (total_trapped // 8) + 2)
    ambulances_needed = max(6, (total_trapped // 6) + 4)
    dewatering_pumps = max(8, int(peak_impact / 5.0) + 4)
    ndrf_teams = max(2, (total_trapped // 20) + 2)
    food_rations = max(2000, pop_at_risk // 3)

    priorities = [
        f"1. Priority Search & Rescue (SAR): Evacuate {total_trapped} trapped residents in high-inundation pockets using {boats_needed} NDRF motorboats.",
        f"2. Emergency Power Restoration: Deploy 250 kVA mobile diesel generator sets to {', '.join(list(offline_facilities)[:2]) or 'Civil Hospital'}.",
        "3. Telecom Lifeline Restoration: Erect trailer-mounted Cell on Wheels (CoW) to restore incident command radio & cellular comms.",
        f"4. Shelter Relief Logistics: Distribute {food_rations} dry ration kits and chlorination tablets to designated operational shelters.",
        "5. Arterial Clearance: Deploy JCB earthmovers to clear blocked evacuation corridors and drain bottlenecks.",
    ]

    # Generate complete GeoJSON for GIS integration
    features: list[dict[str, Any]] = []

    # 1. Bounding box feature
    features.append({
        "type": "Feature",
        "geometry": {
            "type": "Polygon",
            "coordinates": [[
                [region.bbox.min_lon, region.bbox.min_lat],
                [region.bbox.max_lon, region.bbox.min_lat],
                [region.bbox.max_lon, region.bbox.max_lat],
                [region.bbox.min_lon, region.bbox.max_lat],
                [region.bbox.min_lon, region.bbox.min_lat],
            ]],
        },
        "properties": {
            "name": region.name,
            "type": "Incident Command Perimeter",
            "hazard": hazard_type,
            "population_est": pop_at_risk,
        },
    })

    # 2. Shelters
    for s in region.candidate_shelters:
        features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [s.lon, s.lat]},
            "properties": {
                "id": s.id,
                "name": s.name,
                "type": "Emergency Shelter",
                "capacity": s.capacity,
            },
        })

    # 3. Critical Facilities
    if last_snap:
        for f in last_snap.critical_facilities:
            features.append({
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [f.lon, f.lat]},
                "properties": {
                    "id": f.id,
                    "name": f.name,
                    "type": "Critical Facility",
                    "facility_type": f.facility_type,
                    "status": f.status,
                    "failure_reason": f.failure_reason,
                },
            })

    geojson_export = {
        "type": "FeatureCollection",
        "metadata": {
            "system": "AapdaTwin India NDMA Operations",
            "generated_at": now_str,
            "region": region.name,
            "hazard_type": hazard_type,
            "plan": plan_name,
        },
        "features": features,
    }

    return IncidentActionPlan(
        incident_name=f"OPERATION AAPDA-RAKSHA: {region.name.upper()}",
        ndma_category=f"Category-L3 {hazard_type.upper()} Response",
        operational_period=f"{now_str} to +24 Hours",
        threat_summary=f"Severe {hazard_type} event affecting {peak_impact:.1f}% of {region.name} command area. Peak hazard reached at step {len(snapshots)//2}.",
        population_at_risk=pop_at_risk,
        estimated_casualties_prevented=max(0, total_safe - (total_trapped // 4)),
        critical_infrastructure_offline=list(offline_facilities),
        resource_requirements={
            "ndrf_battalions": ndrf_teams,
            "inflatable_rescue_boats": boats_needed,
            "medical_ambulances": ambulances_needed,
            "high_capacity_dewatering_pumps": dewatering_pumps,
            "ration_packets": food_rations,
        },
        operational_priorities=priorities,
        geojson_export=geojson_export,
    )
