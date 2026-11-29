"""Phase 48: Native Canon EDSDK.dll Direct USB Bridge + EOS Utility Detector (Zero-BUSY for EOS 5D2 / All Canon DSLRs)."""

from __future__ import annotations

import ctypes
import os
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

# Canon EDSDK constants
EDS_ERR_OK = 0x00000000
kEdsPropID_SaveTo = 0x0000000B
kEdsSaveTo_Camera = 1
kEdsSaveTo_Host = 2
kEdsSaveTo_Both = 3
kEdsObjectEvent_All = 0x00000200
kEdsObjectEvent_DirItemRequestTransfer = 0x00000208
kEdsCameraCommand_TakePicture = 0x00000000
kEdsCameraCommand_PressShutterButton = 0x00000004
kEdsCameraCommand_ShutterButton_OFF = 0x00000000
kEdsCameraCommand_ShutterButton_Completely = 0x00000003
kEdsFileCreateDisposition_CreateAlways = 1
kEdsAccess_ReadWrite = 2


class _EdsCapacity(ctypes.Structure):
    _fields_ = [
        ("numberOfFreeClusters", ctypes.c_int32),
        ("bytesPerSector", ctypes.c_int32),
        ("reset", ctypes.c_int32),
    ]


class _EdsDirectoryItemInfo(ctypes.Structure):
    _fields_ = [
        ("size", ctypes.c_uint64),
        ("isFolder", ctypes.c_int32),
        ("groupID", ctypes.c_uint32),
        ("option", ctypes.c_uint32),
        ("szFileName", ctypes.c_char * 256),
        ("format", ctypes.c_uint32),
        ("dateTime", ctypes.c_uint32),
    ]


def is_canon_camera_name(name: str | None) -> bool:
    if not name:
        return False
    low = name.lower()
    return "canon" in low or "eos" in low or "5d" in low or "6d" in low


def detect_canon_tools(data_dir: Path | None = None) -> dict[str, Any]:
    """Locate 64-bit/compatible Canon EDSDK.dll and Canon EOS Utility on Windows."""
    if sys.platform != "win32":
        return {
            "edsdkFound": False,
            "edsdkPath": None,
            "eosUtilityFound": False,
            "eosUtilityPath": None,
        }

    search_roots: list[Path] = []
    if data_dir is not None:
        search_roots.append(data_dir / "sdk")
    search_roots.extend(
        [
            Path.home() / ".amezi_lumina" / "sdk",
            Path(r"C:\Program Files (x86)\digiCamControl"),
            Path(r"C:\Program Files\digiCamControl"),
            Path(r"C:\Program Files\Canon"),
            Path(r"C:\Program Files (x86)\Canon"),
        ]
    )

    edsdk_path: str | None = None
    eos_util_path: str | None = None

    for root in search_roots:
        if not root.exists():
            continue
        if edsdk_path is None:
            for cand in root.rglob("EDSDK.dll"):
                # Verify architecture matches current Python process (avoid 32-bit DLL in 64-bit Python)
                try:
                    ctypes.WinDLL(str(cand))
                    edsdk_path = str(cand.resolve())
                    break
                except OSError:
                    continue
        if eos_util_path is None and "canon" in str(root).lower():
            for pat in ("EOS Utility 3.exe", "EOS Utility 2.exe", "EOS Utility.exe"):
                found = next(root.rglob(pat), None)
                if found is not None:
                    eos_util_path = str(found.resolve())
                    break

    return {
        "edsdkFound": edsdk_path is not None,
        "edsdkPath": edsdk_path,
        "eosUtilityFound": eos_util_path is not None,
        "eosUtilityPath": eos_util_path,
    }


def launch_eos_utility(data_dir: Path | None = None) -> dict[str, Any]:
    tools = detect_canon_tools(data_dir)
    exe = tools.get("eosUtilityPath")
    if not exe or not Path(exe).exists():
        raise RuntimeError("Canon EOS Utility is not installed on this PC.")
    subprocess.Popen([exe])
    return {"ok": True, "path": exe}


