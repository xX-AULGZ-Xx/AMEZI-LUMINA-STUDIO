import React, { useEffect, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import { Download, Images, Radio, Settings, Sliders, X, type LucideIcon } from "lucide-react";
import { DevelopPage } from "./pages/DevelopPage";
import { LibraryPage } from "./pages/LibraryPage";
import { SettingsPage } from "./pages/SettingsPage";
import { TetherPage } from "./pages/TetherPage";
import { MobileTether } from "./plugins/mobileTether";
import { checkForMobileUpdate, type MobileUpdateInfo } from "./services/mobileUpdater";
import { useMobileStore } from "./stores/mobileStore";
import type { MobileTab } from "./types/mobile";

export const App: React.FC = () => {
  const { activeTab, setActiveTab, toast, addPhotoFromNativeTether, updateTether, hydrateLibrary } = useMobileStore();
  const [updateBanner, setUpdateBanner] = useState<MobileUpdateInfo | null>(null);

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

  const navItems: Array<{ id: MobileTab; label: string; Icon: LucideIcon }> = [
    { id: "library", label: "Library", Icon: Images },
    { id: "develop", label: "Develop", Icon: Sliders },
    { id: "tether", label: "Tether", Icon: Radio },
    { id: "settings", label: "Settings", Icon: Settings },
  ];

  return (
    <div className="mobile-shell">
      {toast && <div className={`toast ${toast.kind}`}>{toast.message}</div>}

      <div className="mobile-content-wrap">
        {updateBanner && (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "6px 12px",
              background: "var(--accent-dim)",
              borderBottom: "1px solid var(--accent)",
              fontSize: 12,
              gap: 8,
            }}
          >
            <a
              href={updateBanner.apkUrl || updateBanner.releaseUrl}
              target="_blank"
              rel="noreferrer"
              style={{
                color: "var(--accent)",
                fontWeight: 700,
                textDecoration: "none",
                display: "flex",
                alignItems: "center",
                gap: 6,
                flex: 1,
              }}
            >
              <Download size={14} /> Update v{updateBanner.latestVersion} available — Tap to download APK
            </a>
            <button
              className="btn-ghost"
              style={{ padding: 2 }}
              onClick={() => setUpdateBanner(null)}
              title="Dismiss"
            >
              <X size={14} />
            </button>
          </div>
        )}

        <main className="mobile-main">
          {activeTab === "library" && <LibraryPage />}
          {activeTab === "develop" && <DevelopPage />}
          {activeTab === "tether" && <TetherPage />}
          {activeTab === "settings" && <SettingsPage />}
        </main>
      </div>

      <nav className="bottom-nav">
        {navItems.map(({ id, label, Icon }) => (
          <button
            key={id}
            className={`nav-btn ${activeTab === id ? "active" : ""}`}
            onClick={() => setActiveTab(id)}
          >
            <Icon size={19} />
            <span>{label}</span>
          </button>
        ))}
      </nav>
    </div>
  );
};
