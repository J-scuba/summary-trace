# Page Insights - AI Summarizer

A Chrome extension that helps users quickly understand the most relevant and useful information on web pages using Chrome's built-in AI APIs.

## Features

- **AI-Powered Analysis**: Uses Chrome's Prompt API to extract the page goal and key points
- **Smart Highlighting**: Hover over key points in the side panel to highlight the source paragraphs on the page
- **Automatic Updates**: The side panel automatically updates when you navigate to a new page
- **Clean UI**: Built with SolidJS for a fast, reactive user interface

## Prerequisites

This extension requires **Chrome Canary** with the **Prompt API** enabled.

**⚠️ IMPORTANT**: If you see "Chrome Prompt API not available" errors, follow the complete setup guide:

📖 **[CHROME-AI-SETUP.md](CHROME-AI-SETUP.md)** - Complete step-by-step instructions

**Quick summary**:
1. Install Chrome Canary: https://www.google.com/chrome/canary/
2. Enable 3 flags:
   - `chrome://flags/#prompt-api-for-gemini-nano` → Enabled
   - `chrome://flags/#optimization-guide-on-device-model` → Enabled **BypassPerfRequirement**
   - `chrome://flags/#optimization-guide-model-execution` → Enabled BypassPerfRequirement
3. Restart Chrome
4. Download model at `chrome://components/` (look for "Optimization Guide On Device Model")
5. Verify with test in [CHROME-AI-SETUP.md](CHROME-AI-SETUP.md)

## Installation

1. Clone this repository
2. Install dependencies:
   ```bash
   npm install
   ```

3. Build the extension:
   ```bash
   npm run build
   ```

4. Load the extension in Chrome:
   - Open Chrome and navigate to `chrome://extensions/`
   - Enable "Developer mode" (toggle in top right)
   - Click "Load unpacked"
   - Select the `dist` folder from this project

## Usage

1. **Open Side Panel**: Click the extension icon to open the side panel

2. **Analyze Page**: Click the "Analyze Page" button to analyze the current page
   - Analysis takes 5-30 seconds depending on page complexity
   - **Note**: Analysis is manual-only; the extension does NOT automatically analyze pages when you navigate

3. **View Insights**:
   - The **Page Goal** shows the main purpose of the page in one sentence
   - The **Summary** provides a cohesive narrative (< 100 words) synthesizing all key information
   - **Key Points** list the 3-5 most important pieces of information from the page

4. **Highlight Sources**: Hover your mouse over any key point to see the source paragraphs highlighted on the page

## How It Works

### Architecture

1. **Background Service Worker** (`src/background/background.ts`):
   - Listens for "Analyze Page" button clicks (manual trigger only)
   - Requests content extraction from content script
   - Uses Chrome Prompt API with JSON schema constraint to analyze content
   - Extracts structured data (goal + summary + key points with source paragraph indices)
   - Stores analysis results in chrome.storage.local

2. **Content Script** (`src/content/content.ts`):
   - Injected into all web pages
   - Extracts page content with paragraph tracking (XPath)
   - Filters out parent container elements to avoid duplicates
   - Listens for highlight messages from the side panel
   - Applies visual highlights to paragraphs using XPath selectors
   - Handles scrolling to highlighted content

3. **Side Panel UI** (`src/sidepanel/main.tsx`):
   - Built with SolidJS for reactive updates
   - "Analyze Page" button to manually trigger analysis
   - Displays page goal, summary, and key points
   - Sends highlight requests to content script on hover
   - Automatically refreshes when storage updates

### AI Integration

The extension uses Chrome's built-in Prompt API (Gemini Nano) to analyze pages:

- **JSON Schema Constraint**: Uses `responseConstraint` parameter to enforce output format
- **Structured Analysis**: AI identifies the page goal, synthesizes a summary, and extracts 3-5 key points
- **Cohesive Summary**: AI creates a flowing narrative (< 100 words) connecting all key information
- **Source Tracking**: AI returns paragraph indices that support each key point
- **XPath Mapping**: Paragraph indices are mapped to XPath selectors for precise highlighting

For details, see:
- [IMPROVEMENTS-SUMMARY.md](IMPROVEMENTS-SUMMARY.md) - Parent filtering & schema constraints
- [SUMMARY-FEATURE.md](SUMMARY-FEATURE.md) - Streamlined story synthesis

## Development

```bash
# Development mode with hot reload
npm run dev

# Build for production
npm run build

# Preview build
npm run preview
```

## Project Structure

```
src/
├── background/
│   └── background.ts      # Service worker for AI analysis
├── content/
│   └── content.ts         # Content script for highlighting
├── sidepanel/
│   ├── main.tsx           # SolidJS UI component
│   └── styles.css         # Styles for side panel
manifest.json              # Extension manifest
package.json               # Dependencies
vite.config.ts             # Build configuration
```

## Testing

This extension includes a comprehensive test suite. For detailed testing instructions:

- **Quick Start**: See [TESTING-QUICKSTART.md](TESTING-QUICKSTART.md) (10 minutes)
- **Full Test Suite**: See [tests/README.md](tests/README.md)
- **Manual Tests**: See [tests/manual-test-guide.md](tests/manual-test-guide.md)
- **Test Results**: See [TESTING-SUMMARY.md](TESTING-SUMMARY.md)

Quick test:
```bash
# Run automated content extraction tests
open tests/content-extraction.test.html

# Test on sample page
open tests/test-pages/sample-page.html
```

## Limitations

- Requires Chrome Canary with experimental flags enabled
- AI model must be downloaded (happens automatically after enabling flags)
- Works best on pages with clear structure and substantial text content
- Limited to ~16,000 characters of page content per analysis
- XPath highlighting may not work on highly dynamic pages (SPAs)
- **AI Response Format**: Chrome's Prompt API may return different formats - see [AI-RESPONSE-FORMAT-FIX.md](AI-RESPONSE-FORMAT-FIX.md) for details
  - Highlighting only works when AI provides paragraph indices
  - Extension gracefully handles both formats

## Future Enhancements

- Store analysis history for revisiting pages
- Export insights to notes/documents
- Custom analysis prompts
- Support for different page types (videos, documentation, etc.)
- Automated E2E testing with Puppeteer
- Performance optimizations and caching

## License

MIT
