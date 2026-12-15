/**
 * Shared curation skill definitions used by the AFP host search/refresh pipeline
 * and the client workbench (Find Images, Curation Skills, and Admission Policy).
 */

export const MOVIE_POSTER_QUERY_MATRIX = Object.freeze({
  english: Object.freeze([
    'American poster',
    'American movie poster',
    'Affiche américaine',
    'British poster',
    'Affiche anglaise',
  ]),
  french: Object.freeze([
    'French poster',
    'French movie poster',
    'Affiche française',
  ]),
  multilingual: Object.freeze([
    'Affiche internationale',
    'Japanese poster',
    'Affiche japonaise',
    'Italian poster',
    'Spanish poster',
    'German poster',
    'Canadian poster',
    'teaser poster',
  ]),
})

export const AFP_CURATION_SKILLS = Object.freeze([
  Object.freeze({
    id: 'movie-poster',
    category: 'movie-poster',
    featureId: 'afp-curation-movie-poster',
    defaultCollection: 'AutoFlow_电影海报',
    defaultThreshold: 0.90,
    defaultTarget: 10,
    portraitCards: true,
    supportsMovieFilters: true,
    supportsVisualTriage: true,
    defaultSearchQuery: 'American poster',
    queryGroups: MOVIE_POSTER_QUERY_MATRIX,
    policyVersion: 'movie-poster-v1',
  }),
  Object.freeze({
    id: 'animals',
    category: 'animals',
    featureId: 'afp-curation-animals',
    defaultCollection: 'AutoFlow_动物',
    defaultThreshold: 0.82,
    defaultTarget: 20,
    portraitCards: false,
    supportsMovieFilters: false,
    supportsVisualTriage: true,
    defaultSearchQuery: 'wildlife portrait',
    queryGroups: Object.freeze({
      english: Object.freeze(['wildlife portrait', 'fox snow', 'owl flight', 'red panda', 'ragdoll']),
    }),
    policyVersion: 'animals-v1',
  }),
  Object.freeze({
    id: 'landscape',
    category: 'landscape',
    featureId: 'afp-curation-landscape',
    defaultCollection: 'AutoFlow_风景',
    defaultThreshold: 0.82,
    defaultTarget: 20,
    portraitCards: false,
    supportsMovieFilters: false,
    supportsVisualTriage: true,
    defaultSearchQuery: 'Patagonia',
    queryGroups: Object.freeze({
      english: Object.freeze(['Patagonia', 'Dolomites', 'fjord', 'Matterhorn', 'Yosemite']),
    }),
    policyVersion: 'landscape-v1',
  }),
  Object.freeze({
    id: 'celestial-body-wallpaper',
    category: 'celestial-body-wallpaper',
    featureId: 'afp-curation-celestial-wallpaper',
    defaultCollection: 'AutoFlow_宇宙恒星球体',
    defaultThreshold: 0.92,
    defaultTarget: 20,
    portraitCards: false,
    supportsMovieFilters: false,
    supportsVisualTriage: true,
    defaultSearchQuery: 'nebula',
    queryGroups: Object.freeze({
      english: Object.freeze(['nebula', 'orion nebula', 'galaxy', 'james webb', 'lunar eclipse']),
    }),
    policyVersion: 'celestial-v1',
  }),
  Object.freeze({
    id: 'food',
    category: 'food',
    featureId: 'afp-core-visual-triage',
    defaultCollection: 'AutoFlow_食物',
    defaultThreshold: 0.82,
    defaultTarget: 20,
    portraitCards: false,
    supportsMovieFilters: false,
    supportsVisualTriage: true,
    defaultSearchQuery: 'cuisine',
    queryGroups: Object.freeze({
      english: Object.freeze(['cuisine', 'pastry', 'dessert', 'seafood', 'bakery']),
    }),
    policyVersion: 'food-v1',
  }),
  Object.freeze({
    id: 'news-search',
    category: null,
    featureId: 'afp-core-search-collections',
    defaultCollection: '',
    defaultThreshold: 0.80,
    defaultTarget: 20,
    portraitCards: false,
    supportsMovieFilters: false,
    supportsVisualTriage: false,
    defaultSearchQuery: '',
    queryGroups: Object.freeze({
      english: Object.freeze(['architecture', 'cinema festival', 'space launch']),
    }),
    policyVersion: 'general-v1',
  }),
])

const BY_ID = new Map(AFP_CURATION_SKILLS.map(skill => [skill.id, skill]))

/**
 * Look up a built-in AFP curation skill by id.
 * @param {string | null | undefined} skillId Skill identifier.
 * @returns {typeof AFP_CURATION_SKILLS[number]} Matching skill or movie-poster default.
 */
export function getAfpCurationSkill(skillId) {
  return (skillId && BY_ID.get(skillId)) || AFP_CURATION_SKILLS[0]
}

/**
 * Resolve the primary FAR caption phrase when running metadata search under a curation skill.
 * @param {string} skillId Active curation skill ID.
 * @param {string} rawQuery User-typed query text (optional).
 * @param {{ posterLanguage?: string }} [filters] Optional skill-specific filters.
 * @returns {string} Effective literal query phrase for AFP caption search.
 */
export function resolveSkillSearchQuery(skillId, rawQuery = '', filters = {}) {
  const trimmed = String(rawQuery ?? '').trim()
  if (trimmed) return trimmed
  const skill = getAfpCurationSkill(skillId)
  if (skill.id === 'movie-poster') {
    const lang = filters?.posterLanguage ?? 'all'
    if (lang === 'french') return MOVIE_POSTER_QUERY_MATRIX.french[0]
    if (lang === 'multilingual') return MOVIE_POSTER_QUERY_MATRIX.multilingual[0]
    return MOVIE_POSTER_QUERY_MATRIX.english[0]
  }
  return skill.defaultSearchQuery
}
