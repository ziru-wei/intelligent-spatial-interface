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
  index.html         the project's main page: Demo (the editor), Gallery (answers and sessions starred in the editor), About (the
                     system figure alone, no text: the user, 2026-12-06); no ModOS name on the page or in the editor: it is GenSpatialUI
  system/            the prototype
    editor/          the web editor, its server and the agent bridge (everything below is under here)
    visionos/        the Vision Pro app (still ModOS's: not updated on this branch)
  media/gallery/     the Gallery's examples and their stills (scripts/gallery.py writes them)
  media/about/       pipeline.svg: the system figure, paper-figure level (scripts/pipeline_figure.py writes it): the GenUI core
                     (memory, composer, the Spatial IR, representation, placement, interaction, the layout) between the apparatus's
                     input and its realization, each stage marked model-generated, composed by rules or apparatus-dependent, each
                     schema on one made-up example (never study data); kept in step with the code's schemas when they change
  context/
    docs/modos-system-design.md   ModOS's spec: history and reference only, not this branch's design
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
- **The Gallery** (`scripts/gallery.py`) and its re-ask script (`demos/gallery.mjs`); see §4.2.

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
- **Names.** `npm start` runs **genspatialui-system** (the main page, the editor and their API, 8766), which starts **genspatialui-speech** (the speech
  relay, the next port); the agent bridge is **genspatialui-agent** (no port; one left running
  under its old name, modos-agent, is still found and stopped).
- **Agent bridge.** One bridge per recording session, never two (`agent/.bridge.pid`, `scripts/bridge-lock.mjs`). It is deliberately
  where the GenUI core meets the Stage 1 apparatus: for each queued question it reads the request and the session's event log
  (`GET /api/agent/context`), folds memory from the log (the core's `src/genui/memory.mjs` recall), takes the observations from the
  stream's ring buffer (`src/apparatus/rgb-2d/observe.mjs`; frames cut from the recording, `GET /api/agent/frame`) as the
  apparatus's route chooses, asks the composer, and posts the IR as written with the apparatus's grounding. It gives the route its
  models (Jev, `scripts/jev.mjs` jevDecide, `apiKey`, `jevModel`; Gemini Flash Lite, `glanceModel`) and the core the composer's
  (Gemini, `generate`). Between questions it renews itself when its code changed.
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
- A request the study labelled invalid (`labels.json`) does not come in; one already here goes, as a request removed does.
- One conversation per participant and clip ("Pilot01 · Home 01 - Wardrobe", tagged `study` {cohort, participant, session_id}). Each
  request is a question at its time in the clip, status `asked`, with what the study recorded (`study`: request id, scenario,
  environment, the study agent's answer and latency, and the participant's design: description,
  answers, sketch at `agent/study/<request>/sketch.png`, voice answers in `audio/`).
- A request removed from the study takes its question with it, unless the question has versions made here (then it is kept, marked
  `study.removed`). A question asked here in a study conversation is never touched.

### 4.1 The study MVP: answering the study's requests

The first version of the new method (the spec's three layers, single path, no tracking yet) answers study requests on RGB-only clips:

- **The composer** (`src/genui/composer.mjs`, `src/genui/ir.mjs`): Gemini (`composerModel`, gemini-3.8-flash as in the formative
  study; no thinking level asked, the model's default) returns the Spatial IR: an action, a reply, up to 5 components of the 7
  primitives with their placement, and a task_state_patch. A target is a box on an observation it was shown (`visual_ref`). Its input
  is three things and nothing else (the user, 2026-12-06): the **request** `{t, query, pointer, context}` (what the apparatus knows
  around it: a study request's scene name; never the participant's design or the study agent's answer), the **observations** and
  **memory** `{state, history}`. No pose, location, depth or recording kind reaches the model. Like the study agent, it simulates
  personal context (lists, calendar, purchases). Stored on the response (`composition`) as the model wrote it; beside it, never in
  it, what the composer was shown and could not keep (`composer`: observations, dropped, route, effort) and the apparatus's grounding
  (`grounding`). The core calls no model service itself (the user, 2026-12-06: the core is kept clean): `compose` is given the
  model (`generate`, Gemini in the bridge), as ModOS's decision module was given its engine.
- **Route** (`src/apparatus/rgb-2d/route.mjs`; the user, 2026-12-06): what the composer is shown, the apparatus's and not the
  core's (what can be shown is the apparatus's). Two fast choices, each by a model the bridge gives it:
  1. Jev (`decide('route', …)`, ~0.1 s): the world in front of the user (a thing seen, held or pointed at, a thing named that must be
     seen to know which, where something is, a way from here), or elsewhere (email, messages, the calendar, a timer, a list, the
     weather, general knowledge)? Elsewhere: no observations, `thinking_level: low`. Pointing is the world by rule; elsewhere only
     when Jev is sure (`ELSEWHERE_AT` .75).
  2. For the world, a fast VLM (Gemini 3.5 Flash Lite, `glanceModel`, thinking minimal, ~1.5 s), shown the frame now: is what is in
     view now enough (`now`: the composer, the slow brain, gets the frame now alone), or is what the user saw before needed
     (`before`: the frame now and the ring buffer before it, as a clip by default, `--observe keyframes` otherwise)?
  Unsure or failed, each step looks (world; before). Kept beside the IR (`composer.route`: each step's choice, how, its time). On the
  12 test requests: elsewhere for the timer, the list, the weather and the email alert; before for the milk, the comparison with the
  one suggested and the way to the school; now for the rest.
- **The stream is real time** (the user, 2026-12-06): nothing before a request can be fetched again, only what the apparatus kept as
  it played. The Stage 1 apparatus keeps a **Media Ring Buffer** (`observe.mjs` createRingBuffer: the last 16 s at 1 frame a second on
  a fixed grid of the stream's clock, older frames dropped); a request's observations come from it alone: the frame now and the
  buffered frames at or before 3, 6, 10 and 15 s earlier. A buffered frame is cut from the recording when first read (the same image
  the buffer would hold); a request at a moment sought back to starts the stream over there. Gemini also takes video input (1 fps by
  default) and its Live API streams frames (at most 1 fps). How the buffer is shown is the apparatus's choice, not the composer's
  (`OBSERVE`, when the route asks for what came before; the bridge's `--observe`, or `composerObservations` in the config): `clip`
  (the default since 2026-12-06) or `keyframes`. A clip is the frame now, and
  every buffered frame before it made into one short H.264 video at 1 fps, `src/apparatus/rgb-2d/clip.mjs`, sent inline; a target on
  it names its second, `time_s`, which `normalize` turns into the frame's moment). Tried on Home 04's three requests (2026-12-06): the
  same answers, about half the input tokens (≈3.5k against ≈6.8k), the time about the same (one run each).
- **Core and apparatus are kept apart** (the user, 2026-12-06). The point of the system is a clean, clear IR. Every stage is one
  of three kinds, and the figure marks which:
  - **Model-generated**: the composer and what it writes, the **Spatial IR** (`src/genui/ir.mjs`; its
    vocabulary, plain values the browser reads too, in `vocabulary.mjs`), the contract. The IR names no apparatus: a thing is a box on an observation the model saw
    (`visual_ref`: `frame_ts` in ms, the observation's moment, and `bbox_2d_norm`), never an outline, a depth, a track or a 3D point.
    `normalize` only checks it against its schema and resolves its targets to the observations; nothing is ever added to it after
    the model, and it is kept as written.
  - **Composed by rules** (the GenUI core, `src/genui/`, one JS package run by the bridge and the browser alike, no model):
    **policy** (`policy.mjs`: the rules kept whatever the model wrote, applied as memory reads an IR: a consequential action called
    done with none proposed stays proposed, with a card to confirm it); **State & Memory** (`memory.mjs`: a pure fold of the
    session's event log, each answer's IR through policy and each command through interaction, by their moments; `before` for a
    request, `at` for a command, `timeline` for placement, `recall` for the composer); and the three parts of a generated interface:
    **representation** (`representation.mjs`: primitive and region give a form, mark · tag · card · chip · guide, and its content),
    **placement** (`placement.mjs`: each part's region, adapting a part on a thing to whether the thing is in view, lifetimes; then
    `arrange`: the reply panel and labels stand clear of what is marked, with hysteresis) and **interaction** (`interaction.mjs`: a
    command's shape, what it does by its action's kind, and the feedback timing a settled card plays). Their output is the
    **layout** at t (`scene`: the reply, and each part's region, form, content, anchor, feedback): positions in the view's normalized
    coordinates, sizes measured by whoever draws. It reads only memory's timeline, t, and what the apparatus answers (`anchorOf`,
    sizes, `tolerance`: how far apart two moments still count as one, a video's frame period); nothing of playback (holding, words as
    said, a thinking mark), which the display adds around the reply.
  - **Apparatus-dependent** (`src/apparatus/rgb-2d/` for this Stage 1 apparatus, an RGB video in 2D): the request, the
    **observations** (`observe.mjs`: the ring buffer; another apparatus gives a clip or a stream), **grounding** (`ground.mjs`,
    `scripts/segment.py`: where a thing the IR names is at t, given to the core as `anchorOf`; here SAM's outline and a 2D track,
    with depth a world anchor), the **display** (`display.mjs`: draws the forms, measures them, puts them where the core says; a
    headset would read the same layout), the **commands** it sends back (a click here; a pinch or a gaze and tap elsewhere; which ones
    is the apparatus's), the clock and replay (`src/app.mjs` livePlan), offline per-frame data (depth, hands), the services the outbox
    goes to (simulated), and the **event log** the platform keeps (`scripts/agent_store.py` event_log: answers with their IR as written,
    and commands; the server stores and serves it, and decides nothing).
  The core is tested with no apparatus (`tests/memory.test.mjs`, `tests/placement.test.mjs`, `tests/genui-ir.test.mjs`); the ring
  buffer in `tests/observe.test.mjs`. Nothing in `src/genui/` imports from `src/apparatus/`.
- **The Stage 1 display** (`src/apparatus/rgb-2d/display.mjs`; the layout is the core's, above): the IR in 2D over the recorded camera. Playing, the video holds at an answered request's
  moment (`frozen at ts_ms`) and the request plays out as it was lived (the user, 2026-12-06; `src/app.mjs` livePlan, liveAt): its
  words come one by one as said (2.8 words/s), then the system takes the time its answer took when it was made (the version shown:
  its composer's time for the text, the whole time with grounding for the interface; a thinking mark meanwhile), the text is written
  as it streams, and the answer stays 5 s before the video goes on. Until the interface comes, the view is as it was before the
  request. The system knows only what came before the moment (frames the buffer kept, earlier requests, memory then; never the recording's
  length). A replay plays back only what the answer logged when it was made (the composition, outlines, tracks, its timing) and
  computes nothing (the user, 2026-12-06); only what is meant to be offline, per frame over the whole video (depth, hands), is read
  frame by frame from where it was worked out. Playing, an answer is drawn only once its request has been lived (held,
  or passed before play began), never because the frame shown is near its moment; a request about to be replayed counts as not yet
  lived while its frame is sought, and the hold begins before the seek. A target is drawn as its outline (a contour with a glow, never a box when an outline is known). Then the
  target is followed as the video goes on (a track) while it is in view; a part meant on a thing not in view stands beside the view
  with a crop of the frame its box was given on. Video options › IR labels shows each part's primitive.
  The round (the question just asked and its answer, one at a time) is one plain panel in the view's lower left, where the
  caption was: the question on top, the answer under it, left-aligned, no blur or colour taken from the video; no caption is drawn in
  the frame. Reply-Area parts stack above it. When it would cover a marked thing it stands in the lower right instead.
  The round's panel is dark; every other part is light, at most half as wide as before (narrower when it says less); the panel at most
  3/4 as wide. A part asking to confirm an action breathes. A thing marked is colour only (soft-edged, breathing; no outline drawn), and
  its label hangs on a leader from a point on it, toward the side of the view with more room.
- **The task under the view** (the user, 2026-12-06): the task memory keeps for the user (`task_state`: the active task, its stage,
  its subgoals with their status, its note) is one quiet row under the recorded camera (`#task-state`, `src/app.mjs` drawTask, from
  the display's `task` at the moment drawn): a subgoal done is green with a check, one skipped struck through. Hidden in Full window.
- **Guidance on the ground** (the user, 2026-12-06; the apparatus's, not the core's: the IR's Guidance only names a direction): on
  an RGB video a Guidance part on the view's edge is also laid on the ground in 3D. `scripts/floor.py` (`GET /api/agent/floor?
  session=&t=`) finds the ground plane at the frame from its depth (RANSAC over the frame's lower part, normal upright, in the
  camera's frame; d is the camera's height) and where the ground is seen (`walkable`, a coarse grid: cells whose surface faces up as
  the plane does and lies near it, so a shelf, a wall or a car is not ground). `src/apparatus/rgb-2d/floor.mjs` floorPath lays a
  ribbon with chevrons on the plane from the user's feet, turning to the direction asked, seen through the intrinsics; lengths are
  in camera heights, so an estimated depth whose scale is off draws the same path. It keeps to the ground seen: it sets off along
  the heading (within 40° of the one asked) on which the ground runs on longest, and stops where the ground is no longer seen. The
  flat edge arrow goes once the path shows the whole way (through its turn). No pose is known on such a video: the plane is found
  again at each frame, steadied over it and the 3 frames before it (only what came before, as live; a frame whose plane is far off,
  the user turning, left out), and drawn eased in video time (`display.mjs` EASE_S: the plane in 0.15 s, the way in 0.5 s; paused,
  nothing moves; a seek starts anew). The way is chosen with hysteresis (`floor.mjs` steer: it keeps the heading drawn just before
  unless another is clearly better), so the path glides instead of flicking between headings. What each pixel is comes from a semantic
  segmentation worked out offline per frame like the depth (`scripts/semantic.py`: Mask2Former Swin-B on ADE20K, op `semantic` in
  the vision worker, `semantic/<frame>.png` class maps beside `depth/`; started with the depth by `POST /api/study/depth`, the Space
  tab's Apply depth & segments): the plane is fitted on the ground classes (floor, road, grass, ...) and `walkable` keeps only what a
  person walks on (floor, rug, sidewalk, path, dirt track: not the road or the grass beside a sidewalk), unless the frame shows none
  of it; with no segmentation, geometry alone.
- **Grounding, the Stage 1 apparatus's** (`scripts/segment.py`, `scripts/sam_worker.py`, `.venv-sam`, see system/README.md; read by
  `src/apparatus/rgb-2d/ground.mjs`): SAM 2.1 through transformers on
  Apple's GPU, one long-lived worker. The bridge asks for the outlines of an answer's targets before posting it (`POST
  /api/agent/segment`), kept on the response beside the IR (`grounding`, by the box's frame and coordinates); a track (SAM's video model over the frames after the box's; forward only, so it is what a tracker running live
  would have found) is made with the answer: the bridge asks for it right after posting (`POST /api/agent/track`), worked out one at a
  time in one queue. A replay only reads it (`GET /api/agent/track`; none logged: the part stands as given, and none is made). A followed part moves smoothly: its box between the track's entries (10 fps) at the player's
  own time, the nearer outline carried along, set in place (nothing made again). The worker loads when the server starts (an answer's
  time, played back, must not include loading the model) and leaves when the server is gone. Both are kept in the recording's
  `agent/sam/`. The worker takes one request at a time and an answer's outlines go first (`segment._Turns`): a track (asked in
  pieces of 16 frames, each from the box the last ended on) and a depth batch give it back between requests, so an answer waits for
  one piece at most, never for the queue (it had timed out at 35 s behind them).
- **Depth** (`scripts/depth.py`, the same worker): the study videos have none, so it is estimated frame by frame with Depth Anything
  V2's metric models (indoor, or outdoor for an outdoor clip; Large) through transformers: the most used way that runs here with no
  other code. Written as a LiDAR recording's is (`depth/<frame>.png`, png-rg-uint16-mm; `depth/manifest.json` as it goes) and added to
  the session once complete (`estimated: true`; a study sync keeps it). Video models that keep depth steady across frames (Video Depth
  Anything, DepthCrafter) need their own code and are not used. Nothing reads it yet. Its scale is rough: the outdoor model (trained
  on driving scenes) puts the ground under a walking user at about 4 m, not 1.5 m; its shape is right.
- **Actions** (the user, 2026-12-06): a consequential action (ordering, sending, spending) is only proposed until the user confirms
  it. The IR's `action` comes first; policy keeps a consequential action proposed when none was pending, and adds a card to confirm
  it; memory holds it as `pending_action` for the next request, which settles it (confirmed, cancelled, replaced, or lapsed when the
  user goes on to something else). Then the parts made with it go: its cards, and what that answer made only for the moment (a
  part given `after_s`, or a mark given no lifetime tied to the task), so a mark on the thing does not outlive the order; settled by
  a command, they play the card's feedback together (a mark on its thing fades with the card). The action may name the subgoal it
  carries out (`action.subgoal_id`): done, that subgoal is done; declined, skipped.
- **Lifetimes follow the task** (the user, 2026-12-06): a part may be tied to one subgoal (`lifetime.subgoal_id`, the model's
  `until_subgoal`: it goes once that subgoal is done or skipped), to all of them (`on_subgoals_done`), to the task (`on_task_change`,
  `bound_task`); `after_s` is for what matters only for a moment. The model writes the task's state with each answer
  (`task_state_patch`); between requests nothing updates it (a Slow Path that watches the buffer would; not built).
- **Direct manipulation** (the user, 2026-12-06): every direct manipulation comes back from the apparatus as a **command**
  `{op, ui_id, kind, n, target, t}` (`src/genui/interaction.mjs` command; one op now, `press`). A command says what the press means,
  never the words on the button (the user, 2026-12-06): `kind` is the pressed action's kind and `n` which of the part's actions of
  that kind (0; most parts have one of each). A press that confirms or declines the pending action is kept as `target: pending` (the
  editor finds it with `decide` before it posts): it acts on the card proposing the pending action then, whatever its ui_id, so an
  answer made again, its card named and worded anew, still takes it; there is one pending action at a time. Any other press
  (`target: part`) acts only on the part its `ui_id` names. Two cards are never mixed up, and a press with nothing to act on does
  nothing. No `stop` kind: stopping something going on is a cancel. It is not a question and asks no model. Which commands an apparatus can send, and how it takes them, are its own; what a command does
  is the core's, by the action's kind (`actions[].kind`: confirm, cancel, do): (1) a visual timing principle (confirm: the card shows
  its effect checked, then fades; cancel: it fades at once; do: the action is checked and the card stays; FEEDBACK, which the display
  plays), (2) an event to the outer service (simulated: memory's `outbox`; a confirmed pending action's effect, a do's own, a cancel of
  something going on such as a timer; a declined proposal sends nothing), (3) memory: folded with the answers by its moment
  (`pending_action` settled), so later requests of this session see it (in `memory.history` and `memory.state.outbox`). Memory is the
  session's only. The editor checks a command acts on something on the view then (the core's `decide` on memory at t), then the
  platform keeps it in the event log (`events`, `POST /api/agent/commands`); it is drawn on the timeline as a small cyan tick
  (right-click: delete, `…/commands/delete`, its effects undone from then on) and played back at its moment. A click never reaches the
  view behind; in a Gallery example the buttons cannot be pressed. An answer made before actions had kinds: on a card confirming the
  pending action, its first action confirms, the others cancel (the display sends the kind the core gives each action, `actionsOf`).
- **Answering a scene again**: `node scripts/study-run.mjs --clip <clip> --participant <id> --url <server>` asks one participant's
  valid requests on a clip again, in order, each a `replay-text-batch` version of its request. Two representative scenes are used, not
  the whole study (the user, 2026-12-06): Shopping 03 · Pilot03, Home 04 · Pilot03 and, for directions, Outdoor 01 · Pilot02 (a request
  for directions). They are listed in `system/editor/study-tests.json`; the Space tab of a study recording lists them (Test
  videos: each opens its conversation, and says whether it has depth), with Apply depth for those without (`GET /api/study/tests`,
  `POST /api/study/depth`, `src/study-tests.mjs`).
- **Review**: a request picked on the timeline shows, in the Agent tab, the participant's design (words, sketch, voice, the study
  agent's answer) beside the system's IR.

### 4.2 The Gallery

The main page's Gallery holds what is starred in the editor (the user, 2026-12-06), in two ways:
- **One question and its answer** (or several in a row): pick it on the timeline, ★ in the Agent tab (category Asked, or Streaming
  when typed); again, it leaves. Tagged on the question (`gallery`).
- **Right-click a question's dot on the timeline** (the user, 2026-12-06): a menu at the pointer with what can be done with it (Replay,
  Replay text, Replay audio, Add to / Remove from the Gallery, Delete, which asks first); on a run picked with shift, the run. It is
  built from the same list as the Agent tab's question actions (`src/app.mjs` questionOps).
- **A whole agent session**: ★ on its row under the recording (Space tab); again, it leaves. Tagged on the conversation
  (`gallery_session`), category Session: all its answered questions in order, those answered later too; opened, it plays from the
  first. Its questions may be examples of their own as well.

A still is the camera view at the last question's answer. An RGB recording's answer is drawn as HTML over the camera, not in the
canvas, so its still is shot from a headless page (`scripts/gallery-still.mjs`, `POST /api/gallery/shoot`: the example view with
`still=1` shows the answer as composed and marks the page ready). **A private scene's examples (`spaces/study/`) stay local**: they
are written to `media/gallery/local/` (git-ignored: participants' words and frames), never to the published `examples.json` or
`demos/gallery-examples.json`; the main page reads both, so they show only where the system runs on this machine.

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
- The GenUI core (§4.1): `src/genui/` (`vocabulary.mjs`, `ir.mjs`, `composer.mjs`, `policy.mjs`, `memory.mjs`,
  `representation.mjs`, `placement.mjs`, `interaction.mjs`). The Stage 1 apparatus: `src/apparatus/rgb-2d/` (`route.mjs`, `observe.mjs`, `clip.mjs`, `ground.mjs`, `floor.mjs`, `display.mjs`),
  `scripts/agent-bridge.mjs` (where the two meet), `scripts/segment.py`, `scripts/sam_worker.py`, `scripts/depth.py`, `scripts/semantic.py`, `scripts/floor.py`. The study MVP's
  runs and tests: `scripts/study-run.mjs`, `src/study-tests.mjs`, `study-tests.json`. The figure: `scripts/pipeline_figure.py`.
- `scripts/gallery.py`, `scripts/gallery-still.mjs`: the Gallery (§4.2).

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
- **Sessions are listed under their recording** (the user, 2026-12-06): in the Space tab, the open recording's sessions under its
  row (not in the Agent tab): click to open, double-click a name to rename, × to delete (asked first), New session; a study session
  shows whose requests it holds. The pin makes one the recording's key session (`key` on the conversation, `POST
  /api/agent/conversations/key`): the recording opens on it.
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
