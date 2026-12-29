# The Back Corner

A short, first-person browser recreation of a seventh-grade classroom dream. Enter the room, find the gold chair across from the stockier friend, and open the Chromebook on the desk. The phone beside it can also be inspected.

## Play locally

Use Node.js 22.12 or newer.

```sh
npm ci
npm run dev
```

Open the local URL Vite prints. For a production preview, run `npm run build` followed by `npm run preview`.

- **WASD** walks. **Mouse** looks. If pointer lock is unavailable, drag to look or use the left and right arrows to turn.
- **E** or a click opens the device in reach. **Esc** or the on-screen Back button closes it.
- On touchscreens, drag to look and use the on-screen movement buttons.

Babylon.js models the room, furniture, seated character placeholders, and device props. The Chromebook opens a sharp placeholder game preview. The phone opens a placeholder messages screen. The two friends use simple idle loops and can be replaced when references are ready.

The static build is written to `dist`. The repository is private and the prototype has no backend.
