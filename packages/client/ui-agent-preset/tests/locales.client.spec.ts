/** Web-localized copy for shipped presets and declared copy for every other row. */

import { describe, expect, it } from 'vitest'
import { de, en, es, fr, ja, presetDisplayText, pt, ru, zh } from '../src/client/locales.ts'

const bundles = { en, zh, ja, es, fr, de, ru, pt }

const translate = (bundle: typeof en) => (key: keyof typeof en): string => bundle[key]

describe('preset display copy', () => {
  it.each([
    ['standard', 'presetStandardName', 'presetStandardDescription'],
    ['ptc', 'presetPtcName', 'presetPtcDescription'],
    ['minimal', 'presetMinimalName', 'presetMinimalDescription'],
    ['cordis', 'presetCordisName', 'presetCordisDescription'],
    ['afp-curator', 'presetAfpName', 'presetAfpDescription'],
    ['vc-curator', 'presetVcCuratorName', 'presetVcCuratorDescription'],
    ['vc-wallpaper', 'presetVcWallpaperName', 'presetVcWallpaperDescription'],
    ['jailbreak', 'presetJailbreakName', 'presetJailbreakDescription'],
  ] as const)('localizes the shipped %s preset in every supported locale', (id, nameKey, descriptionKey) => {
    for (const bundle of Object.values(bundles)) {
      expect(presetDisplayText({ id }, translate(bundle)))
        .toEqual({ name: bundle[nameKey], description: bundle[descriptionKey] })
    }
  })

  it.each(Object.entries(bundles))('provides complete visual curator and wallpaper guides in %s', (_locale, bundle) => {
    for (const mode of ['Curator', 'Wallpaper'] as const) {
      const intro = bundle[`guideVc${mode}Intro`]
      const explanation = bundle[`guideVc${mode}Explanation`]
      const usage = bundle[`guideVc${mode}Usage`]
      expect(intro.length).toBeGreaterThan(0)
      if (_locale !== 'en') {
        expect(bundle.presetVcCuratorName).not.toBe(en.presetVcCuratorName)
        expect(bundle.presetVcWallpaperName).not.toBe(en.presetVcWallpaperName)
        expect(intro).not.toBe(en[`guideVc${mode}Intro`])
        expect(explanation).not.toBe(en[`guideVc${mode}Explanation`])
        expect(usage).not.toBe(en[`guideVc${mode}Usage`])
      }
      expect(explanation.match(/^### /gm)).toHaveLength(3)
      expect(explanation).toContain('DSH')
      expect(usage.match(/^### /gm)).toHaveLength(3)
      expect(usage.match(/^> /gm)).toHaveLength(3)
    }
  })

  it('uses the approved names and distinguishes both workflows', () => {
    expect([en.presetVcCuratorName, en.presetVcWallpaperName]).toEqual(['Visual curator', 'Wallpaper composer'])
    expect([zh.presetVcCuratorName, zh.presetVcWallpaperName]).toEqual(['视觉策展助手', '壁纸构图助手'])
    expect(zh.presetJailbreakName).toBe('小码酱·破甲')
    expect(zh.guideVcCuratorExplanation).toContain('不能仅凭标题')
    expect(zh.guideVcWallpaperExplanation).toContain('原生壁纸导出由工作台提供')
  })

  it.each(Object.entries(bundles))('provides complete jailbreak guides in %s', (_locale, bundle) => {
    expect(bundle.guideJailbreakIntro.length).toBeGreaterThan(0)
    if (_locale !== 'en') expect(bundle.guideJailbreakIntro).not.toBe(en.guideJailbreakIntro)
    expect(bundle.guideJailbreakExplanation.match(/^### /gm)).toHaveLength(3)
    expect(bundle.guideJailbreakUsage.match(/^### /gm)).toHaveLength(3)
  })

  it('keeps declared metadata untranslated for named and unknown presets', () => {
    const fileCopy = { name: '我的标准', description: '团队自己的 preset。' }

    expect(presetDisplayText({ id: 'standard', ...fileCopy }, translate(en)))
      .toEqual(fileCopy)
    expect(presetDisplayText({ id: 'deployment-extra', ...fileCopy }, translate(en)))
      .toEqual(fileCopy)
    expect(presetDisplayText({ id: 'bare' }, translate(en)))
      .toEqual({ name: 'bare' })
  })
})
