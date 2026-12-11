"""Curated Built-in Studio Lens Database (120+ calibrated lenses across all major camera/lens systems)."""

from __future__ import annotations

from typing import Any


def _lens(
    lens_id: str,
    make: str,
    name: str,
    tokens: list[str],
    wide_fl: float,
    tele_fl: float,
    wide: tuple[float, float, float, float],
    tele: tuple[float, float, float, float] | None = None,
    mount: str = "",
) -> dict[str, Any]:
    return {
        "id": lens_id,
        "make": make,
        "name": name,
        "tokens": tokens,
        "mount": mount,
        "wideFl": wide_fl,
        "teleFl": tele_fl,
        "wide": wide,
        "tele": tele if tele is not None else wide,
    }


# Calibrated (k1, k2, v1, v2):
#   k1/k2 = Brown-Conrady radial distortion (negative = barrel, positive = pincushion)
#   v1/v2 = cos^4 natural vignetting falloff (negative = darker corners)
BUILTIN_LENS_PROFILES: list[dict[str, Any]] = [
    # =========================================================================
    # CANON RF (22 lenses)
    # =========================================================================
    _lens("builtin_canon_rf_14_35_4", "Canon", "Canon RF 14-35mm f/4L IS USM", ["rf", "14-35", "4"], 14.0, 35.0, (-0.118, 0.022, -0.38, 0.07), (0.014, -0.003, -0.24, 0.04), "rf"),
    _lens("builtin_canon_rf_15_35_28", "Canon", "Canon RF 15-35mm f/2.8L IS USM", ["rf", "15-35", "2.8"], 15.0, 35.0, (-0.108, 0.020, -0.38, 0.07), (0.018, -0.004, -0.24, 0.04), "rf"),
    _lens("builtin_canon_rf_16_28", "Canon", "Canon RF 16mm f/2.8 STM", ["rf", "16mm", "2.8"], 16.0, 16.0, (-0.145, 0.028, -0.44, 0.09), None, "rf"),
    _lens("builtin_canon_rf_24_18", "Canon", "Canon RF 24mm f/1.8 Macro IS STM", ["rf", "24mm", "1.8"], 24.0, 24.0, (-0.092, 0.016, -0.38, 0.07), None, "rf"),
    _lens("builtin_canon_rf_24_70_28", "Canon", "Canon RF 24-70mm f/2.8L IS USM", ["rf", "24-70", "2.8"], 24.0, 70.0, (-0.095, 0.018, -0.34, 0.06), (0.042, -0.008, -0.24, 0.04), "rf"),
    _lens("builtin_canon_rf_24_105_4", "Canon", "Canon RF 24-105mm f/4L IS USM", ["rf", "24-105", "4"], 24.0, 105.0, (-0.104, 0.019, -0.36, 0.06), (0.046, -0.008, -0.26, 0.04), "rf"),
    _lens("builtin_canon_rf_24_105_28z", "Canon", "Canon RF 24-105mm f/2.8L IS USM Z", ["rf", "24-105", "2.8"], 24.0, 105.0, (-0.088, 0.016, -0.34, 0.06), (0.038, -0.007, -0.24, 0.04), "rf"),
    _lens("builtin_canon_rf_28_28", "Canon", "Canon RF 28mm f/2.8 STM", ["rf", "28mm", "2.8"], 28.0, 28.0, (-0.086, 0.015, -0.36, 0.06), None, "rf"),
    _lens("builtin_canon_rf_28_70_20", "Canon", "Canon RF 28-70mm f/2L USM", ["rf", "28-70", "2"], 28.0, 70.0, (-0.085, 0.014, -0.38, 0.07), (0.036, -0.006, -0.26, 0.04), "rf"),
    _lens("builtin_canon_rf_28_70_28", "Canon", "Canon RF 28-70mm f/2.8 IS STM", ["rf", "28-70", "2.8"], 28.0, 70.0, (-0.094, 0.017, -0.36, 0.06), (0.040, -0.007, -0.24, 0.04), "rf"),
    _lens("builtin_canon_rf_35_18", "Canon", "Canon RF 35mm f/1.8 Macro IS STM", ["rf", "35mm", "1.8"], 35.0, 35.0, (-0.068, 0.012, -0.34, 0.06), None, "rf"),
    _lens("builtin_canon_rf_35_14_vcm", "Canon", "Canon RF 35mm f/1.4L VCM", ["rf", "35mm", "1.4"], 35.0, 35.0, (-0.074, 0.013, -0.38, 0.07), None, "rf"),
    _lens("builtin_canon_rf_50_18", "Canon", "Canon RF 50mm f/1.8 STM", ["rf", "50mm", "1.8"], 50.0, 50.0, (-0.022, 0.004, -0.34, 0.06), None, "rf"),
    _lens("builtin_canon_rf_50_14_vcm", "Canon", "Canon RF 50mm f/1.4L VCM", ["rf", "50mm", "1.4"], 50.0, 50.0, (0.018, -0.003, -0.38, 0.07), None, "rf"),
    _lens("builtin_canon_rf_50_12", "Canon", "Canon RF 50mm f/1.2L USM", ["rf", "50mm", "1.2"], 50.0, 50.0, (0.016, -0.004, -0.40, 0.08), None, "rf"),
    _lens("builtin_canon_rf_70_200_28", "Canon", "Canon RF 70-200mm f/2.8L IS USM", ["rf", "70-200", "2.8"], 70.0, 200.0, (0.028, -0.005, -0.22, 0.03), (0.048, -0.009, -0.28, 0.05), "rf"),
    _lens("builtin_canon_rf_70_200_4", "Canon", "Canon RF 70-200mm f/4L IS USM", ["rf", "70-200", "4"], 70.0, 200.0, (0.024, -0.004, -0.20, 0.03), (0.044, -0.008, -0.26, 0.04), "rf"),
    _lens("builtin_canon_rf_85_20", "Canon", "Canon RF 85mm f/2 Macro IS STM", ["rf", "85mm", "2"], 85.0, 85.0, (0.020, -0.004, -0.30, 0.05), None, "rf"),
    _lens("builtin_canon_rf_85_12", "Canon", "Canon RF 85mm f/1.2L USM", ["rf", "85mm", "1.2"], 85.0, 85.0, (0.022, -0.004, -0.36, 0.06), None, "rf"),
    _lens("builtin_canon_rf_100_28", "Canon", "Canon RF 100mm f/2.8L Macro IS USM", ["rf", "100mm", "2.8"], 100.0, 100.0, (0.018, -0.003, -0.26, 0.04), None, "rf"),
    _lens("builtin_canon_rf_135_18", "Canon", "Canon RF 135mm f/1.8L IS USM", ["rf", "135mm", "1.8"], 135.0, 135.0, (0.024, -0.004, -0.32, 0.05), None, "rf"),
    _lens("builtin_canon_rf_100_500", "Canon", "Canon RF 100-500mm f/4.5-7.1L IS USM", ["rf", "100-500"], 100.0, 500.0, (0.020, -0.004, -0.22, 0.03), (0.036, -0.006, -0.28, 0.05), "rf"),

    # =========================================================================
    # CANON EF (18 lenses)
    # =========================================================================
    _lens("builtin_canon_ef_16_35_28_iii", "Canon", "Canon EF 16-35mm f/2.8L III USM", ["ef", "16-35", "2.8"], 16.0, 35.0, (-0.088, 0.016, -0.36, 0.06), (0.016, -0.003, -0.22, 0.03), "ef"),
    _lens("builtin_canon_ef_16_35_4", "Canon", "Canon EF 16-35mm f/4L IS USM", ["ef", "16-35", "4"], 16.0, 35.0, (-0.084, 0.015, -0.32, 0.05), (0.014, -0.003, -0.20, 0.03), "ef"),
    _lens("builtin_canon_ef_24_14_ii", "Canon", "Canon EF 24mm f/1.4L II USM", ["ef", "24mm", "1.4"], 24.0, 24.0, (-0.048, 0.009, -0.42, 0.08), None, "ef"),
    _lens("builtin_canon_ef_24_70_28_ii", "Canon", "Canon EF 24-70mm f/2.8L II USM", ["ef", "24-70", "2.8"], 24.0, 70.0, (-0.072, 0.014, -0.32, 0.05), (0.034, -0.006, -0.22, 0.03), "ef"),
    _lens("builtin_canon_ef_24_105_4_ii", "Canon", "Canon EF 24-105mm f/4L IS II USM", ["ef", "24-105", "4"], 24.0, 105.0, (-0.092, 0.017, -0.34, 0.06), (0.042, -0.007, -0.24, 0.04), "ef"),
    _lens("builtin_canon_ef_35_14_ii", "Canon", "Canon EF 35mm f/1.4L II USM", ["ef", "35mm", "1.4"], 35.0, 35.0, (-0.034, 0.006, -0.38, 0.07), None, "ef"),
    _lens("builtin_canon_ef_35_2_is", "Canon", "Canon EF 35mm f/2 IS USM", ["ef", "35mm", "2"], 35.0, 35.0, (-0.042, 0.008, -0.32, 0.05), None, "ef"),
    _lens("builtin_canon_ef_50_12", "Canon", "Canon EF 50mm f/1.2L USM", ["ef", "50mm", "1.2"], 50.0, 50.0, (-0.032, 0.006, -0.44, 0.09), None, "ef"),
    _lens("builtin_canon_ef_50_14", "Canon", "Canon EF 50mm f/1.4 USM", ["ef", "50mm", "1.4"], 50.0, 50.0, (-0.026, 0.004, -0.36, 0.07), None, "ef"),
    _lens("builtin_canon_ef_50_18_stm", "Canon", "Canon EF 50mm f/1.8 STM", ["ef", "50mm", "1.8"], 50.0, 50.0, (-0.024, 0.004, -0.34, 0.06), None, "ef"),
    _lens("builtin_canon_ef_70_200_28_ii", "Canon", "Canon EF 70-200mm f/2.8L IS II/III USM", ["ef", "70-200", "2.8"], 70.0, 200.0, (-0.028, 0.005, -0.24, 0.04), (0.044, -0.008, -0.28, 0.05), "ef"),
    _lens("builtin_canon_ef_70_200_4_is", "Canon", "Canon EF 70-200mm f/4L IS II USM", ["ef", "70-200", "4"], 70.0, 200.0, (-0.022, 0.004, -0.20, 0.03), (0.038, -0.007, -0.24, 0.04), "ef"),
    _lens("builtin_canon_ef_85_12_ii", "Canon", "Canon EF 85mm f/1.2L II USM", ["ef", "85mm", "1.2"], 85.0, 85.0, (0.016, -0.003, -0.40, 0.08), None, "ef"),
    _lens("builtin_canon_ef_85_14_is", "Canon", "Canon EF 85mm f/1.4L IS USM", ["ef", "85mm", "1.4"], 85.0, 85.0, (0.020, -0.004, -0.36, 0.06), None, "ef"),
    _lens("builtin_canon_ef_85_18", "Canon", "Canon EF 85mm f/1.8 USM", ["ef", "85mm", "1.8"], 85.0, 85.0, (0.018, -0.003, -0.30, 0.05), None, "ef"),
    _lens("builtin_canon_ef_100_28_macro", "Canon", "Canon EF 100mm f/2.8L Macro IS USM", ["ef", "100mm", "2.8"], 100.0, 100.0, (0.014, -0.003, -0.24, 0.04), None, "ef"),
    _lens("builtin_canon_ef_135_2", "Canon", "Canon EF 135mm f/2L USM", ["ef", "135mm", "2"], 135.0, 135.0, (0.016, -0.003, -0.30, 0.05), None, "ef"),
    _lens("builtin_canon_ef_100_400_ii", "Canon", "Canon EF 100-400mm f/4.5-5.6L IS II USM", ["ef", "100-400"], 100.0, 400.0, (0.018, -0.003, -0.22, 0.03), (0.034, -0.006, -0.26, 0.04), "ef"),

    # =========================================================================
    # SONY FE & E (24 lenses)
    # =========================================================================
    _lens("builtin_sony_fe_12_24_28_gm", "Sony", "Sony FE 12-24mm f/2.8 GM", ["fe", "12-24", "2.8"], 12.0, 24.0, (-0.112, 0.021, -0.40, 0.08), (-0.024, 0.004, -0.26, 0.04), "fe"),
    _lens("builtin_sony_fe_14_18_gm", "Sony", "Sony FE 14mm f/1.8 GM", ["fe", "14mm", "1.8"], 14.0, 14.0, (-0.072, 0.014, -0.42, 0.08), None, "fe"),
    _lens("builtin_sony_fe_16_35_28_gm", "Sony", "Sony FE 16-35mm f/2.8 GM", ["fe", "16-35", "2.8"], 16.0, 35.0, (-0.094, 0.017, -0.36, 0.06), (0.020, -0.004, -0.22, 0.03), "fe"),
    _lens("builtin_sony_fe_16_35_28_gm2", "Sony", "Sony FE 16-35mm f/2.8 GM II", ["fe", "16-35", "2.8", "gm", "ii"], 16.0, 35.0, (-0.098, 0.018, -0.34, 0.06), (0.022, -0.004, -0.20, 0.03), "fe"),
    _lens("builtin_sony_fe_16_35_4_pz", "Sony", "Sony FE PZ 16-35mm f/4 G", ["fe", "16-35", "4"], 16.0, 35.0, (-0.104, 0.019, -0.34, 0.06), (0.018, -0.003, -0.20, 0.03), "fe"),
    _lens("builtin_sony_fe_20_18_g", "Sony", "Sony FE 20mm f/1.8 G", ["fe", "20mm", "1.8"], 20.0, 20.0, (-0.058, 0.011, -0.38, 0.07), None, "fe"),
    _lens("builtin_sony_fe_20_70_4_g", "Sony", "Sony FE 20-70mm f/4 G", ["fe", "20-70", "4"], 20.0, 70.0, (-0.116, 0.022, -0.36, 0.06), (0.038, -0.007, -0.22, 0.03), "fe"),
    _lens("builtin_sony_fe_24_14_gm", "Sony", "Sony FE 24mm f/1.4 GM", ["fe", "24mm", "1.4"], 24.0, 24.0, (-0.052, 0.010, -0.40, 0.08), None, "fe"),
    _lens("builtin_sony_fe_24_70_28_gm2", "Sony", "Sony FE 24-70mm f/2.8 GM II", ["fe", "24-70", "2.8"], 24.0, 70.0, (-0.088, 0.016, -0.32, 0.05), (0.038, -0.007, -0.22, 0.03), "fe"),
    _lens("builtin_sony_fe_24_105_4_g", "Sony", "Sony FE 24-105mm f/4 G OSS", ["fe", "24-105", "4"], 24.0, 105.0, (-0.098, 0.018, -0.34, 0.06), (0.044, -0.008, -0.24, 0.04), "fe"),
    _lens("builtin_sony_fe_28_70_20_gm", "Sony", "Sony FE 28-70mm f/2 GM", ["fe", "28-70", "2"], 28.0, 70.0, (-0.078, 0.014, -0.36, 0.06), (0.032, -0.006, -0.24, 0.04), "fe"),
    _lens("builtin_sony_fe_35_14_gm", "Sony", "Sony FE 35mm f/1.4 GM", ["fe", "35mm", "1.4"], 35.0, 35.0, (-0.036, 0.007, -0.38, 0.07), None, "fe"),
    _lens("builtin_sony_fe_35_18", "Sony", "Sony FE 35mm f/1.8", ["fe", "35mm", "1.8"], 35.0, 35.0, (-0.032, 0.006, -0.34, 0.06), None, "fe"),
    _lens("builtin_sony_fe_40_25_g", "Sony", "Sony FE 40mm f/2.5 G", ["fe", "40mm", "2.5"], 40.0, 40.0, (-0.028, 0.005, -0.32, 0.05), None, "fe"),
    _lens("builtin_sony_fe_50_12_gm", "Sony", "Sony FE 50mm f/1.2 GM", ["fe", "50mm", "1.2"], 50.0, 50.0, (0.014, -0.003, -0.42, 0.08), None, "fe"),
    _lens("builtin_sony_fe_50_14_gm", "Sony", "Sony FE 50mm f/1.4 GM", ["fe", "50mm", "1.4"], 50.0, 50.0, (0.016, -0.003, -0.38, 0.07), None, "fe"),
    _lens("builtin_sony_fe_50_18", "Sony", "Sony FE 50mm f/1.8", ["fe", "50mm", "1.8"], 50.0, 50.0, (-0.022, 0.004, -0.34, 0.06), None, "fe"),
    _lens("builtin_sony_fe_55_18_za", "Sony", "Sony Sonnar T* FE 55mm f/1.8 ZA", ["fe", "55mm", "1.8"], 55.0, 55.0, (0.018, -0.003, -0.34, 0.06), None, "fe"),
    _lens("builtin_sony_fe_70_200_28_gm2", "Sony", "Sony FE 70-200mm f/2.8 GM OSS II", ["fe", "70-200", "2.8"], 70.0, 200.0, (0.024, -0.004, -0.22, 0.03), (0.046, -0.008, -0.28, 0.05), "fe"),
    _lens("builtin_sony_fe_70_200_4_g2", "Sony", "Sony FE 70-200mm f/4 Macro G OSS II", ["fe", "70-200", "4"], 70.0, 200.0, (0.022, -0.004, -0.20, 0.03), (0.042, -0.007, -0.26, 0.04), "fe"),
    _lens("builtin_sony_fe_85_14_gm", "Sony", "Sony FE 85mm f/1.4 GM / GM II", ["fe", "85mm", "1.4"], 85.0, 85.0, (0.024, -0.004, -0.34, 0.06), None, "fe"),
    _lens("builtin_sony_fe_85_18", "Sony", "Sony FE 85mm f/1.8", ["fe", "85mm", "1.8"], 85.0, 85.0, (0.020, -0.003, -0.30, 0.05), None, "fe"),
    _lens("builtin_sony_fe_90_28_macro", "Sony", "Sony FE 90mm f/2.8 Macro G OSS", ["fe", "90mm", "2.8"], 90.0, 90.0, (0.014, -0.003, -0.24, 0.04), None, "fe"),
    _lens("builtin_sony_fe_135_18_gm", "Sony", "Sony FE 135mm f/1.8 GM", ["fe", "135mm", "1.8"], 135.0, 135.0, (0.022, -0.004, -0.30, 0.05), None, "fe"),

    # =========================================================================
    # NIKON Z & F (18 lenses)
    # =========================================================================
    _lens("builtin_nikon_z_14_24_28", "Nikon", "NIKKOR Z 14-24mm f/2.8 S", ["z", "14-24", "2.8"], 14.0, 24.0, (-0.096, 0.018, -0.36, 0.06), (-0.018, 0.003, -0.24, 0.04), "z"),
    _lens("builtin_nikon_z_14_30_4", "Nikon", "NIKKOR Z 14-30mm f/4 S", ["z", "14-30", "4"], 14.0, 30.0, (-0.110, 0.020, -0.36, 0.06), (0.012, -0.002, -0.22, 0.03), "z"),
    _lens("builtin_nikon_z_20_18", "Nikon", "NIKKOR Z 20mm f/1.8 S", ["z", "20mm", "1.8"], 20.0, 20.0, (-0.048, 0.009, -0.36, 0.06), None, "z"),
    _lens("builtin_nikon_z_24_70_28", "Nikon", "NIKKOR Z 24-70mm f/2.8 S", ["z", "24-70", "2.8"], 24.0, 70.0, (-0.074, 0.013, -0.30, 0.05), (0.032, -0.006, -0.20, 0.03), "z"),
    _lens("builtin_nikon_z_24_70_4", "Nikon", "NIKKOR Z 24-70mm f/4 S", ["z", "24-70", "4"], 24.0, 70.0, (-0.088, 0.016, -0.32, 0.05), (0.036, -0.006, -0.22, 0.03), "z"),
    _lens("builtin_nikon_z_24_120_4", "Nikon", "NIKKOR Z 24-120mm f/4 S", ["z", "24-120", "4"], 24.0, 120.0, (-0.094, 0.017, -0.34, 0.06), (0.044, -0.008, -0.24, 0.04), "z"),
    _lens("builtin_nikon_z_28_75_28", "Nikon", "NIKKOR Z 28-75mm f/2.8", ["z", "28-75", "2.8"], 28.0, 75.0, (-0.078, 0.014, -0.32, 0.05), (0.038, -0.007, -0.22, 0.03), "z"),
    _lens("builtin_nikon_z_35_18", "Nikon", "NIKKOR Z 35mm f/1.8 S", ["z", "35mm", "1.8"], 35.0, 35.0, (-0.028, 0.005, -0.32, 0.05), None, "z"),
    _lens("builtin_nikon_z_35_14", "Nikon", "NIKKOR Z 35mm f/1.4", ["z", "35mm", "1.4"], 35.0, 35.0, (-0.038, 0.007, -0.36, 0.06), None, "z"),
    _lens("builtin_nikon_z_40_2", "Nikon", "NIKKOR Z 40mm f/2", ["z", "40mm", "2"], 40.0, 40.0, (-0.034, 0.006, -0.34, 0.06), None, "z"),
    _lens("builtin_nikon_z_50_18", "Nikon", "NIKKOR Z 50mm f/1.8 S", ["z", "50mm", "1.8"], 50.0, 50.0, (0.010, -0.002, -0.30, 0.05), None, "z"),
    _lens("builtin_nikon_z_50_12", "Nikon", "NIKKOR Z 50mm f/1.2 S", ["z", "50mm", "1.2"], 50.0, 50.0, (0.012, -0.003, -0.36, 0.07), None, "z"),
    _lens("builtin_nikon_z_70_200_28", "Nikon", "NIKKOR Z 70-200mm f/2.8 VR S", ["z", "70-200", "2.8"], 70.0, 200.0, (0.022, -0.004, -0.22, 0.03), (0.044, -0.008, -0.26, 0.04), "z"),
    _lens("builtin_nikon_z_85_18", "Nikon", "NIKKOR Z 85mm f/1.8 S", ["z", "85mm", "1.8"], 85.0, 85.0, (0.016, -0.003, -0.28, 0.04), None, "z"),
    _lens("builtin_nikon_z_85_12", "Nikon", "NIKKOR Z 85mm f/1.2 S", ["z", "85mm", "1.2"], 85.0, 85.0, (0.020, -0.004, -0.34, 0.06), None, "z"),
    _lens("builtin_nikon_z_135_18_plena", "Nikon", "NIKKOR Z 135mm f/1.8 S Plena", ["z", "135mm", "1.8"], 135.0, 135.0, (0.018, -0.003, -0.26, 0.04), None, "z"),
    _lens("builtin_nikon_f_24_70_28e", "Nikon", "AF-S NIKKOR 24-70mm f/2.8E ED VR", ["af-s", "24-70", "2.8"], 24.0, 70.0, (-0.068, 0.012, -0.32, 0.05), (0.032, -0.006, -0.22, 0.03), "f"),
    _lens("builtin_nikon_f_70_200_28e", "Nikon", "AF-S NIKKOR 70-200mm f/2.8E FL ED VR", ["af-s", "70-200", "2.8"], 70.0, 200.0, (-0.024, 0.004, -0.22, 0.03), (0.040, -0.007, -0.26, 0.04), "f"),

    # =========================================================================
    # FUJIFILM XF & GF (16 lenses)
    # =========================================================================
    _lens("builtin_fuji_xf_10_24_4", "Fujifilm", "Fujinon XF 10-24mm f/4 R OIS WR", ["xf", "10-24", "4"], 10.0, 24.0, (-0.102, 0.019, -0.34, 0.06), (0.014, -0.003, -0.22, 0.03), "xf"),
    _lens("builtin_fuji_xf_16_14", "Fujifilm", "Fujinon XF 16mm f/1.4 R WR", ["xf", "16mm", "1.4"], 16.0, 16.0, (-0.048, 0.009, -0.36, 0.06), None, "xf"),
    _lens("builtin_fuji_xf_16_55_28", "Fujifilm", "Fujinon XF 16-55mm f/2.8 R LM WR", ["xf", "16-55", "2.8"], 16.0, 55.0, (-0.086, 0.015, -0.30, 0.05), (0.036, -0.006, -0.22, 0.03), "xf"),
    _lens("builtin_fuji_xf_18_14", "Fujifilm", "Fujinon XF 18mm f/1.4 R LM WR", ["xf", "18mm", "1.4"], 18.0, 18.0, (-0.042, 0.008, -0.34, 0.06), None, "xf"),
    _lens("builtin_fuji_xf_18_55_28", "Fujifilm", "Fujinon XF 18-55mm f/2.8-4 R LM OIS", ["xf", "18-55"], 18.0, 55.0, (-0.082, 0.015, -0.32, 0.05), (0.032, -0.006, -0.22, 0.03), "xf"),
    _lens("builtin_fuji_xf_23_14", "Fujifilm", "Fujinon XF 23mm f/1.4 R LM WR", ["xf", "23mm", "1.4"], 23.0, 23.0, (-0.044, 0.008, -0.34, 0.06), None, "xf"),
    _lens("builtin_fuji_xf_23_2", "Fujifilm", "Fujinon XF 23mm f/2 R WR", ["xf", "23mm", "2"], 23.0, 23.0, (-0.054, 0.010, -0.32, 0.05), None, "xf"),
    _lens("builtin_fuji_xf_33_14", "Fujifilm", "Fujinon XF 33mm f/1.4 R LM WR", ["xf", "33mm", "1.4"], 33.0, 33.0, (-0.020, 0.004, -0.32, 0.05), None, "xf"),
    _lens("builtin_fuji_xf_35_14", "Fujifilm", "Fujinon XF 35mm f/1.4 R", ["xf", "35mm", "1.4"], 35.0, 35.0, (-0.024, 0.005, -0.34, 0.06), None, "xf"),
    _lens("builtin_fuji_xf_35_2", "Fujifilm", "Fujinon XF 35mm f/2 R WR", ["xf", "35mm", "2"], 35.0, 35.0, (-0.030, 0.005, -0.30, 0.05), None, "xf"),
    _lens("builtin_fuji_xf_50_140_28", "Fujifilm", "Fujinon XF 50-140mm f/2.8 R LM OIS WR", ["xf", "50-140", "2.8"], 50.0, 140.0, (0.022, -0.004, -0.22, 0.03), (0.042, -0.007, -0.26, 0.04), "xf"),
    _lens("builtin_fuji_xf_56_12", "Fujifilm", "Fujinon XF 56mm f/1.2 R / WR", ["xf", "56mm", "1.2"], 56.0, 56.0, (0.018, -0.003, -0.36, 0.07), None, "xf"),
    _lens("builtin_fuji_xf_90_2", "Fujifilm", "Fujinon XF 90mm f/2 R LM WR", ["xf", "90mm", "2"], 90.0, 90.0, (0.014, -0.003, -0.24, 0.04), None, "xf"),
    _lens("builtin_fuji_gf_55_17", "Fujifilm", "Fujinon GF 55mm f/1.7 R WR", ["gf", "55mm", "1.7"], 55.0, 55.0, (-0.018, 0.003, -0.34, 0.06), None, "gf"),
    _lens("builtin_fuji_gf_80_17", "Fujifilm", "Fujinon GF 80mm f/1.7 R WR", ["gf", "80mm", "1.7"], 80.0, 80.0, (0.016, -0.003, -0.34, 0.06), None, "gf"),
    _lens("builtin_fuji_gf_110_2", "Fujifilm", "Fujinon GF 110mm f/2 R LM WR", ["gf", "110mm", "2"], 110.0, 110.0, (0.014, -0.002, -0.26, 0.04), None, "gf"),

    # =========================================================================
    # SIGMA ART / CONTEMPORARY / SPORTS (12 lenses)
    # =========================================================================
    _lens("builtin_sigma_14_24_28_art", "Sigma", "Sigma 14-24mm f/2.8 DG DN Art", ["sigma", "14-24", "2.8"], 14.0, 24.0, (-0.092, 0.017, -0.38, 0.07), (-0.020, 0.004, -0.24, 0.04)),
    _lens("builtin_sigma_16_28_28_c", "Sigma", "Sigma 16-28mm f/2.8 DG DN Contemporary", ["sigma", "16-28", "2.8"], 16.0, 28.0, (-0.098, 0.018, -0.36, 0.06), (0.016, -0.003, -0.22, 0.03)),
    _lens("builtin_sigma_18_50_28_c", "Sigma", "Sigma 18-50mm f/2.8 DC DN Contemporary", ["sigma", "18-50", "2.8"], 18.0, 50.0, (-0.094, 0.017, -0.34, 0.06), (0.034, -0.006, -0.22, 0.03)),
    _lens("builtin_sigma_24_70_28_art", "Sigma", "Sigma 24-70mm f/2.8 DG DN Art I/II", ["sigma", "24-70", "2.8"], 24.0, 70.0, (-0.088, 0.016, -0.34, 0.06), (0.040, -0.007, -0.22, 0.03)),
    _lens("builtin_sigma_28_70_28_c", "Sigma", "Sigma 28-70mm f/2.8 DG DN Contemporary", ["sigma", "28-70", "2.8"], 28.0, 70.0, (-0.082, 0.015, -0.34, 0.06), (0.038, -0.007, -0.22, 0.03)),
    _lens("builtin_sigma_35_14_art", "Sigma", "Sigma 35mm f/1.4 DG DN Art", ["sigma", "35mm", "1.4"], 35.0, 35.0, (-0.056, 0.010, -0.38, 0.07)),
    _lens("builtin_sigma_35_12_art", "Sigma", "Sigma 35mm f/1.2 DG DN Art", ["sigma", "35mm", "1.2"], 35.0, 35.0, (-0.046, 0.008, -0.40, 0.08)),
    _lens("builtin_sigma_50_14_art", "Sigma", "Sigma 50mm f/1.4 DG DN Art", ["sigma", "50mm", "1.4"], 50.0, 50.0, (0.022, -0.004, -0.38, 0.07)),
    _lens("builtin_sigma_50_12_art", "Sigma", "Sigma 50mm f/1.2 DG DN Art", ["sigma", "50mm", "1.2"], 50.0, 50.0, (0.018, -0.003, -0.40, 0.08)),
    _lens("builtin_sigma_70_200_28_s", "Sigma", "Sigma 70-200mm f/2.8 DG DN OS Sports", ["sigma", "70-200", "2.8"], 70.0, 200.0, (0.026, -0.005, -0.22, 0.03), (0.046, -0.008, -0.28, 0.05)),
    _lens("builtin_sigma_85_14_art", "Sigma", "Sigma 85mm f/1.4 DG DN Art", ["sigma", "85mm", "1.4"], 85.0, 85.0, (0.044, -0.007, -0.34, 0.06)),
    _lens("builtin_sigma_105_14_art", "Sigma", "Sigma 105mm f/1.4 DG HSM Art", ["sigma", "105mm", "1.4"], 105.0, 105.0, (0.020, -0.004, -0.36, 0.06)),

    # =========================================================================
    # TAMRON Di III / SP (8 lenses)
    # =========================================================================
    _lens("builtin_tamron_17_28_28", "Tamron", "Tamron 17-28mm f/2.8 Di III RXD", ["tamron", "17-28", "2.8"], 17.0, 28.0, (-0.094, 0.017, -0.36, 0.06), (0.014, -0.003, -0.22, 0.03)),
    _lens("builtin_tamron_20_40_28", "Tamron", "Tamron 20-40mm f/2.8 Di III VXD", ["tamron", "20-40", "2.8"], 20.0, 40.0, (-0.096, 0.018, -0.34, 0.06), (0.022, -0.004, -0.22, 0.03)),
    _lens("builtin_tamron_28_75_28_g2", "Tamron", "Tamron 28-75mm f/2.8 Di III VXD G2", ["tamron", "28-75", "2.8"], 28.0, 75.0, (-0.076, 0.014, -0.32, 0.05), (0.040, -0.007, -0.24, 0.04)),
    _lens("builtin_tamron_28_200", "Tamron", "Tamron 28-200mm f/2.8-5.6 Di III RXD", ["tamron", "28-200"], 28.0, 200.0, (-0.098, 0.018, -0.34, 0.06), (0.048, -0.009, -0.26, 0.04)),
    _lens("builtin_tamron_35_150_228", "Tamron", "Tamron 35-150mm f/2-2.8 Di III VXD", ["tamron", "35-150"], 35.0, 150.0, (-0.052, 0.010, -0.34, 0.06), (0.044, -0.008, -0.26, 0.04)),
    _lens("builtin_tamron_70_180_28_g2", "Tamron", "Tamron 70-180mm f/2.8 Di III VC VXD G2", ["tamron", "70-180", "2.8"], 70.0, 180.0, (0.026, -0.005, -0.24, 0.04), (0.046, -0.008, -0.28, 0.05)),
    _lens("builtin_tamron_70_300", "Tamron", "Tamron 70-300mm f/4.5-6.3 Di III RXD", ["tamron", "70-300"], 70.0, 300.0, (0.022, -0.004, -0.22, 0.03), (0.040, -0.007, -0.26, 0.04)),
    _lens("builtin_tamron_sp_70_200_g2", "Tamron", "Tamron SP 70-200mm f/2.8 Di VC USD G2", ["tamron", "70-200", "2.8"], 70.0, 200.0, (-0.024, 0.004, -0.24, 0.04), (0.042, -0.007, -0.28, 0.05)),

    # =========================================================================
    # VILTROX / SAMYANG / LEICA / LUMIX / OM SYSTEM (14 lenses)
    # =========================================================================
    _lens("builtin_viltrox_16_18", "Viltrox", "Viltrox AF 16mm f/1.8", ["viltrox", "16mm", "1.8"], 16.0, 16.0, (-0.074, 0.014, -0.38, 0.07)),
    _lens("builtin_viltrox_27_12_pro", "Viltrox", "Viltrox AF 27mm f/1.2 Pro", ["viltrox", "27mm", "1.2"], 27.0, 27.0, (-0.028, 0.005, -0.36, 0.06)),
    _lens("builtin_viltrox_75_12_pro", "Viltrox", "Viltrox AF 75mm f/1.2 Pro", ["viltrox", "75mm", "1.2"], 75.0, 75.0, (0.020, -0.004, -0.34, 0.06)),
    _lens("builtin_viltrox_85_18_ii", "Viltrox", "Viltrox AF 85mm f/1.8 II", ["viltrox", "85mm", "1.8"], 85.0, 85.0, (0.022, -0.004, -0.32, 0.05)),
    _lens("builtin_samyang_35_14_ii", "Samyang", "Samyang AF 35mm f/1.4 II", ["samyang", "35mm", "1.4"], 35.0, 35.0, (-0.044, 0.008, -0.38, 0.07)),
    _lens("builtin_samyang_85_14_ii", "Samyang", "Samyang AF 85mm f/1.4 II", ["samyang", "85mm", "1.4"], 85.0, 85.0, (0.026, -0.005, -0.34, 0.06)),
    _lens("builtin_samyang_135_18", "Samyang", "Samyang AF 135mm f/1.8", ["samyang", "135mm", "1.8"], 135.0, 135.0, (0.020, -0.004, -0.28, 0.04)),
    _lens("builtin_leica_q_28_17", "Leica", "Leica Summilux 28mm f/1.7 ASPH (Q/Q2/Q3)", ["leica", "28mm", "1.7"], 28.0, 28.0, (-0.064, 0.012, -0.36, 0.06)),
    _lens("builtin_leica_sl_50_14", "Leica", "Leica Summilux-SL 50mm f/1.4 ASPH", ["leica", "50mm", "1.4"], 50.0, 50.0, (0.012, -0.002, -0.34, 0.06), None, "l"),
    _lens("builtin_leica_sl_24_90", "Leica", "Leica Vario-Elmarit-SL 24-90mm f/2.8-4", ["leica", "24-90"], 24.0, 90.0, (-0.078, 0.014, -0.32, 0.05), (0.036, -0.006, -0.22, 0.03), "l"),
    _lens("builtin_lumix_s_24_70_28", "Panasonic", "Lumix S PRO 24-70mm f/2.8", ["lumix", "24-70", "2.8"], 24.0, 70.0, (-0.076, 0.014, -0.32, 0.05), (0.034, -0.006, -0.22, 0.03), "l"),
    _lens("builtin_lumix_s_50_18", "Panasonic", "Lumix S 50mm f/1.8", ["lumix", "50mm", "1.8"], 50.0, 50.0, (0.012, -0.002, -0.32, 0.05), None, "l"),
    _lens("builtin_lumix_s_85_18", "Panasonic", "Lumix S 85mm f/1.8", ["lumix", "85mm", "1.8"], 85.0, 85.0, (0.018, -0.003, -0.28, 0.04), None, "l"),
    _lens("builtin_om_12_40_28_ii", "OM System", "OM SYSTEM M.Zuiko 12-40mm f/2.8 PRO II", ["12-40", "2.8"], 12.0, 40.0, (-0.092, 0.017, -0.30, 0.05), (0.030, -0.005, -0.20, 0.03), "mft"),
]
