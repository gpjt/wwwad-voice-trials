"""A throwaway server for the voice trials (world-wide-wad's VOICE.md, "What to try first").

It does two things and is not part of any site:

  - serves the trial pages in this folder, and
  - passes sound from one browser to the others, unopened, which is what
    core's server would do for voice. It never decodes or keeps anything.

Its only dependency is the `websockets` library, which core's server has too,
so it runs with the Python of any site's server:

    <a site>/node_modules/wwwad-core/server/.venv/bin/python trial_server.py

Everything is under a path that starts with a word made up afresh each time
the server starts, and printed then. Whoever has the word can use the pages
and hear what is being sent, and nobody else can, so the trial can sit on a
public address for an afternoon.

Messages on the WebSocket:

  binary, from a page      sound, or anything: passed to every other page as it
                           is, and back to the sender too if it has asked for that
  {"echo": true|false}     send my own sound back to me as well (one device on its own)
  {"timing": seconds}      send me a 120-byte packet every 40 ms for that long: a
                           trial of the connection that needs no microphone and no codec
  binary, to a page        the sound, or the timing packets (which begin with b"T")
  {"up": {...}}            every five seconds, to anyone sending: how evenly their
                           packets have been arriving here
  {"here": n}              how many pages are connected, whenever that changes
"""

import argparse
import asyncio
import http
import json
import os
import secrets
import struct
import time

from websockets.asyncio.server import broadcast, serve, unix_serve
from websockets.datastructures import Headers
from websockets.http11 import Response

HERE = os.path.dirname(os.path.abspath(__file__))

# The only files that are ever sent, and what each is.
FILES = {
    "": ("index.html", "text/html; charset=utf-8"),
    "index.html": ("index.html", "text/html; charset=utf-8"),
    "echo.html": ("echo.html", "text/html; charset=utf-8"),
    "phone.html": ("phone.html", "text/html; charset=utf-8"),
    "line.html": ("line.html", "text/html; charset=utf-8"),
    "common.js": ("common.js", "text/javascript; charset=utf-8"),
}

MAX_PAGES = 8            # connections at once: this is a trial for one or two people
MAX_MESSAGE_BYTES = 4096  # core's limit for a message
TIMING_BYTES = 120       # a packet of the size and at the pace measured in VOICE.md: 24 kbit/s as two 20 ms frames
TIMING_EVERY = 0.040
MAX_TIMING_SECONDS = 120


class Page:
    """What is remembered about one connected page."""

    def __init__(self):
        self.echo = False
        self.timing = None      # the task sending it timing packets, if any
        self.last_arrival = None
        self.gaps = []          # seconds between one binary message from it and the next, since the last report


