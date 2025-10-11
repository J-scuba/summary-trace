# Search Knowledge Graph — Chrome Extension Boilerplate

This project is a starter for a Chrome extension that provides a Side Panel visualization of browser search history as a knowledge graph (D3) and a context menu item to add paragraphs to the graph.

What's included
- Vite + Solid.js front-end for the Side Panel UI
- D3 placeholder component for graph rendering
- Background service worker that creates a context menu and saves selected text to chrome.storage.local
- manifest.json (MV3)

How to run

1. Install dependencies

```bash
cd /path/to/search-compass
npm install
```

2. Build the extension

```bash
npm run build
```

Notes about the background worker

- The background service worker is authored at `src/background/background.ts`. Vite will emit `background.js` into `dist` if the build entry matches. If you see a different filename (for example `background.[hash].js`), update `public/manifest.json`'s `background.service_worker` field to match the emitted file name before loading the extension.


3. Load unpacked extension in Chrome

- Open chrome://extensions
- Turn on Developer mode
- Click "Load unpacked" and select the `dist` folder

Notes and next steps
- The Side Panel app currently has stubbed history fetch logic. You can use `chrome.history.search` to query the user's history (requires the `history` permission).
- The D3 component is a placeholder — implement force-directed graph layout using nodes and links derived from history and saved paragraphs.
- Consider adding messaging between the background worker and side panel to push updates when a paragraph is added.
- Add appropriate TypeScript typings and stricter types for robustness.
