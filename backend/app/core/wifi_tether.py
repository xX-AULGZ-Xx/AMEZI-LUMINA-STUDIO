"""Phase 45: Pure-Python Studio WiFi Camera Tethering (Built-in FTP Server + Canon CCAPI Direct WiFi)."""

from __future__ import annotations

import asyncio
import json
import os
import re
import socket
import struct
import threading
import urllib.error
import urllib.request
import uuid
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from typing import Any


def get_local_lan_ips() -> list[str]:
    """Return active non-loopback IPv4 LAN/WiFi/Hotspot addresses for camera setup."""
    ips: list[str] = []
    # Primary outbound interface IP (most accurate for WiFi/LAN router or hotspot)
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            primary = s.getsockname()[0]
            if primary and not primary.startswith("127."):
                ips.append(primary)
    except OSError:
        pass

    # Additional local adapter IPv4 addresses
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            addr = str(info[4][0])
            if addr and not addr.startswith("127.") and not addr.startswith("169.254.") and addr not in ips:
                ips.append(addr)
    except OSError:
        pass

    return ips or ["127.0.0.1"]


def _sanitize_rel_filename(raw: str) -> str:
    """Keep only the safe basename so cameras cannot traverse outside the session folder."""
    name = raw.replace("\\", "/").split("/")[-1].strip()
    name = re.sub(r'[<>:"|?*\x00-\x1f]+', "_", name)
    return name or "shot.jpg"


