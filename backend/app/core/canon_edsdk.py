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
kEdsObjectEvent_DirItemCreated = 0x00000204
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
    hints = (
        "canon", "eos", "5d", "6d", "7d", "1d",
        "60d", "70d", "77d", "80d", "90d",
        "r3", "r5", "r6", "r7", "r8", "r10", "r50", "r100", "rp",
        "m50", "m6", "m200", "rebel", "kiss", "powershot", "04a9",
    )
    return any(h in low for h in hints)


def _bind_edsdk_signatures(dll: Any) -> None:
    """Bind exact 64-bit ctypes argtypes/restype so Windows x64 pointers & EdsUInt64 never truncate."""
    c_err = ctypes.c_uint32
    c_ref = ctypes.c_void_p
    c_u32 = ctypes.c_uint32
    c_u64 = ctypes.c_uint64

    sigs: dict[str, tuple[list[Any], Any]] = {
        "EdsInitializeSDK": ([], c_err),
        "EdsTerminateSDK": ([], c_err),
        "EdsGetCameraList": ([ctypes.POINTER(c_ref)], c_err),
        "EdsGetChildCount": ([c_ref, ctypes.POINTER(c_u32)], c_err),
        "EdsGetChildAtIndex": ([c_ref, ctypes.c_int32, ctypes.POINTER(c_ref)], c_err),
        "EdsOpenSession": ([c_ref], c_err),
        "EdsCloseSession": ([c_ref], c_err),
        "EdsRelease": ([c_ref], c_u32),
        "EdsSetPropertyData": ([c_ref, c_u32, ctypes.c_int32, c_u32, c_ref], c_err),
        "EdsSetCapacity": ([c_ref, _EdsCapacity], c_err),
        "EdsSetObjectEventHandler": ([c_ref, c_u32, c_ref, c_ref], c_err),
        "EdsGetDirectoryItemInfo": ([c_ref, ctypes.POINTER(_EdsDirectoryItemInfo)], c_err),
        "EdsCreateFileStream": ([ctypes.c_char_p, c_u32, c_u32, ctypes.POINTER(c_ref)], c_err),
        "EdsDownload": ([c_ref, c_u64, c_ref], c_err),
        "EdsDownloadComplete": ([c_ref], c_err),
        "EdsDownloadCancel": ([c_ref], c_err),
        "EdsSendCommand": ([c_ref, c_u32, ctypes.c_int32], c_err),
        "EdsGetEvent": ([], c_err),
    }
    for fn_name, (argtypes, restype) in sigs.items():
        fn = getattr(dll, fn_name, None)
        if fn is not None:
            fn.argtypes = argtypes
            fn.restype = restype


class _WinMsg(ctypes.Structure):
    _fields_ = [
        ("hwnd", ctypes.c_void_p),
        ("message", ctypes.c_uint32),
        ("wParam", ctypes.c_size_t),
        ("lParam", ctypes.c_ssize_t),
        ("time", ctypes.c_uint32),
        ("pt_x", ctypes.c_long),
        ("pt_y", ctypes.c_long),
    ]


def _pump_win32_messages() -> None:
    """Drain STA Win32 message queue required by Canon EDSDK USB event callbacks on Windows."""
    if sys.platform != "win32":
        return
    try:
        user32 = ctypes.windll.user32
        msg = _WinMsg()
        PM_REMOVE = 0x0001
        for _ in range(32):
            if not user32.PeekMessageW(ctypes.byref(msg), None, 0, 0, PM_REMOVE):
                break
            user32.TranslateMessage(ctypes.byref(msg))
            user32.DispatchMessageW(ctypes.byref(msg))
    except Exception:
        pass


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
            _bind_edsdk_signatures(dll)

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
                if event in (kEdsObjectEvent_DirItemRequestTransfer, kEdsObjectEvent_DirItemCreated) and obj_ref:
                    ref_ptr = ctypes.c_void_p(obj_ref)
                    completed = False
                    try:
                        info = _EdsDirectoryItemInfo()
                        if dll.EdsGetDirectoryItemInfo(ref_ptr, ctypes.byref(info)) == EDS_ERR_OK and info.isFolder == 0:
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
                                    dl_err = dll.EdsDownload(ref_ptr, ctypes.c_uint64(info.size), stream)
                                    if dl_err == EDS_ERR_OK:
                                        dll.EdsDownloadComplete(ref_ptr)
                                        completed = True
                                    else:
                                        dll.EdsDownloadCancel(ref_ptr)
                                        completed = True
                                finally:
                                    dll.EdsRelease(stream)
                                if part_path.exists() and part_path.stat().st_size > 0:
                                    os.replace(part_path, final_path)
                    except Exception:
                        pass
                    finally:
                        if not completed and event == kEdsObjectEvent_DirItemRequestTransfer:
                            try:
                                dll.EdsDownloadCancel(ref_ptr)
                            except Exception:
                                pass
                        dll.EdsRelease(ref_ptr)
                elif obj_ref:
                    try:
                        dll.EdsRelease(ctypes.c_void_p(obj_ref))
                    except Exception:
                        pass
                return EDS_ERR_OK

            self._cb_ref = OBJ_CB_TYPE(_on_object_event)
            dll.EdsSetObjectEventHandler(cam, kEdsObjectEvent_All, ctypes.cast(self._cb_ref, ctypes.c_void_p), None)

            self._camera_name = "Canon EOS (EDSDK Direct)"
            self._connected = True
            self._ready_evt.set()

            # STA event pump loop (both Win32 message queue + EdsGetEvent required to prevent Canon BUSY blink!)
            while not self._stop_evt.is_set():
                if self._capture_evt.is_set():
                    self._capture_evt.clear()
                    err = dll.EdsSendCommand(cam, kEdsCameraCommand_TakePicture, 0)
                    if err != EDS_ERR_OK:
                        dll.EdsSendCommand(cam, kEdsCameraCommand_PressShutterButton, kEdsCameraCommand_ShutterButton_Completely)
                        time.sleep(0.15)
                        dll.EdsSendCommand(cam, kEdsCameraCommand_PressShutterButton, kEdsCameraCommand_ShutterButton_OFF)
                _pump_win32_messages()
                dll.EdsGetEvent()
                time.sleep(0.03)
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
