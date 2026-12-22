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

## Working with links

- **Library → Add link** lets you choose a channel, request tag and category suggestions, and opt into archiving. Duplicate warnings list existing locations across workspaces. The comparison ignores common tracking parameters, ordinary page fragments and trailing slashes. You can keep a second save. Restoring a backup preserves its original records.
- **Archive…** asks before requesting a readable text snapshot. The offline reader works after a reload of the installed or production app. The reader accepts public HTML or plain text up to 900 KB on standard web ports. It omits scripts, images and interactive elements. Login-only and JavaScript-rendered pages may have little or no readable text. On another device, open the copy once online to download it.
- **Reading status** starts at Unread. Choose Reading, Finished or Archived on the card. The Archived status is a label. Use **Offline copies** in the reading filter to find downloaded pages.
- **Check links** scans matching URLs, up to four at once. You can stop a scan, check selected items, or check one link in its **…** menu. HTTP 404 and 410 count as dead. Access restrictions, connection failures and server errors count as unavailable. The details show redirect destinations and the last check.
- **Smart collection** saves a search, workspace scope, reading filter and health filter in the current workspace. Try `tag:design in:resources -video` or `is:pinned after:2026-01-01`. Use **Edit collection** to change or remove it. Membership updates when the underlying items change.
- **Select** works in Links, Media, Files and Pinned. Repeated saves appear separately. Tag, move, export and trash act on the complete source item, including other URLs and attachments in that message. Moving, exporting or deleting a post includes its replies. The restore-compatible ZIP includes parent records and available files.
- **Link details** offers suggestions from the page title, description, frequent content words and existing tags. Choose which to apply. The page service returns keywords with previews and only returns full article text for an archive request.
- **Statistics** counts distinct saved links by domain, shows additions by first save over six months, and ranks links opened from the app. Visits start when this version is installed. The app never reads browser history.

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

Use Node 24. Vite serves the same page reader locally at `/api/unfurl` for development and local previews. No Supabase account is needed for local checks or archives.


```bash
npm install
npm run dev          # http://localhost:5173
npm test             # logic tests (store, search, markdown, zip, archive, Discord import)
npx playwright install chromium
npm run test:library # desktop, phone and production offline browser tests
npm run test:backend # live backend checks: sync, privacy between accounts, files, realtime, functions
npm run build        # production build in dist/
```

- `npm test` imports a real-format backup of the backup app's built-in fake server when the `Discord_Server_Backuper` folder sits next to this project (needs Python), or any backup folder: `npm test -- "path/to/My Server (123)"`.
- `npm run test:backend` creates two throwaway `la-test-…@example.com` accounts. It needs sign-ups to be possible (no account yet, or the owner allowed new accounts) and prints the account ids to delete afterwards (Supabase dashboard → Authentication → Users).

## Deploying the page service

The GitHub Pages workflow publishes only the frontend. Deploy the updated `unfurl` function before publishing the frontend. Its public endpoint supports guest users via the existing publishable API key. The new fields use the existing records and private file storage, with no schema migration.

```bash
deno check --config supabase/functions/unfurl/deno.json supabase/functions/unfurl/index.ts
npx supabase@3 functions deploy unfurl --remote=ptqjjsuszmhginyasihd --no-verify-jwt --use-api
```

For a different reader endpoint, set `VITE_UNFURL_URL` at build time. The reader receives the target URL for previews, checks and consented archives. It follows up to five redirects, checks each destination and makes requests without browser cookies. If the hosted runtime restricts native DNS, the reader checks the hostname through Cloudflare DNS over HTTPS before fetching the page.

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