class StudioFTPServer:
    """
    Lightweight pure-Python RFC 959 asyncio FTP receiver designed for Sony Alpha,
    Canon EOS R, Nikon Z, and Fujifilm built-in camera WiFi FTP transfer.
    Writes incoming camera files to `<name>.part` and atomically renames on completion
    so TetherManager never imports a half-written RAW.
    """

    def __init__(
        self,
        dest_folder: Path,
        host: str = "0.0.0.0",
        port: int = 2121,
        username: str | None = None,
        password: str | None = None,
    ) -> None:
        self.dest_folder = dest_folder.resolve()
        self.host = host
        self.port = int(port)
        self.username = (username or "").strip() or None
        self.password = (password or "").strip() or None
        self._server: asyncio.AbstractServer | None = None
        self._loop: asyncio.AbstractEventLoop | None = None
        self._thread: threading.Thread | None = None
        self._active: bool = False
        self._files_received: int = 0
        self._last_client_ip: str | None = None

    @property
    def active(self) -> bool:
        return self._active

    def status(self) -> dict[str, Any]:
        return {
            "active": self._active,
            "port": self.port,
            "lanIps": get_local_lan_ips(),
            "username": self.username or "anonymous",
            "filesReceived": self._files_received,
            "lastClientIp": self._last_client_ip,
        }

    async def start(self) -> None:
        self.dest_folder.mkdir(parents=True, exist_ok=True)
        ready = threading.Event()
        err_box: list[BaseException] = []

        def _runner() -> None:
            loop = asyncio.new_event_loop()
            asyncio.set_event_loop(loop)
            self._loop = loop

            async def _bind() -> None:
                srv = await asyncio.start_server(self._handle_client, self.host, self.port)
                self._server = srv
                sockets = srv.sockets or []
                if sockets:
                    self.port = int(sockets[0].getsockname()[1])
                self._active = True

            try:
                loop.run_until_complete(_bind())
            except BaseException as exc:
                err_box.append(exc)
                ready.set()
                loop.close()
                return
            ready.set()
            try:
                loop.run_forever()
            finally:
                try:
                    if self._server is not None:
                        self._server.close()
                        loop.run_until_complete(self._server.wait_closed())
                        self._server = None
                except Exception:
                    pass
                pending = asyncio.all_tasks(loop)
                for task in pending:
                    task.cancel()
                if pending:
                    loop.run_until_complete(asyncio.gather(*pending, return_exceptions=True))
                loop.close()

        self._thread = threading.Thread(target=_runner, name="amezi-wifi-ftp", daemon=True)
        self._thread.start()
        ready.wait(timeout=5.0)
        if err_box:
            raise err_box[0]

    async def stop(self) -> None:
        self._active = False
        loop = self._loop
        if loop is not None and not loop.is_closed():
            try:
                loop.call_soon_threadsafe(loop.stop)
            except RuntimeError:
                pass
        if self._thread is not None and self._thread.is_alive():
            self._thread.join(timeout=2.0)
        self._thread = None
        self._loop = None
        self._server = None

    async def _handle_client(
        self,
        reader: asyncio.StreamReader,
        writer: asyncio.StreamWriter,
    ) -> None:
        peer = writer.get_extra_info("peername")
        client_ip = str(peer[0]) if peer else "unknown"
        sock_local = writer.get_extra_info("sockname")
        local_ip = str(sock_local[0]) if sock_local else get_local_lan_ips()[0]
        if local_ip in ("0.0.0.0", "::", ""):
            local_ip = get_local_lan_ips()[0]
        self._last_client_ip = client_ip

        authed = self.username is None
        pending_user: str | None = None
        cwd = "/"
        pasv_server: asyncio.AbstractServer | None = None
        pasv_conn_fut: asyncio.Future[tuple[asyncio.StreamReader, asyncio.StreamWriter]] | None = None

        async def send(line: str) -> None:
            try:
                writer.write((line + "\r\n").encode("utf-8", errors="replace"))
                await writer.drain()
            except Exception:
                pass

        async def close_pasv() -> None:
            nonlocal pasv_server, pasv_conn_fut
            if pasv_server is not None:
                pasv_server.close()
                try:
                    await pasv_server.wait_closed()
                except Exception:
                    pass
                pasv_server = None
            pasv_conn_fut = None

        async def open_pasv() -> int:
            nonlocal pasv_server, pasv_conn_fut
            await close_pasv()
            loop = asyncio.get_running_loop()
            fut: asyncio.Future[tuple[asyncio.StreamReader, asyncio.StreamWriter]] = loop.create_future()
            pasv_conn_fut = fut

            def _on_data_conn(dr: asyncio.StreamReader, dw: asyncio.StreamWriter) -> None:
                if not fut.done():
                    fut.set_result((dr, dw))
                else:
                    dw.close()

            pasv_server = await asyncio.start_server(_on_data_conn, "0.0.0.0", 0)
            return int(pasv_server.sockets[0].getsockname()[1])

        try:
            await send("220 AMEZI Lumina Studio FTP Tether Ready")
            while self._active:
                raw_line = await reader.readline()
                if not raw_line:
                    break
                line = raw_line.decode("utf-8", errors="replace").strip()
                if not line:
                    continue
                parts = line.split(" ", 1)
                cmd = parts[0].upper()
                arg = parts[1].strip() if len(parts) > 1 else ""

                if cmd == "USER":
                    pending_user = arg
                    if self.username is None:
                        authed = True
                        await send("230 Login successful")
                    else:
                        await send("331 Password required")
                elif cmd == "PASS":
                    if self.username is None:
                        authed = True
                        await send("230 Login successful")
                    elif pending_user == self.username and (not self.password or arg == self.password):
                        authed = True
                        await send("230 Login successful")
                    else:
                        authed = False
                        await send("530 Login incorrect")
                elif cmd == "QUIT":
                    await send("221 Goodbye")
                    break
                elif cmd == "NOOP":
                    await send("200 OK")
                elif cmd == "SYST":
                    await send("215 UNIX Type: L8")
                elif cmd == "FEAT":
                    await send("211-Features:\r\n UTF8\r\n PASV\r\n EPSV\r\n SIZE\r\n211 End")
                elif cmd == "OPTS":
                    await send("200 OK")
                elif cmd == "TYPE":
                    await send("200 Type set to I")
                elif not authed:
                    await send("530 Please login with USER and PASS")
                elif cmd in ("PWD", "XPWD"):
                    await send(f'257 "{cwd}" is current directory')
                elif cmd in ("CWD", "XCWD"):
                    cwd = "/" if not arg or arg == "/" else "/" + arg.strip("/")
                    await send("250 Directory changed")
                elif cmd == "CDUP":
                    cwd = "/"
                    await send("250 Directory changed")
                elif cmd in ("MKD", "XMKD"):
                    await send(f'257 "{arg or "/"}" created')
                elif cmd == "SIZE":
                    fname = _sanitize_rel_filename(arg)
                    fpath = self.dest_folder / fname
                    if fpath.exists() and fpath.is_file():
                        await send(f"213 {fpath.stat().st_size}")
                    else:
                        await send("550 File not found")
                elif cmd == "PASV":
                    dport = await open_pasv()
                    ip_parts = local_ip.split(".")
                    if len(ip_parts) != 4:
                        ip_parts = ["127", "0", "0", "1"]
                    p1, p2 = dport >> 8, dport & 0xFF
                    await send(f"227 Entering Passive Mode ({','.join(ip_parts)},{p1},{p2})")
                elif cmd == "EPSV":
                    dport = await open_pasv()
                    await send(f"229 Entering Extended Passive Mode (|||{dport}|)")
                elif cmd in ("LIST", "NLST"):
                    if pasv_conn_fut is None:
                        await send("425 Use PASV or EPSV first")
                        continue
                    await send("150 Opening data connection for directory list")
                    try:
                        dr, dw = await asyncio.wait_for(pasv_conn_fut, timeout=15.0)
                        dw.close()
                        await dw.wait_closed()
                        await send("226 Directory send OK")
                    except Exception:
                        await send("426 Connection closed; transfer aborted")
                    finally:
                        await close_pasv()
                elif cmd == "STOR":
                    if pasv_conn_fut is None:
                        await send("425 Use PASV or EPSV first")
                        continue
                    fname = _sanitize_rel_filename(arg)
                    part_path = self.dest_folder / f".{fname}.part"
                    final_path = self.dest_folder / fname
                    # Avoid overwriting an existing file with the exact same name
                    if final_path.exists():
                        stem = final_path.stem
                        suf = final_path.suffix
                        idx = 1
                        while (self.dest_folder / f"{stem}_{idx}{suf}").exists():
                            idx += 1
                        final_path = self.dest_folder / f"{stem}_{idx}{suf}"

                    await send(f"150 Ready to receive {final_path.name}")
                    try:
                        dr, dw = await asyncio.wait_for(pasv_conn_fut, timeout=20.0)
                        with part_path.open("wb") as fh:
                            while True:
                                chunk = await dr.read(65536)
                                if not chunk:
                                    break
                                fh.write(chunk)
                        dw.close()
                        try:
                            await dw.wait_closed()
                        except Exception:
                            pass
                        os.replace(part_path, final_path)
                        self._files_received += 1
                        await send("226 Transfer complete")
                    except Exception:
                        part_path.unlink(missing_ok=True)
                        await send("426 Transfer aborted")
                    finally:
                        await close_pasv()
                else:
                    await send(f"502 Command {cmd} not implemented")
        except Exception:
            pass
        finally:
            await close_pasv()
            writer.close()
            try:
                await writer.wait_closed()
            except Exception:
                pass


