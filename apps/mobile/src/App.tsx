import React, { useEffect } from "react";
import { Capacitor } from "@capacitor/core";
import { StatusBar, Style } from "@capacitor/status-bar";
import { Images, Radio, Settings, Sliders, type LucideIcon } from "lucide-react";
import { DevelopPage } from "./pages/DevelopPage";
import { LibraryPage } from "./pages/LibraryPage";
import { SettingsPage } from "./pages/SettingsPage";
import { TetherPage } from "./pages/TetherPage";
import { MobileTether } from "./plugins/mobileTether";
import { useMobileStore } from "./stores/mobileStore";
import type { MobileTab } from "./types/mobile";

export const App: React.FC = () => {
  const { activeTab, setActiveTab, toast, addPhotoFromNativeTether, updateTether, hydrateLibrary } = useMobileStore();

  useEffect(() => {
    void hydrateLibrary();
    if (Capacitor.isNativePlatform()) {
      void StatusBar.setStyle({ style: Style.Dark }).catch(() => {});
      void StatusBar.setBackgroundColor({ color: "#0c0f14" }).catch(() => {});
    }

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
      void photoHandle?.remove();
      void statusHandle?.remove();
    };
  }, [addPhotoFromNativeTether, updateTether]);

  const navItems: Array<{ id: MobileTab; label: string; Icon: LucideIcon }> = [
    { id: "library", label: "Library", Icon: Images },
    { id: "develop", label: "Develop", Icon: Sliders },
    { id: "tether", label: "Tether", Icon: Radio },
    { id: "settings", label: "Immich & AI", Icon: Settings },
  ];

  return (
    <div className="mobile-shell">
      {toast && <div className={`toast ${toast.kind}`}>{toast.message}</div>}

      <main className="mobile-main">
        {activeTab === "library" && <LibraryPage />}
        {activeTab === "develop" && <DevelopPage />}
        {activeTab === "tether" && <TetherPage />}
        {activeTab === "settings" && <SettingsPage />}
      </main>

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
