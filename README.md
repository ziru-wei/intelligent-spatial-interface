# Platform

Research project for UIST '27: an AI agent's answer in mixed reality becomes a spatial interface. One repo
(`github.com/ziru-wei/intelligent-spatial-interface`); this branch, `platform`, is the clean working environment new directions start
from. It keeps the 3D and editor infrastructure, the model APIs and the recorded interaction data (input only), and takes Record3D
recordings as well as plain RGB videos. Directions are branches made from it (`genspatialui-post-pilot`); ModOS (MODs, its pipeline
and UI library) stays on `modos-live-input`.

| Folder | What |
| --- | --- |
| `index.html` | The main page, opened by `npm start` in `system/editor`: Demo (the editor, needs the system), Gallery, About |
| `system/` | The prototype: web editor, its server and agent bridge; the Vision Pro app (not updated on this branch) |
| `media/gallery/` | The Gallery's examples and their stills (empty for now) |
| `context/` | ModOS's design doc (reference); About's text (`about/`) |

- Start here: `AGENTS.md` (what is kept, how to run, the two kinds of recording, the code map).
