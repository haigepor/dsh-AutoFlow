/** Web-localized copy for shipped presets and declared copy for every other row. */

import { describe, expect, it } from 'vitest'
import { de, en, es, fr, ja, presetDisplayText, pt, ru, zh } from '../src/client/locales.ts'

const bundles = { en, zh, ja, es, fr, de, ru, pt }

const translate = (bundle: typeof en) => (key: keyof typeof en): string => bundle[key]

describe('preset display copy', () => {
  it.each([
    ['standard', 'presetStandardName', 'presetStandardDescription'],
    ['redteam', 'presetRedteamName', 'presetRedteamDescription'],
    ['ptc', 'presetPtcName', 'presetPtcDescription'],
    ['minimal', 'presetMinimalName', 'presetMinimalDescription'],
    ['cordis', 'presetCordisName', 'presetCordisDescription'],
    ['afp-curator', 'presetAfpName', 'presetAfpDescription'],
    ['vc-curator', 'presetVcCuratorName', 'presetVcCuratorDescription'],
    ['vc-wallpaper', 'presetVcWallpaperName', 'presetVcWallpaperDescription'],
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
    expect(zh.guideVcCuratorExplanation).toContain('不能仅凭标题')
    expect(zh.guideVcWallpaperExplanation).toContain('原生壁纸导出由工作台提供')
  })

  it('names Red team mode and describes authorized security testing', () => {
    expect(en.presetRedteamName).toBe('Red team mode')
    expect(zh.presetRedteamName).toBe('红队模式')
    expect(en.presetRedteamDescription).toBe('For authorized security testing, with file search, terminal tools, and red team skills.')
    expect(zh.presetRedteamDescription).toBe('用于经授权的安全测试，提供文件检索、终端和红队技能。')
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
