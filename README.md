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

Babylon.js models the room, furniture, and devices. Lenny wears a green hoodie at the seat across from the player. Blake wears an unbranded fleece and track pants in the seat beside the player. Both models are original Blender meshes with painted textures, 16-bone rigs, and looping seated idles. The photo references are kept out of the repository.

The Chromebook opens a sharp placeholder game preview. The phone opens a placeholder messages screen.

To regenerate the character GLBs with Blender, run the generator from the repository root. Add `-- /path/to/output` to also save editable Blender scenes in a separate directory.

```sh
blender --background --factory-startup --python-exit-code 1 --python art/build_friends.py
```

The static build is written to `dist`. The repository is private and the prototype has no backend.
