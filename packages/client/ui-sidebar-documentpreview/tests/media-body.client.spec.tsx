// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, waitFor } from '@testing-library/react'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { MediaBody, mediaDescriptor, type MediaBodyProps } from '../src/client/media/MediaBody.tsx'
import { zh } from '../src/client/media/locales.ts'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('MediaBody', () => {
  it('resolves audio and video extensions accurately', () => {
    expect(mediaDescriptor('clips/demo.mp4')).toEqual({ kind: 'video', mime: 'video/mp4' })
    expect(mediaDescriptor('audio/voice.MP3')).toEqual({ kind: 'audio', mime: 'audio/mpeg' })
    expect(mediaDescriptor('notes/readme.md')).toBeUndefined()
  })

  it('renders native audio and video players and revokes object URLs on unmount', async () => {
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test-media')
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const bytes = new Uint8Array([0, 1, 2, 3])
    const makeProps = (resourceAddress: string): MediaBodyProps => ({
      resourceAddress,
      content: { kind: 'bytes', data: bytes },
      wrap: false,
      t: makeTranslate(zh),
      useResource: () => ({ status: 'loading', value: undefined, failure: undefined }),
    } as MediaBodyProps)

    const videoView = render(
      <MediaBody {...makeProps('dsh-resource://file/session/s1/demo/clip.mp4')} />,
    )
    await waitFor(() => {
      const video = videoView.container.querySelector('video')
      expect(video).not.toBeNull()
      expect(video?.getAttribute('src')).toBe('blob:test-media')
    })
    videoView.unmount()
    expect(revokeSpy).toHaveBeenCalledWith('blob:test-media')

    const audioView = render(
      <MediaBody {...makeProps('dsh-resource://file/session/s1/demo/track.mp3')} />,
    )
    await waitFor(() => {
      const audio = audioView.container.querySelector('audio')
      expect(audio).not.toBeNull()
      expect(audioView.getByText('track.mp3')).toBeDefined()
    })
    expect(createSpy).toHaveBeenCalledTimes(2)
  })
})