class Trial:
    def __init__(self, word):
        self.word = word
        self.pages = {}         # connection -> Page

    # --- plain HTTP ----------------------------------------------------------------

    async def process_request(self, connection, request):
        path = request.path.partition("?")[0]
        prefix = "/" + self.word + "/"
        if not path.startswith(prefix):
            return connection.respond(http.HTTPStatus.NOT_FOUND, "Not found\n")
        name = path[len(prefix):]
        if name == "ws":
            if len(self.pages) >= MAX_PAGES:
                return connection.respond(http.HTTPStatus.SERVICE_UNAVAILABLE, "Too many connections\n")
            return None  # go ahead with the WebSocket
        if name not in FILES:
            return connection.respond(http.HTTPStatus.NOT_FOUND, "Not found\n")
        file_name, content_type = FILES[name]
        with open(os.path.join(HERE, file_name), "rb") as file:
            body = file.read()
        headers = Headers({
            "Content-Type": content_type,
            "Content-Length": str(len(body)),
            "Cache-Control": "no-store",   # the pages change between trials: never an old copy
            "X-Content-Type-Options": "nosniff",
            "Connection": "close",
        })
        return Response(200, "OK", headers, body)

    # --- the WebSocket -------------------------------------------------------------

    async def handle(self, connection):
        page = self.pages[connection] = Page()
        self.tell_count()
        try:
            async for message in connection:
                if isinstance(message, bytes):
                    self.on_sound(connection, page, message)
                else:
                    self.on_request(connection, page, message)
        finally:
            if page.timing is not None:
                page.timing.cancel()
            del self.pages[connection]
            self.tell_count()

    def on_sound(self, connection, page, message):
        now = time.monotonic()
        if page.last_arrival is not None:
            page.gaps.append(now - page.last_arrival)
        page.last_arrival = now
        # broadcast() never waits for a slow listener, as core's server does not for moves.
        to = [other for other, state in self.pages.items() if other is not connection or state.echo]
        broadcast(to, message)

    def on_request(self, connection, page, message):
        try:
            asked = json.loads(message)
        except ValueError:
            return
        if not isinstance(asked, dict):
            return
        if "echo" in asked:
            page.echo = asked["echo"] is True
        seconds = asked.get("timing")
        if isinstance(seconds, (int, float)) and 0 < seconds <= MAX_TIMING_SECONDS:
            if page.timing is not None:
                page.timing.cancel()
            page.timing = asyncio.create_task(self.send_timing(connection, seconds))

    async def send_timing(self, connection, seconds):
        """A packet every 40 ms, each with its number and when it was sent, in milliseconds."""
        started = time.monotonic()
        padding = bytes(TIMING_BYTES - 9)
        number = 0
        while True:
            now = time.monotonic()
            if now - started >= seconds:
                return
            packet = b"T" + struct.pack(">II", number, int((now - started) * 1000)) + padding
            broadcast([connection], packet)   # not awaited: a packet that cannot go at once waits in the connection's queue, as sound would
            number += 1
            await asyncio.sleep(max(0.0, started + number * TIMING_EVERY - time.monotonic()))

    def tell_count(self):
        broadcast(list(self.pages), json.dumps({"here": len(self.pages)}))

    async def report_arrivals(self):
        """Every five seconds, tell each page that has been sending how evenly its packets came."""
        while True:
            await asyncio.sleep(5)
            for connection, page in list(self.pages.items()):
                gaps, page.gaps = sorted(page.gaps), []
                if not gaps:
                    page.last_arrival = None   # it stopped sending: the pause is not a gap
                    continue
                def at(share):
                    return round(gaps[min(len(gaps) - 1, int(share * len(gaps)))] * 1000, 1)
                broadcast([connection], json.dumps({"up": {
                    "packets": len(gaps) + 1, "median_ms": at(0.5), "p95_ms": at(0.95), "p99_ms": at(0.99),
                    "max_ms": round(gaps[-1] * 1000, 1),
                    "over_100ms": sum(gap > 0.1 for gap in gaps),
                    "over_200ms": sum(gap > 0.2 for gap in gaps),
                    "over_500ms": sum(gap > 0.5 for gap in gaps),
                }}))


async def main():
    parser = argparse.ArgumentParser(description="A throwaway server for the voice trials.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8790)
    parser.add_argument("--socket", metavar="PATH", help="listen on this Unix socket in place of a host and port (PythonAnywhere)")
    parser.add_argument("--word-file", metavar="PATH",
                        help="write the made-up word to this file as well as printing it (for a host that shows no output)")
    args = parser.parse_args()

    # Eight letters, made up afresh each time: 26^8 is about 200 thousand million.
    word = "".join(secrets.choice("abcdefghijklmnopqrstuvwxyz") for _ in range(8))
    trial = Trial(word)
    # No compression: sound is compressed already, and compressing it again cost two and a half times the CPU (VOICE.md).
    options = dict(process_request=trial.process_request, max_size=MAX_MESSAGE_BYTES, compression=None)
    if args.socket:
        listener = unix_serve(trial.handle, args.socket, **options)
        where = "the socket " + args.socket
    else:
        listener = serve(trial.handle, args.host, args.port, **options)
        where = "http://%s:%d" % ("localhost" if args.host == "127.0.0.1" else args.host, args.port)
    if args.word_file:
        with open(args.word_file, "w") as file:
            file.write(word + "\n")
    async with listener:
        print("The trial pages are at /%s/ on %s" % (word, where), flush=True)
        if not args.socket:
            print("Here:   %s/%s/" % (where, word), flush=True)
        print("Behind a web server, put its address and the path it passes on in front of /%s/" % word, flush=True)
        await trial.report_arrivals()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        pass