# --- Canon CCAPI (Camera Control API) Direct WiFi Client ---


def _ccapi_json(url: str, method: str = "GET", payload: dict[str, Any] | None = None, timeout: float = 4.0) -> dict[str, Any]:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    headers = {"Content-Type": "application/json"} if data is not None else {}
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8", errors="replace")
        return json.loads(raw) if raw.strip() else {}


def probe_canon_ccapi(camera_ip: str, port: int = 8080) -> dict[str, Any]:
    """Probe a Canon EOS camera's WiFi CCAPI endpoint and return device info."""
    ip = camera_ip.strip()
    if not ip:
        raise ValueError("Missing Canon camera IP address")
    base = f"http://{ip}:{int(port)}"
    root = _ccapi_json(f"{base}/ccapi", timeout=4.0)
    info: dict[str, Any] = {}
    try:
        info = _ccapi_json(f"{base}/ccapi/ver100/deviceinformation", timeout=4.0)
    except Exception:
        pass
    return {
        "connected": True,
        "ip": ip,
        "port": int(port),
        "model": info.get("productname") or info.get("model") or "Canon CCAPI Camera",
        "firmware": info.get("firmwareversion"),
        "serial": info.get("serialnumber"),
        "versions": list(root.keys()) if isinstance(root, dict) else [],
    }


def trigger_ccapi_capture(camera_ip: str, port: int = 8080) -> dict[str, Any]:
    """Trigger remote WiFi shutter release on a Canon CCAPI camera."""
    ip = camera_ip.strip()
    base = f"http://{ip}:{int(port)}"
    res = _ccapi_json(
        f"{base}/ccapi/ver100/shooting/control/shutterbutton",
        method="POST",
        payload={"af": True},
        timeout=8.0,
    )
    return {"ok": True, "engine": "Canon CCAPI WiFi", "output": json.dumps(res)}


def _list_ccapi_content_urls(camera_ip: str, port: int = 8080) -> list[str]:
    """List image content URLs from Canon CCAPI storage endpoints."""
    base = f"http://{camera_ip.strip()}:{int(port)}"
    urls: list[str] = []
    # Try ver110 then ver100 storage list
    storages: list[str] = []
    for ver in ("ver110", "ver100"):
        try:
            res = _ccapi_json(f"{base}/ccapi/{ver}/contents", timeout=3.0)
            path_list = res.get("path") or res.get("url") or []
            if isinstance(path_list, list) and path_list:
                storages = [str(u) for u in path_list]
                break
        except Exception:
            continue

    for st_url in storages:
        full_st = st_url if st_url.startswith("http") else f"{base}{st_url}"
        try:
            dirs_res = _ccapi_json(full_st, timeout=3.0)
            dirs = dirs_res.get("path") or dirs_res.get("url") or []
            for d_url in dirs:
                full_d = d_url if str(d_url).startswith("http") else f"{base}{d_url}"
                try:
                    files_res = _ccapi_json(full_d, timeout=3.0)
                    files = files_res.get("path") or files_res.get("url") or []
                    for f_url in files:
                        full_f = f_url if str(f_url).startswith("http") else f"{base}{f_url}"
                        urls.append(full_f)
                except Exception:
                    continue
        except Exception:
            continue
    return urls


def snapshot_ccapi_urls(camera_ip: str, port: int = 8080) -> set[str]:
    try:
        return set(_list_ccapi_content_urls(camera_ip, port))
    except Exception:
        return set()


def pull_new_ccapi_shots(
    camera_ip: str,
    port: int,
    dest_folder: Path,
    seen_urls: set[str],
) -> list[Path]:
    """Download newly captured shots from Canon CCAPI over WiFi atomically into dest_folder.
    Prefers lightweight /ccapi/ver100/event/polling?continue=off to avoid SD card BUSY blink,
    falling back to directory listing only if event polling is unsupported.
    """
    dest_folder.mkdir(parents=True, exist_ok=True)
    downloaded: list[Path] = []
    urls: list[str] = []
    event_supported = False
    try:
        ev_res = httpx.get(
            f"http://{camera_ip}:{port}/ccapi/ver100/event/polling?continue=off",
            timeout=2.0,
        )
        if ev_res.status_code == 200:
            event_supported = True
            ev_data = ev_res.json() if ev_res.content else {}
            added = ev_data.get("addedcontents") or []
            if isinstance(added, list):
                urls = [str(u) for u in added if u]
    except Exception:
        pass

    if not event_supported:
        try:
            urls = _list_ccapi_content_urls(camera_ip, port)
        except Exception:
            return []

    for u in urls:
        if u in seen_urls:
            continue
        fname = _sanitize_rel_filename(u.split("?")[0])
        part_path = dest_folder / f".{fname}.part"
        final_path = dest_folder / fname
        try:
            with urllib.request.urlopen(u, timeout=15.0) as resp:
                with part_path.open("wb") as fh:
                    while True:
                        chunk = resp.read(65536)
                        if not chunk:
                            break
                        fh.write(chunk)
            os.replace(part_path, final_path)
            seen_urls.add(u)
            downloaded.append(final_path)
        except Exception:
            part_path.unlink(missing_ok=True)
            continue
    return downloaded


# --- Phase 46: Capture One-Style WiFi Camera Auto-Discovery & Sony/Universal PTP/IP (TCP 15740) ---

