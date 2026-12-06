# Agents

This folder is the prototype (one repo: the project root is `..`). Read `../AGENTS.md` first: what this branch keeps, how to run, the
kinds of recording, the study sync, the code map and the user's decisions.

Quick facts:
- The code is in `editor/` (`scripts/`, `src/`).
- Run with `cd editor && npm start`: it opens the main page (`../index.html`), whose Demo is the editor (`/system/editor/`). Restart
  the server after editing Python.
- `npm test` runs every test.
- `editor/spaces/` is in git, except the home scene, the study (`spaces/study/`: participants' data), the 3D models, RGB recordings' videos and most camera frames
  (`.gitignore`). `editor/agent-config.local.json` (keys, the study folder) is git-ignored: never commit it.
