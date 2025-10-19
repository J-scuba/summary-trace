# Quick Start Testing Guide

Follow these steps to test the extension immediately after building.

## 1. Enable Chrome Flags (First Time Only)

Open Chrome Canary and enable these flags:

```
chrome://flags/#prompt-api-for-gemini-nano
→ Set to "Enabled"

chrome://flags/#optimization-guide-on-device-model
→ Set to "Enabled BypassPerfRequirement"
```

**Restart Chrome**, then visit `chrome://components/` and download "Optimization Guide On Device Model"

## 2. Load Extension

1. Navigate to `chrome://extensions/`
2. Enable "Developer mode" (top right toggle)
3. Click "Load unpacked"
4. Select the `dist` folder
5. Note the extension ID

## 3. Quick Smoke Tests

### Test A: Content Extraction (30 seconds)

```bash
# Open the test HTML in browser
open tests/content-extraction.test.html
```

**Expected**:
- Click "Run All Tests"
- All 7 tests should PASS
- If any fail, check console for errors

### Test B: Sample Page Analysis (2 minutes)

```bash
# Open sample page
open tests/test-pages/sample-page.html
```

**Expected**:
1. Extension icon appears
2. Click icon to open side panel
3. Side panel shows "Analyzing..." or results
4. After ~10 seconds: See page goal + 3-5 key points
5. Hover over a key point → paragraphs highlight in yellow

**Debugging**:
- Press F12 → Console tab
- Look for: `Extracted X paragraphs, Y chars total`
- Should see: `Extracted 9 paragraphs, ~2000 chars total`

### Test C: Real Page - Android Docs (3 minutes)

Navigate to: https://developer.android.com/topic/libraries/data-binding/expressions

**Expected**:
1. Page loads automatically triggers analysis
2. Check DevTools Console (F12)
3. Should see: `Extracted X paragraphs` (where X > 5)
4. **NOT** "Insufficient content on page"
5. Side panel updates with Android-specific content

**What you should see in the side panel**:
- **Goal**: Something about "Android Data Binding expressions" or "binding data to UI"
- **Key Points**: References to expressions, syntax, operators, or XML binding

**If "Insufficient content" error occurs**:
1. Check console log for actual paragraphs extracted
2. Try clicking "Analyze Page" button manually
3. Check if page finished loading (dynamic content)

## 4. Validate AI Analysis Quality

After any page analysis completes:

1. Open DevTools Console (F12)
2. Copy entire contents of `tests/ai-analysis-validator.js`
3. Paste into console and press Enter
4. Run: `validateAnalysis()`

**Expected Score**: 80-100/100

**What the validator checks**:
- ✅ Goal is a single sentence
- ✅ 3-5 key points present
- ✅ Each key point has source paragraphs
- ✅ XPaths resolve correctly
- ✅ Sources are semantically relevant

## 5. Test Highlighting (1 minute)

Using any analyzed page:

1. Hover mouse over first key point in side panel
2. Observe the main page content

**Expected**:
- One or more paragraphs highlight in **yellow**
- Page **scrolls** to show highlighted content
- Yellow **border** around highlighted elements

3. Move mouse away from key point

**Expected**:
- Highlights **disappear**

4. Hover over different key points

**Expected**:
- **Different** paragraphs highlight for each point

## 6. Test Navigation Auto-Update (1 minute)

1. Start on sample page (already analyzed)
2. Navigate to: https://developer.mozilla.org/en-US/docs/Web/JavaScript
3. Keep side panel open
4. Observe side panel

**Expected**:
- Side panel shows "Analyzing..."
- Within 10 seconds: New content appears
- Title, goal, and key points update
- Old highlights are cleared

## Common Issues & Quick Fixes

### ❌ "Insufficient content on page"

**Fix**:
1. Wait 2 more seconds, then click "Analyze Page" manually
2. Check DevTools: Look for extraction logs
3. Try a different page (Wikipedia, MDN docs work well)

### ❌ AI Analysis never completes

**Fix**:
1. Check `chrome://components/` - model must be downloaded
2. Look for errors in Console
3. Check `chrome://flags` settings are correct
4. Restart Chrome Canary

### ❌ Highlights don't appear

**Fix**:
1. Reload the page
2. Check Console for: "Search Compass content script loaded"
3. Try different key points (some may have no valid XPaths)

### ❌ Side panel shows "No analysis available"

**Fix**:
1. Click "Analyze Page" button
2. Check if AI model is ready: Visit `chrome://components/`
3. Check DevTools Console for errors

## Success Criteria

Your extension is working correctly if:

✅ Content extraction test passes all 7 tests
✅ Sample page extracts 9 paragraphs
✅ Android docs page extracts content (no "Insufficient content")
✅ AI generates goal + 3-5 key points
✅ Validation score is 80+/100
✅ Highlighting works when hovering
✅ Navigation triggers new analysis

## Next Steps

Once basic tests pass:

1. Review full test suite: `tests/manual-test-guide.md`
2. Test on 5-10 different real websites
3. Document any issues you find
4. Check edge cases (empty pages, PDFs, etc.)

## Need Help?

1. Check `tests/README.md` for detailed debugging
2. Review console logs in both:
   - Page DevTools (F12 on page)
   - Extension DevTools (chrome://extensions → Details → Inspect views: service worker)
3. Check the background service worker console for analysis logs

---

**Estimated Total Testing Time**: 10-15 minutes

Good luck! 🚀