_PTPIP_INIT_CMD_REQ = 1
_PTPIP_INIT_CMD_ACK = 2
_PTPIP_INIT_EVT_REQ = 3
_PTPIP_INIT_EVT_ACK = 4
_PTPIP_CMD_REQ = 6
_PTPIP_CMD_RESP = 7
_PTPIP_EVENT = 8
_PTPIP_START_DATA = 9
_PTPIP_DATA = 10
_PTPIP_END_DATA = 12

_PTP_OP_GET_DEVICE_INFO = 0x1001
_PTP_OP_OPEN_SESSION = 0x1002
_PTP_OP_CLOSE_SESSION = 0x1003
_PTP_OP_GET_STORAGE_IDS = 0x1004
_PTP_OP_GET_OBJECT_HANDLES = 0x1007
_PTP_OP_GET_OBJECT_INFO = 0x1008
_PTP_OP_GET_OBJECT = 0x1009
_PTP_OP_GET_DEVICE_PROP_VALUE = 0x1015

# Sony Vendor Extension Opcodes & Properties (SDIO — PC Remote mode)
_PTP_OP_SONY_SDIO_CONNECT = 0x9201
_PTP_OP_SONY_SDIO_GET_EXT_DEV_INFO = 0x9202
_PTP_OP_SONY_SDIO_CONTROL_DEVICE = 0x9207
_PTP_OP_SONY_SDIO_GET_ALL_EXT_PROP_INFO = 0x9209
_PTP_PROP_SONY_OBJECT_IN_MEMORY = 0xD215
_PTP_PROP_SONY_AF_HALF_PRESS = 0xD2C1
_PTP_PROP_SONY_SHUTTER_FULL = 0xD2C2
_SONY_RAM_OBJECT_HANDLE = 0xFFFFC001

_PTP_RESP_OK = 0x2001
_PTP_RESP_DEVICE_BUSY = 0x2019


def _read_exact(sock: socket.socket, n: int) -> bytes:
    buf = bytearray()
    while len(buf) < n:
        chunk = sock.recv(n - len(buf))
        if not chunk:
            raise ConnectionError("PTP/IP socket closed unexpectedly")
        buf.extend(chunk)
    return bytes(buf)


def _read_ptpip_packet(sock: socket.socket) -> tuple[int, bytes]:
    hdr = _read_exact(sock, 8)
    length, pkt_type = struct.unpack("<II", hdr)
    if length < 8 or length > 256 * 1024 * 1024:
        raise ValueError(f"Invalid PTP/IP packet length: {length}")
    payload = _read_exact(sock, length - 8) if length > 8 else b""
    return pkt_type, payload


def _parse_ptp_string(data: bytes, offset: int) -> tuple[str, int]:
    if offset >= len(data):
        return "", offset
    num_chars = data[offset]
    offset += 1
    if num_chars == 0:
        return "", offset
    byte_len = num_chars * 2
    raw = data[offset : offset + byte_len]
    text = raw.decode("utf-16-le", errors="ignore").rstrip("\x00")
    return text, offset + byte_len


