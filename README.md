# JARVIS for Claude Code

A Claude Code mod that turns a session into a voice-driven JARVIS assistant: talk to it, hear it answer, say "Hey Jarvis" hands-free, let it look through your camera or at your screen, and fly through your notes in a 3D orb.

Built and tested on **Linux** (GNOME on Wayland, PipeWire) in the Claude desktop app.

## What it does

- **HUD**: a JARVIS side pane (also `/jarvis`), with an animated arc reactor that changes colour and speed for idle, listening, transcribing, thinking, speaking and error. It has Talk (`t`), Hush, "Hey Jarvis" (`h`), "Speak every reply" (`s`) and Second Brain (`b`) buttons. The COMMS panel shows your last words and JARVIS's, and SYSTEMS shows live tool calls and subagents.
- **Ears**: Talk or `/listen` records your mic (16 kHz mono, at most 120 s) and transcribes it with ElevenLabs `scribe_v2`. The transcript is sent as a voice prompt, or put in the prompt box when autoSend is off.
- **Mouth**: voice turns are answered out loud with ElevenLabs streaming text-to-speech (`eleven_flash_v2_5`), so audio starts at once. JARVIS reads the reply's opening paragraph word for word, and nothing rewrites the reply. Talk, Hush or a new prompt cuts it off.
- **Persona**: calm, precise, dry British wit, and an occasional "sir". Every reply opens with one or two plain spoken sentences. Normal engineering behaviour is unchanged.
- **Wake word**: "Hey Jarvis" works hands-free and runs locally for free with openWakeWord (`/handsfree`).
- **Eyes**: the `look` tool takes a camera still (GStreamer on V4L2) or a screenshot (the desktop's screenshot portal) for JARVIS to read.
- **Narration**: in voice turns JARVIS says, for example, "Dispatching three agents in parallel, sir." and "Engaging deep research."
- **Guard**: risky Bash commands become a permission prompt and are announced out loud. These are `rm -rf` on broad paths, `git push --force`, `git reset --hard`, `git clean -f`, `git branch -D`, `DROP`/`TRUNCATE`, `curl | sh`, `chmod -R 777`, `mkfs`/`dd` onto a disk, and `sudo`.
- **Second Brain**: a read-only 3D orb of a folder of Markdown notes (an Obsidian vault or any folder). Open it from the HUD, `/brain [topic]`, or the `brain` tool. The local server only listens on 127.0.0.1 and serves only indexed notes.
- **Chimes** play for boot, listen, error, and done (long turns that weren't spoken).

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install jarvis --marketplace zmrasim/jarvis-mod
```

Answer `y` to add the marketplace, then pick a scope. From a shell:

```
claude plugin install jarvis --marketplace zmrasim/jarvis-mod
```

In the desktop app, where `/plugin` doesn't run, click **+** next to the prompt box, then **Plugins**, **Add marketplace** with `zmrasim/jarvis-mod`, then **Add plugin**.

## Setup

1. **ElevenLabs key and voice**: put `ELEVENLABS_API_KEY` and `ELEVENLABS_VOICE_ID` in one of these:
   - `.env.local` in the session's folder
   - `~/.jarvis/.env.local`
   - the file named in the **envFile** setting
   - the GNOME keyring:
     ```
     secret-tool store --label='ElevenLabs API key' service elevenlabs account api_key
     ```
   The key is only ever passed to curl on stdin, never on a command line.
2. **Audio**: PipeWire's `pw-record` and `pw-play` (package `pipewire-bin`). ffmpeg and aplay are fallbacks.
3. **Wake word** (optional):
   ```
   uv venv ~/.jarvis/venv --python 3.12 && uv pip install --python ~/.jarvis/venv/bin/python openwakeword
   ```
4. **Camera and screen**: GStreamer (`gstreamer1.0-tools`, `gstreamer1.0-plugins-good`) and the system Python with GObject introspection (`python3-gi`).
5. **Second Brain**: set **vaultPath** to your notes folder. Google Chrome opens it as an app window, and `xdg-open` is the fallback.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `voiceId` | (from env) | ElevenLabs voice to speak with |
| `envFile` | (none) | Extra dotenv file with the ElevenLabs key |
| `mic` | `default` | PipeWire/PulseAudio source |
| `autoSend` | on | Send transcripts as prompts |
| `wakeThreshold` | 0.5 | openWakeWord score that counts as "Hey Jarvis" |
| `vaultPath` | (none) | Notes folder for the Second Brain |

Diagnostics go to `~/.jarvis/jarvis.log`. It records turns, wake scores and speech exits, and never the key.

## Development

```
claude plugin validate .
claude plugin test .
```
