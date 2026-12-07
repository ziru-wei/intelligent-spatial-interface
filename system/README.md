# System

The prototype: an AI agent's answer in mixed reality becomes a spatial interface. On this branch (`genspatialui-post-pilot`, made from
`platform`) it is the base of a new generation method: recorded rooms and videos in the browser (the web editor), a minimal agent
bridge, and the Vision Pro app (`visionos/`, not updated here). The project's guide is `../AGENTS.md`.

## Run

```sh
cd editor
npm ci
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
npm start                          # http://127.0.0.1:8766: opens the main page; its Demo is the editor
```

`npm start` serves the project's site from the repository: the main page (`/`: Demo, Gallery), the editor (`/system/editor/`,
framed by the main page) and the Gallery's media (`/media/gallery/`; a study scene's examples in `local/`, never committed). Keys for the decision model, Gemini and speech to text, and
the study folder, go in `editor/agent-config.local.json` (copy `agent-config.example.json`; never committed). The agent bridge
(`editor/scripts/agent-bridge.mjs`) answers one recording's questions.

Outlines and tracks of an answer's targets use SAM 2.1 (`editor/scripts/sam_worker.py`) in an environment of their own, with Python
3.10 or newer (the model, about 900 MB, downloads on first use; without the environment, targets are drawn as boxes). The same
environment estimates a study video's depth (`editor/scripts/depth.py`: Depth Anything V2 metric, indoor and outdoor, about 1.3 GB each):

```sh
cd editor
uv venv .venv-sam --python 3.12 && uv pip install --python .venv-sam/bin/python torch torchvision transformers accelerate opencv-python-headless pillow
```

## Layout

```
editor/
  index.html, src/          the editor: the recorded camera (the user's view), the digital twin, the agent log
  scripts/                  the server (server.py), the conversation store, the twin, RGB recordings, the Gallery, scene setup
  spaces/<scene>/           a scene: its scan and layout (scan/semantic.json), its twin entities (twin/), its recordings
                            (scenarios/<take>/: frames, depth, poses, conversations in agent/)
  spaces/study/             the formative study's RGB-only clips and requests (local only, synced from the study folder)
  demos/                    npm run gallery: asks the Gallery's examples again
  tests/
visionos/                   the Vision Pro app (see its README)
```

A **scene** is one place; its **scan** captures the room, its **layout** is labelled boxes, rooms, walls and openings over the scan, and
its **recordings** are Record3D takes of moments there, aligned to the scan. Scenes are built from raw exports (kept out of git, in
`editor/private/`) by commands: `scripts/spaces.py` (create, add-scan, add-recording, align), `scripts/zones.py`, `scripts/structure.py`
(in `.venv-mesh`, `requirements-mesh.txt`). An **RGB-only recording** (`kind: 'rgb-video'`) is a plain video with no spatial
registration, made from a video file by `scripts/recording_video.py`; the
study's clips are made by `npm run sync-study` (also run by the server).

## Test

```sh
cd editor
npm test
```
