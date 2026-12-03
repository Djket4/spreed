/**
 * SPDX-FileCopyrightText: 2026 Nextcloud GmbH and Nextcloud contributors
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

const bridge = vi.hoisted(() => ({
	state: { col: '' },
	show: null,
	onDraw: null,
}))

vi.mock('@nextcloud/dialogs', () => ({ showWarning: vi.fn() }))
vi.mock('@nextcloud/router', () => ({ getRootUrl: () => '' }))
vi.mock('./macConsole.js', () => ({ consoleCmd: vi.fn(), consoleFrame: vi.fn(), consoleRtc: vi.fn(), consoleTick: vi.fn(), inCall: () => true, stopConsole: vi.fn() }))
vi.mock('./snapshot.js', () => ({ downloadSnapshot: vi.fn(), screenSnapshot: vi.fn() }))
vi.mock('./useDrawing.js', () => ({
	clearAll: vi.fn(), eraseMarks: vi.fn(), hash: () => 0, identity: (key) => ({ name: key, key }), localScreen: () => null,
	moveMark: vi.fn(), myId: () => 'me', myShow: () => bridge.show, onDraw: (cb) => { bridge.onDraw = cb; return () => {} },
	PALETTE: ['#ffd84d', '#ff9a66', '#6cc4ff'], pumpNow: vi.fn(), state: bridge.state, strokeEnd: vi.fn(), strokePoint: vi.fn(), strokeStart: vi.fn(), textPut: vi.fn(), undo: vi.fn(),
}))

describe('macBridge: selected pen color', () => {
	afterEach(() => {
		vi.restoreAllMocks()
		delete window.webkit
	})

	it('sends the explicitly selected color and preserves the assigned color in Auto through the bridge', async () => {
		bridge.state.col = '#6cc4ff'
		bridge.show = { presenter: 'me', cols: { me: 1 }, marks: new Map(), hist: [] }
		const pop = { closed: false, close: vi.fn(), focus: vi.fn(), postMessage: vi.fn() }
		vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Safari K4Draw/1.8.0')
		vi.spyOn(window, 'open').mockReturnValue(pop)
		vi.resetModules()
		const m = await import('./macBridge.js')

		m.openMac()
		const message = (data) => window.dispatchEvent(new MessageEvent('message', {
			origin: 'http://127.0.0.1:47811',
			source: pop,
			data,
		}))
		message({ t: 'ready' })
		const stateMessages = () => pop.postMessage.mock.calls.map(([payload]) => payload).filter((payload) => payload.t === 'state')
		expect(stateMessages().at(-1).color).toBe('#6cc4ff')

		bridge.state.col = ''
		bridge.onDraw({ t: 'color', show: bridge.show })
		expect(stateMessages().at(-1).color).toBe('#ff9a66')

		bridge.onDraw({ t: 'add', show: bridge.show, mark: { key: 'me/1', by: 'me', tool: 'marker', col: '#6cc4ff', pts: [], ts: [] } })
		expect(pop.postMessage.mock.calls.map(([payload]) => payload).findLast((payload) => payload?.t === 'mark')?.color).toBe('#6cc4ff')
	})
})