class SonyPTPIPClient:
    """
    Persistent, thread-safe CIPA DC-005 PTP/IP + Sony SDIO PC Remote client (TCP 15740)
    compatible with Sony ZV-E10 Mark 1, Sony Alpha (A7 IV / A7R V / A7C II / A9 / FX3),
    Nikon Z, and Canon WiFi cameras.
    Completes Sony's 3-phase SDIO_Connect (0x9201) + SDIO_GetExtDeviceInfo (0x9202)
    handshake so `-PC-` turns from ORANGE to WHITE, streams captured photos directly
    from camera RAM (0xFFFFC001), and supports WiFi Remote Shutter (0x9207).
    """

    def __init__(self, ip: str, port: int = 15740, host_name: str = "AMEZI Studio", timeout: float = 4.0) -> None:
        self.ip = ip.strip()
        self.port = int(port)
        self.host_name = host_name
        self.timeout = timeout
        self._lock = threading.Lock()
        self._cmd_sock: socket.socket | None = None
        self._evt_sock: socket.socket | None = None
        self._tx_id: int = 1
        self._session_open: bool = False
        self.sdio_ready: bool = False
        self.friendly_name: str = ""
        self.manufacturer: str = ""
        self.model: str = ""

    @property
    def is_connected(self) -> bool:
        return self._cmd_sock is not None and self._session_open

    def connect(self, *, run_sdio_handshake: bool = True) -> dict[str, Any]:
        with self._lock:
            self._close_unlocked()
            guid = uuid.uuid5(uuid.NAMESPACE_DNS, "amezi.lumina.studio.tether").bytes
            name_u16 = (self.host_name + "\x00").encode("utf-16-le")
            init_payload = guid + name_u16 + struct.pack("<I", 0x00010000)
            init_pkt = struct.pack("<II", 8 + len(init_payload), _PTPIP_INIT_CMD_REQ) + init_payload

            cmd_sock = socket.create_connection((self.ip, self.port), timeout=self.timeout)
            cmd_sock.settimeout(self.timeout)
            self._cmd_sock = cmd_sock
            cmd_sock.sendall(init_pkt)

            pkt_type, ack = _read_ptpip_packet(cmd_sock)
            if pkt_type != _PTPIP_INIT_CMD_ACK or len(ack) < 20:
                self._close_unlocked()
                raise ConnectionError(f"Camera rejected PTP/IP handshake (type={pkt_type})")

            conn_num = struct.unpack("<I", ack[0:4])[0]
            raw_name = ack[20:]
            if len(raw_name) >= 2:
                self.friendly_name = raw_name.decode("utf-16-le", errors="ignore").split("\x00", 1)[0].strip()

            # Open paired Event channel (required by Sony / Canon / Nikon PTP/IP spec)
            evt_sock = socket.create_connection((self.ip, self.port), timeout=self.timeout)
            evt_sock.settimeout(self.timeout)
            self._evt_sock = evt_sock
            evt_pkt = struct.pack("<III", 12, _PTPIP_INIT_EVT_REQ, conn_num)
            evt_sock.sendall(evt_pkt)
            epkt_type, _ = _read_ptpip_packet(evt_sock)
            if epkt_type != _PTPIP_INIT_EVT_ACK:
                self._close_unlocked()
                raise ConnectionError(f"Camera rejected PTP/IP event channel (type={epkt_type})")
            # Switch event channel to non-blocking / short timeout for async event peeking
            evt_sock.settimeout(0.02)

            # Open PTP Session #1 & query DeviceInfo
            self._ptp_command_unlocked(_PTP_OP_OPEN_SESSION, [1])
            self._session_open = True
            try:
                _, dev_data = self._ptp_command_unlocked(_PTP_OP_GET_DEVICE_INFO, [])
                self._parse_device_info(dev_data)
            except Exception:
                pass

            if run_sdio_handshake:
                self._complete_sony_sdio_handshake_unlocked()

            return {
                "connected": True,
                "sdioReady": self.sdio_ready,
                "ip": self.ip,
                "port": self.port,
                "model": self.model or self.friendly_name or f"WiFi Camera ({self.ip})",
                "manufacturer": self.manufacturer or "Sony / PTP-IP",
                "friendlyName": self.friendly_name,
            }

    def _complete_sony_sdio_handshake_unlocked(self) -> bool:
        """
        Execute Sony's 3-phase SDIO PC Remote handshake (0x9201 phase 1, 2 -> 0x9202 -> 0x9201 phase 3).
        This transitions the `-PC-` indicator on Sony ZV-E10 / Alpha LCD from ORANGE to WHITE!
        """
        try:
            r1, _ = self._ptp_command_unlocked(_PTP_OP_SONY_SDIO_CONNECT, [1, 0, 0])
            if r1 != 0x2001:
                self.sdio_ready = False
                return False
            r2, _ = self._ptp_command_unlocked(_PTP_OP_SONY_SDIO_CONNECT, [2, 0, 0])
            if r2 != 0x2001:
                self.sdio_ready = False
                return False
            # Query Sony Extended Device Info (try protocol v300=0x12C, fallback v200=0xC8)
            r_ext, _ = self._ptp_command_unlocked(_PTP_OP_SONY_SDIO_GET_EXT_DEV_INFO, [0x0000012C])
            if r_ext != 0x2001:
                self._ptp_command_unlocked(_PTP_OP_SONY_SDIO_GET_EXT_DEV_INFO, [0x000000C8])
            r3, _ = self._ptp_command_unlocked(_PTP_OP_SONY_SDIO_CONNECT, [3, 0, 0])
            self.sdio_ready = r3 == 0x2001
            return self.sdio_ready
        except Exception:
            self.sdio_ready = False
            return False

    def _parse_device_info(self, data: bytes) -> None:
        if len(data) < 12:
            return
        off = 8
        _, off = _parse_ptp_string(data, off)
        off += 2
        for _ in range(4):
            if off + 4 > len(data):
                return
            cnt = struct.unpack("<I", data[off : off + 4])[0]
            off += 4 + cnt * 2
        self.manufacturer, off = _parse_ptp_string(data, off)
        self.model, _ = _parse_ptp_string(data, off)

    def _ptp_command_unlocked(
        self,
        opcode: int,
        params: list[int],
        read_timeout: float | None = None,
        data_out: bytes | None = None,
    ) -> tuple[int, bytes]:
        if self._cmd_sock is None:
            raise ConnectionError("PTP/IP not connected")
        if read_timeout is not None:
            self._cmd_sock.settimeout(read_timeout)
        tx = self._tx_id
        self._tx_id += 1
        data_phase = 2 if data_out is not None else 1
        body = struct.pack("<IHI", data_phase, opcode, tx) + b"".join(struct.pack("<I", p) for p in params)
        pkt = struct.pack("<II", 8 + len(body), _PTPIP_CMD_REQ) + body
        self._cmd_sock.sendall(pkt)

        if data_out is not None:
            # StartDataPacket: len(4), type=9(4), tx(4), total_len(8)
            start_pkt = struct.pack("<IIIQ", 20, _PTPIP_START_DATA, tx, len(data_out))
            # EndDataPacket: len(4), type=12(4), tx(4), data(...)
            end_pkt = struct.pack("<III", 12 + len(data_out), _PTPIP_END_DATA, tx) + data_out
            self._cmd_sock.sendall(start_pkt + end_pkt)

        data_buf = bytearray()
        while True:
            pkt_type, payload = _read_ptpip_packet(self._cmd_sock)
            if pkt_type == _PTPIP_START_DATA:
                continue
            if pkt_type in (_PTPIP_DATA, _PTPIP_END_DATA):
                if len(payload) > 4:
                    data_buf.extend(payload[4:])
                continue
            if pkt_type == _PTPIP_CMD_RESP:
                resp_code = struct.unpack("<H", payload[0:2])[0] if len(payload) >= 2 else 0x2000
                if read_timeout is not None:
                    self._cmd_sock.settimeout(self.timeout)
                return resp_code, bytes(data_buf)

    def _drain_event_channel_unlocked(self) -> list[int]:
        """Non-blocking peek of Sony/PTP-IP Event packets on the Event channel."""
        events: list[int] = []
        if self._evt_sock is None:
            return events
        for _ in range(8):
            try:
                pkt_type, payload = _read_ptpip_packet(self._evt_sock)
                if pkt_type == _PTPIP_EVENT and len(payload) >= 2:
                    ev_code = struct.unpack("<H", payload[0:2])[0]
                    events.append(ev_code)
            except socket.timeout:
                break
            except Exception:
                break
        return events

    def _parse_sony_object_in_memory_from_9209(self, data: bytes) -> int | None:
        """
        Scan Sony SDIO_GetAllExtDevicePropInfo (0x9209) binary blob for property 0xD215
        (ObjectInMemory, DataType=0x0004 uint16). Returns the uint16 value or None.
        Sony 0x9209 layout for a uint16 prop:
          prop_code(2)=0xD215, data_type(2)=0x0004, get_set(1), is_enable(1),
          factory_default(2), current_value(2) -> current_value is at offset +8!
        """
        needle = struct.pack("<HH", _PTP_PROP_SONY_OBJECT_IN_MEMORY, 0x0004)
        idx = data.find(needle)
        if idx >= 0 and idx + 10 <= len(data):
            return int(struct.unpack("<H", data[idx + 8 : idx + 10])[0])
        return None

    def poll_ram_object_ready(self) -> bool:
        """
        Check whether a newly captured photo is waiting in Sony camera RAM (0xFFFFC001)
        via Event Channel (0xC201/0x4002), Sony 0x9209 (SDIO_GetAllExtDevicePropInfo),
        and fallback 0x1015 (GetDevicePropValue 0xD215). Never drops the session on busy/timeout!
        """
        with self._lock:
            if not self.is_connected:
                return False
            events = self._drain_event_channel_unlocked()
            # Sony 0xC201 = ObjectAdded, 0x4002 = standard ObjectAdded
            if 0xC201 in events or 0x4002 in events:
                return True
            if self.sdio_ready:
                # 1. Preferred Sony ZV-E10 / Alpha method: SDIO_GetAllExtDevicePropInfo (0x9209)
                try:
                    resp, data = self._ptp_command_unlocked(
                        _PTP_OP_SONY_SDIO_GET_ALL_EXT_PROP_INFO, [0, 0], read_timeout=6.0
                    )
                    if resp == _PTP_RESP_OK and data:
                        val = self._parse_sony_object_in_memory_from_9209(data)
                        if val is not None:
                            return val >= 0x8000
                except socket.timeout:
                    return False
                except ConnectionError:
                    raise
                except Exception:
                    pass

                # 2. Fallback: standard GetDevicePropValue (0x1015) for 0xD215
                try:
                    resp, data = self._ptp_command_unlocked(
                        _PTP_OP_GET_DEVICE_PROP_VALUE, [_PTP_PROP_SONY_OBJECT_IN_MEMORY], read_timeout=6.0
                    )
                    if resp == _PTP_RESP_OK and len(data) >= 2:
                        val = struct.unpack("<H", data[0:2])[0]
                        if val >= 0x8000:
                            return True
                except socket.timeout:
                    return False
                except ConnectionError:
                    raise
                except Exception:
                    pass
            return False

    def download_ram_shot(self, dest_folder: Path) -> Path | None:
        """
        Download the pending shot from Sony camera RAM (handle 0xFFFFC001) atomically.
        Retries gracefully on DeviceBusy (0x2019) while ZV-E10 finishes writing to RAM,
        and uses a generous 60s WiFi read timeout for 24MP RAW (.ARW) transfers!
        """
        import time

        with self._lock:
            if not self.is_connected:
                return None

            # Wait up to ~2.0s if camera is still encoding the shot into RAM (DeviceBusy / not ready yet)
            info_data = b""
            resp_info = 0
            for _ in range(8):
                resp_info, info_data = self._ptp_command_unlocked(
                    _PTP_OP_GET_OBJECT_INFO, [_SONY_RAM_OBJECT_HANDLE], read_timeout=12.0
                )
                if resp_info == _PTP_RESP_OK:
                    break
                if resp_info in (_PTP_RESP_DEVICE_BUSY, 0x2009):
                    time.sleep(0.25)
                    continue
                return None
            if resp_info != _PTP_RESP_OK:
                return None

            fname = None
            if len(info_data) >= 53:
                fname, _ = _parse_ptp_string(info_data, 52)
            if not fname:
                fname = f"SONY_{uuid.uuid4().hex[:6]}.jpg"
            safe = _sanitize_rel_filename(fname)
            dest_folder.mkdir(parents=True, exist_ok=True)
            part_path = dest_folder / f".{safe}.part"
            final_path = dest_folder / safe
            if final_path.exists():
                stem, suf = final_path.stem, final_path.suffix
                idx = 1
                while (dest_folder / f"{stem}_{idx}{suf}").exists():
                    idx += 1
                final_path = dest_folder / f"{stem}_{idx}{suf}"

            # Stream full RAW/JPEG over WiFi (60s timeout for 24MP+ .ARW over 2.4GHz WiFi)
            resp_obj = 0
            obj_data = b""
            for _ in range(5):
                resp_obj, obj_data = self._ptp_command_unlocked(
                    _PTP_OP_GET_OBJECT, [_SONY_RAM_OBJECT_HANDLE], read_timeout=60.0
                )
                if resp_obj == _PTP_RESP_OK and obj_data:
                    break
                if resp_obj == _PTP_RESP_DEVICE_BUSY:
                    time.sleep(0.3)
                    continue
                return None
            if resp_obj != _PTP_RESP_OK or not obj_data:
                return None

            part_path.write_bytes(obj_data)
            os.replace(part_path, final_path)
            return final_path

    def trigger_sony_shutter(self) -> dict[str, Any]:
        """Trigger remote WiFi autofocus + shutter release on Sony ZV-E10 / Alpha via SDIO_ControlDevice."""
        import time

        with self._lock:
            if not self.is_connected:
                raise ConnectionError("Sony WiFi PTP/IP session is not connected")
            if not self.sdio_ready:
                self._complete_sony_sdio_handshake_unlocked()
            # Half-press AF (0xD2C1 = 2) -> Full-press Shutter (0xD2C2 = 2) -> Release both (= 1)
            self._ptp_command_unlocked(_PTP_OP_SONY_SDIO_CONTROL_DEVICE, [_PTP_PROP_SONY_AF_HALF_PRESS], data_out=struct.pack("<H", 2))
            time.sleep(0.22)
            r_shutter, _ = self._ptp_command_unlocked(_PTP_OP_SONY_SDIO_CONTROL_DEVICE, [_PTP_PROP_SONY_SHUTTER_FULL], data_out=struct.pack("<H", 2))
            time.sleep(0.12)
            self._ptp_command_unlocked(_PTP_OP_SONY_SDIO_CONTROL_DEVICE, [_PTP_PROP_SONY_SHUTTER_FULL], data_out=struct.pack("<H", 1))
            self._ptp_command_unlocked(_PTP_OP_SONY_SDIO_CONTROL_DEVICE, [_PTP_PROP_SONY_AF_HALF_PRESS], data_out=struct.pack("<H", 1))
            return {
                "ok": r_shutter == 0x2001,
                "engine": "Sony SDIO WiFi PTP/IP",
                "output": f"response=0x{r_shutter:04X}",
            }

    def list_object_handles(self) -> list[int]:
        """List all object handles across camera storages."""
        with self._lock:
            if not self.is_connected:
                return []
            resp, data = self._ptp_command_unlocked(_PTP_OP_GET_OBJECT_HANDLES, [0xFFFFFFFF, 0x00000000, 0x00000000])
            if resp != 0x2001 or len(data) < 4:
                return []
            cnt = struct.unpack("<I", data[0:4])[0]
            handles: list[int] = []
            for i in range(cnt):
                off = 4 + i * 4
                if off + 4 <= len(data):
                    handles.append(struct.unpack("<I", data[off : off + 4])[0])
            return handles

    def get_object_filename(self, handle: int) -> str | None:
        with self._lock:
            if not self.is_connected:
                return None
            resp, data = self._ptp_command_unlocked(_PTP_OP_GET_OBJECT_INFO, [handle])
            if resp != 0x2001 or len(data) < 53:
                return None
            fname, _ = _parse_ptp_string(data, 52)
            return fname or None

    def download_object(self, handle: int, dest_folder: Path, filename: str) -> Path | None:
        with self._lock:
            if not self.is_connected:
                return None
            safe = _sanitize_rel_filename(filename)
            part_path = dest_folder / f".{safe}.part"
            final_path = dest_folder / safe
            if final_path.exists():
                stem, suf = final_path.stem, final_path.suffix
                idx = 1
                while (dest_folder / f"{stem}_{idx}{suf}").exists():
                    idx += 1
                final_path = dest_folder / f"{stem}_{idx}{suf}"
            resp, data = self._ptp_command_unlocked(_PTP_OP_GET_OBJECT, [handle], read_timeout=25.0)
            if resp != 0x2001 or not data:
                return None
            dest_folder.mkdir(parents=True, exist_ok=True)
            part_path.write_bytes(data)
            os.replace(part_path, final_path)
            return final_path

    def _close_unlocked(self) -> None:
        if self._session_open and self._cmd_sock is not None:
            try:
                self._ptp_command_unlocked(_PTP_OP_CLOSE_SESSION, [])
            except Exception:
                pass
        self._session_open = False
        self.sdio_ready = False
        for s in (self._cmd_sock, self._evt_sock):
            if s is not None:
                try:
                    s.close()
                except Exception:
                    pass
        self._cmd_sock = None
        self._evt_sock = None

    def close(self) -> None:
        with self._lock:
            self._close_unlocked()


