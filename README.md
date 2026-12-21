# Link Atlas

A visual workspace and archive for links, notes, images and files. Every channel is both an infinite **canvas** and a **chat**; forums hold posts with titles, tags, thumbnails and covers. Everything is searchable, works offline, and syncs to the cloud when you sign in.

**Live site:** https://limpy183-dev.github.io/link-atlas/

## What it does

- **Canvas**: drag, resize and connect cards (notes, text boxes, links, images, files, messages, posts) on a zoomable board with grid, snap, multi-select, alignment tools, minimap, undo/redo and copy/paste.
- **Rich notes**: fonts, sizes, colours, highlights, headings, lists, checklists, indentation, alignment, links. Markdown shortcuts while typing (`# `, `- `, `1. `, `[] `, `> `).
- **Chat view**: the same items as a Discord-style chat with Markdown, replies, reactions, pins, tags, inline edits and link previews.
- **Forums**: posts with a title, text, tags, a thumbnail (right side of the list) and an optional cover (gallery view and post header). Replies live in the post.
- **Search everything** (`Ctrl+K`): messages, post titles, notes, links, tags and file names, with filters such as `has:link`, `has:image`, `is:pinned`, `in:channel`, `from:name`, `tag:design`, `before:2025-01-01`, `"exact phrase"` and `-exclude`.
- **Library**: every link, image, video and file in one place, plus Pinned and Trash (restore or delete forever).
- **Discord Server Backup import**: drop a backup folder or ZIP made by the *Discord Server Backup* app and it becomes a workspace: categories, channels, threads (as subchannels), forum posts with tags, messages, embeds, reactions, avatars, stickers and files, plus a server-map canvas. Re-importing a newer backup adds only what's new.
- **Other imports and exports**: browser bookmarks (HTML), full ZIP export/restore of a workspace or everything, a "Save to Link Atlas" bookmarklet, and the PWA share target on phones.
- Light (default) and dark themes, accent colours, smooth View Transition animations, installable as an app, works offline.

## How data is kept

- Everything is saved in the browser first (IndexedDB), so the app is instant and works offline.
- When signed in, changes sync to Supabase: records go to Postgres (last write wins, realtime updates between devices) and files to private Storage. Row-level security means each account can only read and write its own rows and files.
- The first account created becomes the **owner**. After that, new sign-ups are closed unless the owner turns on *Settings → Account & sync → Allow new accounts*.

## Hosting (free)

| Part | Where | Free limits |
|---|---|---|
| Website | GitHub Pages (built by `.github/workflows/deploy.yml` on every push to `main`) | static hosting, no expiry |
| Database, auth, realtime | Supabase project `ptqjjsuszmhginyasihd` | 500 MB database |
| File archive | Supabase Storage bucket `files` (private) | 1 GB total, 50 MB per file (bigger files stay on the device they were added on) |
| Link previews, sign-up | Supabase Edge Functions `unfurl` and `signup` | 500k calls a month |

Supabase pauses free projects after a week of inactivity; `.github/workflows/keepalive.yml` pings it daily (and keeps its own schedule enabled) so it stays awake.

## Development

```bash
npm install
npm run dev          # http://localhost:5173
npm test             # logic tests (store, search, markdown, zip, archive, Discord import)
npm run test:backend # live backend checks: sync, privacy between accounts, files, realtime, functions
npm run build        # production build in dist/
```

- `npm test` imports a real-format backup of the backup app's built-in fake server when the `Discord_Server_Backuper` folder sits next to this project (needs Python), or any backup folder: `npm test -- "path/to/My Server (123)"`.
- `npm run test:backend` creates two throwaway `la-test-…@example.com` accounts. It needs sign-ups to be possible (no account yet, or the owner allowed new accounts) and prints the account ids to delete afterwards (Supabase dashboard → Authentication → Users).

## Project layout

```
src/
  lib/          store (local data, undo, trash), db (IndexedDB), sync (Supabase), search, markdown,
                importers (Discord, bookmarks, archives), zip, actions, seed, util
  components/   Canvas, Chat, Forum, Search, Library, Inspector, Sidebar, Modals, RichText, Cards, ui
supabase/
  migrations/   database schema, row-level security, storage policies, sync functions
  functions/    signup, unfurl (link previews with private-network protection)
tests/          unit.test.mjs, backend.test.mjs, make_mock_backup.py
```