class CanonEDSDKSession:
    """
    Persistent Windows STA thread hosting Canon EDSDK.dll for true Zero-BUSY USB tethering
    on Canon EOS 5D Mark II / 5D III / 5D IV / 6D / 7D / 80D / 90D / R series.
    Sets SaveTo=Both (CF/SD + Host) so the camera shutter stays 100% unlocked,
    streams every captured .CR2/.JPG atomically into `dest_folder`, and supports F12 remote shutter!
    """

    def __init__(self, edsdk_path: str, dest_folder: Path) -> None:
        self.edsdk_path = edsdk_path
        self.dest_folder = dest_folder.resolve()
        self._stop_evt = threading.Event()
        self._ready_evt = threading.Event()
        self._capture_evt = threading.Event()
        self._thread: threading.Thread | None = None
        self._connected: bool = False
        self._camera_name: str | None = None
        self._error: str | None = None
        self._cb_ref: Any = None  # prevent GC of ctypes callback

    @property
    def connected(self) -> bool:
        return self._connected

    @property
    def camera_name(self) -> str | None:
        return self._camera_name

    def start(self, timeout: float = 5.0) -> dict[str, Any]:
        self.dest_folder.mkdir(parents=True, exist_ok=True)
        self._stop_evt.clear()
        self._ready_evt.clear()
        self._error = None
        self._thread = threading.Thread(target=self._sta_loop, name="amezi-canon-edsdk", daemon=True)
        self._thread.start()
        self._ready_evt.wait(timeout=timeout)
        if self._error:
            raise RuntimeError(self._error)
        return {"connected": self._connected, "cameraName": self._camera_name}

    def trigger_shutter(self) -> dict[str, Any]:
        if not self._connected:
            raise RuntimeError("Canon EDSDK camera is not connected")
        self._capture_evt.set()
        return {"ok": True, "engine": "Canon EDSDK Direct USB"}

    def stop(self) -> None:
        self._stop_evt.set()
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=2.5)
        self._thread = None
        self._connected = False

    def _sta_loop(self) -> None:
        if sys.platform != "win32":
            self._error = "Canon EDSDK is only supported on Windows."
            self._ready_evt.set()
            return

        ole32 = ctypes.windll.ole32
        ole32.CoInitializeEx(None, 2)  # COINIT_APARTMENTTHREADED (required by EDSDK!)
        dll = None
        cam = ctypes.c_void_p(0)
        cam_list = ctypes.c_void_p(0)
        sdk_inited = False
        session_open = False

        try:
            # Ensure companion DLLs in EDSDK folder (e.g. EdsImage.dll) can be resolved
            dll_dir = str(Path(self.edsdk_path).parent)
            if hasattr(os, "add_dll_directory"):
                os.add_dll_directory(dll_dir)
            dll = ctypes.WinDLL(self.edsdk_path)

            if dll.EdsInitializeSDK() != EDS_ERR_OK:
                raise RuntimeError("EdsInitializeSDK failed")
            sdk_inited = True

            if dll.EdsGetCameraList(ctypes.byref(cam_list)) != EDS_ERR_OK:
                raise RuntimeError("EdsGetCameraList failed")
            count = ctypes.c_uint32(0)
            dll.EdsGetChildCount(cam_list, ctypes.byref(count))
            if count.value == 0:
                raise RuntimeError("No Canon EOS camera detected by EDSDK. Make sure USB is connected and EOS Utility is closed.")

            if dll.EdsGetChildAtIndex(cam_list, 0, ctypes.byref(cam)) != EDS_ERR_OK:
                raise RuntimeError("EdsGetChildAtIndex failed")

            if dll.EdsOpenSession(cam) != EDS_ERR_OK:
                raise RuntimeError("EdsOpenSession failed (close EOS Utility / Explorer if open)")
            session_open = True

            # Set SaveTo = Both (CF/SD + Host PC) and report plenty of host capacity -> unlocks 5D2 shutter!
            save_to = ctypes.c_uint32(kEdsSaveTo_Both)
            dll.EdsSetPropertyData(cam, kEdsPropID_SaveTo, 0, ctypes.sizeof(save_to), ctypes.byref(save_to))
            cap = _EdsCapacity(numberOfFreeClusters=0x7FFFFFFF, bytesPerSector=512, reset=1)
            dll.EdsSetCapacity(cam, cap)

            # Register ObjectEvent callback to download each shot immediately upon capture
            OBJ_CB_TYPE = ctypes.WINFUNCTYPE(ctypes.c_uint32, ctypes.c_uint32, ctypes.c_void_p, ctypes.c_void_p)

            def _on_object_event(event: int, obj_ref: int, _ctx: int) -> int:
                if event == kEdsObjectEvent_DirItemRequestTransfer and obj_ref:
                    try:
                        info = _EdsDirectoryItemInfo()
                        if dll.EdsGetDirectoryItemInfo(ctypes.c_void_p(obj_ref), ctypes.byref(info)) == EDS_ERR_OK:
                            raw_fn = info.szFileName.decode("utf-8", errors="ignore").strip("\x00").strip()
                            fname = Path(raw_fn).name if raw_fn else f"EOS_{int(time.time())}.CR2"
                            part_path = self.dest_folder / f".{fname}.part"
                            final_path = self.dest_folder / fname
                            if final_path.exists():
                                stem, suf = final_path.stem, final_path.suffix
                                idx = 1
                                while (self.dest_folder / f"{stem}_{idx}{suf}").exists():
                                    idx += 1
                                final_path = self.dest_folder / f"{stem}_{idx}{suf}"

                            stream = ctypes.c_void_p(0)
                            err = dll.EdsCreateFileStream(
                                str(part_path).encode("utf-8"),
                                kEdsFileCreateDisposition_CreateAlways,
                                kEdsAccess_ReadWrite,
                                ctypes.byref(stream),
                            )
                            if err == EDS_ERR_OK:
                                try:
                                    dll.EdsDownload(ctypes.c_void_p(obj_ref), info.size, stream)
                                    dll.EdsDownloadComplete(ctypes.c_void_p(obj_ref))
                                finally:
                                    dll.EdsRelease(stream)
                                if part_path.exists() and part_path.stat().st_size > 0:
                                    os.replace(part_path, final_path)
                    except Exception:
                        pass
                    finally:
                        dll.EdsRelease(ctypes.c_void_p(obj_ref))
                return EDS_ERR_OK

            self._cb_ref = OBJ_CB_TYPE(_on_object_event)
            dll.EdsSetObjectEventHandler(cam, kEdsObjectEvent_All, self._cb_ref, None)

            self._camera_name = "Canon EOS (EDSDK Direct)"
            self._connected = True
            self._ready_evt.set()

            # STA event pump loop (required by Canon EDSDK to fire object events!)
            while not self._stop_evt.is_set():
                if self._capture_evt.is_set():
                    self._capture_evt.clear()
                    err = dll.EdsSendCommand(cam, kEdsCameraCommand_TakePicture, 0)
                    if err != EDS_ERR_OK:
                        dll.EdsSendCommand(cam, kEdsCameraCommand_PressShutterButton, kEdsCameraCommand_ShutterButton_Completely)
                        time.sleep(0.15)
                        dll.EdsSendCommand(cam, kEdsCameraCommand_PressShutterButton, kEdsCameraCommand_ShutterButton_OFF)
                dll.EdsGetEvent()
                time.sleep(0.05)
        except Exception as exc:
            self._error = str(exc)
            self._connected = False
            self._ready_evt.set()
        finally:
            self._connected = False
            if dll is not None:
                if session_open and cam.value:
                    try:
                        dll.EdsCloseSession(cam)
                    except Exception:
                        pass
                if cam.value:
                    try:
                        dll.EdsRelease(cam)
                    except Exception:
                        pass
                if cam_list.value:
                    try:
                        dll.EdsRelease(cam_list)
                    except Exception:
                        pass
                if sdk_inited:
                    try:
                        dll.EdsTerminateSDK()
                    except Exception:
                        pass
            ole32.CoUninitialize()