def probe_ptpip_camera(ip: str, port: int = 15740) -> dict[str, Any]:
    """Perform a live PTP/IP handshake to verify and identify a WiFi camera."""
    client = SonyPTPIPClient(ip, port=port, timeout=3.5)
    try:
        return client.connect()
    finally:
        client.close()


def snapshot_ptpip_handles(ip: str, port: int = 15740) -> set[int]:
    client = SonyPTPIPClient(ip, port=port, timeout=3.5)
    try:
        client.connect()
        return set(client.list_object_handles())
    except Exception:
        return set()
    finally:
        client.close()


def pull_new_ptpip_shots(
    ip: str,
    port: int,
    dest_folder: Path,
    seen_handles: set[int],
) -> list[Path]:
    """Connect via PTP/IP and download any newly captured photos atomically into dest_folder."""
    downloaded: list[Path] = []
    client = SonyPTPIPClient(ip, port=port, timeout=4.0)
    try:
        client.connect()
        handles = client.list_object_handles()
        for h in handles:
            if h in seen_handles:
                continue
            fname = client.get_object_filename(h)
            seen_handles.add(h)
            if not fname:
                continue
            ext = Path(fname).suffix.lower()
            if ext not in {
                ".arw", ".cr2", ".cr3", ".nef", ".dng", ".raf", ".orf", ".rw2", ".pef",
                ".jpg", ".jpeg", ".png", ".tif", ".tiff",
            }:
                continue
            saved = client.download_object(h, dest_folder, fname)
            if saved is not None:
                downloaded.append(saved)
    except Exception:
        pass
    finally:
        client.close()
    return downloaded


