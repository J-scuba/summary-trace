/**
 * AI Analysis Validator
 *
 * This script validates that AI analysis results are correct by checking:
 * 1. Goal is a single sentence describing page purpose
 * 2. Key points are substantive and relevant
 * 3. Each key point has source paragraphs
 * 4. Source paragraphs actually support the key points
 *
 * Run in browser DevTools console after analysis completes
 */

async function validateAnalysis() {
    console.log('🔍 Starting AI Analysis Validation...\n')

    // Get analysis from storage
    const result = await chrome.storage.local.get(['currentPageAnalysis'])
    const analysis = result.currentPageAnalysis

    if (!analysis) {
        console.error('❌ No analysis found in storage')
        return {
            valid: false,
            errors: ['No analysis data found']
        }
    }

    const errors = []
    const warnings = []
    let score = 100

    console.log('📄 Page:', analysis.title)
    console.log('🔗 URL:', analysis.url)
    console.log('')

    // Test 1: Goal validation
    console.log('Test 1: Goal Validation')
    if (!analysis.goal || analysis.goal.trim().length === 0) {
        errors.push('Goal is empty')
        score -= 30
        console.log('  ❌ Goal is empty')
    } else if (analysis.goal.length < 20) {
        warnings.push('Goal is very short (< 20 chars)')
        score -= 10
        console.log('  ⚠️  Goal is very short:', analysis.goal.length, 'chars')
    } else if (analysis.goal.split('.').length > 2) {
        warnings.push('Goal contains multiple sentences')
        score -= 5
        console.log('  ⚠️  Goal has multiple sentences')
    } else {
        console.log('  ✅ Goal is valid')
        console.log('     ', analysis.goal)
    }
    console.log('')

    // Test 2: Key points validation
    console.log('Test 2: Key Points Validation')
    if (!Array.isArray(analysis.keyPoints)) {
        errors.push('Key points is not an array')
        score -= 30
        console.log('  ❌ Key points is not an array')
    } else if (analysis.keyPoints.length === 0) {
        errors.push('No key points found')
        score -= 30
        console.log('  ❌ No key points found')
    } else if (analysis.keyPoints.length < 3) {
        warnings.push(`Only ${analysis.keyPoints.length} key points (expected 3-5)`)
        score -= 10
        console.log(`  ⚠️  Only ${analysis.keyPoints.length} key points`)
    } else if (analysis.keyPoints.length > 7) {
        warnings.push(`Too many key points: ${analysis.keyPoints.length} (expected 3-5)`)
        score -= 5
        console.log(`  ⚠️  Too many key points: ${analysis.keyPoints.length}`)
    } else {
        console.log(`  ✅ Found ${analysis.keyPoints.length} key points`)
    }
    console.log('')

    // Test 3: Key point content validation
    console.log('Test 3: Key Point Content Quality')
    let emptyPoints = 0
    let shortPoints = 0
    let missingIds = 0

    analysis.keyPoints.forEach((point, idx) => {
        if (!point.id) {
            missingIds++
        }
        if (!point.text || point.text.trim().length === 0) {
            emptyPoints++
        } else if (point.text.length < 20) {
            shortPoints++
        }
    })

    if (emptyPoints > 0) {
        errors.push(`${emptyPoints} key points are empty`)
        score -= 20
        console.log(`  ❌ ${emptyPoints} empty key points`)
    }
    if (shortPoints > 0) {
        warnings.push(`${shortPoints} key points are very short`)
        score -= 5
        console.log(`  ⚠️  ${shortPoints} very short key points`)
    }
    if (missingIds > 0) {
        errors.push(`${missingIds} key points missing IDs`)
        score -= 10
        console.log(`  ❌ ${missingIds} missing IDs`)
    }
    if (emptyPoints === 0 && shortPoints === 0 && missingIds === 0) {
        console.log('  ✅ All key points have valid content and IDs')
    }
    console.log('')

    // Test 4: Source paragraph validation
    console.log('Test 4: Source Paragraph Validation')
    let pointsWithoutSources = 0
    let totalSources = 0
    let sourcesWithoutXPath = 0
    let sourcesWithoutText = 0

    analysis.keyPoints.forEach((point, idx) => {
        if (!Array.isArray(point.sources) || point.sources.length === 0) {
            pointsWithoutSources++
            console.log(`  ⚠️  Key point ${idx + 1} has no sources:`, point.text.substring(0, 50))
        } else {
            totalSources += point.sources.length
            point.sources.forEach(source => {
                if (!source.xpath) sourcesWithoutXPath++
                if (!source.text || source.text.trim().length === 0) sourcesWithoutText++
            })
        }
    })

    if (pointsWithoutSources > 0) {
        warnings.push(`${pointsWithoutSources} key points have no source paragraphs`)
        score -= 15
        console.log(`  ⚠️  ${pointsWithoutSources} key points without sources`)
    }
    if (sourcesWithoutXPath > 0) {
        errors.push(`${sourcesWithoutXPath} sources missing XPath`)
        score -= 20
        console.log(`  ❌ ${sourcesWithoutXPath} sources missing XPath`)
    }
    if (sourcesWithoutText > 0) {
        errors.push(`${sourcesWithoutText} sources missing text`)
        score -= 10
        console.log(`  ❌ ${sourcesWithoutText} sources missing text`)
    }
    if (pointsWithoutSources === 0 && sourcesWithoutXPath === 0 && sourcesWithoutText === 0) {
        console.log(`  ✅ All ${analysis.keyPoints.length} key points have valid sources`)
        console.log(`     Total sources: ${totalSources}`)
    }
    console.log('')

    // Test 5: XPath resolution validation
    console.log('Test 5: XPath Resolution Test')
    let resolvedCount = 0
    let failedCount = 0
    const failedXPaths = []

    for (const point of analysis.keyPoints) {
        if (!point.sources) continue
        for (const source of point.sources) {
            if (!source.xpath) continue
            if (source.xpath.includes('[pseudo-')) {
                // Skip pseudo XPaths
                continue
            }
            try {
                const result = document.evaluate(
                    source.xpath,
                    document,
                    null,
                    XPathResult.FIRST_ORDERED_NODE_TYPE,
                    null
                )
                if (result.singleNodeValue) {
                    resolvedCount++
                } else {
                    failedCount++
                    failedXPaths.push(source.xpath)
                }
            } catch (e) {
                failedCount++
                failedXPaths.push(source.xpath)
            }
        }
    }

    const totalXPaths = resolvedCount + failedCount
    const resolutionRate = totalXPaths > 0 ? (resolvedCount / totalXPaths * 100).toFixed(1) : 0

    if (failedCount > totalXPaths * 0.5) {
        errors.push(`Low XPath resolution rate: ${resolutionRate}%`)
        score -= 20
        console.log(`  ❌ Low resolution rate: ${resolutionRate}%`)
    } else if (failedCount > 0) {
        warnings.push(`Some XPaths failed to resolve: ${failedCount}/${totalXPaths}`)
        score -= 10
        console.log(`  ⚠️  ${failedCount}/${totalXPaths} XPaths failed to resolve`)
    } else {
        console.log(`  ✅ All ${resolvedCount} XPaths resolved successfully`)
    }

    if (failedXPaths.length > 0) {
        console.log('     Failed XPaths:', failedXPaths.slice(0, 3).join(', '))
    }
    console.log('')

    // Test 6: Semantic relevance check (basic text matching)
    console.log('Test 6: Source-to-KeyPoint Relevance')
    let relevantCount = 0
    let checkedCount = 0

    for (const point of analysis.keyPoints) {
        if (!point.sources || point.sources.length === 0) continue

        const pointWords = point.text.toLowerCase()
            .split(/\W+/)
            .filter(w => w.length > 3) // Only words > 3 chars

        for (const source of point.sources) {
            checkedCount++
            const sourceWords = source.text.toLowerCase().split(/\W+/)

            // Check if at least 20% of key point words appear in source
            const matchingWords = pointWords.filter(w => sourceWords.includes(w))
            const matchRate = matchingWords.length / pointWords.length

            if (matchRate >= 0.2) {
                relevantCount++
            }
        }
    }

    const relevanceRate = checkedCount > 0 ? (relevantCount / checkedCount * 100).toFixed(1) : 0

    if (relevanceRate < 50) {
        warnings.push(`Low relevance rate: ${relevanceRate}%`)
        score -= 15
        console.log(`  ⚠️  Low relevance rate: ${relevanceRate}%`)
    } else {
        console.log(`  ✅ Relevance rate: ${relevanceRate}% (${relevantCount}/${checkedCount} sources)`)
    }
    console.log('')

    // Final summary
    console.log('═══════════════════════════════════')
    console.log('📊 VALIDATION SUMMARY')
    console.log('═══════════════════════════════════')
    console.log(`Score: ${Math.max(0, score)}/100`)
    console.log(`Errors: ${errors.length}`)
    console.log(`Warnings: ${warnings.length}`)
    console.log('')

    if (errors.length > 0) {
        console.log('❌ Errors:')
        errors.forEach(e => console.log('  -', e))
        console.log('')
    }

    if (warnings.length > 0) {
        console.log('⚠️  Warnings:')
        warnings.forEach(w => console.log('  -', w))
        console.log('')
    }

    if (errors.length === 0 && warnings.length === 0) {
        console.log('🎉 Analysis validation passed with no issues!')
    } else if (errors.length === 0) {
        console.log('✅ Analysis validation passed with minor warnings')
    } else {
        console.log('❌ Analysis validation failed')
    }

    return {
        valid: errors.length === 0,
        score: Math.max(0, score),
        errors,
        warnings,
        analysis
    }
}

// Export for use in console
if (typeof window !== 'undefined') {
    window.validateAnalysis = validateAnalysis
}

// Auto-run if chrome API is available
if (typeof chrome !== 'undefined' && chrome.storage) {
    console.log('AI Analysis Validator loaded. Run validateAnalysis() to test.')
}
