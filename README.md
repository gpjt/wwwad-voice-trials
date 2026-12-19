# Voice trials

Throwaway pages for three questions that have to be answered before
World-wide WAD's voice chat is designed (`VOICE.md` in
`gpjt/world-wide-wad`, "What to try first"). Nothing here is part of a
site, and none of it is meant to last.

| Page | The question | How |
|---|---|---|
| `echo.html` | Does a browser's echo cancelling cover sound that a page plays itself? | Measured: about two and a half minutes, loudspeakers on, room quiet |
| `echo.html`, second button | With the microphone left open, does the start of each new burst of sound get through, or only the first? | Measured: about three minutes, the same conditions |
| `phone.html` | What does a phone do to the sound a page is playing when the page opens the microphone? | By ear, with and without a headset |
| `line.html` | How badly does sound stall when it is sent over a WebSocket on a poor connection? | Counted and heard, on the connection in question |

Each page has "Copy the results", which copies everything it found as
plain text. The results hold the browser's name, the microphone's name
and numbers; no sound is recorded, and the server keeps nothing.

`trial_server.py` serves the pages and passes sound between the
browsers that have `line.html` open, unopened, as core's server would
for voice. It needs Python and the `websockets` library, which core's
server has, so the Python of any site's server will run it.

## The made-up word

Every address begins with a word of eight letters that the server makes
up when it starts and prints. Whoever has the word can open the pages
and hear whatever is being sent through `line.html`; nobody else can.
Stop the server and the word is gone. Do not leave it running.

## On this computer

A browser gives a page the microphone on `localhost` as it does on
`https`, so the computer the server runs on needs nothing more:

```
<a site>/node_modules/wwwad-core/server/.venv/bin/python trial_server.py
```

It prints the address to open. Stop it with Ctrl-C.

## For a phone

A phone needs `https`, so the server has to sit behind something that
provides it. Three ways; the last has not been tried.

**On a name of its own, behind nginx** (`deploy/nginx.conf`). The
simplest to take away again, and nothing of any site's goes near it.
On a machine set up as wwwad-core's guide says, with a name that
reaches it over `https`:

```
sudo git clone https://github.com/gpjt/wwwad-voice-trials.git /opt/wwwad-voice-trials
sudo cp /opt/wwwad-voice-trials/deploy/nginx.conf /etc/nginx/wwwad/voice-trial.conf
sudo nginx -t && sudo systemctl reload nginx
```

(Change `server_name` in the copy first if the name is not the one in
the file.) Then start the server, with the Python of any site there,
and leave it in the foreground:

```
sudo -u wwwad /opt/<a site>/node_modules/wwwad-core/server/.venv/bin/python /opt/wwwad-voice-trials/trial_server.py
```

It prints the word. The pages are at `https://<the name>/<the word>/`.
Afterwards: Ctrl-C, then

```
sudo rm /etc/nginx/wwwad/voice-trial.conf
sudo nginx -t && sudo systemctl reload nginx
sudo rm -r /opt/wwwad-voice-trials
```

**Under a path of an existing site.** Start the server as above, and
pass one path of the site on to it, by a line in that site's
`server { ... }` in nginx's configuration:

```
    location /voice-trial/ { proxy_pass http://127.0.0.1:8790/; }
```

(The slash at the end of the address matters: it takes `/voice-trial`
off the front before the server sees the path.) Reload nginx. The pages
are then at `https://<the site>/voice-trial/<the word>/`. This puts the
trial on the site's own address, so the browser sends the site's
sign-in cookie with each request. The trial server does not read it,
log it or pass it on.

**On PythonAnywhere**, as a site of its own, in place of whatever the
account's address serves now (an account's free address holds one
site). This is also the only way to try sound over PythonAnywhere's
own front end, which is why WebSockets were chosen at all:

```
pa website create --domain $USER.pythonanywhere.com --command "/home/$USER/.virtualenvs/wwwad/bin/python /home/$USER/wwwad-voice-trials/trial_server.py --socket \${DOMAIN_SOCKET}"
```

The word is in the first line of
`/var/log/$USER.pythonanywhere.com.server.log`, which can take a minute
to appear.

## The files

- `trial_server.py` the server. `--port` (8790), `--host`, `--socket`
  for a host that hands it a Unix socket, `--word-file` to have the
  word written to a file as well.
- `index.html`, `echo.html`, `phone.html`, `line.html` the pages, and
  `common.js`, which they share: the made-up sounds, the microphone, a
  level meter and the report.
- `deploy/nginx.conf` for a name of its own behind nginx.

## What was checked

19 December 2026, in headless Chromium with a made-up microphone, on
one machine: each page runs through without an error; sound sent from
one page arrives at another and decodes to the tune that was sent, at
about 25 kbit/s on the wire; the server refuses every path that does
not begin with its word, and every file but the six it lists.

Not checked, being what the trials are for: a real microphone, a real
loudspeaker, a phone, Safari, Firefox, and any network.
