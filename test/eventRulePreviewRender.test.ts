// @vitest-environment happy-dom
import { act, createElement, type ComponentType } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { newRule, type EventRule, type EventSample, type PreviewOutcome } from '../src/renderer/src/state/connectorEvents'

const COMPONENT = '../src/renderer/src/components/BotEvents.tsx'
let node: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.assign(window, { conduit: new Proxy({ platform: 'linux' } as Record<string, unknown>,
    { get: (target, key: string) => key in target ? target[key] : () => () => {} }) })
  node = document.createElement('div')
  document.body.append(node)
  root = createRoot(node)
})

afterEach(async () => {
  await act(() => root.unmount())
  node.remove()
  vi.unstubAllGlobals()
})

it('runs a user-entered fixture without saving, and hides a result after a filter edit', async () => {
  const { EventRulePreview } = await import(/* @vite-ignore */ COMPONENT) as {
    EventRulePreview: ComponentType<{ rule: EventRule; test: (rule: EventRule, sample: EventSample) => Promise<PreviewOutcome>; disabled: boolean }>
  }
  const test = vi.fn(async (): Promise<PreviewOutcome> => 'match')
  const initial = { ...newRule('slack'), words: ['dispatch'] }
  const props = { rule: initial, test, disabled: false }
  await act(() => root.render(createElement(EventRulePreview, props)))
  const pane = node.querySelector('details')!
  pane.open = true
  const button = pane.querySelector('button')!
  expect(button.disabled).toBe(true)
  const text = pane.querySelector('textarea')!
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(text, 'Dispatch is ready')
    text.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(button.disabled).toBe(false)
  await act(async () => button.click())
  expect(test).toHaveBeenCalledExactlyOnceWith(initial, { text: 'Dispatch is ready' })
  expect(pane.querySelector('[role="status"]')?.textContent).toBe('This rule matches.')
  expect(node.textContent).toContain('No event is sent and no rule is saved')
  await act(() => root.render(createElement(EventRulePreview, { ...props, rule: { ...initial, words: ['new filter'] } })))
  expect(pane.querySelector('[role="status"]')?.textContent).toBe('')
})

it('pins Test Rule to the editor host and discards the sample on a same-name bot switch', async () => {
  const { BotEvents } = await import(/* @vite-ignore */ COMPONENT)
  const http = vi.fn(async (method: string, _path: string, _body: unknown, _timeout: unknown, host: string) => ({
    ok: true,
    result: method === 'GET'
      ? { supported: true, supports_preview: host === 'alpha', rules: [{ id: 'er_1', source: 'slack', delivery: 'wake' }] }
      : { ok: true, outcome: 'shadowed' }
  }))
  Object.assign(window.conduit, { httpOutcome: http })
  const show = (host: string) => act(async () => root.render(createElement(BotEvents, { host, bot: 'Ops', botName: 'Ops' })))
  const edit = () => act(async () => node.querySelector<HTMLButtonElement>('.bot-holds-list button')!.click())
  await show('alpha')
  await edit()
  const pane = node.querySelector<HTMLDetailsElement>('details.bot-event-editor')!
  pane.open = true
  const text = pane.querySelector('textarea')!
  await act(() => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(text, 'Synthetic example')
    text.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => pane.querySelector('button')!.click())
  expect(pane.textContent).toContain('An earlier rule matches first.')
  await show('beta')
  expect(node.contains(text)).toBe(false)
  await edit()
  expect(node.textContent).not.toContain('Test Rule')
  expect(http.mock.calls.map(([method, path, , , host]) => [method, path, host])).toEqual([
    ['GET', '/api/plugins/conduit_push/event-routes?profile=Ops', 'alpha'],
    ['POST', '/api/plugins/conduit_push/event-routes/preview?profile=Ops', 'alpha'],
    ['GET', '/api/plugins/conduit_push/event-routes?profile=Ops', 'beta']
  ])
})