def _ssdp_discover(timeout_sec: float = 1.2) -> list[dict[str, Any]]:
    """Send SSDP M-SEARCH to discover Sony / Canon WiFi cameras on LAN or WiFi Direct."""
    found: list[dict[str, Any]] = []
    seen_ips: set[str] = set()
    targets = [
        "urn:schemas-sony-com:service:ScalarWebAPI:1",
        "urn:schemas-canon-com:service:ICPO-WFTEOSSystemService:1",
        "ssdp:all",
    ]
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.settimeout(0.35)
        for st in targets:
            msg = (
                "M-SEARCH * HTTP/1.1\r\n"
                "HOST: 239.255.255.250:1900\r\n"
                'MAN: "ssdp:discover"\r\n'
                "MX: 1\r\n"
                f"ST: {st}\r\n\r\n"
            ).encode("utf-8")
            try:
                sock.sendto(msg, ("239.255.255.250", 1900))
            except OSError:
                pass

        deadline = asyncio.get_event_loop().time() if False else (os.times().elapsed + timeout_sec)
        import time

        end_t = time.monotonic() + timeout_sec
        while time.monotonic() < end_t:
            try:
                raw, addr = sock.recvfrom(4096)
            except socket.timeout:
                continue
            except OSError:
                break
            ip = str(addr[0])
            text = raw.decode("utf-8", errors="ignore")
            low = text.lower()
            is_sony = "sony" in low or "scalarwebapi" in low or "zv-e10" in low or "ilce" in low
            is_canon = "canon" in low or "ccapi" in low or "icpo-wfteos" in low
            is_nikon = "nikon" in low
            if not (is_sony or is_canon or is_nikon):
                continue
            if ip in seen_ips:
                continue
            seen_ips.add(ip)
            brand = "Sony" if is_sony else "Canon" if is_canon else "Nikon"
            proto = "wifi_ccapi" if is_canon else "wifi_ptpip"
            port = 8080 if is_canon else 15740
            found.append(
                {
                    "ip": ip,
                    "port": port,
                    "brand": brand,
                    "name": f"{brand} WiFi Camera ({ip})",
                    "protocol": proto,
                    "source": "ssdp",
                }
            )
        sock.close()
    except Exception:
        pass
    return found


