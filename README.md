# GenSpatialUI (post-pilot)

Research project for UIST '27: an AI agent's answer in mixed reality becomes a spatial interface. One repo
(`github.com/ziru-wei/intelligent-spatial-interface`); this branch, `genspatialui-post-pilot`, is the new direction after the pilot: a
new way of generating that interface, grounded in the formative study's videos and requests (synced from the study folder, local only).
It is made from `platform`, the clean working environment, which keeps the 3D and editor infrastructure, the model APIs and the
recorded interaction data (input only), and takes Record3D recordings as well as plain RGB videos. ModOS (MODs, its pipeline and UI
library) stays on `modos-live-input`.

| Folder | What |
| --- | --- |
| `index.html` | The main page, opened by `npm start` in `system/editor`: Demo (the editor, needs the system), Gallery, About |
| `system/` | The prototype: web editor, its server and agent bridge; the Vision Pro app (not updated on this branch) |
| `media/gallery/` | The Gallery's examples and their stills (empty for now) |
| `context/` | ModOS's design doc (reference); About's text (`about/`) |

- Start here: `AGENTS.md` (what is kept, how to run, the kinds of recording, the study sync, the code map).
