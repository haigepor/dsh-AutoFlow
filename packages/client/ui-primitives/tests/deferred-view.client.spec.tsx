// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { Activity, useState, type ComponentType } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { DeferredView } from '../src/client/DeferredView.tsx'

afterEach(() => { cleanup(); vi.restoreAllMocks() })

const labels = { loadingLabel: 'Loading view', errorLabel: 'Could not load content', retryLabel: 'Retry' }
type Props = { value: string }
const View = ({ value }: Props) => <div>{value}</div>

it('starts loading on mount and forwards props updated while the import is pending', async () => {
  const pending = Promise.withResolvers<ComponentType<Props>>()
  const load = vi.fn(() => pending.promise)
  expect(load).not.toHaveBeenCalled()
  const root = render(<DeferredView load={load} viewProps={{ value: 'first' }} {...labels} />)
  expect(screen.getByRole('status', { name: labels.loadingLabel })).toBeTruthy()
  await waitFor(() => { expect(load).toHaveBeenCalledOnce() })
  root.rerender(<DeferredView load={load} viewProps={{ value: 'latest' }} {...labels} />)
  await act(async () => { pending.resolve(View) })
  expect(screen.getByText('latest')).toBeTruthy()
  expect(load).toHaveBeenCalledOnce()
})

it('retains a resolved view and its draft when an Activity resumes', async () => {
  const load = vi.fn(async () => DraftView)
  const root = render(<Activity mode="visible"><DeferredView load={load} viewProps={{ value: 'Draft' }} {...labels} /></Activity>)
  const input = await screen.findByRole('textbox', { name: 'Draft' })
  fireEvent.change(input, { target: { value: 'unsaved' } })
  root.rerender(<Activity mode="hidden"><DeferredView load={load} viewProps={{ value: 'Draft' }} {...labels} /></Activity>)
  expect(screen.queryByRole('textbox')).toBeNull()
  root.rerender(<Activity mode="visible"><DeferredView load={load} viewProps={{ value: 'Latest' }} {...labels} /></Activity>)
  expect(await screen.findByRole('textbox', { name: 'Latest' })).toBe(input)
  expect(input.getAttribute('value')).toBe('unsaved')
  expect(load).toHaveBeenCalledOnce()
})

function DraftView({ value }: Props) {
  const [draft, setDraft] = useState('')
  return <input aria-label={value} value={draft} onChange={(event) => { setDraft(event.target.value) }} />
}

it('loads a changed loader instead of rendering its previous view', async () => {
  const first = vi.fn(async () => View)
  const next = Promise.withResolvers<ComponentType<Props>>()
  const second = vi.fn(() => next.promise)
  const root = render(<DeferredView load={first} viewProps={{ value: 'first' }} {...labels} />)
  expect(await screen.findByText('first')).toBeTruthy()
  root.rerender(<DeferredView load={second} viewProps={{ value: 'second' }} {...labels} />)
  expect(screen.queryByText('first')).toBeNull()
  expect(screen.getByRole('status')).toBeTruthy()
  await act(async () => { next.resolve(View) })
  expect(await screen.findByText('second')).toBeTruthy()
  expect(first).toHaveBeenCalledOnce()
  expect(second).toHaveBeenCalledOnce()
})

it('restores the original loader after an intervening pending loader and ignores its late completion', async () => {
  const first = vi.fn(async () => View)
  const pending = Promise.withResolvers<ComponentType<Props>>()
  const second = vi.fn(() => pending.promise)
  const root = render(<DeferredView load={first} viewProps={{ value: 'first' }} {...labels} />)
  expect(await screen.findByText('first')).toBeTruthy()
  root.rerender(<DeferredView load={second} viewProps={{ value: 'second' }} {...labels} />)
  await waitFor(() => { expect(second).toHaveBeenCalledOnce() })
  root.rerender(<DeferredView load={first} viewProps={{ value: 'restored' }} {...labels} />)
  expect(await screen.findByText('restored')).toBeTruthy()
  await act(async () => { pending.resolve(DraftView) })
  expect(screen.getByText('restored')).toBeTruthy()
  expect(screen.queryByRole('textbox')).toBeNull()
  expect(first).toHaveBeenCalledTimes(2)
})

it('reports a failed import locally and retries without discarding the current props', async () => {
  const error = new Error('view import failed')
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const load = vi.fn<() => Promise<ComponentType<Props>>>().mockRejectedValueOnce(error).mockResolvedValueOnce(View)
  render(<DeferredView load={load} viewProps={{ value: 'recovered' }} {...labels} />)
  expect((await screen.findByRole('alert')).textContent).toContain(labels.errorLabel)
  expect(report).toHaveBeenCalledWith(error)
  fireEvent.click(screen.getByRole('button', { name: labels.retryLabel }))
  expect(await screen.findByText('recovered')).toBeTruthy()
  expect(load).toHaveBeenCalledTimes(2)
})

it.each(['resolve', 'reject'] as const)('does not publish a departed outlet import after it unmounts: %s', async (completion) => {
  const pending = Promise.withResolvers<ComponentType<Props>>()
  const report = vi.spyOn(console, 'error').mockImplementation(() => {})
  const load = vi.fn(() => pending.promise)
  const root = render(<DeferredView load={load} viewProps={{ value: 'departed' }} {...labels} />)
  await waitFor(() => { expect(load).toHaveBeenCalledOnce() })
  root.unmount()
  await act(async () => {
    if (completion === 'resolve') pending.resolve(View)
    else pending.reject(new Error('departed view import failed'))
  })
  expect(screen.queryByText('departed')).toBeNull()
  expect(report).not.toHaveBeenCalled()
})
