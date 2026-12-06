# GenSpatialUI (post-pilot): Guide for Agents

This folder holds one research project for UIST '27: an AI agent's answer in mixed reality becomes a spatial interface. This branch,
**`genspatialui-post-pilot`**, is the new direction after the pilot: a new way of generating that interface, and new primitives,
grounded in the formative study's material (§4). It is made from **`platform`**, the clean working environment: the infrastructure of
the earlier system (ModOS) and nothing of how ModOS made interfaces, taking Record3D recordings and plain RGB videos (§3). What
belongs to the platform is changed on `platform` and merged here (§6). Read this file first.

```
modos/               one git repo (origin github.com/ziru-wei/intelligent-spatial-interface, public),
                     branch genspatialui-post-pilot (made from platform)
  AGENTS.md          this guide
  README.md          the short version for people
  index.html         the project's main page: Demo (the editor), Gallery (recordings of answers, empty for now), About
  system/            the prototype
    editor/          the web editor, its server and the agent bridge (everything below is under here)
    visionos/        the Vision Pro app (still ModOS's: not updated on this branch)
  media/gallery/     the Gallery's examples and their stills (scripts/gallery.py writes them)
  context/
    docs/modos-system-design.md   ModOS's spec: history and reference only, not this branch's design
    about/                        About's text (the paper draft's Abstract; scripts/about.py writes it)
```

## 1. What this branch keeps and what it removed

Kept:
- **3D infrastructure.** Scenes (scan, layout boxes, rooms, walls, openings), Record3D recordings aligned to the scan, the digital twin
  and its entities (`spaces/<space>/twin/entities.json`), selection, hands (MediaPipe, cached per recording), location.
- **Editor infrastructure.** The User's view (recorded camera, player, timeline, ask box, Answer while typing, hold Space to speak),
  the Digital Twin, the side panel (Space, Agent, Input), conversations, a question's replay history, the agent log.
- **Model APIs.** Gemini (`scripts/gemini-answer.mjs`, `gemini-stream.mjs`), the decision model Jev (`scripts/jev.mjs`), Doubao speech
  to text (`scripts/asr-relay.mjs`, `doubao-asr.mjs`).
- **Interaction data, input only.** Every recorded question keeps its input (words, typing revisions, voice, time in the recording),
  as status `asked`: never answered by the bridge unless replayed.
- **Two forms of input**: Record3D recordings and RGB-only videos (§3), from `platform`.
- **The formative study's material**, synced from the study folder (§4): this branch's own.
- **The Gallery and the recording script** as concepts (`scripts/gallery.py`, `demos/gallery.mjs`), with no examples yet.

Removed (they stay on `modos-live-input`): MODs and their registry, the ModOS pipeline (`modos/`), the pipeline page, every spatial UI
component (cues, controls, text forms, placement, view stack, attention, weather and device scenes, the Vocabulary), the outputs of
recorded questions (answers, parts, versions, placement logs) and the Gallery's old examples.

## 2. Run

```sh
cd system/editor
npm ci && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt   # once (see system/README.md for the mesh venv)
npm start                                  # the system on http://127.0.0.1:8766: opens the main page (--no-open: not)
```

