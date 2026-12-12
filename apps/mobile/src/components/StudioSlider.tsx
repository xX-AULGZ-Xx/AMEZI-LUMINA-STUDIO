import React, { useRef } from "react";
import { Capacitor } from "@capacitor/core";
import { Haptics, ImpactStyle } from "@capacitor/haptics";
import { Box, Slider, Typography } from "@mui/material";

export interface StudioSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  disabled?: boolean;
  compact?: boolean;
  unit?: string;
  accentColor?: string;
  formatValue?: (val: number) => string;
  onChange: (val: number) => void;
  onCommit?: (val: number) => void;
}

/**
 * Compact touch-ergonomic MUI Slider for AMEZI Lumina Mobile.
 * - Double-tap or double-click label/value to reset to defaultValue (0).
 * - Subtle center mark when bipolar (min < 0 && max > 0).
 * - Light native haptic tick when crossing 0.
 */
export const StudioSlider: React.FC<StudioSliderProps> = ({
  label,
  value,
  min,
  max,
  step = 1,
  defaultValue = 0,
  disabled = false,
  compact = false,
  unit,
  accentColor,
  formatValue,
  onChange,
  onCommit,
}) => {
  const lastTapRef = useRef<number>(0);
  const prevZeroRef = useRef<boolean>(Math.abs(value - defaultValue) < step * 0.5);

  const isBipolar = min < 0 && max > 0;
  const baseStr = formatValue
    ? formatValue(value)
    : step < 1
    ? `${value > 0 && isBipolar ? "+" : ""}${value.toFixed(2)}`
    : `${value > 0 && isBipolar ? "+" : ""}${Math.round(value)}`;
  const displayStr = unit && !formatValue ? `${baseStr}${unit}` : baseStr;

  const handleReset = () => {
    if (disabled) return;
    if (Capacitor.isNativePlatform()) {
      void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
    }
    onChange(defaultValue);
    onCommit?.(defaultValue);
  };

  const handleHeaderTap = () => {
    const now = Date.now();
    if (now - lastTapRef.current < 320) {
      handleReset();
      lastTapRef.current = 0;
    } else {
      lastTapRef.current = now;
    }
  };

  return (
    <Box
      sx={{
        display: "flex",
        flexDirection: "column",
        gap: compact ? 0.1 : 0.25,
        py: compact ? 0.25 : 0.4,
      }}
    >
      <Box
        onClick={handleHeaderTap}
        onDoubleClick={handleReset}
        sx={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          cursor: disabled ? "default" : "pointer",
          userSelect: "none",
        }}
        title="Double-tap to reset"
      >
        <Typography variant="caption" sx={{ fontSize: 11.5, color: "text.secondary", fontWeight: 500 }}>
          {label}
        </Typography>
        <Typography
          variant="caption"
          sx={{
            fontSize: 11.5,
            fontWeight: 700,
            color: accentColor || (Math.abs(value - defaultValue) > 1e-4 ? "primary.main" : "text.secondary"),
            fontVariantNumeric: "tabular-nums",
          }}
        >
          {displayStr}
        </Typography>
      </Box>
      <Slider
        value={value}
        min={min}
        max={max}
        step={step}
        disabled={disabled}
        track={isBipolar ? false : "normal"}
        marks={isBipolar ? [{ value: 0 }] : false}
        onChange={(_, raw) => {
          const next = Array.isArray(raw) ? raw[0] : raw;
          const nearZero = Math.abs(next - defaultValue) < step * 0.5;
          if (nearZero && !prevZeroRef.current && Capacitor.isNativePlatform()) {
            void Haptics.impact({ style: ImpactStyle.Light }).catch(() => {});
          }
          prevZeroRef.current = nearZero;
          onChange(next);
        }}
        onChangeCommitted={(_, raw) => {
          const next = Array.isArray(raw) ? raw[0] : raw;
          onCommit?.(next);
        }}
        sx={
          accentColor
            ? {
                color: accentColor,
                "& .MuiSlider-thumb": {
                  backgroundColor: accentColor,
                },
              }
            : undefined
        }
      />
    </Box>
  );
};
