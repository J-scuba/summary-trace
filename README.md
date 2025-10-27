# Search Compass - AI Page Analyzer

A Chrome extension that uses Chrome's built-in AI to analyze web pages and extract key insights.

## Quick Start

### 1. Install Dependencies

```bash
npm install
```

### 2. Build the Extension

```bash
npm run build
```

### 3. Load into Chrome

1. Open Chrome and go to `chrome://extensions/`
2. Enable **Developer mode** (toggle in top right corner)
3. Click **Load unpacked**
4. Select the `dist` folder from this project

### 4. Enable Chrome AI (Required)

This extension requires Chrome Canary with AI features enabled:

1. Download **Chrome Canary**: https://www.google.com/chrome/canary/
2. Enable these flags in Chrome Canary:
   - `chrome://flags/#prompt-api-for-gemini-nano` → **Enabled**
   - `chrome://flags/#optimization-guide-on-device-model` → **Enabled BypassPerfRequirement**
   - `chrome://flags/#optimization-guide-model-execution` → **Enabled BypassPerfRequirement**
3. **Restart Chrome**
4. Go to `chrome://components/` and click **Check for update** on "Optimization Guide On Device Model"
5. Wait for the AI model to download (may take a few minutes)

## Usage

1. Click the extension icon to open the side panel
2. Click **Analyze Page** to analyze the current page
3. Hover over key points to highlight their sources on the page
4. Ask questions about the page in the Q&A section

## Development

```bash
# Development mode with hot reload
npm run dev

# Build for production
npm run build
```

## License

GPL-3.0