- **Pages.** The server serves the repository as the site, nothing else of it (`served` in `scripts/server.py`): `/` the main page,
  `/system/editor/` the editor (only inside the main page; opened on its own it goes to the main page with its query, except the tool
  modes `ask=1` and `still=1` used by `demos/gallery.mjs`), `/media/gallery/` the Gallery's examples. A session is a path relative to
  the editor (`?session=./spaces/…`, the bridge's `--session`).
- **Names.** `npm start` runs **modos-system** (the main page, the editor and their API, 8766), which starts **modos-speech** (the speech
  relay, the next port); the agent bridge is **modos-agent** (no port).
- **Agent bridge.** One bridge per recording session, never two (`agent/.bridge.pid`, `scripts/bridge-lock.mjs`). It is deliberately
  minimal, a placeholder for the new generation method: for each queued question it reads the context
  (`GET /api/agent/context`: the question, the conversation so far, selection, location, pose), the camera frame at the question's
  time (`GET /api/agent/frame`), asks Gemini, and posts one plain text response `{question_id, title, body}`. Between questions it
  renews itself when its code changed.
  `node scripts/agent-bridge.mjs --url http://127.0.0.1:8766 --session ./spaces/atlas/scenarios/atlas_rec_5/session.json --config agent-config.local.json`
- **Credentials and private paths.** `agent-config.local.json` holds the keys and the study folder, and is git-ignored. Never print or
  commit it. Copy `agent-config.example.json` to start one. Speech to text reads `doubaoAsr` there. The study reads `study.interface`
  (the study interface folder) and, optionally, `study.videos` (where the raw camera files are; by default the research folder's
  `everyday_egocentric_data/720p_dji_camera_recording`).
- **Restart the server after editing Python.** `scripts/server.py` keeps its modules loaded.

## 3. Two kinds of recording (input)

- **Record3D (spatial).** `spaces/<space>/scenarios/<take>/session.json`: frames (JPEG), depth, camera poses, intrinsics, aligned to the
  space's scan. Everything in the editor works on it: the twin, hands, location, selection.
- **RGB-only video (`kind: 'rgb-video'`).** A plain video with no 3D or spatial registration: no poses, depth, hands or scan
  (`scripts/recording_video.py`). Its `session.json` lists `video.segments` (`source`, `start`, `end`, `at` on the clip's clock),
  `frames` (`{t}` at 10 fps, for the timeline) and assumed intrinsics. A source is a file in the recording's `video/` folder
  (git-ignored), or a name a **video store** resolves when the session names one (`video.store`): a module registers a store with
  `recording_video.register(name, resolve)`, so videos kept elsewhere (a shared drive) play from where they are, never copied.
  Make one from a video file: `.venv/bin/python scripts/recording_video.py <space> <video> [--name NAME] [--link]`.
  The editor plays it in a `<video>` as the recorded camera's background (`src/rgb-video.mjs`), at the player's speed, sought exactly
  when paused or scrubbed; the server serves only the files its segments name, with range requests (`GET /api/video`). The Digital
  Twin column hides what needs 3D. For the agent, the frame at a time is cut by ffmpeg (`scripts/video_frames.py`). Video options ›
  Video sound plays its sound.

## 4. The formative study (pilot and formal)

The study's videos and requests are kept in step with the study interface folder (on the user's Google Drive), automatically:
`scripts/study_sync.py` runs when the server starts and every 30 s while it runs (only when a study file changed), and by
`npm run sync-study`. Pilot and main (formal) cohorts alike; new videos, replaced videos and new participants come in on their own.

- `spaces/study/` is **local only** (`system/.gitignore`): participants' data never goes to git, and the repo is public.
- One RGB-only recording per clip of the study's manifest (`config/curation_manifest_720p.json`, its media overrides in
  `config/media-sources.json`), its sources in the video store `study` (`scripts/study_media.py`): played from where they are, never
  copied, and only files the manifest names.
- One conversation per participant and clip ("Pilot01 · Home 01 - Wardrobe", tagged `study` {cohort, participant, session_id}). Each
  request is a question at its time in the clip, status `asked`, with what the study recorded (`study`: request id, scenario,
  environment, validity from `labels.json`, the study agent's answer and latency, and the participant's design: description,
  answers, sketch at `agent/study/<request>/sketch.png`, voice answers in `audio/`).
- A request removed from the study takes its question with it, unless the question has versions made here (then it is kept, marked
  `study.removed`). A question asked here in a study conversation is never touched.

## 5. Space data

`editor/spaces/` (the atlas twin, recordings and their conversations) is in git, except the home scene (`spaces/home/`), the 3D models (`*.glb`), the study
(`spaces/study/`), the videos of RGB-only recordings and the camera frames of recordings the Gallery does not use (only atlas_rec_1 to atlas_rec_5
keep `frames/`). A clone needs the `.glb` files copied in to show the twin. Atlas data: entities in `spaces/atlas/twin/entities.json`,
layout boxes in `spaces/atlas/scan/semantic.json`. The user's mock personal context (calendar, storage, weather) is in
`editor/agent/context/`, shared by the spaces (`scripts/user_context.py`). Back these up before
experimenting.

## 6. Git

