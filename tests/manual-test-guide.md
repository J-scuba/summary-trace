# Manual Testing Guide for Page Insights Extension

This guide provides step-by-step instructions for manually testing the extension to ensure all features work correctly.

## Prerequisites

1. Chrome Canary with required flags enabled:
   - `chrome://flags/#prompt-api-for-gemini-nano` → Enabled
   - `chrome://flags/#optimization-guide-on-device-model` → Enabled BypassPerfRequirement

2. Extension built and loaded in Chrome Canary
3. Side panel open

## Test Cases

### Test 1: Content Extraction Validation

**Objective**: Verify that the extension correctly extracts content from web pages

**Steps**:
1. Open the test page: `file:///<path-to-project>/tests/test-pages/sample-page.html`
2. Open DevTools (F12) and go to Console
3. Look for the log message: `Extracted X paragraphs, Y chars total`
4. Click "Analyze Page" in the side panel

**Expected Results**:
- Console shows: `Extracted 9 paragraphs, ~2000+ chars total`
- No "Insufficient content" errors
- Side panel shows loading state

**Pass/Fail**: ___

---

### Test 2: AI Analysis and Display

**Objective**: Verify AI analyzes page and displays results correctly

**Steps**:
1. Continue from Test 1
2. Wait for analysis to complete (5-30 seconds)
3. Check side panel displays:
   - Page title: "Sample Article - Machine Learning Basics"
   - Page Goal: Single sentence describing the page's purpose
   - Key Points: 3-5 bullet points

**Expected Results**:
- Goal appears in blue-bordered box
- Key points are listed with source counts
- No loading spinner after completion

**Pass/Fail**: ___

---

### Test 3: Paragraph Highlighting

**Objective**: Verify hovering over key points highlights source paragraphs

**Steps**:
1. Continue from Test 2
2. Hover mouse over the first key point in the side panel
3. Observe the main page content
4. Move mouse away from the key point
5. Hover over a different key point

**Expected Results**:
- When hovering: One or more paragraphs on the page are highlighted with yellow background
- Page automatically scrolls to show first highlighted paragraph
- When mouse leaves: Highlights are removed
- Different key points highlight different paragraphs

**Pass/Fail**: ___

---

### Test 4: Real-World Page - Android Developer Docs

**Objective**: Test on the actual Android Developer page mentioned by the user

**Steps**:
1. Navigate to: `https://developer.android.com/topic/libraries/data-binding/expressions`
2. Open DevTools Console
3. Observe automatic analysis trigger
4. Check console for extraction logs
5. Wait for analysis to complete

**Expected Results**:
- Console shows successful extraction (paragraphs > 0, chars > 100)
- Side panel displays page goal related to Android Data Binding
- Key points mention: expressions, syntax, operators, or binding concepts
- No "Insufficient content" errors

**Pass/Fail**: ___

---

### Test 5: Automatic Navigation Update

**Objective**: Verify side panel updates when navigating to new pages

**Steps**:
1. Start on the sample test page
2. Wait for analysis to complete
3. Navigate to: `https://developer.mozilla.org/en-US/docs/Web/JavaScript`
4. Observe side panel (keep it open)
5. Wait for new analysis

**Expected Results**:
- Side panel shows loading state after navigation
- New analysis appears within 10 seconds
- Page title, goal, and key points update to reflect new page
- Old highlights are cleared

**Pass/Fail**: ___

---

### Test 6: Manual Analysis Trigger

**Objective**: Verify "Analyze Page" button works correctly

**Steps**:
1. Navigate to any content-rich page
2. Wait for automatic analysis to complete
3. Click "Analyze Page" button in side panel
4. Observe behavior

**Expected Results**:
- Button becomes disabled and shows "Analyzing..."
- New analysis runs (may return same results)
- Button re-enables after completion

**Pass/Fail**: ___

---

### Test 7: Empty/Minimal Content Pages

**Objective**: Test behavior on pages with insufficient content

**Steps**:
1. Navigate to: `chrome://extensions/`
2. Open DevTools Console
3. Observe side panel

**Expected Results**:
- Console shows: "Insufficient content on page" or "Failed to collect page content"
- Side panel shows empty state message
- No errors in console (warnings are acceptable)

**Pass/Fail**: ___

---

### Test 8: Paragraph-to-Source Mapping Accuracy

**Objective**: Verify highlighted paragraphs actually relate to key points

**Steps**:
1. Use the sample test page
2. After analysis completes, read a key point carefully
3. Hover over that key point
4. Read the highlighted paragraph(s) on the page
5. Verify semantic relationship

**Expected Results**:
- Highlighted text is semantically related to the key point
- The key point appears to be derived from or supported by the highlighted text
- Multiple highlights (if present) all support the same key point

**Pass/Fail**: ___

---

### Test 9: XPath Resolution

**Objective**: Verify XPath selectors correctly locate paragraphs

**Steps**:
1. Open sample test page
2. After analysis, open DevTools Console
3. Hover over a key point to trigger highlighting
4. In Console, type:
   ```javascript
   document.querySelectorAll('.search-compass-highlight')
   ```
5. Inspect the returned elements

**Expected Results**:
- Command returns NodeList with 1+ elements
- Elements are actual paragraph/div/section elements from the page
- Elements have visible yellow highlight styling

**Pass/Fail**: ___

---

### Test 10: Complex Page Structure

**Objective**: Test on pages with complex layouts (nested divs, dynamic content)

**Test Pages**:
- Wikipedia article: `https://en.wikipedia.org/wiki/Machine_learning`
- News article: Any major news website
- Documentation: `https://react.dev/learn`

**Steps**:
1. Navigate to each test page
2. Wait for automatic analysis
3. Verify content extraction
4. Test highlighting on multiple key points

**Expected Results**:
- All pages extract sufficient content
- Analysis completes successfully
- Highlighting works on all pages (though XPath may fail on some dynamic content)
- At least 80% of key points have working highlights

**Pass/Fail**: ___

---

## Summary Report

Total Tests: 10
Passed: ___
Failed: ___
Pass Rate: ___%

## Issues Found

List any issues discovered during testing:

1.
2.
3.

## Notes

Additional observations or recommendations:

