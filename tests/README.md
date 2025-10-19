# Testing Guide for Page Insights Extension

This directory contains comprehensive tests for validating the extension's functionality.

## Test Files Overview

### 1. Manual Test Guide (`manual-test-guide.md`)
Comprehensive step-by-step manual testing instructions covering:
- Content extraction validation
- AI analysis verification
- Paragraph highlighting
- Navigation updates
- Edge cases and error handling

**How to use**: Follow the test cases in order, recording pass/fail for each.

### 2. Sample Test Page (`test-pages/sample-page.html`)
A controlled HTML page with known structure for testing:
- 9 well-structured paragraphs with IDs
- Clear sections (Introduction, Types, Applications, Challenges)
- Known XPath targets for validation
- Content about Machine Learning

**How to use**:
```bash
# Open in browser
open tests/test-pages/sample-page.html

# Or serve with Python
cd tests/test-pages
python3 -m http.server 8000
# Then navigate to http://localhost:8000/sample-page.html
```

### 3. Content Extraction Test Suite (`content-extraction.test.html`)
Automated tests for content extraction logic:
- Validates paragraph extraction
- Tests XPath generation and resolution
- Checks for duplicates
- Verifies minimum content requirements

**How to use**:
```bash
open tests/content-extraction.test.html
# Click "Run All Tests" button
```

### 4. AI Analysis Validator (`ai-analysis-validator.js`)
JavaScript validator for AI analysis quality:
- Validates goal and key points structure
- Checks source paragraph mappings
- Tests XPath resolution
- Measures semantic relevance

**How to use**:
1. Load extension and navigate to a page
2. Wait for analysis to complete
3. Open DevTools Console (F12)
4. Copy and paste the entire `ai-analysis-validator.js` file
5. Run: `validateAnalysis()`

## Quick Start Testing

### Step 1: Build and Load Extension
```bash
npm run build
# Load unpacked from dist/ folder in Chrome Canary
```

### Step 2: Run Content Extraction Tests
```bash
open tests/content-extraction.test.html
# Click "Run All Tests"
# All 7 tests should pass
```

### Step 3: Test on Sample Page
```bash
open tests/test-pages/sample-page.html
# Wait for automatic analysis (check side panel)
# Should extract ~9 paragraphs
# Should generate 3-5 key points
# Hover over key points to test highlighting
```

### Step 4: Validate AI Analysis
```javascript
// In DevTools Console after analysis completes
// Copy-paste ai-analysis-validator.js then run:
validateAnalysis()
// Should score 80+ out of 100
```

### Step 5: Test on Real Pages

Test the extension on these real-world pages:

**Good test pages** (well-structured content):
- https://developer.mozilla.org/en-US/docs/Web/JavaScript
- https://en.wikipedia.org/wiki/Machine_learning
- https://developer.android.com/topic/libraries/data-binding/expressions

**Challenging pages** (complex structure):
- News websites (CNN, BBC, etc.)
- Dynamic single-page apps
- Documentation sites with code examples

## Expected Results

### Content Extraction
- ✅ Extract 5-100 paragraphs from typical pages
- ✅ Each paragraph ≥ 50 characters
- ✅ Total content ≥ 100 characters
- ✅ No duplicate paragraphs
- ✅ Valid XPath for each paragraph

### AI Analysis
- ✅ Goal: 1 sentence describing page purpose
- ✅ Key Points: 3-5 substantive points
- ✅ Each key point has 1-5 source paragraphs
- ✅ Sources have both text and XPath
- ✅ XPath resolution rate ≥ 80%

### Paragraph Highlighting
- ✅ Hover triggers yellow highlight
- ✅ Correct paragraphs are highlighted
- ✅ Page scrolls to first highlighted paragraph
- ✅ Highlight clears when mouse leaves
- ✅ Different key points highlight different paragraphs

### Navigation
- ✅ Analysis auto-triggers on page load
- ✅ Side panel updates when navigating to new page
- ✅ Loading state shows during analysis
- ✅ Empty state shows for pages with no content

## Common Issues and Solutions

### Issue: "Insufficient content on page"

**Possible Causes**:
1. Page has dynamically loaded content that hasn't loaded yet
2. Page structure is unusual (no `<main>`, all content in non-standard elements)
3. Page is mostly images/video with little text

**Solutions**:
- Increase the delay in `webNavigation.onCompleted` (currently 1000ms)
- Click "Analyze Page" button manually after content loads
- Check DevTools console for extraction logs

**Debug**:
```javascript
// In DevTools Console
chrome.scripting.executeScript({
  target: { tabId: YOUR_TAB_ID },
  func: () => {
    const main = document.querySelector('main') || document.body
    const elements = main.querySelectorAll('p, div, li, td, article, section')
    console.log(`Found ${elements.length} elements`)
    // Check what was found
  }
})
```

### Issue: XPath not resolving

**Possible Causes**:
1. Dynamic content changed after extraction
2. Element has no ID and complex nested structure
3. XPath format issue

**Solutions**:
- This is expected for some dynamic pages
- As long as ≥ 50% of XPaths resolve, highlighting will work
- Fallback to pseudo-XPaths for problematic pages

### Issue: AI returns generic/poor key points

**Possible Causes**:
1. Page content is too short or generic
2. AI model not fully downloaded
3. Content is too technical/specialized

**Solutions**:
- Check `chrome://components/` for "Optimization Guide On Device Model"
- Wait for model to download completely
- Test on different pages to verify AI is working

### Issue: Highlights don't show up

**Possible Causes**:
1. Content script not injected
2. XPath resolution failed
3. Highlighted elements are off-screen

**Debug**:
```javascript
// In DevTools Console of the page
document.querySelectorAll('.search-compass-highlight')
// Should return NodeList when hovering over key point
```

**Solutions**:
- Reload the page
- Check if content script loaded: Look for "Search Compass content script loaded" in console
- Try different key points

## Performance Benchmarks

Target performance metrics:

- **Content Extraction**: < 500ms
- **AI Analysis**: 5-30 seconds (depends on model)
- **XPath Resolution**: < 100ms
- **Highlight Application**: < 50ms
- **Side Panel Update**: < 200ms

## Test Coverage Checklist

- [x] Content extraction from various page structures
- [x] XPath generation for different element types
- [x] XPath resolution and element location
- [x] Duplicate paragraph prevention
- [x] Minimum content length validation
- [x] AI analysis structure validation
- [x] Source paragraph mapping
- [x] Semantic relevance checking
- [x] Paragraph highlighting visual feedback
- [x] Navigation auto-update
- [x] Manual analysis trigger
- [x] Empty state handling
- [x] Error state handling
- [x] Storage sync between components

## Automated Testing TODO

Future improvements for automated testing:

1. **Puppeteer E2E Tests**: Automate browser interactions
2. **Unit Tests**: Test individual functions in isolation
3. **Integration Tests**: Test component interactions
4. **Visual Regression Tests**: Ensure UI consistency
5. **Performance Tests**: Measure and track performance metrics
6. **CI/CD Integration**: Run tests on every commit

## Contributing Test Cases

When adding new test cases:

1. Document the test in `manual-test-guide.md`
2. Add expected results and pass/fail criteria
3. Include debugging steps for failures
4. Update this README with any new tools or procedures

## Contact

If you encounter issues not covered in this guide, please:
1. Check the browser DevTools console for errors
2. Review the background service worker logs
3. Open an issue with reproduction steps