def _tcp_probe(ip: str, port: int, timeout: float = 0.45) -> bool:
    try:
        with socket.create_connection((ip, port), timeout=timeout):
            return True
    except OSError:
        return False


def discover_wifi_cameras() -> list[dict[str, Any]]:
    """
    Capture One-style 1-click WiFi Camera Discovery:
    1. SSDP UPnP multicast discovery (Sony / Canon / Nikon)
    2. Fast parallel TCP probe of Sony WiFi Direct gateway (192.168.122.1) and local subnet
       gateways on port 15740 (PTP/IP) and 8080 (Canon CCAPI).
    """
    results: list[dict[str, Any]] = _ssdp_discover(timeout_sec=1.0)
    seen = {(r["ip"], r["port"]) for r in results}

    # Candidate IPs: Sony WiFi Direct default (192.168.122.1), Canon AP default (192.168.1.2),
    # plus .1 gateway of each local LAN IP
    candidates: list[str] = ["192.168.122.1", "192.168.1.2"]
    for lip in get_local_lan_ips():
        parts = lip.split(".")
        if len(parts) == 4:
            gw = f"{parts[0]}.{parts[1]}.{parts[2]}.1"
            if gw not in candidates and gw != lip:
                candidates.append(gw)

    def _check_host(ip: str) -> list[dict[str, Any]]:
        hits: list[dict[str, Any]] = []
        if (ip, 15740) not in seen and _tcp_probe(ip, 15740, timeout=0.4):
            name = f"Sony / PTP-IP Camera ({ip})" if ip == "192.168.122.1" else f"WiFi PTP/IP Camera ({ip})"
            brand = "Sony" if ip == "192.168.122.1" else "Camera"
            hits.append(
                {
                    "ip": ip,
                    "port": 15740,
                    "brand": brand,
                    "name": name,
                    "protocol": "wifi_ptpip",
                    "source": "tcp_probe",
                }
            )
        if (ip, 8080) not in seen and _tcp_probe(ip, 8080, timeout=0.4):
            try:
                info = probe_canon_ccapi(ip, 8080)
                hits.append(
                    {
                        "ip": ip,
                        "port": 8080,
                        "brand": "Canon",
                        "name": info.get("model") or f"Canon CCAPI ({ip})",
                        "protocol": "wifi_ccapi",
                        "source": "ccapi_probe",
                    }
                )
            except Exception:
                pass
        return hits

    with ThreadPoolExecutor(max_workers=min(6, max(1, len(candidates)))) as pool:
        for batch in pool.map(_check_host, candidates):
            for h in batch:
                key = (h["ip"], h["port"])
                if key not in seen:
                    seen.add(key)
                    results.append(h)

    return results
