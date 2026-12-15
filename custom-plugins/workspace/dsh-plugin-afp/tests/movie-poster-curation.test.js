import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CATEGORY_PROFILES,
  MOVIE_POSTER_SOURCES,
  buildSearchQueryPlans,
  extractMovieReleaseYear,
  classifyMoviePosterLanguage,
  classifyMoviePosterContentType,
  mapPhotoCandidate,
  assessMetadataCandidate,
} from '../src/vendor/auto-afp-img/afp-photo-search.mjs'
import {
  buildVisionPrompt,
  validateMoviePosterDecision,
  triageCandidates,
} from '../src/vendor/auto-afp-img/afp-visual-triage.mjs'
import { normalizeVisionDecision } from '../src/vendor/auto-afp-img/openai-compatible-vision.mjs'
import { buildSearchCatalog } from '../src/shared/afp-search-catalog.js'
import { suggestKeywords } from '../src/client/afp-search-suggestions.js'

const movieProfile = CATEGORY_PROFILES.find(profile => profile.key === 'movie-poster')

test('movie-poster profile defines language-separated sources with single-title deduplication', () => {
  assert.equal(movieProfile.maxPerTitle, 1)
  assert.equal(movieProfile.maxReleaseAgeYears, 2)
  assert.equal(movieProfile.sources, MOVIE_POSTER_SOURCES)
  const plans = buildSearchQueryPlans(movieProfile)
  assert.equal(plans.length, MOVIE_POSTER_SOURCES.length)
  assert.ok(plans.some(plan => plan.posterLanguage === 'english' && plan.criteria === 'caption="American poster"'))
  assert.ok(plans.some(plan => plan.posterLanguage === 'french' && plan.criteria === 'caption="Affiche française"'))
  assert.ok(plans.some(plan => plan.posterLanguage === 'multilingual' && plan.criteria === 'caption="Affiche internationale"'))
})

test('extractMovieReleaseYear uses actual film release year and ignores CCL-PH upload timestamps', () => {
  assert.equal(extractMovieReleaseYear({
    id: 'newsml.afp.com.20260101T000000Z.partners-010-A7A26A00_003',
    provider: 'afpprovider:PHOTOS12-PH',
    title: 'The Odyssey',
    caption: 'The Odyssey Year: 2026 USA Directed by: Christopher Nolan American movie poster',
  }), 2026)
  assert.equal(extractMovieReleaseYear({
    id: 'newsml.afp.com.20230101T000000Z.partners-010-A7A25A02_142',
    provider: 'afpprovider:PHOTOS12-PH',
    title: 'Killers of the Flower Moon',
    caption: 'Killers of the Flower Moon Année : 2023 USA Director: Martin Scorsese American movie poster',
  }), 2023)
  assert.equal(extractMovieReleaseYear({
    id: 'newsml.afp.com.20261127T141352Z.partners-076-CHLINT_108257',
    provider: 'afpprovider:CCL-PH',
    title: 'IL MOSTRO (1977)',
    caption: 'Affiche italienne (Photo by Collection ChristopheL via AFP)',
  }), 1977)
  assert.equal(extractMovieReleaseYear({
    id: 'newsml.afp.com.20261127T141352Z.partners-076-CHLINT_999999',
    provider: 'afpprovider:CCL-PH',
    title: 'UNTITLED ARCHIVE',
    caption: 'Affiche française',
  }), null)
})

test('movie poster metadata classifies language, content type, recency, and selective filters', () => {
  const odyssey = mapPhotoCandidate({
    id: 'newsml.afp.com.20260101T000000Z.partners-010-A7A26A00_003',
    guid: 'g-odyssey',
    title: 'The Odyssey',
    caption: 'The Odyssey Year: 2026 USA Directed by: Christopher Nolan American movie poster',
    partner: { gcp: { provider_code: 'afpprovider:PHOTOS12-PH' } },
  }, movieProfile, 0)
  assert.deepEqual(odyssey.moviePosterMetadata, {
    releaseYear: 2026,
    posterLanguage: 'english',
    contentType: 'theatrical-feature',
  })

  const toyStoryFr = mapPhotoCandidate({
    id: 'newsml.afp.com.20260101T000000Z.partners-010-A7A26A00_011',
    guid: 'g-toy',
    title: 'Toy Story 5',
    caption: 'Toy Story 5 Year: 2026 USA Directed by: Andrew Stanton Animation French movie poster',
    partner: { gcp: { provider_code: 'afpprovider:PHOTOS12-PH' } },
  }, movieProfile, 1)
  assert.deepEqual(toyStoryFr.moviePosterMetadata, {
    releaseYear: 2026,
    posterLanguage: 'french',
    contentType: 'animation',
  })

  const vintageCcl = mapPhotoCandidate({
    id: 'newsml.afp.com.20261127T141352Z.partners-076-CHLINT_108257',
    guid: 'g-old',
    title: 'IL MOSTRO (1977)',
    caption: 'Affiche italienne poster',
    partner: { gcp: { provider_code: 'afpprovider:CCL-PH' } },
  }, movieProfile, 2)
  assert.equal(classifyMoviePosterLanguage(vintageCcl), 'multilingual')
  assert.equal(assessMetadataCandidate(vintageCcl, movieProfile, { nowYear: 2026 }).keep, false)

  const cinemaNews = mapPhotoCandidate({
    id: 'newsml.afp.com.20261007T164048Z.partners-091-i1791451143195',
    guid: 'g-news',
    title: 'China Movie Box Office',
    caption: 'A viewer walks past a movie poster in a cinema in Hangzhou on October 7, 2026.',
    partner: { gcp: { provider_code: 'afpprovider:CFOTO-PH' } },
  }, movieProfile, 3)
  assert.equal(assessMetadataCandidate(cinemaNews, movieProfile, { nowYear: 2026 }).keep, false)

  assert.equal(assessMetadataCandidate(odyssey, movieProfile, { nowYear: 2026 }).keep, true)
  assert.equal(assessMetadataCandidate(toyStoryFr, movieProfile, { nowYear: 2026 }).keep, true)
  assert.equal(assessMetadataCandidate(toyStoryFr, movieProfile, { nowYear: 2026, posterLanguages: ['english'] }).keep, false)
  assert.equal(assessMetadataCandidate(toyStoryFr, movieProfile, { nowYear: 2026, contentTypes: ['animation'] }).keep, true)
  assert.equal(assessMetadataCandidate(odyssey, movieProfile, { nowYear: 2026, contentTypes: ['animation'] }).keep, false)
  assert.equal(classifyMoviePosterContentType({ title: 'AVENGERS ENDGAME: ENCORE (2026)', caption: 'Affiche américaine' }), 're-release')
  assert.equal(classifyMoviePosterContentType({ title: 'OASIS (2026)', caption: 'documentary Affiche américaine' }), 'documentary')
})

