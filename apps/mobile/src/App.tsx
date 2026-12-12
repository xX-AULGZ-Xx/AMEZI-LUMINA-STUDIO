import React, { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import CloseRoundedIcon from "@mui/icons-material/CloseRounded";
import PhotoLibraryRoundedIcon from "@mui/icons-material/PhotoLibraryRounded";
import SensorsRoundedIcon from "@mui/icons-material/SensorsRounded";
import SettingsRoundedIcon from "@mui/icons-material/SettingsRounded";
import SystemUpdateAltRoundedIcon from "@mui/icons-material/SystemUpdateAltRounded";
import TuneRoundedIcon from "@mui/icons-material/TuneRounded";
import {
  Alert,
  BottomNavigation,
  BottomNavigationAction,
  Box,
  Button,
  ButtonBase,
  IconButton,
  Paper,
  Snackbar,
  Typography,
  useMediaQuery,
} from "@mui/material";
import { DevelopPage } from "./pages/DevelopPage";
import { LibraryPage } from "./pages/LibraryPage";
import { SettingsPage } from "./pages/SettingsPage";
import { TetherPage } from "./pages/TetherPage";
import { SocialStudioModal } from "./components/SocialStudioModal";
import { MobileTether } from "./plugins/mobileTether";
import { checkForMobileUpdate, type MobileUpdateInfo } from "./services/mobileUpdater";
import { useMobileStore } from "./stores/mobileStore";
import type { MobileTab } from "./types/mobile";

const NAV_ITEMS: Array<{ id: MobileTab; label: string; icon: React.ReactElement }> = [
  { id: "library", label: "Library", icon: <PhotoLibraryRoundedIcon sx={{ fontSize: 20 }} /> },
  { id: "develop", label: "Develop", icon: <TuneRoundedIcon sx={{ fontSize: 20 }} /> },
  { id: "tether", label: "Tether", icon: <SensorsRoundedIcon sx={{ fontSize: 20 }} /> },
  { id: "settings", label: "Settings", icon: <SettingsRoundedIcon sx={{ fontSize: 20 }} /> },
];

export const App: React.FC = () => {
  const {
    activeTab,
    setActiveTab,
    toast,
    addPhotoFromNativeTether,
    updateTether,
    hydrateLibrary,
    socialStudioPhotos,
    socialStudioMode,
    closeSocialStudio,
  } = useMobileStore();
  const [updateBanner, setUpdateBanner] = useState<MobileUpdateInfo | null>(null);
  const isLandscape = useMediaQuery("(orientation: landscape) and (min-width: 600px)");

  useEffect(() => {
    void hydrateLibrary();
    if (Capacitor.isNativePlatform()) {
      void StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
      void StatusBar.setBackgroundColor({ color: "#1e2024" }).catch(() => {});
    }

    // Silent offline-safe update check 2s after launch
    const updateTimer = globalThis.setTimeout(() => {
      void checkForMobileUpdate().then((info) => {
        if (info.updateAvailable) setUpdateBanner(info);
      });
    }, 2000);

    let cancelled = false;
    let photoHandle: { remove: () => Promise<void> } | null = null;
    let statusHandle: { remove: () => Promise<void> } | null = null;

    void MobileTether.onPhotoReceived((ev) => {
      if (!cancelled) void addPhotoFromNativeTether(ev);
    }).then((h) => {
      photoHandle = h;
    });

    void MobileTether.onStatus((ev) => {
      if (!cancelled) {
        updateTether({ active: ev.active, statusDetail: ev.detail });
      }
    }).then((h) => {
      statusHandle = h;
    });

    return () => {
      cancelled = true;
      globalThis.clearTimeout(updateTimer);
      void photoHandle?.remove();
      void statusHandle?.remove();
    };
  }, [addPhotoFromNativeTether, updateTether, hydrateLibrary]);

  return (
    <Box className="mobile-shell">
      <Snackbar
        open={Boolean(toast)}
        anchorOrigin={{ vertical: "top", horizontal: "center" }}
        sx={{ top: "calc(52px + var(--safe-top)) !important", pointerEvents: "none" }}
      >
        {toast ? (
          <Alert
            severity={toast.kind === "error" ? "error" : toast.kind === "success" ? "success" : "info"}
            variant="filled"
            sx={{
              py: 0.4,
              px: 1.5,
              borderRadius: 999,
              fontSize: 12,
              fontWeight: 600,
              boxShadow: "0 8px 24px rgba(0,0,0,0.5)",
              "& .MuiAlert-icon": { py: 0.25, mr: 0.75, fontSize: 16 },
              "& .MuiAlert-message": { py: 0.25 },
            }}
          >
            {toast.message}
          </Alert>
        ) : (
          <span />
        )}
      </Snackbar>

      {isLandscape && (
        <Paper
          component="nav"
          square
          elevation={0}
          sx={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            alignItems: "center",
            gap: 1,
            width: "calc(68px + var(--safe-left))",
            pl: "calc(6px + var(--safe-left))",
            pr: "6px",
            py: 1.5,
            bgcolor: "background.paper",
            borderRight: "1px solid",
            borderColor: "divider",
            flexShrink: 0,
          }}
        >
          {NAV_ITEMS.map(({ id, label, icon }) => {
            const active = activeTab === id;
            return (
              <ButtonBase
                key={id}
                onClick={() => setActiveTab(id)}
                sx={{
                  width: "100%",
                  py: 1,
                  px: 0.5,
                  borderRadius: 2,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  gap: 0.35,
                  color: active ? "primary.main" : "text.disabled",
                  bgcolor: active ? "rgba(56, 189, 248, 0.14)" : "transparent",
                }}
              >
                {icon}
                <Typography variant="caption" sx={{ fontSize: 10, fontWeight: 600, lineHeight: 1.1 }}>
                  {label}
                </Typography>
              </ButtonBase>
            );
          })}
        </Paper>
      )}

      <Box className="mobile-content-wrap">
        {updateBanner && (
          <Alert
            severity="info"
            icon={<SystemUpdateAltRoundedIcon fontSize="small" />}
            sx={{
              borderRadius: 0,
              py: 0.25,
              px: 1.5,
              bgcolor: "rgba(56, 189, 248, 0.14)",
              color: "primary.main",
              borderBottom: "1px solid",
              borderColor: "primary.main",
              alignItems: "center",
              "& .MuiAlert-message": { py: 0.4, fontSize: 12, fontWeight: 600, flex: 1 },
            }}
            action={
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                <Button
                  component="a"
                  href={updateBanner.apkUrl || updateBanner.releaseUrl}
                  target="_blank"
                  rel="noreferrer"
                  size="small"
                  variant="contained"
                  sx={{ py: 0.25, px: 1, fontSize: 11 }}
                >
                  Download
                </Button>
                <IconButton
                  size="small"
                  color="inherit"
                  onClick={() => setUpdateBanner(null)}
                  title="Dismiss"
                >
                  <CloseRoundedIcon fontSize="small" />
                </IconButton>
              </Box>
            }
          >
            Update v{updateBanner.latestVersion} available
          </Alert>
        )}

        <main className="mobile-main">
          {activeTab === "library" && <LibraryPage />}
          {activeTab === "develop" && <DevelopPage />}
          {activeTab === "tether" && <TetherPage />}
          {activeTab === "settings" && <SettingsPage />}
        </main>
      </Box>

      {!isLandscape && (
        <Paper
          component="nav"
          square
          elevation={0}
          sx={{
            borderTop: "1px solid",
            borderColor: "divider",
            bgcolor: "background.paper",
            pb: "var(--safe-bottom)",
            flexShrink: 0,
          }}
        >
          <BottomNavigation
            showLabels
            value={activeTab}
            onChange={(_, next: MobileTab) => setActiveTab(next)}
          >
            {NAV_ITEMS.map(({ id, label, icon }) => (
              <BottomNavigationAction key={id} value={id} label={label} icon={icon} />
            ))}
          </BottomNavigation>
        </Paper>
      )}

      <SocialStudioModal
        open={Boolean(socialStudioPhotos && socialStudioPhotos.length > 0)}
        photos={socialStudioPhotos ?? []}
        initialMode={socialStudioMode}
        onClose={closeSocialStudio}
      />
    </Box>
  );
};