- **Branches.** `platform` is the clean environment; keep it free of any one direction's material. A direction is a branch made
  from it and merges `platform` again when the platform improves: `genspatialui-post-pilot` (the new generation method, with the
  formative study's videos and requests). `modos-live-input` keeps ModOS.
- **Ask before** committing or pushing. Commits are split by who made the change:
  1. the code and docs;
  2. the Gallery's outputs (`media/gallery/`; `system/editor/demos/gallery-examples.json`);
  3. the scene data (`system/editor/spaces/`).
- **The repo is public.** Whatever is pushed, scene data included, is public. `agent-config.local.json` and `spaces/study/` are never
  committed.
- **Push.** Code and Gallery commits go over HTTPS. A large scene data commit times out over HTTPS (HTTP 408), so push it over SSH:
  `git push git@github.com:ziru-wei/intelligent-spatial-interface.git <branch>`

## 7. Test

```sh
cd system/editor
npm test            # everything (needs .venv)
```

## 8. Code map

- `scripts/server.py`: the site, the editor's API, the agent API (questions, drafts, responses, context, frame), RGB video.
- `scripts/agent_store.py`: conversations, questions (`drafting`, `asked`, `queued`, `running`, `answered`, `failed`) and plain text
  responses. `scripts/versions.py`: a question's replay history (`replay_of`, `how`: `replay-audio`, `replay-text`,
  `replay-text-batch`; `pinned`).
- `scripts/agent-bridge.mjs`: the minimal bridge (§2). `scripts/gemini-answer.mjs`, `scripts/jev.mjs`: the model APIs.
- `scripts/recording_video.py`, `scripts/video_frames.py`: RGB-only recordings (§3). `scripts/study_sync.py`,
  `scripts/study_media.py`: the formative study (§4).
- `scripts/twin_entities.py`, `scripts/location.py`, `scripts/info_context.py`, `scripts/spaces.py`, `scripts/layout.py`: the twin.
- `src/app.mjs` wires the editor. `src/twin.mjs`, `src/layout-*.mjs`, `src/floor-view.mjs`: the twin and layout. `src/rgb-video.mjs`:
  RGB-only playback. `src/live-input.mjs`, `src/speech-input.mjs`, `src/typed-replay.mjs`: Answer while typing, speech, replay of a
  typed question. `src/hand-perception/`: hands. `src/conversation.mjs`: the agent log. `src/ui-settings.mjs`: editor settings.
- The agent's answer is shown only as text in the agent log for now: drawing it in the view is the new method's job.

## 9. Decisions to keep (from the user)

- **Communication.** Reply to the user in a Chinese-English mix: Chinese sentences with English technical terms.
- **Writing.** Docs: sections numbered x / x.x, English titles, no horizontal rules, no em dashes in prose.
- **Generalize, never overfit.** No small feature made for one scene or one example. A feature that is not used is removed in the
  code, the data format and the tests, not only hidden in the UI.
- **Editor UI.** The recorded camera's column is the **User's view**, with no title: the view at its top, the words said or typed right
  under it, the player along the column's bottom (keyboard button that opens the typing row, play and speed, timeline, time, Full
  window, menu). The 3D view is the **Digital Twin**. The agent log sits under it by default. The editor fills the window with no page
  scroll. Side panel buttons: no border, 4 px corners, a quiet fill; view head buttons: icon-only circles. Explanations sit behind a
  hoverable "?" (`.help[data-tip]`). Names say what a control does.
- **The ask box** is a capsule with the field and the microphone inside, and Answer while typing beside it; no Ask button (Enter asks a
  typed question, held Space a spoken one).
- **Full window, not full screen.** The camera's full button fills the browser window with only the camera, its timeline and the ask
  box; Esc leaves.
- **Sessions (conversations) are named** for their first question's first words and their time, until the user renames one. **A
  question keeps its replay history**: its input is never replaced; each answer made again from it is a version.
- **Typing stands for speaking.** With Answer while typing on, the box only grows at its end; ⊘ discards the question.
- **Speech to text.** Doubao, two passes, sentences end after 1.2 s of silence; Input › Speech has its three switches. Change no other
  request parameter without asking.
- **Playback runs at 0.5× by default.**
- **Ask before** committing, pushing, or deleting anything the user made.

## 10. What to do next

The user is planning the new generation method and primitives. A draft plan is kept outside git
(`context/genspatialui_technical_specification.md` in the main checkout); it is a reference, not settled. Build the new method on the
bridge's context and response endpoints (§2, §8), ground it in the study's requests and designs (§4), and draw its output in the
editor's view. A change to the platform itself (recording kinds, editor, store) goes on `platform` and is merged here.