test('movie poster visual gate enforces portrait standalone posters and preserves language/content fields', async () => {
  const prompt = buildVisionPrompt('movie-poster')
  assert.match(prompt, /posterRole/)
  assert.match(prompt, /frameOrientation/)
  assert.match(prompt, /posterLanguage/)
  assert.match(prompt, /contentType/)

  const validPortrait = normalizeVisionDecision({
    category: 'movie-poster',
    confidence: 0.96,
    keep: true,
    posterRole: 'standalone-poster',
    frameOrientation: 'portrait',
    posterLanguage: 'english',
    contentType: 'theatrical-feature',
    titleVisibility: 'clear',
    reason: 'standalone vertical theatrical poster',
  }, 'movie-poster', 0.9)
  assert.equal(validateMoviePosterDecision(validPortrait).keep, true)

  const validTeaserFr = normalizeVisionDecision({
    category: 'movie-poster',
    confidence: 0.93,
    keep: true,
    posterRole: 'standalone-poster',
    frameOrientation: 'portrait',
    posterLanguage: 'french',
    contentType: 'animation',
    titleVisibility: 'minimal-teaser',
    reason: 'standalone vertical French teaser poster',
  }, 'movie-poster', 0.9)
  assert.equal(validateMoviePosterDecision(validTeaserFr).keep, true)

  const horizontalBanner = normalizeVisionDecision({
    category: 'movie-poster',
    confidence: 0.95,
    keep: true,
    posterRole: 'standalone-poster',
    frameOrientation: 'landscape',
    posterLanguage: 'french',
    contentType: 'documentary',
    titleVisibility: 'clear',
    reason: 'horizontal documentary banner',
  }, 'movie-poster', 0.9)
  assert.equal(validateMoviePosterDecision(horizontalBanner).keep, false)

  const inScenePhoto = normalizeVisionDecision({
    category: 'movie-poster',
    confidence: 0.92,
    keep: true,
    posterRole: 'in-scene-poster',
    frameOrientation: 'portrait',
    posterLanguage: 'english',
    contentType: 'theatrical-feature',
    titleVisibility: 'clear',
    reason: 'person walking past poster in cinema lobby',
  }, 'movie-poster', 0.9)
  assert.equal(validateMoviePosterDecision(inScenePhoto).keep, false)

  const responses = [validPortrait, horizontalBanner]
  let idx = 0
  const decisions = await triageCandidates({
    candidateManifest: {
      categories: [{
        category: 'movie-poster',
        candidates: [
          { id: 'poster-portrait', guid: 'g1', title: 'The Odyssey', originalIndex: 0 },
          { id: 'poster-banner', guid: 'g2', title: 'LE PAPE EN FRANCE', originalIndex: 1 },
        ],
      }],
    },
    concurrency: 1,
    previewClient: { async getPreviewBytes() { return { bytes: new Uint8Array([255, 216, 255]), contentType: 'image/jpeg' } } },
    visionClient: { async classify() { return responses[idx++] } },
  })
  assert.equal(decisions[0].keep, true)
  assert.equal(decisions[0].posterLanguage, 'english')
  assert.equal(decisions[0].frameOrientation, 'portrait')
  assert.equal(decisions[0].contentType, 'theatrical-feature')
  assert.equal(decisions[1].keep, false)
  assert.match(decisions[1].reason, /portrait/i)
})

test('search catalog exposes Chinese aliases for English and French movie poster terms', () => {
  const catalog = buildSearchCatalog(CATEGORY_PROFILES)
  assert.ok(suggestKeywords(catalog, '美版电影海报').some(row => row.id === 'american poster'))
  assert.ok(suggestKeywords(catalog, '法版电影海报').some(row => row.id === 'french poster'))
  assert.ok(suggestKeywords(catalog, '国际版电影海报').some(row => row.id === 'affiche internationale'))
})
