"""JARVIS eyes (Linux): one camera still or one screenshot, as a JPEG.

    python3 look.py camera <out.jpg> [device]
    python3 look.py screen <out.jpg>

Prints `OK <path> brightness=<0-255>` and exits 0, or writes <out>.err with
the reason, prints `ERR <reason>` and exits 1.

Linux has no per-app camera permission, so this needs no helper app:
GStreamer reads the V4L2 camera directly, skipping about a second of frames
while exposure settles. On Wayland the screen comes from the desktop's
screenshot portal (org.freedesktop.portal.Screenshot), non-interactively.
"""

import os
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.parse import unquote, urlparse

import gi

gi.require_version("Gio", "2.0")
gi.require_version("GdkPixbuf", "2.0")
from gi.repository import GdkPixbuf, Gio, GLib  # noqa: E402

SETTLE_FRAMES = 36  # ~1.2 s at 30 fps
CAMERA_WIDTH = 1280
SCREEN_WIDTH = 1920


class Fail(Exception):
    pass


def save_jpeg(src: str, out: str, max_width: int) -> int:
    """Scales `src` to at most `max_width` wide, writes a JPEG, returns mean brightness."""
    pix = GdkPixbuf.Pixbuf.new_from_file(src)
    if pix.get_width() > max_width:
        h = round(pix.get_height() * max_width / pix.get_width())
        pix = pix.scale_simple(max_width, h, GdkPixbuf.InterpType.BILINEAR)
    pix.savev(out, "jpeg", ["quality"], ["85"])
    return brightness(pix)


def brightness(pix) -> int:
    data = pix.get_pixels()
    n, stride, w, h = pix.get_n_channels(), pix.get_rowstride(), pix.get_width(), pix.get_height()
    total = count = 0
    for y in range(0, h, max(1, h // 40)):
        row = y * stride
        for x in range(0, w, max(1, w // 40)):
            i = row + x * n
            total += (data[i] + data[i + 1] + data[i + 2]) // 3
            count += 1
    return total // max(1, count)


def camera(out: str, device: str) -> int:
    if not os.path.exists(device):
        raise Fail(f"No camera at {device}.")
    tmp = tempfile.mkdtemp(prefix="jarvis-eyes-")
    raw = os.path.join(tmp, "frame.jpg")
    src = ["v4l2src", f"device={device}", f"num-buffers={SETTLE_FRAMES}"]
    tail = ["!", "videoconvert", "!", "jpegenc", "quality=90", "!", "multifilesink", f"location={raw}"]
    attempts = [
        # MJPEG 1080p30 (most USB webcams), then whatever the camera offers.
        src + ["!", "image/jpeg,width=1920,height=1080,framerate=30/1", "!", "jpegdec"] + tail,
        src + ["!", "decodebin"] + tail,
    ]
    last = ""
    try:
        for pipeline in attempts:
            r = subprocess.run(["gst-launch-1.0", "-q", *pipeline], capture_output=True, text=True, timeout=20)
            if r.returncode == 0 and os.path.exists(raw) and os.path.getsize(raw) > 0:
                return save_jpeg(raw, out, CAMERA_WIDTH)
            last = (r.stderr or r.stdout).strip().splitlines()[-1:] or ["no frame"]
            last = last[0]
        if "busy" in last.lower():
            raise Fail(f"The camera {device} is busy in another app.")
        if "no such file" in last.lower() or "cannot identify" in last.lower():
            raise Fail(f"No camera at {device}.")
        raise Fail(f"Camera capture failed: {last}")
    except FileNotFoundError:
        raise Fail("GStreamer is missing: sudo apt install gstreamer1.0-tools gstreamer1.0-plugins-good")
    except subprocess.TimeoutExpired:
        raise Fail(f"The camera {device} did not answer within 20 s.")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def screen(out: str) -> int:
    bus = Gio.bus_get_sync(Gio.BusType.SESSION)
    token = f"jarvis{os.getpid()}{int(time.time())}"
    sender = bus.get_unique_name()[1:].replace(".", "_")
    handle = f"/org/freedesktop/portal/desktop/request/{sender}/{token}"
    loop = GLib.MainLoop()
    result = {}

    def on_response(_conn, _sender, _path, _iface, _signal, params):
        code, res = params.unpack()
        result["code"], result["uri"] = code, res.get("uri")
        loop.quit()

    bus.signal_subscribe(
        "org.freedesktop.portal.Desktop", "org.freedesktop.portal.Request", "Response", handle, None, 0, on_response
    )
    try:
        bus.call_sync(
            "org.freedesktop.portal.Desktop",
            "/org/freedesktop/portal/desktop",
            "org.freedesktop.portal.Screenshot",
            "Screenshot",
            GLib.Variant("(sa{sv})", ("", {"handle_token": GLib.Variant("s", token), "interactive": GLib.Variant("b", False)})),
            None,
            0,
            -1,
            None,
        )
    except GLib.Error as e:
        raise Fail(f"The screenshot portal is unavailable: {e.message}")
    GLib.timeout_add_seconds(20, lambda: (result.setdefault("code", "timeout"), loop.quit()))
    loop.run()
    if result.get("code") != 0 or not result.get("uri"):
        raise Fail("The screenshot was refused or timed out." if result.get("code") != "timeout" else "The screenshot portal did not answer.")
    png = unquote(urlparse(result["uri"]).path)
    try:
        return save_jpeg(png, out, SCREEN_WIDTH)
    finally:
        # The portal saves into ~/Pictures; JARVIS keeps only its own JPEG.
        try:
            os.remove(png)
        except OSError:
            pass


def main() -> int:
    if len(sys.argv) < 3 or sys.argv[1] not in ("camera", "screen"):
        print("usage: look.py camera|screen <out.jpg> [device]")
        return 2
    target, out = sys.argv[1], sys.argv[2]
    os.makedirs(os.path.dirname(os.path.abspath(out)), exist_ok=True)
    try:
        os.remove(out + ".err")
    except OSError:
        pass
    try:
        level = camera(out, sys.argv[3] if len(sys.argv) > 3 else "/dev/video0") if target == "camera" else screen(out)
    except Exception as e:  # noqa: BLE001 - every failure becomes a readable line
        msg = str(e) if isinstance(e, Fail) else f"{type(e).__name__}: {e}"
        with open(out + ".err", "w") as f:
            f.write(msg + "\n")
        print(f"ERR {msg}")
        return 1
    print(f"OK {out} brightness={level}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
