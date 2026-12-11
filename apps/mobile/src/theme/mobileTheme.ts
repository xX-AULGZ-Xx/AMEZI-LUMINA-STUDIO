import { createTheme } from "@mui/material/styles";

/**
 * AMEZI Lumina Mobile — Pro Studio Dark MUI Theme
 * Neutral charcoal surfaces (#16171a / #1e2024 / #272a30) matching Desktop v2.7.2
 * with zero blue cast so photo color grading stays visually accurate.
 */
export const mobileStudioTheme = createTheme({
  palette: {
    mode: "dark",
    primary: {
      main: "#38bdf8",
      light: "#7dd3fc",
      dark: "#0284c7",
      contrastText: "#ffffff",
    },
    secondary: {
      main: "#94a3b8",
      light: "#cbd5e1",
      dark: "#64748b",
      contrastText: "#0f172a",
    },
    background: {
      default: "#16171a",
      paper: "#1e2024",
    },
    text: {
      primary: "#f0f2f5",
      secondary: "#b8bec9",
      disabled: "#7e8696",
    },
    divider: "#31353f",
    success: {
      main: "#22c55e",
      dark: "#16a34a",
    },
    warning: {
      main: "#f59e0b",
    },
    error: {
      main: "#ef4444",
    },
    info: {
      main: "#38bdf8",
    },
  },
  shape: {
    borderRadius: 10,
  },
  typography: {
    fontFamily: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    h6: {
      fontSize: "0.95rem",
      fontWeight: 700,
      letterSpacing: "0.2px",
    },
    subtitle2: {
      fontSize: "0.8rem",
      fontWeight: 700,
    },
    body2: {
      fontSize: "0.8rem",
    },
    caption: {
      fontSize: "0.7rem",
    },
    overline: {
      fontSize: "0.68rem",
      fontWeight: 700,
      letterSpacing: "0.08em",
      lineHeight: 1.4,
    },
    button: {
      textTransform: "none",
      fontWeight: 600,
      fontSize: "0.78rem",
    },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        body: {
          backgroundColor: "#16171a",
          color: "#f0f2f5",
          overscrollBehavior: "none",
        },
      },
    },
    MuiPaper: {
      styleOverrides: {
        root: {
          backgroundImage: "none",
        },
      },
    },
    MuiAppBar: {
      defaultProps: {
        elevation: 0,
        color: "default",
      },
      styleOverrides: {
        root: {
          backgroundColor: "#1e2024",
          borderBottom: "1px solid #31353f",
          backgroundImage: "none",
        },
      },
    },
    MuiToolbar: {
      styleOverrides: {
        dense: {
          minHeight: 46,
          paddingLeft: 12,
          paddingRight: 12,
        },
      },
    },
    MuiCard: {
      defaultProps: {
        elevation: 0,
      },
      styleOverrides: {
        root: {
          backgroundColor: "#1e2024",
          border: "1px solid #31353f",
          borderRadius: 12,
          backgroundImage: "none",
        },
      },
    },
    MuiCardContent: {
      styleOverrides: {
        root: {
          padding: 12,
          "&:last-child": {
            paddingBottom: 12,
          },
        },
      },
    },
    MuiButton: {
      defaultProps: {
        size: "small",
        disableElevation: true,
      },
      styleOverrides: {
        root: {
          borderRadius: 8,
          textTransform: "none",
          fontWeight: 600,
          minWidth: 0,
        },
        containedPrimary: {
          backgroundColor: "#0284c7",
          color: "#ffffff",
          "&:hover": {
            backgroundColor: "#0369a1",
          },
        },
        outlined: {
          borderColor: "#31353f",
          color: "#f0f2f5",
          backgroundColor: "#272a30",
          "&:hover": {
            borderColor: "#38bdf8",
            backgroundColor: "#2f333b",
          },
        },
      },
    },
    MuiIconButton: {
      defaultProps: {
        size: "small",
      },
      styleOverrides: {
        root: {
          borderRadius: 8,
        },
      },
    },
    MuiChip: {
      defaultProps: {
        size: "small",
      },
      styleOverrides: {
        root: {
          fontWeight: 600,
          fontSize: "0.72rem",
          borderRadius: 999,
        },
        outlined: {
          borderColor: "#31353f",
          backgroundColor: "#1e2024",
        },
      },
    },
    MuiTabs: {
      styleOverrides: {
        root: {
          minHeight: 38,
        },
        indicator: {
          height: 2,
          borderRadius: 2,
          backgroundColor: "#38bdf8",
        },
      },
    },
    MuiTab: {
      styleOverrides: {
        root: {
          minHeight: 38,
          minWidth: 0,
          padding: "6px 10px",
          fontSize: "0.74rem",
          fontWeight: 600,
          textTransform: "none",
          color: "#94a3b8",
          "&.Mui-selected": {
            color: "#38bdf8",
          },
        },
      },
    },
    MuiToggleButtonGroup: {
      defaultProps: {
        size: "small",
      },
      styleOverrides: {
        root: {
          backgroundColor: "#16171a",
          borderRadius: 8,
        },
      },
    },
    MuiToggleButton: {
      styleOverrides: {
        root: {
          textTransform: "none",
          fontSize: "0.72rem",
          fontWeight: 600,
          padding: "4px 10px",
          borderColor: "#31353f",
          color: "#b8bec9",
          "&.Mui-selected": {
            backgroundColor: "rgba(56, 189, 248, 0.16)",
            color: "#38bdf8",
            borderColor: "rgba(56, 189, 248, 0.55)",
            "&:hover": {
              backgroundColor: "rgba(56, 189, 248, 0.24)",
            },
          },
        },
      },
    },
    MuiTextField: {
      defaultProps: {
        size: "small",
        variant: "outlined",
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          backgroundColor: "#16171a",
          borderRadius: 8,
          fontSize: "0.82rem",
          "& .MuiOutlinedInput-notchedOutline": {
            borderColor: "#31353f",
          },
          "&:hover .MuiOutlinedInput-notchedOutline": {
            borderColor: "#4b5262",
          },
          "&.Mui-focused .MuiOutlinedInput-notchedOutline": {
            borderColor: "#38bdf8",
            borderWidth: 1,
          },
        },
        inputSizeSmall: {
          padding: "7.5px 10px",
        },
      },
    },
    MuiSelect: {
      defaultProps: {
        size: "small",
      },
    },
    MuiSwitch: {
      defaultProps: {
        size: "small",
      },
    },
    MuiSlider: {
      defaultProps: {
        size: "small",
      },
      styleOverrides: {
        root: {
          padding: "9px 0",
          height: 3,
          touchAction: "none",
        },
        rail: {
          backgroundColor: "#31353f",
          opacity: 1,
          height: 3,
          borderRadius: 999,
        },
        track: {
          height: 3,
          borderRadius: 999,
        },
        thumb: {
          width: 16,
          height: 16,
          backgroundColor: "#38bdf8",
          border: "2px solid #0b141a",
          boxShadow: "0 1px 4px rgba(0, 0, 0, 0.55)",
          "&:hover, &.Mui-focusVisible, &.Mui-active": {
            boxShadow: "0 0 0 6px rgba(56, 189, 248, 0.22)",
          },
        },
        mark: {
          width: 2,
          height: 7,
          borderRadius: 1,
          backgroundColor: "#64748b",
        },
      },
    },
    MuiBottomNavigation: {
      styleOverrides: {
        root: {
          backgroundColor: "#1e2024",
          height: 54,
        },
      },
    },
    MuiBottomNavigationAction: {
      styleOverrides: {
        root: {
          minWidth: 0,
          padding: "4px 2px",
          color: "#7e8696",
          "&.Mui-selected": {
            color: "#38bdf8",
          },
        },
        label: {
          fontSize: "0.66rem",
          fontWeight: 600,
          "&.Mui-selected": {
            fontSize: "0.66rem",
          },
        },
      },
    },
    MuiDrawer: {
      styleOverrides: {
        paperAnchorBottom: {
          borderTopLeftRadius: 16,
          borderTopRightRadius: 16,
          backgroundColor: "#1e2024",
          borderTop: "1px solid #31353f",
          maxWidth: 520,
          marginLeft: "auto",
          marginRight: "auto",
        },
      },
    },
    MuiDialog: {
      styleOverrides: {
        paper: {
          backgroundColor: "#1e2024",
          border: "1px solid #31353f",
          borderRadius: 14,
        },
      },
    },
    MuiDivider: {
      styleOverrides: {
        root: {
          borderColor: "#31353f",
        },
      },
    },
  },
});
